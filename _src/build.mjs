import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

/* ============================================================
   LLM 30 static build
   - content/day-NN.md  -> parsed to DAYS (auto-discovered)
   - figures/*.svg      -> inline figures
   - reference.js       -> phases, glossary, formulas, readings (runtime data)
   - app.js + widgets.js + styles.css + template.html -> single HTML
   ============================================================ */

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const quiet = process.argv.includes('--quiet') || process.argv.includes('-q');
const read = rel => fs.readFileSync(path.join(here, rel), 'utf8');
const posix = p => p.split(path.sep).join('/');

const errors = [];
const warnings = [];
const usedFigures = new Set();
const usedWidgets = new Set();

/* ---------- reference data ---------- */
const referenceText = read('reference.js');
const referenceProbe = new vm.Script(
  referenceText + '\n;globalThis.__REF__ = { PHASES, GLOSSARY, FORMULAS, JAVA_MAP, READINGS };',
  { filename: 'reference.js' }
);
const referenceContext = vm.createContext({ console, Intl });
referenceProbe.runInContext(referenceContext);
const reference = referenceContext.__REF__;
const { PHASES, GLOSSARY, FORMULAS, JAVA_MAP, READINGS } = reference;

/* ---------- figure assets ---------- */
const figureDir = path.join(here, 'figures');
const figureCaptions = JSON.parse(read('figures/captions.json'));
const figureFiles = fs.readdirSync(figureDir).filter(f => f.endsWith('.svg'));
const figureKeys = new Set(figureFiles.map(f => f.replace(/\.svg$/, '')));
const svgCache = new Map();

function figureHtml(key) {
  if (!figureKeys.has(key)) throw new Error(`Missing figure SVG: figures/${key}.svg`);
  usedFigures.add(key);
  if (!svgCache.has(key)) {
    const svg = read(`figures/${key}.svg`).trim();
    const caption = figureCaptions[key] || '';
    svgCache.set(key, `<figure class="diagram"><div class="diagram-scroll">${svg}</div><figcaption>${caption}</figcaption></figure>`);
  }
  return svgCache.get(key);
}

/* ---------- small Markdown renderer (known subset) ---------- */
const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr']);

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function renderInline(text) {
  if (!text) return '';
  const stashed = [];
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '`') {
      let ticks = 1;
      while (text[i + ticks] === '`') ticks++;
      const fence = '`'.repeat(ticks);
      const close = text.indexOf(fence, i + ticks);
      if (close >= 0) {
        let inner = text.slice(i + ticks, close).replace(/\n/g, ' ');
        if (inner.length > 1 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()) inner = inner.slice(1, -1);
        stashed.push(`<code>${escapeHtml(inner)}</code>`);
        out += `\u0000${stashed.length - 1}\u0000`;
        i = close + ticks;
        continue;
      }
    }
    out += text[i];
    i++;
  }
  out = out.replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\u0000(\d+)\u0000/g, (_, n) => stashed[Number(n)]);
  return out.trim();
}

function readDirective(lines, start) {
  const m = /^:::([\w-]+)(?:\s+(.*))?$/.exec(lines[start].trim());
  if (!m) throw new Error(`Expected ::: block at line ${start + 1}`);
  const type = m[1];
  const arg = (m[2] || '').trim();
  let depth = 1;
  for (let j = start + 1; j < lines.length; j++) {
    const t = lines[j].trim();
    if (/^:::[\w-]+(?:\s|$)/.test(t)) depth++;
    else if (t === ':::') {
      depth--;
      if (depth === 0) return { type, arg, body: lines.slice(start + 1, j), next: j + 1 };
    }
  }
  throw new Error(`Unclosed :::${type} block at line ${start + 1}`);
}

function parsePipeRow(row) {
  return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
}

/* Render the Markdown dialect inside a section / card. Supports:
   paragraphs, ### headings, **bold**, `code`, lists, pipe tables,
   :::formula, :::callout, :::raw, and one-line ::figure / ::widget. */
function renderBlocks(lines) {
  const out = [];
  let para = [];
  let i = 0;
  const flushPara = () => {
    if (!para.length) return;
    const text = para.join('\n').trim();
    if (text) out.push(`<p>${renderInline(text)}</p>`);
    para = [];
  };

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) { flushPara(); i++; continue; }
    if (line === ':::') throw new Error(`Unexpected closing ::: at line ${i + 1}`);

    if (line.startsWith(':::') && line !== ':::') {
      flushPara();
      const d = readDirective(lines, i);
      if (d.type === 'formula') {
        out.push(`<div class="formula">${renderInline(d.body.join('\n').trim())}</div>`);
      } else if (d.type === 'callout') {
        const parts = d.arg.split(/\s+/);
        const color = parts.shift() || 'blue';
        if (!['blue', 'orange', 'teal', 'red'].includes(color)) throw new Error(`Unknown callout color: ${color}`);
        const label = parts.join(' ');
        out.push(`<div class="callout ${color}"><span class="label">${renderInline(label)}</span>\n${renderBlocks(d.body)}</div>`);
      } else if (d.type === 'raw') {
        out.push(d.body.join('\n'));
      } else {
        throw new Error(`Unknown section block :::${d.type} — structured blocks belong at top level`);
      }
      i = d.next;
      continue;
    }

    const one = /^::(figure|widget)\s+([\w-]+)\s*$/.exec(line);
    if (one) {
      flushPara();
      if (one[1] === 'figure') out.push(figureHtml(one[2]));
      else {
        usedWidgets.add(one[2]);
        out.push(`<div data-widget="${one[2]}"></div>`);
      }
      i++;
      continue;
    }

    const heading = /^###\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      out.push(`<h3>${renderInline(heading[1])}</h3>`);
      i++;
      continue;
    }

    if (/^```/.test(line)) {
      flushPara();
      const code = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith('```')) {
        code.push(lines[j]);
        j++;
      }
      if (j >= lines.length) throw new Error(`Unclosed fenced code block near line ${i + 1}`);
      out.push(`<pre class="code-block"><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      i = j + 1;
      continue;
    }

    if (line.startsWith('|')) {
      flushPara();
      const sep = (lines[i + 1] || '').trim();
      if (!/^\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|$/.test(sep)) {
        throw new Error(`A pipe table needs a | --- | separator row (near line ${i + 1})`);
      }
      const head = parsePipeRow(line).map(renderInline);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        const row = parsePipeRow(lines[j].trim());
        if (row.length !== head.length) throw new Error(`Table row has ${row.length} cells; header has ${head.length} (near line ${j + 1})`);
        rows.push(row.map(renderInline));
        j++;
      }
      out.push(`<div class="table-wrap"><table class="data-table"><thead><tr>${head.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      i = j;
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      flushPara();
      const items = [];
      let j = i;
      while (j < lines.length) {
        const m = /^[-*]\s+(.*)$/.exec(lines[j].trim());
        if (!m) break;
        items.push(`<li>${renderInline(m[1])}</li>`);
        j++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      i = j;
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      flushPara();
      const items = [];
      let j = i;
      while (j < lines.length) {
        const m = /^\d+\.\s+(.*)$/.exec(lines[j].trim());
        if (!m) break;
        items.push(`<li>${renderInline(m[1])}</li>`);
        j++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      i = j;
      continue;
    }

    para.push(line);
    i++;
  }
  flushPara();
  return out.join('\n');
}

/* ---------- front matter + structured day blocks ---------- */
function parseFrontMatter(source, fileName) {
  const normalized = source.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) throw new Error('Markdown must start with --- front matter');
  const end = normalized.indexOf('\n---\n', 4);
  if (end < 0) throw new Error('Front matter has no closing ---');
  const front = normalized.slice(4, end).split('\n');
  const meta = {};
  let listKey = null;
  for (const raw of front) {
    if (/^\s*-\s+/.test(raw) && listKey) {
      if (!Array.isArray(meta[listKey])) meta[listKey] = [];
      meta[listKey].push(raw.replace(/^\s*-\s+/, '').trim());
      continue;
    }
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(raw);
    if (!m) {
      if (raw.trim()) throw new Error(`Cannot parse front matter line: ${raw}`);
      continue;
    }
    const key = m[1];
    const value = m[2].trim();
    listKey = null;
    if (value === '') { meta[key] = []; listKey = key; continue; }
    if (key === 'id' || key === 'minutes') meta[key] = Number(value);
    else if (key === 'tags') {
      if (value.startsWith('[')) meta[key] = JSON.parse(value);
      else meta[key] = value.split(',').map(s => s.trim()).filter(Boolean);
    } else meta[key] = value;
    if (!Array.isArray(meta[key])) listKey = null;
  }
  return { meta, body: normalized.slice(end + 5) };
}

function parseQuiz(body) {
  const items = [];
  let cur = null;
  for (const raw of body) {
    const line = raw.trim();
    if (!line) continue;
    if (/^Q:\s*/.test(line)) {
      if (cur) items.push(cur);
      cur = { q: line.replace(/^Q:\s*/, ''), options: [], correct: -1, explain: '' };
    } else if (/^-\s*\[[xX]\]\s+/.test(line)) {
      if (!cur) throw new Error('Quiz option before Q:');
      if (cur.correct >= 0) throw new Error('Quiz question has more than one [x] option');
      cur.correct = cur.options.length;
      cur.options.push(line.replace(/^-\s*\[[xX]\]\s+/, ''));
    } else if (/^-\s+/.test(line)) {
      if (!cur) throw new Error('Quiz option before Q:');
      cur.options.push(line.replace(/^-\s+/, ''));
    } else if (/^>\s?/.test(line)) {
      if (!cur) throw new Error('Quiz explanation before Q:');
      cur.explain += (cur.explain ? ' ' : '') + line.replace(/^>\s?/, '');
    } else if (cur) {
      cur.explain += (cur.explain ? ' ' : '') + line;
    } else {
      throw new Error(`Unrecognised quiz line: ${line.slice(0, 80)}`);
    }
  }
  if (cur) items.push(cur);
  return items.map((q, i) => {
    if (q.correct < 0) throw new Error(`Quiz Q${i + 1} has no [x] correct option`);
    if (q.options.length < 2) throw new Error(`Quiz Q${i + 1} needs at least two options`);
    if (!q.explain) throw new Error(`Quiz Q${i + 1} needs a > explanation`);
    return { q: q.q, options: q.options, answer: q.correct, explain: q.explain };
  });
}

function parsePractice(body, title) {
  const split = body.findIndex(line => line.trim() === '::answer');
  if (split < 0) throw new Error(':::practice needs a ::answer line between prompt and answer');
  return {
    title,
    prompt: renderBlocks(body.slice(0, split)),
    answer: renderBlocks(body.slice(split + 1))
  };
}

function parseTasks(body) {
  return body.map(l => l.trim()).filter(Boolean).map(l => l.replace(/^[-*]\s+/, '')).filter(Boolean);
}

function parseDay(fileName, source) {
  const { meta, body } = parseFrontMatter(source, fileName);
  const fileNum = Number((/^day-(\d+)\.md$/.exec(fileName) || [])[1]);
  if (!Number.isInteger(fileNum) || fileNum !== meta.id) throw new Error('Filename day-NN.md must match front matter id');
  const lines = body.split('\n');
  const sections = [];
  let currentTitle = null;
  let currentLines = [];
  let afterSections = false;
  let example, java, practice, quiz, tasks, takeaway;

  const flushSection = () => {
    if (currentTitle !== null) {
      sections.push({ title: currentTitle, html: renderBlocks(currentLines) });
      currentTitle = null;
      currentLines = [];
    }
  };

  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (line.startsWith('## ')) {
      if (afterSections) throw new Error('A new ## section cannot appear after structured blocks');
      flushSection();
      currentTitle = line.slice(3).trim();
      currentLines = [];
      i++;
      continue;
    }
    const top = /^:::(example|java|practice|quiz|tasks|takeaway)(?:\s+(.*))?$/.exec(line.trim());
    if (top) {
      flushSection();
      afterSections = true;
      const d = readDirective(lines, i);
      const title = (d.arg || '').trim();
      if (d.type === 'quiz') {
        if (title) throw new Error(':::quiz takes no title');
        quiz = parseQuiz(d.body);
      } else if (d.type === 'tasks') {
        if (title) throw new Error(':::tasks takes no title');
        tasks = parseTasks(d.body);
      } else if (d.type === 'takeaway') {
        if (title) throw new Error(':::takeaway takes no title');
        takeaway = d.body.join(' ').trim();
      } else if (d.type === 'practice') {
        practice = parsePractice(d.body, title);
      } else {
        const card = { title, html: renderBlocks(d.body) };
        if (d.type === 'example') example = card;
        if (d.type === 'java') java = card;
      }
      i = d.next;
      continue;
    }
    if (currentTitle !== null) currentLines.push(line);
    else if (line.trim()) throw new Error(`Text outside a ## section: ${line.slice(0, 80)}`);
    i++;
  }
  flushSection();

  return {
    id: meta.id, phase: meta.phase, title: meta.title, lead: meta.lead,
    minutes: meta.minutes, tags: meta.tags, objectives: meta.objectives,
    sections,
    ...(example ? { example } : {}),
    java,
    practice,
    quiz,
    tasks,
    takeaway
  };
}

/* ---------- discover + parse all day files ---------- */
const contentDir = path.join(here, 'content');
const dayFiles = fs.readdirSync(contentDir).filter(f => /^day-\d+\.md$/.test(f)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
const days = [];
for (const file of dayFiles) {
  try { days.push(parseDay(file, fs.readFileSync(path.join(contentDir, file), 'utf8'))); }
  catch (err) { errors.push(`${file}: ${err.message}`); }
}
if (!dayFiles.length) errors.push('No content/day-NN.md files found');

/* ---------- validation ---------- */
const phaseIds = new Set(PHASES.map(p => p.id));
const dayIds = new Set(days.map(d => d.id));
const seen = new Set();
for (let i = 0; i < days.length; i++) {
  const d = days[i];
  const label = `Day ${d.id}`;
  if (seen.has(d.id)) errors.push(`${label}: duplicate id`);
  seen.add(d.id);
  if (d.id !== i + 1) errors.push(`${label}: ids must be consecutive from 1 (found gap or order problem at position ${i + 1})`);
  if (!phaseIds.has(d.phase)) errors.push(`${label}: unknown phase ${d.phase}`);
  for (const k of ['title', 'lead', 'takeaway']) if (typeof d[k] !== 'string' || !d[k].trim()) errors.push(`${label}: missing ${k}`);
  if (!Array.isArray(d.objectives) || d.objectives.length < 2) errors.push(`${label}: objectives`);
  if (!Array.isArray(d.tags) || !d.tags.length) errors.push(`${label}: tags`);
  if (!Number.isFinite(d.minutes)) errors.push(`${label}: minutes`);
  if (!Array.isArray(d.sections) || d.sections.length < 2) errors.push(`${label}: sections`);
  if (!Array.isArray(d.quiz) || d.quiz.length < 2) errors.push(`${label}: quiz`);
  for (const [qi, q] of (d.quiz || []).entries()) {
    if (!q.q || !Array.isArray(q.options) || q.options.length < 2) errors.push(`${label} quiz ${qi + 1}: malformed`);
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= (q.options || []).length) errors.push(`${label} quiz ${qi + 1}: answer out of range`);
    if (!q.explain) errors.push(`${label} quiz ${qi + 1}: missing explain`);
  }
  for (const k of ['practice', 'java']) {
    if (!d[k] || !d[k].title || !(d[k].prompt || d[k].html)) errors.push(`${label}: ${k}`);
  }
  if (!Array.isArray(d.tasks) || !d.tasks.length) errors.push(`${label}: tasks`);
  if (d.example && (!d.example.title || !d.example.html)) errors.push(`${label}: example`);
  const blob = JSON.stringify(d).toLowerCase();
  if (blob.includes('undefined') || blob.includes('[object object]')) warnings.push(`${label}: suspicious placeholder text`);
}
if (days.length < 30) errors.push(`Expected at least 30 days, got ${days.length}`);
for (const ph of PHASES) {
  if (!days.some(d => d.phase === ph.id)) errors.push(`Phase ${ph.id} has no days`);
}
for (const g of GLOSSARY) if (!dayIds.has(g.day)) errors.push(`Glossary '${g.term}': bad day ${g.day}`);
for (const m of JAVA_MAP) if (!dayIds.has(m.day)) errors.push(`Java map '${m.concept}': bad day ${m.day}`);
const dupTerms = GLOSSARY.map(g => g.term).filter((t, i, a) => a.indexOf(t) !== i);
if (dupTerms.length) errors.push(`Duplicate glossary terms: ${dupTerms.join(', ')}`);

/* supported widget ids come from the dispatcher in widgets.js */
const widgetsText = read('widgets.js');
const allowedWidgets = new Set([...widgetsText.matchAll(/kind === '([\w-]+)'\)/g)].map(m => m[1]));
for (const w of usedWidgets) if (!allowedWidgets.has(w)) errors.push(`Unknown widget: ${w}`);
const unusedFigures = [...figureKeys].filter(k => !usedFigures.has(k));
if (unusedFigures.length) warnings.push(`Unused figure(s): ${unusedFigures.join(', ')}`);

const totalMinutes = days.reduce((n, d) => n + d.minutes, 0);
const totalQuiz = days.reduce((n, d) => n + d.quiz.length, 0);
if (!quiet) {
  console.log('--- Content check ---');
  console.log(`days: ${days.length}, phases: ${PHASES.length}, glossary: ${GLOSSARY.length}, formulas: ${FORMULAS.length}, java-map: ${JAVA_MAP.length}, readings: ${READINGS.reduce((n, g) => n + g.items.length, 0)}`);
  console.log(`total minutes: ${totalMinutes}; total quiz: ${totalQuiz}`);
  console.log(`figures used: ${[...usedFigures].join(', ')}`);
  console.log(`widgets used: ${[...usedWidgets].join(', ')}`);
  if (warnings.length) { console.log('WARNINGS:'); warnings.forEach(w => console.log(' - ' + w)); }
}
if (errors.length) {
  console.error('BUILD FAILED');
  errors.forEach(e => console.error(' - ' + e));
  process.exit(1);
}
/* extra warnings are useful in quiet mode too, but on stderr they do not clutter normal output */
if (quiet && warnings.length) warnings.forEach(w => console.error('warning: ' + w));

/* ---------- assemble the single HTML file ---------- */
const script = `(function(){'use strict';
const COURSE_DAYS = ${JSON.stringify(days).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')};
${referenceText}
${widgetsText}
${read('sync.js')}
${read('app.js')}
})();\n`;
if (script.includes('</script')) {
  console.error('BUILD FAILED: inline script contains a closing script tag');
  process.exit(1);
}
let html = read('template.html');
if (!html.includes('/*__STYLES__*/') || !html.includes('/*__SCRIPT__*/')) {
  console.error('BUILD FAILED: template markers missing');
  process.exit(1);
}
html = html.replace('/*__STYLES__*/', () => read('styles.css')).replace('/*__SCRIPT__*/', () => script);
const outFile = path.join(root, 'AI大模型30天理论学习手册.html');
fs.writeFileSync(outFile, html, 'utf8');
if (quiet) console.log(`build ok · ${days.length} days · ${totalQuiz} quiz · ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB`);
else {
  console.log(`Wrote ${outFile}`);
  console.log(`Size: ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB`);
  console.log(`Inline script chars: ${script.length}; CSS chars: ${read('styles.css').length}`);
}
