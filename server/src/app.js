import fs from 'node:fs';
import { URL } from 'node:url';
import {
  addDays,
  addMinutes,
  hashToken,
  isValidEmail,
  normalizeEmail,
  nowIso,
  randomToken,
  safeEqualHex
} from './crypto-util.js';
import { cleanupExpired, pingDatabase, withImmediateTransaction } from './db.js';
import {
  clientIp,
  cookieHeader,
  parseCookies,
  readBody,
  sendEmpty,
  sendError,
  sendHtml,
  sendJson
} from './http-util.js';
import { loginMailContent } from './mail.js';
import { mailConfigured } from './config.js';
import { createRateLimiter } from './rate-limit.js';

const SESSION_COOKIE = 'llm30_session';
// Not a valid email address, so the legacy magic-link flow can never create or
// sign in to this internal account.
const SYNC_OWNER_EMAIL = '__llm30_sync_owner__';
const STATE_KEYS = ['completed', 'notes', 'answers', 'checks'];
const DAY_KEY_RE = /^[1-9][0-9]?$/;
const INDEX_KEY_RE = /^(?:0|[1-9][0-9]*)$/;
const ANSWER_KEY_RE = /^([1-9][0-9]?):((?:0|[1-9][0-9]*))$/;

function logEvent(event, extra = {}) {
  const safe = { event, ...extra };
  console.log(JSON.stringify(safe));
}

function publicNote(row) {
  return {
    dayId: row.day_id,
    text: row.body,
    revision: row.revision,
    updatedAt: row.updated_at
  };
}

function originAllowed(req, config) {
  const origin = req.headers.origin;
  if (!origin) return false;
  return origin === config.appOrigin;
}

function requireMutationOrigin(req, res, config) {
  if (originAllowed(req, config)) return true;
  sendError(res, 403, 'forbidden', '请求来源不被允许');
  return false;
}

function normalizeSyncCode(value) {
  if (typeof value !== 'string') return null;
  return value.trim().toLowerCase().replace(/[\s-]+/g, '');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDayKey(value, config) {
  if (!DAY_KEY_RE.test(value)) return false;
  const day = Number(value);
  return day >= config.minDayId && day <= config.maxDayId;
}

function isIndexKey(value) {
  return INDEX_KEY_RE.test(value) && Number.isSafeInteger(Number(value));
}

function isValidStudyState(state, config) {
  if (!isPlainObject(state)) return false;
  const topKeys = Object.keys(state);
  if (topKeys.length !== STATE_KEYS.length) return false;
  for (const key of STATE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(state, key) || !isPlainObject(state[key])) return false;
  }

  for (const [dayKey, value] of Object.entries(state.completed)) {
    if (!isDayKey(dayKey, config) || typeof value !== 'boolean') return false;
  }
  for (const [dayKey, value] of Object.entries(state.notes)) {
    if (!isDayKey(dayKey, config) || typeof value !== 'string' || value.length > config.noteMaxChars) return false;
  }
  for (const [key, value] of Object.entries(state.answers)) {
    const match = ANSWER_KEY_RE.exec(key);
    if (!match || !isDayKey(match[1], config) || !isIndexKey(match[2]) || !Number.isSafeInteger(value)) return false;
  }
  for (const [dayKey, dayChecks] of Object.entries(state.checks)) {
    if (!isDayKey(dayKey, config) || !isPlainObject(dayChecks)) return false;
    for (const [indexKey, value] of Object.entries(dayChecks)) {
      if (!isIndexKey(indexKey) || typeof value !== 'boolean') return false;
    }
  }
  return true;
}

function getSessionUser(db, req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const row = db.prepare(`
    SELECT sessions.token_hash, sessions.user_id, sessions.expires_at, users.email
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
  `).get(hashToken(token));
  if (!row) return null;
  if (row.expires_at <= nowIso()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
    return null;
  }
  return {
    id: row.user_id,
    email: row.email,
    tokenHash: row.token_hash,
    internal: row.email === SYNC_OWNER_EMAIL
  };
}

function parseJsonBody(buffer) {
  if (!buffer.length) return {};
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch (_) {
    const err = new Error('invalid_json');
    err.code = 'invalid_json';
    throw err;
  }
}

function genericVerifyErrorPage() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>登录链接无效</title>
</head>
<body>
  <p>登录链接无效或已过期。请回到学习手册重新申请登录链接。</p>
  <p><a href="/">返回手册</a></p>
</body>
</html>`;
}

export function createApp({ db, config, mailer }) {
  const emailLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 });
  const ipLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });
  const syncCodeLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });

  async function handle(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch (_) {
      sendError(res, 400, 'invalid_request', '请求地址无效');
      return;
    }
    const pathname = url.pathname;
    const method = req.method || 'GET';

    try {
      if (method === 'GET' && pathname === '/api/health') {
        let dbOk = false;
        try { dbOk = pingDatabase(db); } catch (_) { dbOk = false; }
        const mailOk = mailer.configured !== false && mailConfigured(config);
        const payload = {
          ok: dbOk,
          db: dbOk,
          mailConfigured: mailOk,
          syncConfigured: Boolean(config.syncCodeHash)
        };
        sendJson(res, dbOk ? 200 : 503, payload);
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const user = getSessionUser(db, req);
        const publicUser = user
          ? (user.internal ? { id: user.id } : { id: user.id, email: user.email })
          : null;
        sendJson(res, 200, { user: publicUser });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/magic-link') {
        if (!requireMutationOrigin(req, res, config)) return;
        let body;
        try {
          body = parseJsonBody(await readBody(req, config.bodyLimitBytes));
        } catch (err) {
          if (err.code === 'payload_too_large') {
            sendError(res, 413, 'payload_too_large', '请求体过大');
            return;
          }
          sendError(res, 400, 'invalid_json', '请求格式不正确');
          return;
        }
        const email = normalizeEmail(body && body.email);
        if (!isValidEmail(email)) {
          sendError(res, 400, 'invalid_email', '请输入有效的邮箱地址');
          return;
        }
        const ip = clientIp(req);
        const emailLimit = emailLimiter.check(`email:${email}`);
        const ipLimit = ipLimiter.check(`ip:${ip}`);
        if (!emailLimit.allowed || !ipLimit.allowed) {
          const retryAfterSec = Math.max(emailLimit.retryAfterSec, ipLimit.retryAfterSec, 1);
          sendError(res, 429, 'rate_limited', '请求过于频繁，请稍后再试', {}, { 'Retry-After': String(retryAfterSec) });
          return;
        }
        if (mailer.configured === false || !mailConfigured(config)) {
          logEvent('mail_not_configured');
          sendError(res, 503, 'mail_unavailable', '当前环境未配置发信，无法发送登录链接');
          return;
        }
        const allowed = !config.allowedEmails.length || config.allowedEmails.includes(email);
        if (allowed) {
          cleanupExpired(db);
          const raw = randomToken(32);
          const created = new Date();
          db.prepare(`
            INSERT INTO login_tokens (token_hash, email, expires_at, consumed_at, created_at)
            VALUES (?, ?, ?, NULL, ?)
          `).run(hashToken(raw), email, addMinutes(created, config.magicLinkTtlMinutes).toISOString(), created.toISOString());
          const verifyUrl = `${config.appOrigin}/api/auth/verify?token=${encodeURIComponent(raw)}`;
          try {
            await mailer.send({ to: email, ...loginMailContent(verifyUrl, config.magicLinkTtlMinutes) });
            logEvent('magic_link_sent');
          } catch (_) {
            logEvent('magic_link_send_failed');
            sendError(res, 503, 'mail_failed', '登录链接发送失败，请稍后重试');
            return;
          }
        } else {
          logEvent('magic_link_skipped');
        }
        sendJson(res, 202, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/sync-code') {
        if (!requireMutationOrigin(req, res, config)) return;
        if (!config.syncCodeHash) {
          sendError(res, 503, 'sync_unconfigured', '当前环境未配置同步码登录');
          return;
        }
        const ipLimit = syncCodeLimiter.check(`ip:${clientIp(req)}`);
        if (!ipLimit.allowed) {
          sendError(res, 429, 'rate_limited', '请求过于频繁，请稍后再试', {}, {
            'Retry-After': String(Math.max(ipLimit.retryAfterSec, 1))
          });
          return;
        }
        let body;
        try {
          body = parseJsonBody(await readBody(req, config.bodyLimitBytes));
        } catch (err) {
          if (err.code === 'payload_too_large') {
            sendError(res, 413, 'payload_too_large', '请求体过大');
            return;
          }
          sendError(res, 400, 'invalid_json', '请求格式不正确');
          return;
        }
        const normalized = normalizeSyncCode(body && body.code);
        if (!normalized || !safeEqualHex(hashToken(normalized), config.syncCodeHash)) {
          sendError(res, 401, 'invalid_code', '同步码无效');
          return;
        }

        const now = nowIso();
        const session = withImmediateTransaction(db, () => {
          let owner = db.prepare('SELECT id FROM users WHERE email = ?').get(SYNC_OWNER_EMAIL);
          if (!owner) {
            db.prepare('INSERT INTO users (email, created_at) VALUES (?, ?)').run(SYNC_OWNER_EMAIL, now);
            owner = db.prepare('SELECT id FROM users WHERE email = ?').get(SYNC_OWNER_EMAIL);
          }
          const sessionRaw = randomToken(32);
          const expires = addDays(new Date(), config.sessionDays).toISOString();
          db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
            hashToken(sessionRaw), owner.id, expires, now
          );
          return { sessionRaw, maxAgeSec: config.sessionDays * 24 * 60 * 60 };
        });
        sendJson(res, 200, { ok: true }, {
          'Set-Cookie': cookieHeader(SESSION_COOKIE, session.sessionRaw, {
            maxAgeSec: session.maxAgeSec,
            secure: config.cookieSecure
          })
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/verify') {
        const token = url.searchParams.get('token') || '';
        if (!token) {
          sendHtml(res, 400, genericVerifyErrorPage(), { 'Referrer-Policy': 'no-referrer' });
          return;
        }
        const tokenHash = hashToken(token);
        const now = nowIso();
        const result = withImmediateTransaction(db, () => {
          const row = db.prepare('SELECT token_hash, email, expires_at, consumed_at FROM login_tokens WHERE token_hash = ?').get(tokenHash);
          if (!row || row.consumed_at || row.expires_at <= now) return null;
          db.prepare('UPDATE login_tokens SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL').run(now, tokenHash);
          let user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(row.email);
          if (!user) {
            db.prepare('INSERT INTO users (email, created_at) VALUES (?, ?)').run(row.email, now);
            user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(row.email);
          }
          const sessionRaw = randomToken(32);
          const expires = addDays(new Date(), config.sessionDays).toISOString();
          db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
            hashToken(sessionRaw), user.id, expires, now
          );
          return { sessionRaw, maxAgeSec: config.sessionDays * 24 * 60 * 60 };
        });
        if (!result) {
          sendHtml(res, 400, genericVerifyErrorPage(), { 'Referrer-Policy': 'no-referrer' });
          return;
        }
        res.writeHead(303, {
          Location: '/',
          'Referrer-Policy': 'no-referrer',
          'Set-Cookie': cookieHeader(SESSION_COOKIE, result.sessionRaw, {
            maxAgeSec: result.maxAgeSec,
            secure: config.cookieSecure
          }),
          'Cache-Control': 'no-store'
        });
        res.end();
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        if (!requireMutationOrigin(req, res, config)) return;
        const user = getSessionUser(db, req);
        if (user) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(user.tokenHash);
        sendEmpty(res, 204, {
          'Set-Cookie': cookieHeader(SESSION_COOKIE, '', { secure: config.cookieSecure, clear: true })
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/state') {
        const user = getSessionUser(db, req);
        if (!user) {
          sendError(res, 401, 'unauthorized', '请先登录');
          return;
        }
        const row = db.prepare(`
          SELECT state_json, revision, updated_at
          FROM study_state
          WHERE user_id = ?
        `).get(user.id);
        if (!row) {
          sendJson(res, 200, { state: null, revision: 0, updatedAt: null });
          return;
        }
        sendJson(res, 200, {
          state: JSON.parse(row.state_json),
          revision: row.revision,
          updatedAt: row.updated_at
        });
        return;
      }

      if (method === 'PUT' && pathname === '/api/state') {
        if (!requireMutationOrigin(req, res, config)) return;
        const user = getSessionUser(db, req);
        if (!user) {
          sendError(res, 401, 'unauthorized', '请先登录');
          return;
        }
        let body;
        try {
          body = parseJsonBody(await readBody(req, config.bodyLimitBytes));
        } catch (err) {
          if (err.code === 'payload_too_large') {
            sendError(res, 413, 'payload_too_large', '请求体过大');
            return;
          }
          sendError(res, 400, 'invalid_json', '请求格式不正确');
          return;
        }
        if (!isPlainObject(body)) {
          sendError(res, 400, 'invalid_body', '请求格式不正确');
          return;
        }
        if (!Number.isSafeInteger(body.baseRevision) || body.baseRevision < 0) {
          sendError(res, 400, 'invalid_revision', '版本号无效');
          return;
        }
        if (!isPlainObject(body.state)) {
          sendError(res, 400, 'invalid_state', '学习记录格式不正确');
          return;
        }
        const serialized = JSON.stringify(body.state);
        if (Buffer.byteLength(serialized, 'utf8') > config.stateMaxBytes) {
          sendError(res, 413, 'state_too_large', '学习记录超过大小限制');
          return;
        }
        if (!isValidStudyState(body.state, config)) {
          sendError(res, 400, 'invalid_state', '学习记录格式不正确');
          return;
        }

        const outcome = withImmediateTransaction(db, () => {
          const current = db.prepare(`
            SELECT state_json, revision, updated_at
            FROM study_state
            WHERE user_id = ?
          `).get(user.id);
          const now = nowIso();
          if (!current) {
            if (body.baseRevision !== 0) return { conflict: true, row: null };
            db.prepare(`
              INSERT INTO study_state (user_id, state_json, revision, updated_at)
              VALUES (?, ?, 1, ?)
            `).run(user.id, serialized, now);
            return { conflict: false, revision: 1, updatedAt: now };
          }
          if (current.revision !== body.baseRevision) return { conflict: true, row: current };
          const revision = current.revision + 1;
          db.prepare(`
            UPDATE study_state
            SET state_json = ?, revision = ?, updated_at = ?
            WHERE user_id = ?
          `).run(serialized, revision, now, user.id);
          return { conflict: false, revision, updatedAt: now };
        });

        if (outcome.conflict) {
          sendJson(res, 409, {
            error: { code: 'conflict', message: '云端学习记录已更新，请先处理冲突' },
            state: outcome.row ? JSON.parse(outcome.row.state_json) : null,
            revision: outcome.row ? outcome.row.revision : 0,
            updatedAt: outcome.row ? outcome.row.updated_at : null
          });
          return;
        }
        sendJson(res, 200, {
          state: body.state,
          revision: outcome.revision,
          updatedAt: outcome.updatedAt
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/notes') {
        const user = getSessionUser(db, req);
        if (!user) {
          sendError(res, 401, 'unauthorized', '请先登录');
          return;
        }
        const rows = db.prepare(`
          SELECT day_id, body, revision, updated_at
          FROM notes
          WHERE user_id = ?
          ORDER BY day_id ASC
        `).all(user.id);
        sendJson(res, 200, { notes: rows.map(publicNote) });
        return;
      }

      const noteMatch = /^\/api\/notes\/([^/]+)$/.exec(pathname);
      if (method === 'PUT' && noteMatch) {
        if (!requireMutationOrigin(req, res, config)) return;
        const user = getSessionUser(db, req);
        if (!user) {
          sendError(res, 401, 'unauthorized', '请先登录');
          return;
        }
        if (!/^[0-9]+$/.test(noteMatch[1])) {
          sendError(res, 400, 'invalid_day', '日期编号无效');
          return;
        }
        const dayId = Number(noteMatch[1]);
        if (!Number.isSafeInteger(dayId) || dayId < config.minDayId || dayId > config.maxDayId) {
          sendError(res, 400, 'invalid_day', '日期编号无效');
          return;
        }
        let body;
        try {
          body = parseJsonBody(await readBody(req, config.bodyLimitBytes));
        } catch (err) {
          if (err.code === 'payload_too_large') {
            sendError(res, 413, 'payload_too_large', '请求体过大');
            return;
          }
          sendError(res, 400, 'invalid_json', '请求格式不正确');
          return;
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendError(res, 400, 'invalid_body', '请求格式不正确');
          return;
        }
        if (typeof body.text !== 'string') {
          sendError(res, 400, 'invalid_text', '笔记必须是文本');
          return;
        }
        if (body.text.length > config.noteMaxChars) {
          sendError(res, 413, 'note_too_long', '笔记超过长度限制');
          return;
        }
        if (!Number.isInteger(body.baseRevision) || body.baseRevision < 0) {
          sendError(res, 400, 'invalid_revision', '版本号无效');
          return;
        }

        const outcome = withImmediateTransaction(db, () => {
          const current = db.prepare(`
            SELECT day_id, body, revision, updated_at
            FROM notes
            WHERE user_id = ? AND day_id = ?
          `).get(user.id, dayId);
          const now = nowIso();
          if (!current) {
            if (body.baseRevision !== 0) {
              return { conflict: true, current: null };
            }
            db.prepare(`
              INSERT INTO notes (user_id, day_id, body, revision, updated_at)
              VALUES (?, ?, ?, 1, ?)
            `).run(user.id, dayId, body.text, now);
            return {
              conflict: false,
              note: { day_id: dayId, body: body.text, revision: 1, updated_at: now }
            };
          }
          if (current.revision !== body.baseRevision) {
            return { conflict: true, current };
          }
          const nextRevision = current.revision + 1;
          db.prepare(`
            UPDATE notes
            SET body = ?, revision = ?, updated_at = ?
            WHERE user_id = ? AND day_id = ?
          `).run(body.text, nextRevision, now, user.id, dayId);
          return {
            conflict: false,
            note: { day_id: dayId, body: body.text, revision: nextRevision, updated_at: now }
          };
        });

        if (outcome.conflict) {
          sendJson(res, 409, {
            error: { code: 'conflict', message: '云端笔记已更新，请先处理冲突' },
            current: outcome.current ? publicNote(outcome.current) : null
          });
          return;
        }
        sendJson(res, 200, { note: publicNote(outcome.note) });
        return;
      }

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html') && config.staticHtmlPath) {
        const html = fs.readFileSync(config.staticHtmlPath, 'utf8');
        sendHtml(res, 200, html);
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendError(res, 404, 'not_found', '接口不存在');
        return;
      }

      sendError(res, 404, 'not_found', '未找到');
    } catch (err) {
      logEvent('request_failed', { code: err && err.code ? String(err.code) : 'internal' });
      if (!res.headersSent) sendError(res, 500, 'internal_error', '服务暂时不可用');
    }
  }

  return { handle, sessionCookie: SESSION_COOKIE };
}
