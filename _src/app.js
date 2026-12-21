'use strict';

/* ============================================================
   Build the course collection (injected by build.mjs from content/day-*.md)
   ============================================================ */
const DAYS = COURSE_DAYS;
const TOTAL_DAYS = DAYS.length;
const DAY_BY_ID = new Map(DAYS.map(d => [d.id, d]));
const PHASE_BY_ID = Object.fromEntries(PHASES.map(p => [p.id, p]));
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const TOTAL_MINUTES = DAYS.reduce((sum, d) => sum + d.minutes, 0);
const TOTAL_QUIZ = DAYS.reduce((sum, d) => sum + d.quiz.length, 0);
const STORAGE_KEY = 'llm30.fieldguide.v1';

/* Shuffle each quiz's options deterministically so the correct answer is not
   always in the same position across the course days (and stays stable on reload). */
function shuffleQuizOptions() {
  const rng = seed => () => {
    let t = (seed += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  DAYS.forEach(day => day.quiz.forEach((q, qi) => {
    const random = rng(day.id * 7919 + qi * 104729 + 20261217);
    const order = q.options.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    q.options = order.map(i => q.options[i]);
    q.answer = order.indexOf(q.answer);
  }));
}
shuffleQuizOptions();

/* ============================================================
   Utilities and persistent state
   ============================================================ */
const esc = value => String(value).replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));
const pad2 = n => String(n).padStart(2, '0');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* If a day is added to an existing phase, keep the "DAYS 01–07" label in sync. */
for (const ph of PHASES) {
  const ids = DAYS.filter(d => d.phase === ph.id).map(d => d.id);
  if (ids.length) ph.week = ph.week.replace(/DAYS\s+\d+\s*[–-]\s*\d+/, `DAYS ${pad2(ids[0])}–${pad2(ids[ids.length - 1])}`);
}

let storageOK = true;
function blankState() {
  return { completed: {}, notes: {}, answers: {}, checks: {} };
}
function loadState() {
  const initial = blankState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return initial;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return initial;
    for (const k of ['completed', 'notes', 'answers', 'checks']) {
      if (parsed[k] && typeof parsed[k] === 'object' && !Array.isArray(parsed[k])) initial[k] = parsed[k];
    }
  } catch (err) {
    storageOK = false;
  }
  return initial;
}
let state = loadState();

function saveState() {
  if (!storageOK) return false;
  try {
    if (typeof isLoggedIn === 'function' && isLoggedIn() && cloud.user) {
      saveAccountNotes(cloud.user.id, state.notes);
      const disk = readJsonStorage(STORAGE_KEY, blankState());
      disk.completed = state.completed;
      disk.answers = state.answers;
      disk.checks = state.checks;
      if (!disk.notes || typeof disk.notes !== 'object' || Array.isArray(disk.notes)) disk.notes = {};
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(disk));
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
    return true;
  } catch (err) {
    storageOK = false;
    updateStorageWarning();
    return false;
  }
}
function isDone(id) { return state.completed[id] === true; }
function doneCount() { return DAYS.reduce((n, d) => n + (isDone(d.id) ? 1 : 0), 0); }
function notesCount() { return DAYS.reduce((n, d) => n + (typeof state.notes[d.id] === 'string' && state.notes[d.id].trim() ? 1 : 0), 0); }
function quizCorrect(dayId, qi) {
  const day = DAY_BY_ID.get(dayId);
  if (!day || !day.quiz[qi]) return false;
  return state.answers[`${dayId}:${qi}`] === day.quiz[qi].answer;
}
function quizCorrectCount(day) {
  let n = 0;
  day.quiz.forEach((_, qi) => { if (quizCorrect(day.id, qi)) n++; });
  return n;
}
function totalQuizCorrect() { return DAYS.reduce((n, d) => n + quizCorrectCount(d), 0); }

function stripTags(html) {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  return (holder.textContent || holder.innerText || '').replace(/\s+/g, ' ').trim();
}

/* DOM references (the script is placed at the end of body) */
const els = {
  sidebar: document.getElementById('sidebar'),
  sidebarContent: document.getElementById('sidebar-content'),
  sidebarClose: document.getElementById('sidebar-close'),
  scrim: document.getElementById('scrim'),
  menuToggle: document.getElementById('menu-toggle'),
  crumb: document.getElementById('crumb'),
  view: document.getElementById('view'),
  searchOpen: document.getElementById('search-open'),
  printBtn: document.getElementById('print-btn'),
  printLabel: document.getElementById('print-label'),
  storageWarning: document.getElementById('storage-warning'),
  exportBtn: document.getElementById('export-btn'),
  resetBtn: document.getElementById('reset-btn'),
  searchDialog: document.getElementById('search-dialog'),
  searchClose: document.getElementById('search-close'),
  searchInput: document.getElementById('search-input'),
  searchHint: document.getElementById('search-hint'),
  searchResults: document.getElementById('search-results'),
  searchSuggest: document.getElementById('search-suggest'),
  toast: document.getElementById('toast'),
  skipLink: document.getElementById('skip-link')
};

let currentRoute = { name: 'home' };
let noteTimer = 0;
let toastTimer = 0;
let searchIndex = [];
let searchReturnFocus = null;
let sidebarReturnFocus = null;
let printOpened = [];

/* ============================================================
   Chrome: sidebar, crumb, title, print & toast
   ============================================================ */
function updateStorageWarning() {
  if (!els.storageWarning) return;
  els.storageWarning.hidden = storageOK;
  if (!storageOK) {
    const syncHint = (typeof isLoggedIn === 'function' && isLoggedIn() && cloud.apiState === 'ready')
      ? '已登录时，云同步仍会尝试把笔记保存到账号。'
      : '云同步当前不可用。';
    els.storageWarning.textContent = `此浏览器禁用了本地存储；进度与笔记在关闭页面后会丢失。${syncHint}`;
  }
}
function showToast(message) {
  clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.add('show');
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2300);
}
function isMobileLayout() { return window.matchMedia('(max-width: 1020px)').matches; }
function syncSidebarForViewport() {
  const mobile = isMobileLayout();
  if (!mobile && document.body.classList.contains('nav-open')) {
    document.body.classList.remove('nav-open');
    els.menuToggle.setAttribute('aria-expanded', 'false');
  }
  els.sidebar.inert = mobile && !document.body.classList.contains('nav-open');
}
function setSidebar(open, restoreFocus = false) {
  const wasOpen = document.body.classList.contains('nav-open');
  document.body.classList.toggle('nav-open', open);
  els.menuToggle.setAttribute('aria-expanded', String(open));
  els.sidebar.inert = isMobileLayout() && !open;
  if (open) {
    sidebarReturnFocus = document.activeElement;
    requestAnimationFrame(() => { try { els.sidebarClose.focus(); } catch (_) {} });
  } else {
    if (restoreFocus && sidebarReturnFocus && typeof sidebarReturnFocus.focus === 'function') {
      try { sidebarReturnFocus.focus(); } catch (_) {}
    }
    sidebarReturnFocus = null;
  }
  if (wasOpen && !open) { /* focus restoration happens above */ }
}

function renderSidebar(scrollActive = false) {
  const done = doneCount();
  const percent = Math.round(done / DAYS.length * 100);
  const note = done === DAYS.length
    ? `${TOTAL_DAYS} 天全部完成。可以开始第二轮复盘。`
    : done === 0
      ? '任选一天开始；完成状态仍保存在当前浏览器。'
      : `已完成 ${percent}%。保持节奏，不必按日历补课。`;
  const progress = `
    <div class="side-progress">
      <div class="side-progress-top"><span>${TOTAL_DAYS} 天进度 / PROGRESS</span><span class="side-progress-num">${done}/${DAYS.length} · ${percent}%</span></div>
      <div class="progress-track" role="progressbar" aria-label="${TOTAL_DAYS} 天学习进度" aria-valuemin="0" aria-valuemax="${DAYS.length}" aria-valuenow="${done}"><span style="width:${percent}%"></span></div>
      <p class="side-progress-note">${note}</p>
    </div>`;
  const nav = PHASES.map(ph => {
    const pds = DAYS.filter(d => d.phase === ph.id);
    return `<div class="side-phase">
      <div class="side-phase-head"><span class="side-phase-num">${ph.num}</span><span class="side-phase-name">${esc(ph.short)}</span><span class="side-phase-days">${pad2(pds[0].id)}–${pad2(pds[pds.length - 1].id)}</span></div>
      ${pds.map(d => {
        const active = currentRoute.name === 'day' && currentRoute.dayId === d.id;
        return `<a class="side-day${isDone(d.id) ? ' is-done' : ''}${active ? ' is-active' : ''}" href="#day/${d.id}"${active ? ' aria-current="page"' : ''} title="${esc(d.title)}">
          <span class="side-day-num">${pad2(d.id)}</span><span class="side-day-title">${esc(d.title)}</span><span class="side-check" aria-hidden="true">✓</span>
        </a>`;
      }).join('')}
    </div>`;
  }).join('');
  els.sidebarContent.innerHTML = progress + nav;

  if (scrollActive && currentRoute.name === 'day') {
    const active = els.sidebarContent.querySelector('.is-active');
    if (active) {
      const cRect = els.sidebarContent.getBoundingClientRect();
      const aRect = active.getBoundingClientRect();
      const target = els.sidebarContent.scrollTop + (aRect.top - cRect.top) - (els.sidebarContent.clientHeight - aRect.height) / 2;
      els.sidebarContent.scrollTop = Math.max(0, target);
    }
  }
}

function updateChrome(route) {
  let title = '';
  let crumb = '';
  if (route.name === 'home') {
    title = 'LLM 30 · 给 Java 工程师的 AI 大模型理论学习手册';
    crumb = '<span class="current">学习总览</span>';
  } else if (route.name === 'day') {
    const day = DAY_BY_ID.get(route.dayId);
    const ph = PHASE_BY_ID[day.phase];
    title = `DAY ${pad2(day.id)} · ${day.title} | LLM 30`;
    crumb = `<a href="#home">学习总览</a><span class="sep">/</span><a href="#home">${esc(ph.short)}</a><span class="sep">/</span><span class="current">DAY ${pad2(day.id)}</span>`;
  } else if (route.name === 'glossary') {
    title = '术语表 | LLM 30';
    crumb = '<a href="#home">学习总览</a><span class="sep">/</span><span class="current">术语表</span>';
  } else if (route.name === 'reference') {
    title = '公式、Java 映射与延伸阅读 | LLM 30';
    crumb = '<a href="#home">学习总览</a><span class="sep">/</span><span class="current">速查</span>';
  }
  document.title = title;
  els.crumb.innerHTML = crumb;
  const printable = route.name === 'day' || route.name === 'reference';
  els.printBtn.classList.toggle('is-hidden', !printable);
  els.printLabel.textContent = route.name === 'reference' ? '打印速查' : '打印本日';
}

/* ============================================================
   Home view
   ============================================================ */
function dayTileHtml(day) {
  const done = isDone(day.id);
  return `<a class="day-tile${done ? ' is-done' : ''}" href="#day/${day.id}" aria-label="第 ${pad2(day.id)} 天：${esc(day.title)}${done ? '（已完成）' : ''}">
    <span class="day-tile-num">${pad2(day.id)}</span>
    <span class="day-tile-body"><span class="day-tile-title">${esc(day.title)}</span><span class="day-tile-meta">${day.minutes} 分钟 · ${esc(day.tags.slice(0, 2).join(' / '))}</span></span>
    <span class="day-tile-state" aria-hidden="true">✓</span><span class="day-tile-arrow" aria-hidden="true">→</span>
  </a>`;
}
function phaseBlockHtml(ph) {
  const pds = DAYS.filter(d => d.phase === ph.id);
  const done = pds.filter(d => isDone(d.id)).length;
  const percent = Math.round(done / pds.length * 100);
  return `<article class="phase-block" style="--pc:${ph.color}; --pt:${ph.tint}">
    <header class="phase-head">
      <div class="phase-identity"><span class="phase-num">${ph.num}</span><div><p class="phase-week">${esc(ph.week)}</p><h3 class="phase-title">${esc(ph.title)}</h3></div></div>
      <p class="phase-desc">${esc(ph.desc)}</p>
      <div class="phase-progress"><strong>${done}/${pds.length}</strong><span>${done === pds.length ? '已完成' : '完成'}</span><div class="phase-bar" aria-hidden="true"><i style="width:${percent}%"></i></div></div>
    </header>
    <div class="day-tiles">${pds.map(dayTileHtml).join('')}</div>
  </article>`;
}
function renderHome() {
  const done = doneCount();
  const nextDay = DAYS.find(d => !isDone(d.id)) || DAYS[0];
  const allDone = done === DAYS.length;
  const cta = done === 0 ? '开始第 01 天' : allDone ? '回看第 01 天' : `继续第 ${pad2(nextDay.id)} 天`;
  const ctaHref = done === 0 ? '#day/1' : allDone ? '#day/1' : `#day/${nextDay.id}`;
  const hourText = (TOTAL_MINUTES / 60).toFixed(1);
  const qc = totalQuizCorrect();
  const notes = notesCount();
  const percent = Math.round(done / DAYS.length * 100);

  els.view.innerHTML = `<div class="page-wrap page-enter">
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-copy">
        <p class="eyebrow"><span class="dot"></span> AI / LLM THEORY · ${TOTAL_DAYS}-DAY FIELD GUIDE</p>
        <h1 id="hero-title">${TOTAL_DAYS} 天，<br><em>把大模型拆开来看。</em></h1>
        <p class="hero-lead">写给资深 Java 工程师的 AI 大模型理论学习计划。从“下一个 token 的概率”出发，一路讲到训练、对齐、RAG、Agent、安全与推理服务。每天约 70–120 分钟：有讲解、有手算、有自测，也有能带回团队的架构判断。</p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="${ctaHref}">${cta} <span class="arrow" aria-hidden="true">→</span></a>
          <button class="text-btn" type="button" data-scroll="#roadmap">先看 ${TOTAL_DAYS} 天路线 ↓</button>
        </div>
        <ul class="hero-meta">
          <li>${TOTAL_DAYS} 天 · ${TOTAL_DAYS} 课</li><li>约 ${hourText} 小时</li><li>零外部依赖</li><li>离线可学</li>
        </ul>
      </div>
      <div class="hero-visual" aria-hidden="true">
        <div class="peek-card">
          <div class="peek-window">
            <div class="peek-head"><span>next-token / demo</span><b>概率分布</b></div>
            <div class="peek-context"><span class="tok">把</span><span class="tok hot">大模型</span><span class="tok">拆开</span><span class="tok next">来看</span><span class="peek-caret"></span></div>
            <div class="peek-arrow"><span>softmax(z / T) · 采样</span></div>
            <div class="peek-output-label"><span>下一个 token 可能是</span><strong>来看</strong></div>
            <div class="peek-bars">
              <div class="peek-bar"><span>来看</span><div class="peek-track"><span style="width:86%"></span></div><b>.62</b></div>
              <div class="peek-bar"><span>看看</span><div class="peek-track"><span style="width:48%"></span></div><b>.21</b></div>
              <div class="peek-bar"><span>它的</span><div class="peek-track"><span style="width:25%"></span></div><b>.09</b></div>
            </div>
          </div>
          <div class="peek-foot"><span>示意：每一步只选一个 token，再把它接回去</span><span>θ frozen</span></div>
        </div>
      </div>
    </section>

    <section class="home-section" aria-label="你的学习进度">
      <div class="stats-row">
        <div class="stat"><span class="stat-label">已完成 / COMPLETED</span><div class="stat-num">${done}<small>/ ${TOTAL_DAYS} 天</small></div><div class="stat-note">${done === 0 ? '从第 01 天开始，今天就能有第一个概念' : done === TOTAL_DAYS ? '全部完成 · 可以开始第二轮复盘' : `${percent}% · 继续第 ${pad2(nextDay.id)} 天`}</div></div>
        <div class="stat"><span class="stat-label">自测 / SELF CHECK</span><div class="stat-num">${qc}<small>/ ${TOTAL_QUIZ} 题</small></div><div class="stat-note">答对即记录；答错可回到原文再试</div></div>
        <div class="stat"><span class="stat-label">笔记 / NOTES</span><div class="stat-num">${notes}<small>/ ${TOTAL_DAYS} 天</small></div><div class="stat-note">写下 2–3 句，比收藏更有用</div></div>
        <div class="stat"><span class="stat-label">预计投入 / EFFORT</span><div class="stat-num">${hourText}<small>小时</small></div><div class="stat-note">每天约 70–120 分钟，可分段完成</div></div>
      </div>
    </section>

    <section class="home-section" aria-labelledby="loop-title">
      <div class="section-heading">
        <div><p class="eyebrow">THE DAILY LOOP</p><h2 id="loop-title">每天只走这一圈。</h2></div>
        <p>不要求一口气读完。先理解，再手算，再做一次，最后说出来。一个概念比十个名词更值钱。</p>
      </div>
      <div class="loop-grid">
        <article class="loop-card"><span class="loop-num">01 / READ</span><h3>读懂</h3><p>读核心讲解。遇到公式先问每个符号是什么；不背名词，先建立因果链。</p></article>
        <article class="loop-card"><span class="loop-num">02 / CALCULATE</span><h3>算一遍</h3><p>跟着算例手算一次。数字会骗人，单位不会；把昨天学的连进来。</p></article>
        <article class="loop-card"><span class="loop-num">03 / BUILD</span><h3>做一次</h3><p>独立完成动手题，再展开参考。做错的地方写进笔记，而不是划掉重来。</p></article>
        <article class="loop-card"><span class="loop-num">04 / EXPLAIN</span><h3>说出来</h3><p>用 Java 或团队的话向同事讲 60 秒。讲不清的那一步，就是还没学会。</p></article>
      </div>
      <p class="loop-caption"><b>不用赶</b><span>不按日历补课。每天一个编号，可以从任何一天开始；顺序学更连贯，尤其是第 1–7 天的机制部分。右上角“打印本日”可以把当天讲义存成 PDF。</span></p>
    </section>

    <section class="home-section roadmap" id="roadmap" aria-labelledby="roadmap-title">
      <div class="section-heading">
        <div><p class="eyebrow">THE ROUTE / ${TOTAL_DAYS} DAYS</p><h2 id="roadmap-title">一条由内到外的主线。</h2></div>
        <p>先看懂模型内部的表示与训练，再看它怎样进入系统、接受评测、变得更高效。最后两天用来做跨章节的综合练习。</p>
      </div>
      ${PHASES.map(phaseBlockHtml).join('')}
    </section>

    <section class="final-band" aria-labelledby="final-title">
      <div><p class="eyebrow">AFTER ${TOTAL_DAYS} DAYS</p><h2 id="final-title">学完不是记住更多名词，而是能对一条 LLM 方案提出 8 个关键问题。</h2><p>证据从哪来？权限归谁？边界在哪？怎么评测？成本与延迟是多少？失败时用户看到什么？模型换版如何回滚？最坏会发生什么？</p></div>
      <div class="final-actions"><a class="btn" href="#reference">公式与 Java 映射</a><a class="btn lime" href="#glossary">打开术语表 <span aria-hidden="true">→</span></a></div>
    </section>
  </div>`;
}

/* ============================================================
   Day view
   ============================================================ */
function quizItemHtml(day, q, qi) {
  const correct = quizCorrect(day.id, qi);
  return `<article class="quiz-item${correct ? ' is-correct' : ''}" data-quiz-item="${qi}">
    <p class="quiz-q"><span class="qnum">Q${qi + 1}</span><span>${esc(q.q)}</span></p>
    <div class="quiz-options" role="group" aria-label="第 ${qi + 1} 题选项">
      ${q.options.map((opt, oi) => `<button type="button" class="quiz-option${correct && oi === q.answer ? ' is-correct' : ''}" data-quiz-option data-q="${qi}" data-o="${oi}" aria-pressed="${correct && oi === q.answer}" ${correct ? 'disabled' : ''}><span class="opt-letter" aria-hidden="true">${LETTERS[oi]}</span><span>${esc(opt)}</span></button>`).join('')}
    </div>
    <div class="quiz-feedback${correct ? ' show' : ''}" data-quiz-feedback aria-live="polite">${correct ? `<strong>答对了。</strong> ${esc(q.explain)}` : ''}</div>
  </article>`;
}
function renderDay(day) {
  const ph = PHASE_BY_ID[day.phase];
  const idx = DAYS.findIndex(d => d.id === day.id);
  const prev = DAYS[idx - 1];
  const next = DAYS[idx + 1];
  const done = isDone(day.id);
  const qc = quizCorrectCount(day);
  const checks = state.checks[day.id] || {};
  const note = typeof state.notes[day.id] === 'string' ? state.notes[day.id] : '';
  const pds = DAYS.filter(d => d.phase === ph.id);
  const phaseDone = pds.filter(d => isDone(d.id)).length;

  const sectionsHtml = day.sections.map((section, si) => `
    <section class="lesson-section">
      <p class="section-index">${pad2(si + 1)} / 核心讲解</p>
      <h2>${esc(section.title)}</h2>
      ${section.html}
    </section>`).join('');

  const exampleHtml = day.example ? `
    <section class="worked-card">
      <p class="card-label">WORKED EXAMPLE / 算一遍</p>
      <h3>${esc(day.example.title)}</h3>
      ${day.example.html}
    </section>` : '';

  const quizHtml = `<section class="quiz-card" aria-labelledby="quiz-title-${day.id}">
    <div class="quiz-head"><div><p class="card-label">CHECK YOURSELF / 今日自测</p><h2 id="quiz-title-${day.id}">${day.quiz.length} 个问题，确认不是“看懂了”</h2></div><span class="quiz-score" id="quiz-score">${qc} / ${day.quiz.length}</span></div>
    ${day.quiz.map((q, qi) => quizItemHtml(day, q, qi)).join('')}
  </section>`;

  const tasksHtml = day.tasks.map((task, ti) => `<li><label class="task-check"><input type="checkbox" data-task-index="${ti}" ${checks[ti] ? 'checked' : ''}><span>${esc(task)}</span></label></li>`).join('');

  els.view.innerHTML = `<div class="day-page page-enter" style="--pc:${ph.color}; --pt:${ph.tint}">
    <header class="day-hero">
      <div class="day-topline"><span class="day-index">DAY ${pad2(day.id)} / ${TOTAL_DAYS}</span><span class="day-sep" aria-hidden="true"></span><span class="eyebrow">${esc(ph.week)} · ${esc(ph.short)}</span></div>
      <h1>${esc(day.title)}</h1>
      <p class="day-lead">${esc(day.lead)}</p>
      <div class="day-meta"><span class="pill">约 ${day.minutes} 分钟</span>${day.tags.map(t => `<span class="pill">${esc(t)}</span>`).join('')}</div>
      <div class="day-watermark" aria-hidden="true">${pad2(day.id)}</div>
    </header>

    <div class="day-layout">
      <article class="lesson">
        <section class="objectives" aria-labelledby="objectives-title-${day.id}">
          <p class="card-label" id="objectives-title-${day.id}">LEARNING OUTCOMES / 今天你会</p>
          <ol>${day.objectives.map(o => `<li>${esc(o)}</li>`).join('')}</ol>
        </section>

        ${sectionsHtml}
        ${exampleHtml}
        <section class="engineer-card">
          <p class="card-label">JAVA → LLM / 工程师视角</p>
          <h3>${esc(day.java.title)}</h3>
          ${day.java.html}
        </section>
        <section class="practice-card">
          <p class="card-label">PRACTICE / 动手 10 分钟</p>
          <h3>${esc(day.practice.title)}</h3>
          <div class="practice-prompt">${day.practice.prompt}</div>
          <details class="practice-details"><summary>展开参考思路</summary><div class="practice-answer">${day.practice.answer}</div></details>
        </section>
        ${quizHtml}
        <aside class="callout teal" aria-label="今日带走"><span class="label">TAKEAWAY / 今天带走</span><p>${esc(day.takeaway)}</p></aside>

        <nav class="day-nav" aria-label="相邻课程">
          ${prev ? `<a href="#day/${prev.id}"><span class="nav-dir">← 上一天 · DAY ${pad2(prev.id)}</span><span class="nav-title">${esc(prev.title)}</span></a>` : ''}
          ${next ? `<a class="next" href="#day/${next.id}"><span class="nav-dir">下一天 · DAY ${pad2(next.id)} →</span><span class="nav-title">${esc(next.title)}</span></a>` : ''}
        </nav>
        <div class="back-top"><button type="button" data-scroll="top">回到顶部 ↑</button></div>
      </article>

      <aside class="day-rail" aria-label="今天的学习控制台">
        <section class="rail-card rail-progress">
          <p class="card-label">TODAY / 今日进度</p>
          <div class="rail-status"><strong id="rail-status-text">${done ? '已完成' : '还没完成'}</strong><span>${phaseDone}/${pds.length} · DAY ${pad2(day.id)}</span></div>
          <button type="button" id="day-complete" class="btn btn-primary complete-btn${done ? ' is-done' : ''}" aria-pressed="${done}">
            <span class="btn-state"><span class="check-symbol" aria-hidden="true">${done ? '✓' : '○'}</span><span id="day-complete-label">${done ? '已完成 · 点击撤销' : '标记今天学完'}</span></span><span class="btn-tail" aria-hidden="true">${done ? '↺' : '→'}</span>
          </button>
          <p class="quiz-summary" id="quiz-summary">自测：${qc} / ${day.quiz.length} 题答对</p>
        </section>
        <section class="rail-card">
          <h2>今日交付</h2>
          <p>做过，才算学过。勾选会自动保存在本机。</p>
          <ul class="task-list">${tasksHtml}</ul>
        </section>
        <section class="rail-card">
          <h2>学习笔记</h2>
          <p>用 Java 术语或自己的话写 2–3 句；下次回来先看这里。</p>
          <label class="sr-only" for="day-notes">第 ${day.id} 天学习笔记</label>
          <textarea id="day-notes" class="notes-area" data-day="${day.id}" placeholder="今天最想记住的是……">${esc(note)}</textarea>
          <div class="note-status" id="note-status" aria-live="polite">${typeof currentNoteStatusMessage === 'function' ? currentNoteStatusMessage() : (storageOK ? '仅保存在本机；登录后可跨设备同步' : '本地存储不可用，关闭页面后会丢失')}</div>
          <div class="note-conflict-actions" id="note-conflict-actions" hidden></div>
        </section>
      </aside>
    </div>
  </div>`;

  initWidgets(els.view);
  if (typeof renderConflictActions === 'function') renderConflictActions();
}

/* ============================================================
   Glossary & reference pages
   ============================================================ */
function renderGlossary() {
  const groups = [...new Set(GLOSSARY.map(g => g.group))];
  const cards = groups.map(group => {
    const items = GLOSSARY.filter(g => g.group === group);
    return `<section class="glossary-group">
      <div class="glossary-head"><h2>${esc(group)}</h2><span>${items.length} TERMS</span></div>
      <div class="glossary-grid">${items.map(g => {
        const day = DAY_BY_ID.get(g.day);
        const ph = PHASE_BY_ID[day.phase];
        return `<article class="term-card" style="--pc:${ph.color}">
          <div class="term-top"><span class="term-name">${esc(g.term)}</span>${g.en ? `<span class="term-en">${esc(g.en)}</span>` : ''}<a class="term-day" href="#day/${g.day}">DAY ${pad2(g.day)} →</a></div>
          <p>${esc(g.def)}</p>
        </article>`;
      }).join('')}</div>
    </section>`;
  }).join('');
  els.view.innerHTML = `<div class="page-wrap page-enter">
    <header class="page-hero">
      <p class="eyebrow"><span class="dot"></span> GLOSSARY / ${GLOSSARY.length} KEYWORDS</p>
      <h1>术语表：把名词放回上下文。</h1>
      <p>每个词条都指向最相关的一天。先在自己的话里说清它解决什么问题，再背英文缩写；链接可点击回看。</p>
      <p style="margin-top:14px"><a class="btn btn-ghost" href="#home">← 返回学习总览</a></p>
    </header>
    ${cards}
    <div class="glossary-cta"><p>还有公式、Java 类比与可选论文清单？<a href="#reference">打开速查页 →</a></p></div>
  </div>`;
}

function renderReference() {
  const formulaHtml = `<div class="ref-grid">${FORMULAS.map((f, i) => `<article class="formula-card">
    <div class="fc-top"><h3>${esc(f.title)}</h3><span class="fc-index">F.${pad2(i + 1)}</span></div>
    <div class="fc-expression">${f.expr}</div>
    <p>${esc(f.note)}</p>
  </article>`).join('')}</div>`;
  const mapRows = JAVA_MAP.map(m => `<tr><td>${esc(m.concept)}</td><td>${esc(m.java)}</td><td>${esc(m.caveat)}</td><td><a href="#day/${m.day}">DAY ${pad2(m.day)}</a></td></tr>`).join('');
  const reads = READINGS.map(group => `<div class="reading-group">
    <h3>${esc(group.group)}</h3>
    <div class="ref-grid">${group.items.map(r => `<article class="ref-card reading-card">
      <h3><a class="reading-link" href="${r.url}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a></h3>
      <p class="ref-meta">${esc(r.by)}${r.year ? ' · ' + esc(r.year) : ''}</p>
      <p>${esc(r.why)}</p>
    </article>`).join('')}</div>
  </div>`).join('');
  els.view.innerHTML = `<div class="page-wrap page-enter">
    <header class="page-hero">
      <p class="eyebrow"><span class="dot"></span> QUICK REFERENCE / 回到公式</p>
      <h1>速查：公式、Java 映射<br>与延伸阅读。</h1>
      <p>这一页不是新的知识，而是把 ${TOTAL_DAYS} 天压成可回看的索引。核心讲义已内置；延伸阅读是第二遍学习时的可选入口，打开它们需要联网。</p>
      <p style="margin-top:14px"><a class="btn btn-ghost" href="#home">← 返回学习总览</a></p>
    </header>
    <section class="section-block" aria-labelledby="formula-title">
      <p class="eyebrow">FORMULAS / 公式速查</p>
      <h2 id="formula-title">十二个式子，够你解释大部分机制。</h2>
      <p>每个公式都配有“它回答什么问题”。如果记不清，回到对应日期看推导，而不是背符号。</p>
      ${formulaHtml}
    </section>
    <section class="section-block" aria-labelledby="java-title">
      <p class="eyebrow">JAVA → LLM / 类比速查</p>
      <h2 id="java-title">用你熟悉的工程概念做钩子。</h2>
      <p>类比帮助建立直觉，但不能照搬语义。看第三列“不能照搬的地方”。</p>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>LLM 概念</th><th>Java 世界里的近亲</th><th>别照搬的地方</th><th>回看</th></tr></thead><tbody>${mapRows}</tbody></table></div>
    </section>
    <section class="section-block" aria-labelledby="reading-title">
      <p class="eyebrow">READINGS / 可选延伸</p>
      <h2 id="reading-title">读完一个主题，再读它。</h2>
      <p>阅读方法：问题 → 数据/假设 → 方法 → 结论 → 有效边界。别把论文当权威答案；把“它在什么条件下成立”写进笔记。</p>
      ${reads}
    </section>
  </div>`;
}

/* ============================================================
   Routing
   ============================================================ */
function parseRoute() {
  const raw = decodeURIComponent((window.location.hash || '').replace(/^#/, '')) || 'home';
  if (raw === 'home') return { name: 'home' };
  if (raw === 'glossary') return { name: 'glossary' };
  if (raw === 'reference') return { name: 'reference' };
  const m = raw.match(/^day\/(\d{1,2})$/);
  if (m) {
    const day = DAY_BY_ID.get(Number(m[1]));
    if (day) return { name: 'day', dayId: day.id };
  }
  return { name: 'home' };
}
function closeSidebar(restoreFocus = false) { setSidebar(false, restoreFocus); }
function handleRoute(initial = false) {
  if (!window.location.hash) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search + '#home');
  }
  const route = parseRoute();
  currentRoute = route;
  closeSidebar(false);
  if (els.searchDialog.open) els.searchDialog.close();

  if (route.name === 'home') renderHome();
  else if (route.name === 'day') renderDay(DAY_BY_ID.get(route.dayId));
  else if (route.name === 'glossary') renderGlossary();
  else if (route.name === 'reference') renderReference();

  updateChrome(route);
  renderSidebar(true);
  syncSidebarForViewport();
  window.scrollTo(0, 0);
  if (!initial) {
    requestAnimationFrame(() => {
      try { els.view.focus({ preventScroll: true }); } catch (_) {}
    });
  }
}

/* ============================================================
   Quiz, completion, notes and tasks
   ============================================================ */
function updateDayQuizSummary() {
  if (currentRoute.name !== 'day') return;
  const day = DAY_BY_ID.get(currentRoute.dayId);
  const qc = quizCorrectCount(day);
  const score = document.getElementById('quiz-score');
  const summary = document.getElementById('quiz-summary');
  if (score) score.textContent = `${qc} / ${day.quiz.length}`;
  if (summary) summary.textContent = `自测：${qc} / ${day.quiz.length} 题答对`;
}
function handleQuizOption(button) {
  if (currentRoute.name !== 'day') return;
  const item = button.closest('.quiz-item');
  if (!item) return;
  const day = DAY_BY_ID.get(currentRoute.dayId);
  const qi = Number(button.dataset.q);
  const oi = Number(button.dataset.o);
  const q = day.quiz[qi];
  if (!q) return;
  const key = `${day.id}:${qi}`;
  if (state.answers[key] != null) return;
  const options = [...item.querySelectorAll('.quiz-option')];
  const feedback = item.querySelector('.quiz-feedback');

  if (oi === q.answer) {
    state.answers[key] = oi;
    saveState();
    options.forEach(b => {
      const isCorrect = Number(b.dataset.o) === oi;
      b.disabled = true;
      b.classList.remove('is-wrong');
      b.classList.toggle('is-correct', isCorrect);
      b.setAttribute('aria-pressed', String(isCorrect));
    });
    item.classList.add('is-correct');
    feedback.classList.remove('try');
    feedback.classList.add('show');
    feedback.innerHTML = `<strong>答对了。</strong> ${esc(q.explain)}`;
    updateDayQuizSummary();
  } else {
    options.forEach(b => { b.classList.remove('is-wrong'); b.setAttribute('aria-pressed', 'false'); });
    button.classList.add('is-wrong');
    button.setAttribute('aria-pressed', 'true');
    feedback.classList.add('show', 'try');
    feedback.textContent = '这个选项不对。再读一遍题干，换一个选项试试。';
  }
}
function toggleDayComplete(button) {
  if (currentRoute.name !== 'day') return;
  const day = DAY_BY_ID.get(currentRoute.dayId);
  const nowDone = !isDone(day.id);
  if (nowDone) state.completed[day.id] = true;
  else delete state.completed[day.id];
  saveState();
  button.classList.toggle('is-done', nowDone);
  button.setAttribute('aria-pressed', String(nowDone));
  const symbol = button.querySelector('.check-symbol');
  if (symbol) symbol.textContent = nowDone ? '✓' : '○';
  const label = button.querySelector('#day-complete-label');
  if (label) label.textContent = nowDone ? '已完成 · 点击撤销' : '标记今天学完';
  const tail = button.querySelector('.btn-tail');
  if (tail) tail.textContent = nowDone ? '↺' : '→';
  const status = document.getElementById('rail-status-text');
  if (status) status.textContent = nowDone ? '已完成' : '还没完成';
  renderSidebar(false);
  showToast(nowDone ? `已记录完成 · DAY ${pad2(day.id)}` : `已撤销完成记录 · DAY ${pad2(day.id)}`);
}
function setNoteStatus(message) {
  if (currentRoute.name !== 'day') return;
  const status = document.getElementById('note-status');
  if (status) status.textContent = message;
}
function handleNotesInput(textarea) {
  if (currentRoute.name !== 'day') return;
  const dayId = currentRoute.dayId;
  state.notes[dayId] = textarea.value;
  if (typeof markLocalNoteChanged === 'function') markLocalNoteChanged(dayId, textarea.value);
  setNoteStatus('正在保存…');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    noteTimer = 0;
    saveState();
    if (currentRoute.name === 'day' && currentRoute.dayId === dayId) {
      setNoteStatus(typeof currentNoteStatusMessage === 'function'
        ? currentNoteStatusMessage()
        : (storageOK ? '仅保存在本机；登录后可跨设备同步' : '本地存储不可用，关闭页面后会丢失'));
    }
  }, 260);
}

/* ============================================================
   Static event bindings
   ============================================================ */
function handleViewClick(event) {
  if (currentRoute.name === 'day') {
    const quizBtn = event.target.closest('.quiz-option');
    if (quizBtn) { handleQuizOption(quizBtn); return; }
    const completeBtn = event.target.closest('#day-complete');
    if (completeBtn) { toggleDayComplete(completeBtn); return; }
  }
  const scrollBtn = event.target.closest('[data-scroll]');
  if (scrollBtn) {
    const target = scrollBtn.getAttribute('data-scroll');
    if (target === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
    else {
      const node = document.querySelector(target);
      if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
}
function handleViewChange(event) {
  if (currentRoute.name === 'day' && event.target.matches('[data-task-index]')) {
    const dayId = currentRoute.dayId;
    if (!state.checks[dayId] || typeof state.checks[dayId] !== 'object') state.checks[dayId] = {};
    state.checks[dayId][event.target.getAttribute('data-task-index')] = event.target.checked;
    saveState();
  }
}
function handleViewInput(event) {
  if (event.target.id === 'day-notes') handleNotesInput(event.target);
}

/* ============================================================
   Search index and dialog
   ============================================================ */
const SEARCH_SUGGESTIONS = ['KV cache', 'RAG', 'LoRA', '对齐', '提示注入', 'MoE', '评测', '扩散'];
function buildSearchIndex() {
  searchIndex = [];
  DAYS.forEach(day => {
    const ph = PHASE_BY_ID[day.phase];
    const plain = stripTags([
      day.lead, day.tags.join(' '), day.objectives.join(' '),
      ...day.sections.map(s => `${s.title} ${s.html}`),
      day.example ? `${day.example.title} ${day.example.html}` : '',
      `${day.java.title} ${day.java.html}`,
      `${day.practice.title} ${day.practice.prompt} ${day.practice.answer}`,
      ...day.quiz.map(q => `${q.q} ${q.q} ${q.options.join(' ')} ${q.explain}`),
      day.takeaway
    ].join(' '));
    searchIndex.push({
      kind: 'day', dayId: day.id, href: `#day/${day.id}`,
      title: day.title, meta: `DAY ${pad2(day.id)} · ${ph.short}`,
      plain, lower: plain.toLowerCase(), titleLower: `${day.title} ${day.tags.join(' ')}`.toLowerCase()
    });
  });
  GLOSSARY.forEach(g => {
    const plain = `${g.term} ${g.en} ${g.def}`;
    searchIndex.push({
      kind: 'term', href: '#glossary', title: `${g.term}${g.en ? ' · ' + g.en : ''}`,
      meta: `术语表 · ${g.group} · DAY ${pad2(g.day)}`, dayId: g.day,
      plain, lower: plain.toLowerCase(), titleLower: g.term.toLowerCase()
    });
  });
}
function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function searchSnippet(plain, terms) {
  const lower = plain.toLowerCase();
  let first = -1;
  terms.forEach(t => { const idx = lower.indexOf(t); if (idx >= 0 && (first < 0 || idx < first)) first = idx; });
  if (first < 0) first = 0;
  const start = Math.max(0, first - 40);
  const end = Math.min(plain.length, first + 96);
  let out = esc((start > 0 ? '…' : '') + plain.slice(start, end) + (end < plain.length ? '…' : ''));
  const unique = [...new Set(terms.filter(t => t.length >= 1))].sort((a, b) => b.length - a.length);
  unique.forEach(term => {
    try {
      const re = new RegExp(escapeRegExp(term), 'gi');
      out = out.replace(re, match => `<mark>${match}</mark>`);
    } catch (_) {}
  });
  return out;
}
function renderSearch() {
  const query = els.searchInput.value.trim();
  if (!query) {
    els.searchHint.textContent = '搜索 ${TOTAL_DAYS} 天讲义与术语；点击一个关键词，或直接输入。';
    els.searchResults.innerHTML = `<div class="search-empty">从 ${TOTAL_DAYS} 天讲义里搜关键词。<br>比如“KV cache”“RAG”“LoRA”“提示注入”。</div>`;
    return;
  }
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = [];
  searchIndex.forEach(doc => {
    if (!terms.every(t => doc.lower.includes(t))) return;
    let score = doc.kind === 'day' ? 20 : 0;
    if (doc.titleLower.includes(query.toLowerCase())) score += 80;
    terms.forEach(t => { if (doc.titleLower.includes(t)) score += 8; });
    score += Math.max(0, 8 - doc.lower.indexOf(terms[0])) * 0.01;
    hits.push({ doc, score });
  });
  hits.sort((a, b) => {
    if (a.doc.kind !== b.doc.kind) return a.doc.kind === 'day' ? -1 : 1;
    return b.score - a.score;
  });
  const top = hits.slice(0, 9);
  if (!top.length) {
    els.searchHint.textContent = `没有找到 “${query}” 的结果。试试更短的关键词，或换一种说法。`;
    els.searchResults.innerHTML = `<div class="search-empty">换个说法试试：${SEARCH_SUGGESTIONS.slice(0, 4).join('、')}。</div>`;
    return;
  }
  els.searchHint.textContent = `找到 ${hits.length} 条相关内容 · 显示前 ${top.length} 条 · 按 Enter 打开第一条`;
  els.searchResults.innerHTML = top.map(({ doc }) => `<a class="search-result" href="${doc.href}">
    <span class="sr-meta">${esc(doc.meta)}${doc.kind === 'term' ? ' · 术语' : ''}</span>
    <strong>${esc(doc.title)}</strong>
    <p>${searchSnippet(doc.plain, terms)}</p>
  </a>`).join('');
}
function openSearch() {
  searchReturnFocus = document.activeElement;
  if (!els.searchDialog.open) els.searchDialog.showModal();
  els.searchInput.value = '';
  renderSearch();
  requestAnimationFrame(() => { try { els.searchInput.focus(); } catch (_) {} });
}
function closeSearch() {
  if (els.searchDialog.open) els.searchDialog.close();
  if (searchReturnFocus && typeof searchReturnFocus.focus === 'function') {
    try { searchReturnFocus.focus(); } catch (_) {}
  }
  searchReturnFocus = null;
}

/* ============================================================
   Export / reset / print
   ============================================================ */
function exportRecord() {
  const payload = {
    app: 'LLM 30 学习手册', version: 1,
    exportedAt: new Date().toISOString(),
    note: '这是当前页面看到的学习记录备份，不包含页面教材内容。未登录时来自本机；登录后笔记为当前账号内容。完成状态、自测和任务勾选仍来自本机。',
    state
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const now = new Date();
  const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
  const a = document.createElement('a');
  a.href = url;
  a.download = `LLM30-学习记录-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showToast('学习记录已导出为 JSON');
}
function resetRecord() {
  openResetDialog();
}

function openResetDialog() {
  const dialog = document.getElementById('reset-dialog');
  const cloudWrap = document.getElementById('reset-cloud-wrap');
  const cloudCheck = document.getElementById('reset-cloud-notes');
  if (!dialog) return;
  if (cloudWrap) cloudWrap.hidden = !(typeof isLoggedIn === 'function' && isLoggedIn());
  if (cloudCheck) cloudCheck.checked = false;
  if (!dialog.open) dialog.showModal();
}

async function confirmResetRecord() {
  const cloudCheck = document.getElementById('reset-cloud-notes');
  const alsoCloud = Boolean(cloudCheck && cloudCheck.checked && typeof isLoggedIn === 'function' && isLoggedIn());
  if (alsoCloud) {
    const sure = window.confirm('确定同时清空账号里的云端笔记吗？此操作会把各天笔记同步为空，且不能从本页恢复。');
    if (!sure) return;
  }
  const dialog = document.getElementById('reset-dialog');
  if (dialog && dialog.open) dialog.close();

  const loggedIn = typeof isLoggedIn === 'function' && isLoggedIn() && cloud.user;
  const anonNotes = loggedIn && typeof loadAnonNotesFromDisk === 'function' ? loadAnonNotesFromDisk() : {};
  Object.keys(state).forEach(k => delete state[k]);
  Object.assign(state, blankState());
  if (noteTimer) { clearTimeout(noteTimer); noteTimer = 0; }
  try { window.localStorage.removeItem(STORAGE_KEY); } catch (_) { storageOK = false; updateStorageWarning(); }

  if (loggedIn) {
    if (typeof persistAnonNotes === 'function') persistAnonNotes(anonNotes);
    if (typeof resetAccountLocalCache === 'function') resetAccountLocalCache();
    if (alsoCloud && typeof clearCloudNotes === 'function') {
      try {
        await clearCloudNotes();
        showToast('本机记录和账号云端笔记已清空');
      } catch (_) {
        showToast('本机记录已清空，但云端笔记未能全部清空');
      }
    } else {
      showToast('已清空当前浏览器记录；账号云端笔记仍保留');
      if (typeof pullRemoteNotes === 'function') await pullRemoteNotes();
    }
  } else {
    saveState();
    showToast('学习记录已重置');
  }
  handleRoute(false);
}

/* ============================================================
   Init
   ============================================================ */
function init() {
  updateStorageWarning();

  els.menuToggle.addEventListener('click', () => setSidebar(!document.body.classList.contains('nav-open')));
  els.sidebarClose.addEventListener('click', () => setSidebar(false, true));
  els.scrim.addEventListener('click', () => setSidebar(false, true));
  els.sidebarContent.addEventListener('click', event => {
    if (event.target.closest('a') && isMobileLayout()) closeSidebar(false);
  });
  els.searchOpen.addEventListener('click', openSearch);
  els.searchClose.addEventListener('click', closeSearch);
  els.searchInput.addEventListener('input', renderSearch);
  els.searchInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      const first = els.searchResults.querySelector('.search-result');
      if (first) first.click();
    }
  });
  els.searchResults.addEventListener('click', event => {
    if (event.target.closest('a')) closeSearch();
  });
  els.searchSuggest.innerHTML = SEARCH_SUGGESTIONS.map(q => `<button type="button" data-search-suggest="${esc(q)}">${esc(q)}</button>`).join('');
  els.searchSuggest.addEventListener('click', event => {
    const btn = event.target.closest('[data-search-suggest]');
    if (!btn) return;
    els.searchInput.value = btn.getAttribute('data-search-suggest');
    renderSearch();
    els.searchInput.focus();
  });
  els.searchDialog.addEventListener('click', event => {
    if (event.target === els.searchDialog) closeSearch();
  });
  els.exportBtn.addEventListener('click', exportRecord);
  els.resetBtn.addEventListener('click', resetRecord);
  const resetDialog = document.getElementById('reset-dialog');
  const resetCancel = document.getElementById('reset-cancel');
  const resetCancelBtn = document.getElementById('reset-cancel-btn');
  const resetConfirm = document.getElementById('reset-confirm');
  if (resetCancel) resetCancel.addEventListener('click', () => { if (resetDialog && resetDialog.open) resetDialog.close(); });
  if (resetCancelBtn) resetCancelBtn.addEventListener('click', () => { if (resetDialog && resetDialog.open) resetDialog.close(); });
  if (resetConfirm) resetConfirm.addEventListener('click', () => { confirmResetRecord(); });
  if (resetDialog) {
    resetDialog.addEventListener('click', event => {
      if (event.target === resetDialog) resetDialog.close();
    });
  }
  els.printBtn.addEventListener('click', () => window.print());
  els.skipLink.addEventListener('click', () => { try { els.view.focus(); } catch (_) {} });

  els.view.addEventListener('click', handleViewClick);
  els.view.addEventListener('input', handleViewInput);
  els.view.addEventListener('change', handleViewChange);

  window.addEventListener('hashchange', () => handleRoute(false));
  window.addEventListener('resize', () => { syncSidebarForViewport(); });
  window.addEventListener('pagehide', () => {
    if (noteTimer) { clearTimeout(noteTimer); noteTimer = 0; saveState(); }
    if (typeof isLoggedIn === 'function' && isLoggedIn() && cloud.user) saveAccountNotes(cloud.user.id, state.notes);
  });
  window.addEventListener('beforeprint', () => {
    printOpened = [...els.view.querySelectorAll('details:not([open])')];
    printOpened.forEach(d => { d.open = true; });
  });
  window.addEventListener('afterprint', () => {
    printOpened.forEach(d => { d.open = false; });
    printOpened = [];
  });

  document.addEventListener('keydown', event => {
    const blockingDialog = document.querySelector('dialog[open]:not(#search-dialog)');
    if (event.key === 'Escape' && document.body.classList.contains('nav-open') && !els.searchDialog.open && !blockingDialog) {
      setSidebar(false, true);
      return;
    }
    const target = event.target;
    const tag = (target && target.tagName) || '';
    const editing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (target && target.isContentEditable);
    if (event.key === '/' && !editing && !event.metaKey && !event.ctrlKey && !event.altKey && !els.searchDialog.open) {
      event.preventDefault();
      openSearch();
    }
  });

  buildSearchIndex();
  syncSidebarForViewport();
  handleRoute(true);
  if (typeof startCloudSync === 'function') startCloudSync();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

/* A tiny debugging surface for local verification; it is not used by the page UI. */
window.__LLM30__ = {
  days: DAYS, glossary: GLOSSARY,
  getState: () => state,
  currentRoute: () => currentRoute
};
