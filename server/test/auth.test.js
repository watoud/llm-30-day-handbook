import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, loginAs, tokenFromMail, cookieFrom } from './helpers.js';
import { hashToken } from '../src/crypto-util.js';
import { openDatabase } from '../src/db.js';

test('health reports database availability', async () => {
  const ctx = await startTestServer();
  try {
    const { res, json } = await ctx.request('GET', '/api/health', { originHeader: '' });
    assert.equal(res.status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.db, true);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  } finally {
    await ctx.close();
  }
});

test('magic link is issued for a valid email and unknown/known responses match', async () => {
  const ctx = await startTestServer();
  try {
    const first = await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'Reader@Example.com' } });
    assert.equal(first.res.status, 202);
    assert.deepEqual(first.json, { ok: true });
    assert.equal(ctx.mailer.sent.length, 1);
    assert.match(ctx.mailer.sent[0].text, /\/api\/auth\/verify\?token=/);

    const login = await loginAs(ctx, 'reader@example.com');
    assert.equal(login.verify.res.status, 303);
    assert.equal(login.verify.res.headers.get('location'), '/');

    const known = await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'reader@example.com' } });
    const unknown = await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'nobody@example.com' } });
    assert.equal(known.res.status, 202);
    assert.equal(unknown.res.status, 202);
    assert.deepEqual(known.json, unknown.json);
  } finally {
    await ctx.close();
  }
});

test('invalid email is rejected and missing origin is forbidden', async () => {
  const ctx = await startTestServer();
  try {
    const bad = await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'not-an-email' } });
    assert.equal(bad.res.status, 400);
    assert.equal(bad.json.error.code, 'invalid_email');

    const noOrigin = await ctx.request('POST', '/api/auth/magic-link', {
      body: { email: 'reader@example.com' },
      originHeader: ''
    });
    assert.equal(noOrigin.res.status, 403);
  } finally {
    await ctx.close();
  }
});

test('verify rejects expired, reused, and forged tokens', async () => {
  const ctx = await startTestServer({ magicLinkTtlMinutes: 15 });
  try {
    await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'reader@example.com' } });
    const token = tokenFromMail(ctx.mailer);
    const first = await ctx.request('GET', `/api/auth/verify?token=${encodeURIComponent(token)}`, { originHeader: '' });
    assert.equal(first.res.status, 303);
    assert.equal(first.res.headers.get('referrer-policy'), 'no-referrer');

    const reused = await ctx.request('GET', `/api/auth/verify?token=${encodeURIComponent(token)}`, { originHeader: '' });
    assert.equal(reused.res.status, 400);
    assert.equal(reused.res.headers.get('referrer-policy'), 'no-referrer');
    assert.match(reused.text, /无效或已过期/);
    assert.doesNotMatch(reused.text, /reader@example.com/);

    const forged = await ctx.request('GET', '/api/auth/verify?token=forged-token-value', { originHeader: '' });
    assert.equal(forged.res.status, 400);

    await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'expire@example.com' } });
    const expireToken = tokenFromMail(ctx.mailer);
    ctx.db.prepare('UPDATE login_tokens SET expires_at = ? WHERE token_hash = ?').run(
      '2000-01-01T00:00:00.000Z',
      hashToken(expireToken)
    );
    const expired = await ctx.request('GET', `/api/auth/verify?token=${encodeURIComponent(expireToken)}`, { originHeader: '' });
    assert.equal(expired.res.status, 400);
  } finally {
    await ctx.close();
  }
});

test('session cookie flags, refresh, and logout', async () => {
  const ctx = await startTestServer();
  try {
    const login = await loginAs(ctx, 'reader@example.com');
    const setCookie = (login.verify.cookie || []).find(item => item.startsWith('llm30_session='));
    assert.ok(setCookie);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\//);
    assert.doesNotMatch(setCookie, /Secure/i);

    const me = await ctx.request('GET', '/api/auth/me', { cookie: login.cookie, originHeader: '' });
    assert.equal(me.res.status, 200);
    assert.equal(me.json.user.email, 'reader@example.com');

    const again = await ctx.request('GET', '/api/auth/me', { cookie: login.cookie, originHeader: '' });
    assert.equal(again.json.user.email, 'reader@example.com');

    const logout = await ctx.request('POST', '/api/auth/logout', { cookie: login.cookie });
    assert.equal(logout.res.status, 204);
    const cleared = (logout.cookie || []).find(item => item.startsWith('llm30_session='));
    assert.match(cleared, /Max-Age=0/);

    const after = await ctx.request('GET', '/api/auth/me', { cookie: login.cookie, originHeader: '' });
    assert.equal(after.json.user, null);

    const notes = await ctx.request('GET', '/api/notes', { cookie: login.cookie, originHeader: '' });
    assert.equal(notes.res.status, 401);
    assert.equal(notes.json.error.code, 'unauthorized');
  } finally {
    await ctx.close();
  }
});

test('allowlist still returns the same accepted response', async () => {
  const ctx = await startTestServer({ allowedEmails: ['allowed@example.com'] });
  try {
    const allowed = await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'allowed@example.com' } });
    const blocked = await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'other@example.com' } });
    assert.equal(allowed.res.status, 202);
    assert.equal(blocked.res.status, 202);
    assert.deepEqual(allowed.json, blocked.json);
    assert.equal(ctx.mailer.sent.length, 1);
    assert.equal(ctx.mailer.sent[0].to, 'allowed@example.com');
  } finally {
    await ctx.close();
  }
});

test('magic link is rate limited', async () => {
  const ctx = await startTestServer();
  try {
    let last;
    for (let i = 0; i < 6; i++) {
      last = await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'reader@example.com' } });
    }
    assert.equal(last.res.status, 429);
    assert.equal(last.json.error.code, 'rate_limited');
    assert.ok(last.res.headers.get('retry-after'));
  } finally {
    await ctx.close();
  }
});

test('unauthenticated notes access is rejected', async () => {
  const ctx = await startTestServer();
  try {
    const list = await ctx.request('GET', '/api/notes', { originHeader: '' });
    assert.equal(list.res.status, 401);
    const put = await ctx.request('PUT', '/api/notes/3', { body: { text: 'secret', baseRevision: 0 } });
    assert.equal(put.res.status, 401);
  } finally {
    await ctx.close();
  }
});

test('login tokens are stored hashed', async () => {
  const ctx = await startTestServer();
  try {
    await ctx.request('POST', '/api/auth/magic-link', { body: { email: 'reader@example.com' } });
    const token = tokenFromMail(ctx.mailer);
    const rows = ctx.db.prepare('SELECT token_hash FROM login_tokens').all();
    assert.equal(rows.length, 1);
    assert.notEqual(rows[0].token_hash, token);
    assert.equal(rows[0].token_hash, hashToken(token));
  } finally {
    await ctx.close();
  }
});

test('session survives database reopen', async () => {
  const ctx = await startTestServer();
  const dbPath = ctx.dbPath;
  try {
    const login = await loginAs(ctx, 'reader@example.com');
    await ctx.request('PUT', '/api/notes/3', { cookie: login.cookie, body: { text: 'persist me', baseRevision: 0 } });
    await ctx.close();

    const db = openDatabase(dbPath);
    const note = db.prepare('SELECT body, revision FROM notes WHERE day_id = 3').get();
    assert.equal(note.body, 'persist me');
    assert.equal(note.revision, 1);
    db.close();
  } catch (err) {
    try { await ctx.close(); } catch (_) {}
    throw err;
  }
});
