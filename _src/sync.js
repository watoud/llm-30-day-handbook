/* Cloud notes sync. Kept as plain functions so build.mjs can inline this file. */
const LAST_USER_KEY = 'llm30.lastUser.v1';
const NOTES_USER_PREFIX = 'llm30.notes.user.';
const SYNC_USER_PREFIX = 'llm30.sync.user.';
const MERGE_USER_PREFIX = 'llm30.merge.user.';
const SYNC_DEBOUNCE_MS = 800;
const FETCH_TIMEOUT_MS = 8000;

const cloud = {
  apiState: 'unknown',
  user: null,
  lastUser: null,
  syncingDays: {},
  debounceTimers: {},
  retryTimer: 0,
  started: false
};

function notesUserKey(userId) { return `${NOTES_USER_PREFIX}${userId}.v1`; }
function syncUserKey(userId) { return `${SYNC_USER_PREFIX}${userId}.v1`; }
function mergeUserKey(userId) { return `${MERGE_USER_PREFIX}${userId}.v1`; }

function canUseCloudApi() {
  return window.location.protocol === 'http:' || window.location.protocol === 'https:';
}

function readJsonStorage(key, fallback) {
  if (!storageOK) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  if (!storageOK) return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (_) {
    storageOK = false;
    updateStorageWarning();
    return false;
  }
}

function loadLastUser() {
  const parsed = readJsonStorage(LAST_USER_KEY, null);
  if (!parsed || !parsed.id) return null;
  return { id: parsed.id, email: parsed.email || '' };
}

function saveLastUser(user) {
  if (!user) {
    try { window.localStorage.removeItem(LAST_USER_KEY); } catch (_) {}
    return;
  }
  writeJsonStorage(LAST_USER_KEY, { id: user.id, email: user.email || '' });
}

function blankSyncMeta() {
  return { days: {} };
}

function loadAccountNotes(userId) {
  const parsed = readJsonStorage(notesUserKey(userId), { notes: {} });
  return parsed.notes && typeof parsed.notes === 'object' && !Array.isArray(parsed.notes) ? parsed.notes : {};
}

function saveAccountNotes(userId, notes) {
  writeJsonStorage(notesUserKey(userId), { notes: notes || {} });
}

function loadSyncMeta(userId) {
  const parsed = readJsonStorage(syncUserKey(userId), blankSyncMeta());
  if (!parsed.days || typeof parsed.days !== 'object') parsed.days = {};
  return parsed;
}

function saveSyncMeta(userId, meta) {
  writeJsonStorage(syncUserKey(userId), meta || blankSyncMeta());
}

function loadAnonNotesFromDisk() {
  const parsed = readJsonStorage(STORAGE_KEY, blankState());
  return parsed.notes && typeof parsed.notes === 'object' && !Array.isArray(parsed.notes) ? parsed.notes : {};
}

function persistAnonNotes(notes) {
  const disk = readJsonStorage(STORAGE_KEY, blankState());
  disk.completed = state.completed;
  disk.answers = state.answers;
  disk.checks = state.checks;
  disk.notes = notes || {};
  writeJsonStorage(STORAGE_KEY, disk);
}

function currentAccountId() {
  return cloud.user ? cloud.user.id : (cloud.lastUser && cloud.apiState !== 'ready' ? cloud.lastUser.id : null);
}

function isLoggedIn() {
  return Boolean(cloud.user);
}

function dayMeta(userId, dayId) {
  const meta = loadSyncMeta(userId);
  const key = String(dayId);
  if (!meta.days[key]) meta.days[key] = { revision: 0, pending: false, conflict: false };
  return { meta, key, day: meta.days[key] };
}

async function cloudFetch(path, options = {}) {
  if (!canUseCloudApi()) {
    const err = new Error('unavailable');
    err.code = 'unavailable';
    throw err;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      },
      signal: controller.signal
    });
    const text = await res.text();
    let json = null;
    if (text) {
      try { json = JSON.parse(text); } catch (_) {
        const err = new Error('bad_json');
        err.code = 'bad_json';
        err.status = res.status;
        throw err;
      }
    }
    return { res, json, status: res.status };
  } catch (err) {
    if (err && err.code) throw err;
    const wrapped = new Error('network');
    wrapped.code = err && err.name === 'AbortError' ? 'timeout' : 'network';
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
}

function setVisibleNotes(notes) {
  state.notes = notes && typeof notes === 'object' ? notes : {};
}

function refreshNoteUi() {
  updateAccountChrome();
  updateSideFootNote();
  if (currentRoute.name === 'day') {
    const area = document.getElementById('day-notes');
    if (area && document.activeElement !== area) {
      const next = typeof state.notes[currentRoute.dayId] === 'string' ? state.notes[currentRoute.dayId] : '';
      if (area.value !== next) area.value = next;
    }
    setNoteStatus(currentNoteStatusMessage());
    renderConflictActions();
  }
}

function currentNoteStatusMessage() {
  if (!storageOK) {
    if (isLoggedIn() && cloud.apiState === 'ready') return '本地存储不可用；已登录，云同步仍会尝试保存到账号';
    return '本地存储不可用，关闭页面后会丢失；云同步当前不可用';
  }
  if (!isLoggedIn()) return '仅保存在本机；登录后可跨设备同步';
  if (cloud.apiState !== 'ready') return '已保存到本机；云同步在此环境不可用';
  const dayId = currentRoute.name === 'day' ? currentRoute.dayId : null;
  if (!dayId || !cloud.user) return '已登录，笔记会同步到账号';
  const info = dayMeta(cloud.user.id, dayId).day;
  if (info.conflict) return '有同步冲突；请选择保留本机或云端版本';
  if (cloud.syncingDays[dayId]) return '正在同步…';
  if (info.pending) return '已保存到本机；联网后重试';
  if (info.revision > 0 || (typeof state.notes[dayId] === 'string' && state.notes[dayId] === '' && info.revision > 0)) {
    return '已同步到账号';
  }
  if (typeof state.notes[dayId] === 'string' && state.notes[dayId]) return '已保存到本机；等待同步';
  return '已登录，笔记会同步到账号';
}

function updateSideFootNote() {
  const note = document.querySelector('.side-foot-note');
  if (!note) return;
  if (isLoggedIn()) {
    note.textContent = '进度与自测仍保存在本机。登录后，学习笔记会同步到你的账号；完成状态、自测答案和任务勾选不会跨设备同步。';
  } else {
    note.textContent = '未登录时，进度、自测与笔记只保存在当前浏览器。登录后可把笔记同步到账号；不联网也可继续学习。';
  }
}

function updateAccountChrome() {
  const btn = document.getElementById('account-btn');
  const status = document.getElementById('account-status');
  if (btn) btn.textContent = isLoggedIn() ? '账号 / 同步笔记' : '登录 / 同步笔记';
  if (!status) return;
  if (!canUseCloudApi() || cloud.apiState === 'unavailable') {
    status.textContent = isLoggedIn()
      ? `${cloud.user.email} · 云同步在此环境不可用`
      : '云同步在此环境不可用';
    return;
  }
  if (isLoggedIn()) {
    status.textContent = `${cloud.user.email} · 笔记可同步到账号`;
  } else {
    status.textContent = '未登录 · 笔记仅保存在本机';
  }
}

function renderConflictActions() {
  const holder = document.getElementById('note-conflict-actions');
  if (!holder) return;
  if (!isLoggedIn() || currentRoute.name !== 'day') {
    holder.hidden = true;
    holder.innerHTML = '';
    return;
  }
  const info = dayMeta(cloud.user.id, currentRoute.dayId).day;
  if (!info.conflict) {
    holder.hidden = true;
    holder.innerHTML = '';
    return;
  }
  holder.hidden = false;
  holder.innerHTML = `<button type="button" class="text-btn" data-open-conflict="${currentRoute.dayId}">查看并处理冲突</button>`;
}

function scheduleDaySync(dayId) {
  if (!isLoggedIn() || cloud.apiState !== 'ready') return;
  clearTimeout(cloud.debounceTimers[dayId]);
  cloud.debounceTimers[dayId] = setTimeout(() => {
    cloud.debounceTimers[dayId] = 0;
    syncDay(dayId);
  }, SYNC_DEBOUNCE_MS);
}

function markLocalNoteChanged(dayId, text) {
  if (!isLoggedIn() || !cloud.user) return;
  const notes = loadAccountNotes(cloud.user.id);
  notes[dayId] = text;
  saveAccountNotes(cloud.user.id, notes);
  const packed = dayMeta(cloud.user.id, dayId);
  if (packed.day.conflict) {
    packed.day.pending = true;
    saveSyncMeta(cloud.user.id, packed.meta);
    setNoteStatus(currentNoteStatusMessage());
    return;
  }
  packed.day.pending = true;
  saveSyncMeta(cloud.user.id, packed.meta);
  setNoteStatus('已保存到本机；等待同步');
  scheduleDaySync(dayId);
}

async function syncDay(dayId, { forceBaseRevision } = {}) {
  if (!isLoggedIn() || !cloud.user || cloud.apiState !== 'ready') return;
  const packed = dayMeta(cloud.user.id, dayId);
  if (packed.day.conflict && forceBaseRevision == null) return;
  const notes = loadAccountNotes(cloud.user.id);
  const text = typeof notes[dayId] === 'string' ? notes[dayId] : (typeof state.notes[dayId] === 'string' ? state.notes[dayId] : '');
  const baseRevision = forceBaseRevision != null ? forceBaseRevision : (packed.day.revision || 0);
  cloud.syncingDays[dayId] = true;
  if (currentRoute.name === 'day' && currentRoute.dayId === dayId) setNoteStatus('正在同步…');
  try {
    const { status, json } = await cloudFetch(`/api/notes/${dayId}`, {
      method: 'PUT',
      body: JSON.stringify({ text, baseRevision })
    });
    if (status === 401) {
      await handleSessionLost();
      return;
    }
    if (status === 409) {
      const current = json && json.current;
      if (current && current.text === text) {
        packed.day.revision = current.revision;
        packed.day.pending = false;
        packed.day.conflict = false;
        delete packed.day.remoteText;
        delete packed.day.remoteRevision;
        saveSyncMeta(cloud.user.id, packed.meta);
      } else {
        packed.day.conflict = true;
        packed.day.pending = true;
        packed.day.remoteText = current ? current.text : '';
        packed.day.remoteRevision = current ? current.revision : 0;
        saveSyncMeta(cloud.user.id, packed.meta);
        openConflictDialog(dayId);
      }
      return;
    }
    if (status !== 200 || !json || !json.note) {
      packed.day.pending = true;
      saveSyncMeta(cloud.user.id, packed.meta);
      return;
    }
    packed.day.revision = json.note.revision;
    packed.day.pending = false;
    packed.day.conflict = false;
    delete packed.day.remoteText;
    delete packed.day.remoteRevision;
    saveSyncMeta(cloud.user.id, packed.meta);
    notes[dayId] = json.note.text;
    saveAccountNotes(cloud.user.id, notes);
  } catch (_) {
    packed.day.pending = true;
    saveSyncMeta(cloud.user.id, packed.meta);
  } finally {
    delete cloud.syncingDays[dayId];
    if (currentRoute.name === 'day' && currentRoute.dayId === dayId) {
      setNoteStatus(currentNoteStatusMessage());
      renderConflictActions();
    }
  }
}

async function pullRemoteNotes() {
  if (!isLoggedIn() || !cloud.user) return;
  try {
    const { status, json } = await cloudFetch('/api/notes');
    if (status === 401) {
      await handleSessionLost();
      return;
    }
    if (status !== 200 || !json || !Array.isArray(json.notes)) return;
    const notes = loadAccountNotes(cloud.user.id);
    const meta = loadSyncMeta(cloud.user.id);
    const remoteByDay = {};
    json.notes.forEach(note => { remoteByDay[note.dayId] = note; });
    const ids = new Set([
      ...Object.keys(notes),
      ...json.notes.map(note => String(note.dayId)),
      ...Object.keys(meta.days)
    ]);
    ids.forEach(id => {
      const remote = remoteByDay[id];
      const localText = typeof notes[id] === 'string' ? notes[id] : '';
      if (!meta.days[id]) meta.days[id] = { revision: 0, pending: false, conflict: false };
      const info = meta.days[id];
      if (info.conflict) return;
      if (!remote) {
        if (info.pending || (localText && info.revision === 0)) info.pending = Boolean(localText) || info.pending;
        return;
      }
      if (info.pending) {
        if (localText === remote.text) {
          info.revision = remote.revision;
          info.pending = false;
        } else if ((info.revision || 0) !== remote.revision) {
          info.conflict = true;
          info.remoteText = remote.text;
          info.remoteRevision = remote.revision;
        }
        return;
      }
      notes[id] = remote.text;
      info.revision = remote.revision;
      info.pending = false;
    });
    saveAccountNotes(cloud.user.id, notes);
    saveSyncMeta(cloud.user.id, meta);
    setVisibleNotes(notes);
    refreshNoteUi();
    Object.keys(meta.days).forEach(id => {
      if (meta.days[id].pending && !meta.days[id].conflict) scheduleDaySync(Number(id));
    });
  } catch (_) {
    cloud.apiState = cloud.apiState === 'ready' ? 'ready' : 'unavailable';
  }
}

async function retryPendingSync() {
  if (!isLoggedIn() || !cloud.user || cloud.apiState !== 'ready') return;
  await pullRemoteNotes();
  const meta = loadSyncMeta(cloud.user.id);
  Object.keys(meta.days).forEach(id => {
    if (meta.days[id].pending && !meta.days[id].conflict) syncDay(Number(id));
  });
}

function switchToAnonymousView() {
  cloud.user = null;
  setVisibleNotes(loadAnonNotesFromDisk());
  saveLastUser(null);
  refreshNoteUi();
}

async function handleSessionLost() {
  if (cloud.user) saveAccountNotes(cloud.user.id, state.notes);
  switchToAnonymousView();
  handleRoute(false);
}

function applyLoggedInUser(user) {
  const previousAnon = loadAnonNotesFromDisk();
  persistAnonNotes(previousAnon);
  cloud.user = user;
  cloud.lastUser = user;
  saveLastUser(user);
  setVisibleNotes(loadAccountNotes(user.id));
  refreshNoteUi();
}

function collectMergeItems(userId) {
  const anon = loadAnonNotesFromDisk();
  const account = loadAccountNotes(userId);
  const items = [];
  DAYS.forEach(day => {
    const localText = typeof anon[day.id] === 'string' ? anon[day.id] : '';
    const accountText = typeof account[day.id] === 'string' ? account[day.id] : '';
    if (!localText.trim()) return;
    if (localText === accountText) return;
    items.push({
      dayId: day.id,
      localText,
      accountText,
      conflict: Boolean(accountText)
    });
  });
  return items;
}

function maybeOfferImport() {
  if (!cloud.user) return;
  const flag = readJsonStorage(mergeUserKey(cloud.user.id), { done: false });
  if (flag.done) return;
  const items = collectMergeItems(cloud.user.id);
  if (!items.length) {
    writeJsonStorage(mergeUserKey(cloud.user.id), { done: true });
    return;
  }
  openMergeDialog(items);
}

function openAccountDialog() {
  const dialog = document.getElementById('account-dialog');
  if (!dialog) return;
  renderAccountDialog();
  if (!dialog.open) dialog.showModal();
  const email = document.getElementById('account-email');
  requestAnimationFrame(() => { try { (isLoggedIn() ? document.getElementById('account-close') : email).focus(); } catch (_) {} });
}

function closeAccountDialog() {
  const dialog = document.getElementById('account-dialog');
  if (dialog && dialog.open) dialog.close();
}

function renderAccountDialog() {
  const body = document.getElementById('account-dialog-body');
  if (!body) return;
  if (!canUseCloudApi() || cloud.apiState === 'unavailable') {
    body.innerHTML = `<p>云同步在此环境不可用。你仍可以继续阅读，并把笔记保存在当前浏览器。</p>`;
    return;
  }
  if (isLoggedIn()) {
    body.innerHTML = `
      <p>当前账号：<strong>${esc(cloud.user.email)}</strong></p>
      <p>登录后，学习笔记会保存在服务器上，便于在其他设备继续查看。完成状态、自测答案和任务勾选仍只保存在本机。</p>
      <div class="dialog-actions">
        <button type="button" class="btn btn-ghost" id="account-logout">退出登录</button>
      </div>`;
    const logout = document.getElementById('account-logout');
    if (logout) logout.addEventListener('click', logoutAccount);
    return;
  }
  body.innerHTML = `
    <p>输入邮箱后，我们会发送一封一次性登录链接。登录后可以把学习笔记同步到账号；未登录时笔记仍只保存在本机。</p>
    <form id="account-login-form">
      <label for="account-email">邮箱</label>
      <input id="account-email" name="email" type="email" autocomplete="email" required>
      <div class="dialog-actions">
        <button type="submit" class="btn btn-primary">发送登录链接</button>
      </div>
    </form>
    <p class="dialog-status" id="account-login-status" aria-live="polite"></p>`;
  const form = document.getElementById('account-login-form');
  if (form) form.addEventListener('submit', submitMagicLink);
}

async function submitMagicLink(event) {
  event.preventDefault();
  const input = document.getElementById('account-email');
  const status = document.getElementById('account-login-status');
  const email = input ? input.value.trim() : '';
  if (status) status.textContent = '正在发送登录链接…';
  try {
    const { status: code, json } = await cloudFetch('/api/auth/magic-link', {
      method: 'POST',
      body: JSON.stringify({ email })
    });
    if (code === 202) {
      if (status) status.textContent = '如果该邮箱可以登录，你会收到一封含一次性链接的邮件。';
      return;
    }
    if (status) status.textContent = (json && json.error && json.error.message) || '发送失败，请稍后重试。';
  } catch (_) {
    cloud.apiState = 'unavailable';
    renderAccountDialog();
    updateAccountChrome();
  }
}

async function logoutAccount() {
  if (cloud.user) saveAccountNotes(cloud.user.id, state.notes);
  try {
    await cloudFetch('/api/auth/logout', { method: 'POST', body: '{}' });
  } catch (_) {}
  switchToAnonymousView();
  closeAccountDialog();
  handleRoute(false);
  showToast('已退出登录，当前显示本机未登录笔记');
}

function openMergeDialog(items) {
  const dialog = document.getElementById('merge-dialog');
  const body = document.getElementById('merge-dialog-body');
  if (!dialog || !body) return;
  body.innerHTML = `
    <p>检测到当前浏览器里有未登录时写下的笔记。导入前不会改动账号里已有的内容。</p>
    <div class="conflict-list">
      ${items.map(item => `
        <article class="conflict-item" data-merge-day="${item.dayId}">
          <h3>第 ${item.dayId} 天</h3>
          <div class="conflict-cols">
            <div><p class="card-label">本机未登录笔记</p><pre>${esc(item.localText)}</pre></div>
            <div><p class="card-label">账号中的笔记</p><pre>${esc(item.accountText || '（空）')}</pre></div>
          </div>
          ${item.conflict ? `
            <div class="dialog-actions">
              <button type="button" class="btn btn-ghost" data-merge-choice="cloud" data-day="${item.dayId}">使用云端</button>
              <button type="button" class="btn btn-primary" data-merge-choice="local" data-day="${item.dayId}">使用本机</button>
            </div>` : `
            <div class="dialog-actions">
              <button type="button" class="btn btn-primary" data-merge-choice="import" data-day="${item.dayId}">导入这一天</button>
            </div>`}
        </article>`).join('')}
    </div>
    <div class="dialog-actions">
      <button type="button" class="btn btn-ghost" id="merge-skip">暂不导入</button>
    </div>`;
  if (!dialog.open) dialog.showModal();
}

function finishMergeIfIdle() {
  if (!cloud.user) return;
  const left = document.querySelectorAll('#merge-dialog-body [data-merge-day]');
  if (left.length) return;
  writeJsonStorage(mergeUserKey(cloud.user.id), { done: true });
  const dialog = document.getElementById('merge-dialog');
  if (dialog && dialog.open) dialog.close();
}

async function applyMergeChoice(dayId, choice) {
  if (!cloud.user) return;
  const anon = loadAnonNotesFromDisk();
  const notes = loadAccountNotes(cloud.user.id);
  const localText = typeof anon[dayId] === 'string' ? anon[dayId] : '';
  if (choice === 'cloud') {
    // keep account text
  } else if (choice === 'local' || choice === 'import') {
    notes[dayId] = localText;
    saveAccountNotes(cloud.user.id, notes);
    setVisibleNotes(notes);
    const packed = dayMeta(cloud.user.id, dayId);
    packed.day.pending = true;
    packed.day.conflict = false;
    saveSyncMeta(cloud.user.id, packed.meta);
    await syncDay(dayId);
  }
  const article = document.querySelector(`#merge-dialog-body [data-merge-day="${dayId}"]`);
  if (article) article.remove();
  finishMergeIfIdle();
  refreshNoteUi();
}

function openConflictDialog(dayId) {
  if (!cloud.user) return;
  const dialog = document.getElementById('conflict-dialog');
  const body = document.getElementById('conflict-dialog-body');
  if (!dialog || !body) return;
  const notes = loadAccountNotes(cloud.user.id);
  const info = dayMeta(cloud.user.id, dayId).day;
  const localText = typeof notes[dayId] === 'string' ? notes[dayId] : '';
  body.innerHTML = `
    <p>第 ${dayId} 天的本机笔记和云端笔记不一样。请选择保留哪一份，系统不会自动覆盖。</p>
    <div class="conflict-cols">
      <div><p class="card-label">本机版本</p><pre>${esc(localText)}</pre></div>
      <div><p class="card-label">云端版本</p><pre>${esc(info.remoteText || '')}</pre></div>
    </div>
    <div class="dialog-actions">
      <button type="button" class="btn btn-ghost" data-conflict-choice="cloud" data-day="${dayId}">使用云端版本</button>
      <button type="button" class="btn btn-primary" data-conflict-choice="local" data-day="${dayId}">用本机版本覆盖云端</button>
      <button type="button" class="btn btn-ghost" data-conflict-choice="later" data-day="${dayId}">稍后处理</button>
    </div>`;
  if (!dialog.open) dialog.showModal();
}

async function resolveConflict(dayId, choice) {
  if (!cloud.user) return;
  const packed = dayMeta(cloud.user.id, dayId);
  const notes = loadAccountNotes(cloud.user.id);
  if (choice === 'later') {
    const dialog = document.getElementById('conflict-dialog');
    if (dialog && dialog.open) dialog.close();
    refreshNoteUi();
    return;
  }
  if (choice === 'cloud') {
    notes[dayId] = packed.day.remoteText || '';
    packed.day.revision = packed.day.remoteRevision || packed.day.revision || 0;
    packed.day.pending = false;
    packed.day.conflict = false;
    delete packed.day.remoteText;
    delete packed.day.remoteRevision;
    saveAccountNotes(cloud.user.id, notes);
    saveSyncMeta(cloud.user.id, packed.meta);
    setVisibleNotes(notes);
  } else if (choice === 'local') {
    const ok = window.confirm('确定用本机版本覆盖云端笔记吗？另一台设备上尚未同步的修改可能会被替换。');
    if (!ok) return;
    const base = packed.day.remoteRevision || 0;
    packed.day.conflict = false;
    packed.day.pending = true;
    packed.day.revision = base;
    saveSyncMeta(cloud.user.id, packed.meta);
    await syncDay(dayId, { forceBaseRevision: base });
  }
  const dialog = document.getElementById('conflict-dialog');
  if (dialog && dialog.open) dialog.close();
  refreshNoteUi();
  handleRoute(false);
}

async function clearCloudNotes() {
  if (!cloud.user) return;
  const listed = await cloudFetch('/api/notes');
  if (listed.status !== 200 || !listed.json || !Array.isArray(listed.json.notes)) {
    throw new Error('cloud_clear_failed');
  }
  for (const note of listed.json.notes) {
    const { status, json } = await cloudFetch(`/api/notes/${note.dayId}`, {
      method: 'PUT',
      body: JSON.stringify({ text: '', baseRevision: note.revision })
    });
    if (status === 409 && json && json.current && json.current.text === '') continue;
    if (status !== 200) throw new Error('cloud_clear_failed');
  }
}

function resetAccountLocalCache() {
  if (!cloud.user) return;
  saveAccountNotes(cloud.user.id, {});
  saveSyncMeta(cloud.user.id, blankSyncMeta());
  setVisibleNotes({});
}

async function bootstrapCloudSync() {
  cloud.lastUser = loadLastUser();
  updateAccountChrome();
  updateSideFootNote();
  if (!canUseCloudApi()) {
    cloud.apiState = 'unavailable';
    if (cloud.lastUser) switchToAnonymousView();
    updateAccountChrome();
    return;
  }
  try {
    const health = await cloudFetch('/api/health');
    if (health.status !== 200 || !health.json || health.json.ok !== true) {
      cloud.apiState = 'unavailable';
      if (!cloud.user && cloud.lastUser) {
        setVisibleNotes(loadAnonNotesFromDisk());
      }
      updateAccountChrome();
      updateSideFootNote();
      if (currentRoute.name === 'day') setNoteStatus(currentNoteStatusMessage());
      return;
    }
    cloud.apiState = 'ready';
    const me = await cloudFetch('/api/auth/me');
    const user = me.json && me.json.user;
    if (user && user.id) {
      applyLoggedInUser(user);
      handleRoute(false);
      await pullRemoteNotes();
      maybeOfferImport();
    } else {
      if (cloud.lastUser) saveAccountNotes(cloud.lastUser.id, loadAccountNotes(cloud.lastUser.id));
      switchToAnonymousView();
      handleRoute(false);
    }
  } catch (_) {
    cloud.apiState = 'unavailable';
    if (cloud.lastUser && !cloud.user) setVisibleNotes(loadAnonNotesFromDisk());
    updateAccountChrome();
    updateSideFootNote();
    if (currentRoute.name === 'day') setNoteStatus(currentNoteStatusMessage());
  }
}

function bindCloudUi() {
  const accountBtn = document.getElementById('account-btn');
  const accountDialog = document.getElementById('account-dialog');
  const accountClose = document.getElementById('account-close');
  const mergeClose = document.getElementById('merge-close');
  const conflictClose = document.getElementById('conflict-close');
  if (accountBtn) accountBtn.addEventListener('click', openAccountDialog);
  if (accountClose) accountClose.addEventListener('click', closeAccountDialog);
  if (mergeClose) mergeClose.addEventListener('click', () => {
    const dialog = document.getElementById('merge-dialog');
    if (dialog && dialog.open) dialog.close();
  });
  if (conflictClose) conflictClose.addEventListener('click', () => {
    const dialog = document.getElementById('conflict-dialog');
    if (dialog && dialog.open) dialog.close();
  });
  if (accountDialog) {
    accountDialog.addEventListener('click', event => {
      if (event.target === accountDialog) closeAccountDialog();
    });
  }
  const mergeDialog = document.getElementById('merge-dialog');
  if (mergeDialog) {
    mergeDialog.addEventListener('click', event => {
      if (event.target.id === 'merge-skip' || event.target.closest('#merge-skip')) {
        if (cloud.user) writeJsonStorage(mergeUserKey(cloud.user.id), { done: true });
        mergeDialog.close();
        return;
      }
      const btn = event.target.closest('[data-merge-choice]');
      if (btn) applyMergeChoice(Number(btn.getAttribute('data-day')), btn.getAttribute('data-merge-choice'));
    });
  }
  const conflictDialog = document.getElementById('conflict-dialog');
  if (conflictDialog) {
    conflictDialog.addEventListener('click', event => {
      const btn = event.target.closest('[data-conflict-choice]');
      if (btn) resolveConflict(Number(btn.getAttribute('data-day')), btn.getAttribute('data-conflict-choice'));
    });
  }
  document.addEventListener('click', event => {
    const open = event.target.closest('[data-open-conflict]');
    if (open) openConflictDialog(Number(open.getAttribute('data-open-conflict')));
  });
  window.addEventListener('online', () => { retryPendingSync(); });
  window.addEventListener('focus', () => { retryPendingSync(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') retryPendingSync();
  });
}

function startCloudSync() {
  if (cloud.started) return;
  cloud.started = true;
  bindCloudUi();
  bootstrapCloudSync();
}
