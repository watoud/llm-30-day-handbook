/* Simple single-workspace cloud state sync (no accounts, no email). */
const SYNC_META_KEY = 'llm30.cloud.v1';
const SYNC_POLL_MS = 3000;
const SYNC_SAVE_DELAY_MS = 600;
const SYNC_FETCH_TIMEOUT_MS = 10000;

const cloud = {
  apiState: 'unknown',
  user: null,
  meta: null,
  conflict: null,
  saveTimer: 0,
  saving: false,
  saveAgain: false,
  pulling: false,
  connecting: false,
  lastError: '',
  lastBootstrapAt: 0,
  retryDelay: 1000,
  started: false
};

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

function loadSyncMeta() {
  const parsed = readJsonStorage(SYNC_META_KEY, {});
  return {
    revision: Number.isSafeInteger(parsed.revision) && parsed.revision >= 0 ? parsed.revision : 0,
    pending: parsed.pending === true,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null
  };
}

function saveSyncMeta() {
  if (!cloud.meta) return;
  writeJsonStorage(SYNC_META_KEY, {
    revision: cloud.meta.revision || 0,
    pending: Boolean(cloud.meta.pending),
    updatedAt: cloud.meta.updatedAt || null
  });
}

function canUseCloudApi() {
  return window.location.protocol === 'http:' || window.location.protocol === 'https:';
}

function isLoggedIn() {
  return Boolean(cloud.user);
}

function emptySyncState() {
  return { completed: {}, notes: {}, answers: {}, checks: {} };
}

function normalizeState(raw) {
  const out = emptySyncState();
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  ['completed', 'notes', 'answers', 'checks'].forEach(field => {
    if (src[field] && typeof src[field] === 'object' && !Array.isArray(src[field])) out[field] = src[field];
  });
  return out;
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value).sort().forEach(key => { out[key] = stableValue(value[key]); });
    return out;
  }
  return value;
}

function stateSignature(value) {
  return JSON.stringify(stableValue(normalizeState(value)));
}

function stateSummary(value) {
  const s = normalizeState(value);
  const notes = Object.values(s.notes).filter(v => typeof v === 'string' && v.trim()).length;
  const completed = Object.values(s.completed).filter(v => v === true).length;
  const answers = Object.values(s.answers).filter(v => Number.isInteger(v)).length;
  let checks = 0;
  Object.values(s.checks).forEach(day => {
    if (day && typeof day === 'object') checks += Object.values(day).filter(v => v === true).length;
  });
  return `完成 ${completed} 天 · ${notes} 天有笔记 · ${answers} 条自测作答 · ${checks} 项任务`;
}

function hasActiveEditor() {
  const el = document.activeElement;
  if (!el) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
  return el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit)$/i.test(el.type || '');
}

async function cloudFetch(path, options = {}) {
  if (!canUseCloudApi()) {
    const err = new Error('unavailable');
    err.code = 'unavailable';
    throw err;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SYNC_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        Accept: 'application/json',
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
    return { status: res.status, json };
  } catch (err) {
    if (err && err.code) throw err;
    const wrapped = new Error('network');
    wrapped.code = err && err.name === 'AbortError' ? 'timeout' : 'network';
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
}

function currentNoteStatusMessage() {
  if (!storageOK) {
    if (isLoggedIn() && cloud.apiState === 'ready') return '本地存储不可用；已连接云端，修改仍会尝试直接保存到服务器';
    return '本地存储不可用，关闭页面后会丢失；云同步当前不可用';
  }
  if (!isLoggedIn()) return '仅保存在本机；输入同步码后可直接保存到云端';
  if (cloud.apiState !== 'ready') return '已保存在本机；云端暂不可用，稍后重试';
  if (cloud.conflict) return '本机与云端记录不一致；请处理同步冲突';
  if (cloud.saving || (cloud.meta && cloud.meta.pending)) {
    return cloud.lastError ? '已保存在本机；云端保存失败，稍后重试' : '正在保存到云端…';
  }
  return '已保存到云端';
}

function updateAccountChrome() {
  const btn = document.getElementById('account-btn');
  const status = document.getElementById('account-status');
  if (btn) btn.textContent = isLoggedIn() ? '云同步 / 已连接' : '云同步 / 同步码';
  if (!status) return;
  if (!canUseCloudApi() || cloud.apiState === 'unavailable') {
    status.textContent = '云同步在此环境不可用';
    return;
  }
  if (!isLoggedIn()) {
    status.textContent = '未连接云端 · 仅保存在本机';
    return;
  }
  if (cloud.conflict) status.textContent = '已连接云端 · 有待处理的同步冲突';
  else if (cloud.saving || (cloud.meta && cloud.meta.pending)) status.textContent = '已连接云端 · 正在保存';
  else status.textContent = '已连接云端 · 自动保存';
}

function updateSideFootNote() {
  const note = document.querySelector('.side-foot-note');
  if (!note) return;
  note.textContent = isLoggedIn()
    ? '已连接云端：笔记、完成状态、任务勾选和自测答案会在修改后自动保存；其他设备输入同一同步码即可读取。'
    : '未连接云端时，学习记录只保存在当前浏览器。输入同步码后可把整份学习记录直接保存到云端；不联网也能继续学习。';
}

function refreshCloudUi() {
  updateAccountChrome();
  updateSideFootNote();
  if (currentRoute.name === 'day') {
    setNoteStatus(currentNoteStatusMessage());
    renderConflictActions();
  }
}

function renderConflictActions() {
  const holder = document.getElementById('note-conflict-actions');
  if (!holder) return;
  if (!cloud.conflict || currentRoute.name !== 'day') {
    holder.hidden = true;
    holder.innerHTML = '';
    return;
  }
  holder.hidden = false;
  holder.innerHTML = '<button type="button" class="text-btn" id="open-sync-conflict">查看并处理同步冲突</button>';
}

function openConflictDialog() {
  if (!cloud.conflict) return;
  const dialog = document.getElementById('conflict-dialog');
  const body = document.getElementById('conflict-dialog-body');
  if (!dialog || !body) return;
  body.innerHTML = `
    <p>本机和云端的记录不一样。请选择保留哪一份；系统不会自动覆盖。</p>
    <div class="conflict-cols">
      <div><p class="card-label">本机版本</p><p>${esc(stateSummary(state))}</p></div>
      <div><p class="card-label">云端版本</p><p>${esc(stateSummary(cloud.conflict.state))}</p></div>
    </div>
    <div class="dialog-actions">
      <button type="button" class="btn btn-ghost" data-sync-conflict="cloud">使用云端版本</button>
      <button type="button" class="btn btn-primary" data-sync-conflict="local">用本机版本覆盖云端</button>
      <button type="button" class="btn btn-ghost" data-sync-conflict="later">稍后处理</button>
    </div>`;
  if (!dialog.open) dialog.showModal();
}

function applyRemoteState(remote, revision, updatedAt) {
  cloud.applyingRemote = true;
  try {
    state = normalizeState(remote);
    if (storageOK) {
      try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
      catch (_) { storageOK = false; updateStorageWarning(); }
    }
    cloud.meta = { revision: Number.isSafeInteger(revision) ? revision : 0, pending: false, updatedAt: updatedAt || null };
    saveSyncMeta();
    cloud.conflict = null;
    cloud.lastError = '';
  } finally {
    cloud.applyingRemote = false;
  }
  handleRoute(false);
  refreshCloudUi();
}

function acceptSameState(revision, updatedAt) {
  cloud.meta.revision = Number.isSafeInteger(revision) ? revision : cloud.meta.revision;
  cloud.meta.pending = false;
  cloud.meta.updatedAt = updatedAt || cloud.meta.updatedAt;
  cloud.conflict = null;
  cloud.lastError = '';
  saveSyncMeta();
  refreshCloudUi();
}

function scheduleCloudSave(delay = SYNC_SAVE_DELAY_MS) {
  if (!isLoggedIn() || cloud.apiState !== 'ready' || cloud.conflict) return;
  clearTimeout(cloud.saveTimer);
  cloud.saveTimer = setTimeout(() => {
    cloud.saveTimer = 0;
    flushCloudSave();
  }, delay);
}

async function flushCloudSave() {
  if (!isLoggedIn() || cloud.apiState !== 'ready' || cloud.conflict) return;
  if (!cloud.meta || !cloud.meta.pending) return;
  if (cloud.saving) { cloud.saveAgain = true; return; }
  cloud.saving = true;
  cloud.saveAgain = false;
  const user = cloud.user;
  const sentStamp = stateSignature(state);
  const baseRevision = cloud.meta.revision || 0;
  refreshCloudUi();
  try {
    const { status, json } = await cloudFetch('/api/state', {
      method: 'PUT',
      body: JSON.stringify({ state: normalizeState(state), baseRevision })
    });
    if (!isLoggedIn() || cloud.user !== user) return;
    if (status === 401) {
      handleCloudSessionLost();
      return;
    }
    if (status === 409 && json) {
      if (json.state && stateSignature(json.state) === stateSignature(state)) {
        acceptSameState(json.revision, json.updatedAt);
      } else {
        cloud.conflict = {
          state: normalizeState(json.state),
          revision: Number.isSafeInteger(json.revision) ? json.revision : 0,
          updatedAt: json.updatedAt || null
        };
        cloud.meta.pending = true;
        saveSyncMeta();
        openConflictDialog();
      }
      return;
    }
    if (status !== 200 || !json || !Number.isSafeInteger(json.revision)) {
      cloud.lastError = 'save_failed';
      scheduleCloudSave(Math.min(cloud.retryDelay * 2, 15000));
      cloud.retryDelay = Math.min(cloud.retryDelay * 2, 15000);
      return;
    }
    cloud.retryDelay = 1000;
    cloud.lastError = '';
    cloud.meta.revision = json.revision;
    cloud.meta.updatedAt = json.updatedAt || cloud.meta.updatedAt;
    cloud.meta.pending = stateSignature(state) !== sentStamp;
    saveSyncMeta();
    refreshCloudUi();
    if (cloud.meta.pending) scheduleCloudSave(0);
  } catch (_) {
    if (isLoggedIn() && cloud.user === user) {
      cloud.lastError = 'network';
      scheduleCloudSave(Math.min(cloud.retryDelay * 2, 15000));
      cloud.retryDelay = Math.min(cloud.retryDelay * 2, 15000);
    }
  } finally {
    cloud.saving = false;
    refreshCloudUi();
    if (cloud.saveAgain) {
      cloud.saveAgain = false;
      if (cloud.meta && cloud.meta.pending && !cloud.conflict) scheduleCloudSave(0);
    }
  }
}

function cloudStateChanged() {
  if (cloud.applyingRemote) return;
  if (!cloud.meta) cloud.meta = loadSyncMeta();
  cloud.meta.pending = true;
  saveSyncMeta();
  if (cloud.conflict) { refreshCloudUi(); return; }
  scheduleCloudSave();
  refreshCloudUi();
}

function resetCloudConflict() {
  if (cloud.conflict) {
    cloud.meta.revision = cloud.conflict.revision;
    cloud.conflict = null;
    cloud.meta.pending = true;
    saveSyncMeta();
  }
  const dialog = document.getElementById('conflict-dialog');
  if (dialog && dialog.open) dialog.close();
}

function resolveSyncConflict(choice) {
  if (!cloud.conflict) return;
  const dialog = document.getElementById('conflict-dialog');
  const conflict = cloud.conflict;
  if (choice === 'later') {
    if (dialog && dialog.open) dialog.close();
    refreshCloudUi();
    return;
  }
  if (choice === 'cloud') {
    if (dialog && dialog.open) dialog.close();
    applyRemoteState(conflict.state, conflict.revision, conflict.updatedAt);
    showToast('已使用云端版本');
    return;
  }
  if (choice === 'local') {
    const ok = window.confirm('确定用本机版本覆盖云端版本吗？这会替换云端当前的整份学习记录。');
    if (!ok) return;
    if (dialog && dialog.open) dialog.close();
    cloud.meta.revision = conflict.revision;
    cloud.conflict = null;
    cloud.meta.pending = true;
    saveSyncMeta();
    refreshCloudUi();
    flushCloudSave();
  }
}

async function reconcileRemoteState(payload, { initial = false } = {}) {
  const remote = payload.state;
  const revision = Number.isSafeInteger(payload.revision) ? payload.revision : 0;
  const remoteStamp = remote ? stateSignature(remote) : null;
  const localStamp = stateSignature(state);
  const blankStamp = stateSignature(emptySyncState());

  if (remoteStamp !== null && remoteStamp === localStamp) {
    acceptSameState(revision, payload.updatedAt);
    return;
  }
  if (remoteStamp === null) {
    if (localStamp === blankStamp && !cloud.meta.pending) {
      acceptSameState(0, payload.updatedAt);
      return;
    }
    cloud.meta.revision = 0;
    cloud.meta.pending = true;
    saveSyncMeta();
    await flushCloudSave();
    return;
  }
  if (localStamp === blankStamp && !cloud.meta.pending) {
    applyRemoteState(remote, revision, payload.updatedAt);
    return;
  }
  if (!cloud.meta.pending && cloud.meta.revision > 0 && revision > cloud.meta.revision) {
    applyRemoteState(remote, revision, payload.updatedAt);
    return;
  }
  if (cloud.meta.pending && cloud.meta.revision === revision) {
    scheduleCloudSave(0);
    return;
  }
  cloud.conflict = { state: normalizeState(remote), revision, updatedAt: payload.updatedAt || null };
  cloud.meta.pending = true;
  saveSyncMeta();
  refreshCloudUi();
  if (initial) openConflictDialog();
}

async function pullCloudState({ initial = false, background = false } = {}) {
  if (!isLoggedIn() || cloud.apiState !== 'ready' || cloud.pulling || cloud.saving) return;
  if (background && (cloud.conflict || cloud.meta.pending)) return;
  cloud.pulling = true;
  try {
    const { status, json } = await cloudFetch('/api/state');
    if (status === 401) {
      handleCloudSessionLost();
      return;
    }
    if (status !== 200 || !json || !Number.isSafeInteger(json.revision)) {
      cloud.lastError = 'pull_failed';
      return;
    }
    const changed = json.state ? stateSignature(json.state) !== stateSignature(state) : false;
    await reconcileRemoteState(json, { initial });
    if (!initial && background && changed && !cloud.conflict) showToast('已载入云端最新记录');
  } catch (_) {
    cloud.lastError = 'network';
  } finally {
    cloud.pulling = false;
    refreshCloudUi();
  }
}

function handleCloudSessionLost() {
  cloud.user = null;
  clearTimeout(cloud.saveTimer);
  cloud.saveTimer = 0;
  if (cloud.conflict) openConflictDialog();
  refreshCloudUi();
  showToast('云端连接已失效，请重新输入同步码');
}

async function submitSyncCode(event) {
  event.preventDefault();
  if (cloud.connecting) return;
  const input = document.getElementById('sync-code-input');
  const status = document.getElementById('sync-code-status');
  const code = input ? input.value.trim() : '';
  if (!code) {
    if (status) status.textContent = '请输入同步码。';
    return;
  }
  cloud.connecting = true;
  if (status) status.textContent = '正在连接云端…';
  try {
    const { status: httpStatus, json } = await cloudFetch('/api/auth/sync-code', {
      method: 'POST',
      body: JSON.stringify({ code })
    });
    if (httpStatus === 401) {
      if (status) status.textContent = '同步码不正确，请检查后重试。';
      return;
    }
    if (httpStatus === 429) {
      if (status) status.textContent = '尝试次数过多，请稍后再试。';
      return;
    }
    if (httpStatus === 503) {
      if (status) status.textContent = '服务器尚未配置同步码。';
      return;
    }
    if (httpStatus !== 200) {
      if (status) status.textContent = (json && json.error && json.error.message) || '连接失败，请稍后重试。';
      return;
    }
    const me = await cloudFetch('/api/auth/me');
    if (me.status !== 200 || !me.json || !me.json.user) {
      if (status) status.textContent = '连接状态异常，请重试。';
      return;
    }
    cloud.user = me.json.user;
    cloud.lastError = '';
    closeAccountDialog();
    await pullCloudState({ initial: true });
    if (cloud.meta && cloud.meta.pending && !cloud.conflict) scheduleCloudSave(0);
    showToast('已连接云端，修改会自动保存');
  } catch (_) {
    if (status) status.textContent = '无法连接云端服务，请稍后重试。';
  } finally {
    cloud.connecting = false;
  }
}

async function disconnectCloud() {
  try {
    const { status } = await cloudFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    if (status !== 204 && status !== 200 && status !== 401) {
      showToast('断开云端连接失败，请稍后重试');
      return;
    }
  } catch (_) {
    showToast('无法连接云端服务，仍保持连接');
    return;
  }
  cloud.user = null;
  clearTimeout(cloud.saveTimer);
  cloud.saveTimer = 0;
  closeAccountDialog();
  refreshCloudUi();
  showToast('已断开云端连接，修改仍保存在本机');
}

function openAccountDialog() {
  const dialog = document.getElementById('account-dialog');
  if (!dialog) return;
  renderAccountDialog();
  if (!dialog.open) dialog.showModal();
  requestAnimationFrame(() => {
    try {
      const codeInput = document.getElementById('sync-code-input');
      if (codeInput) codeInput.focus();
    } catch (_) {}
  });
}

function closeAccountDialog() {
  const dialog = document.getElementById('account-dialog');
  if (dialog && dialog.open) dialog.close();
}

function renderAccountDialog() {
  const body = document.getElementById('account-dialog-body');
  if (!body) return;
  if (cloud.apiState === 'unknown') {
    body.innerHTML = '<p>正在检查云同步状态…</p>';
    return;
  }
  if (!canUseCloudApi() || cloud.apiState === 'unavailable') {
    body.innerHTML = '<p>云同步在此环境不可用。你仍可以继续学习，记录会保存在当前浏览器。</p>';
    return;
  }
  if (isLoggedIn()) {
    const updated = cloud.meta && cloud.meta.updatedAt ? new Date(cloud.meta.updatedAt).toLocaleString('zh-CN') : '尚未同步';
    body.innerHTML = `
      <p>已连接云端。页面上的修改会自动保存到服务器；其他设备打开页面并输入同一个同步码，就能看到同一份学习记录。</p>
      <p class="account-status">${esc(stateSummary(state))}</p>
      <p class="account-status">最近同步：${esc(updated)}</p>
      ${cloud.conflict ? '<div class="dialog-actions"><button type="button" class="btn btn-ghost" id="sync-account-conflict">查看并处理同步冲突</button></div>' : ''}
      <div class="dialog-actions">
        <button type="button" class="btn btn-primary" id="sync-now">立即同步</button>
        <button type="button" class="btn btn-ghost" id="sync-disconnect">断开云端连接</button>
      </div>`;
    const conflict = document.getElementById('sync-account-conflict');
    if (conflict) conflict.addEventListener('click', () => { closeAccountDialog(); openConflictDialog(); });
    const now = document.getElementById('sync-now');
    if (now) now.addEventListener('click', async () => {
      if (cloud.meta && cloud.meta.pending) await flushCloudSave();
      else await pullCloudState();
      renderAccountDialog();
    });
    const disconnect = document.getElementById('sync-disconnect');
    if (disconnect) disconnect.addEventListener('click', disconnectCloud);
    return;
  }
  body.innerHTML = `
    <p>输入同步码后，学习笔记、完成天数、任务勾选和自测答案会直接保存到服务器；其他设备输入同一个同步码即可看到最新记录。</p>
    <p>没有同步码时，所有记录仍只保存在当前浏览器。</p>
    <form id="sync-code-form">
      <label for="sync-code-input">同步码</label>
      <input id="sync-code-input" name="code" type="password" autocomplete="off" spellcheck="false" required>
      <div class="dialog-actions">
        <button type="submit" class="btn btn-primary">连接云端</button>
      </div>
    </form>
    <p class="dialog-status" id="sync-code-status" aria-live="polite"></p>`;
  const form = document.getElementById('sync-code-form');
  if (form) form.addEventListener('submit', submitSyncCode);
}

async function bootstrapCloudSync() {
  cloud.lastBootstrapAt = Date.now();
  updateAccountChrome();
  updateSideFootNote();
  if (!canUseCloudApi()) {
    cloud.apiState = 'unavailable';
    refreshCloudUi();
    return;
  }
  try {
    const health = await cloudFetch('/api/health');
    if (health.status !== 200 || !health.json || health.json.ok !== true || health.json.syncConfigured !== true) {
      cloud.apiState = 'unavailable';
      if (cloud.user) cloud.user = null;
      refreshCloudUi();
      return;
    }
    cloud.apiState = 'ready';
    const me = await cloudFetch('/api/auth/me');
    if (me.status === 200 && me.json && me.json.user) {
      cloud.user = me.json.user;
      await pullCloudState({ initial: true });
      if (cloud.meta && cloud.meta.pending && !cloud.conflict) scheduleCloudSave(0);
    } else {
      cloud.user = null;
    }
    const dialog = document.getElementById('account-dialog');
    if (dialog && dialog.open && !document.getElementById('sync-code-input')) renderAccountDialog();
    refreshCloudUi();
  } catch (_) {
    cloud.apiState = 'unavailable';
    cloud.user = null;
    refreshCloudUi();
  }
}

function wakeCloudSync() {
  if (!canUseCloudApi()) return;
  if (cloud.apiState !== 'ready') {
    if (Date.now() - cloud.lastBootstrapAt < 10000) return;
    bootstrapCloudSync();
    return;
  }
  if (!isLoggedIn()) return;
  if (cloud.meta && cloud.meta.pending && !cloud.conflict) scheduleCloudSave(0);
  else pullCloudState({ background: true });
}

function bindCloudUi() {
  const accountBtn = document.getElementById('account-btn');
  const accountDialog = document.getElementById('account-dialog');
  const accountClose = document.getElementById('account-close');
  const conflictDialog = document.getElementById('conflict-dialog');
  const conflictClose = document.getElementById('conflict-close');
  if (accountBtn) accountBtn.addEventListener('click', openAccountDialog);
  if (accountClose) accountClose.addEventListener('click', closeAccountDialog);
  if (accountDialog) accountDialog.addEventListener('click', event => {
    if (event.target === accountDialog) closeAccountDialog();
  });
  if (conflictClose) conflictClose.addEventListener('click', () => {
    if (conflictDialog && conflictDialog.open) conflictDialog.close();
  });
  if (conflictDialog) conflictDialog.addEventListener('click', event => {
    if (event.target === conflictDialog) { conflictDialog.close(); return; }
    const btn = event.target.closest('[data-sync-conflict]');
    if (btn) resolveSyncConflict(btn.getAttribute('data-sync-conflict'));
  });
  document.addEventListener('click', event => {
    if (event.target.closest('#open-sync-conflict')) openConflictDialog();
  });
  window.addEventListener('online', () => { cloud.lastBootstrapAt = 0; wakeCloudSync(); });
  window.addEventListener('focus', wakeCloudSync);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') wakeCloudSync();
  });
}

function startCloudSync() {
  if (cloud.started) return;
  cloud.started = true;
  cloud.meta = loadSyncMeta();
  bindCloudUi();
  refreshCloudUi();
  bootstrapCloudSync();
  window.setInterval(() => {
    if (document.visibilityState !== 'visible' || !isLoggedIn() || cloud.apiState !== 'ready') return;
    if (cloud.meta.pending || cloud.saving || cloud.conflict) return;
    pullCloudState({ background: true });
  }, SYNC_POLL_MS);
}
