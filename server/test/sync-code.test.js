import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, cookieFrom, loginAs } from './helpers.js';
import { hashToken } from '../src/crypto-util.js';

const CODE = 'ABCD-1234';
const CODE_HASH = hashToken('abcd1234');

function withSyncCode(extra = {}) {
  return { config: { syncCodeHash: CODE_HASH, ...extra } };
}

test('health reports whether sync-code login is configured', async () => {
  const off = await startTestServer();
  try {
    const health = await off.request('GET', '/api/health', { originHeader: '' });
    assert.equal(health.res.status, 200);
    assert.equal(health.json.syncConfigured, false);
    assert.equal(health.json.mailConfigured, true);
  } finally {
    await off.close();
  }

  const on = await startTestServer(withSyncCode());
  try {
    const health = await on.request('GET', '/api/health', { originHeader: '' });
    assert.equal(health.res.status, 200);
    assert.equal(health.json.syncConfigured, true);
  } finally {
    await on.close();
  }
});

test('sync-code login normalizes the code, sets the session cookie, and reuses the internal owner', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    const first = await ctx.request('POST', '/api/auth/sync-code', { body: { code: '  Ab-Cd 12-34 ' } });
    assert.equal(first.res.status, 200);
    assert.deepEqual(first.json, { ok: true });
    const cookie = cookieFrom(first);
    assert.match(cookie, /^llm30_session=/);
    const setCookie = first.cookie.find(item => item.startsWith('llm30_session='));
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\//);
    assert.match(setCookie, /Max-Age=2592000/);

    const me = await ctx.request('GET', '/api/auth/me', { cookie, originHeader: '' });
    assert.equal(me.res.status, 200);
    assert.equal(typeof me.json.user.id, 'number');
    assert.equal('email' in me.json.user, false);

    const second = await ctx.request('POST', '/api/auth/sync-code', { body: { code: 'A B C D - 1 2 3 4' } });
    assert.equal(second.res.status, 200);
    const cookie2 = cookieFrom(second);
    const me2 = await ctx.request('GET', '/api/auth/me', { cookie: cookie2, originHeader: '' });
    assert.equal(me2.json.user.id, me.json.user.id);

    const users = ctx.db.prepare('SELECT id FROM users').all();
    assert.equal(users.length, 1);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 2);
  } finally {
    await ctx.close();
  }
});

test('wrong, missing, or non-string sync codes are rejected without a session', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    for (const body of [{ code: 'wrong' }, {}, { code: 123 }, { code: null }]) {
      const res = await ctx.request('POST', '/api/auth/sync-code', { body });
      assert.equal(res.res.status, 401);
      assert.equal(res.json.error.code, 'invalid_code');
      assert.equal(res.cookie.some(item => item.startsWith('llm30_session=')), false);
    }
  } finally {
    await ctx.close();
  }
});

test('sync-code login is unavailable without a configured hash', async () => {
  const ctx = await startTestServer();
  try {
    const res = await ctx.request('POST', '/api/auth/sync-code', { body: { code: 'anything' } });
    assert.equal(res.res.status, 503);
    assert.equal(res.json.error.code, 'sync_unconfigured');
    assert.equal(res.cookie.length, 0);
  } finally {
    await ctx.close();
  }
});

test('sync-code login requires an allowed Origin', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    const noOrigin = await ctx.request('POST', '/api/auth/sync-code', { body: { code: CODE }, originHeader: '' });
    assert.equal(noOrigin.res.status, 403);
    const wrongOrigin = await ctx.request('POST', '/api/auth/sync-code', {
      body: { code: CODE },
      originHeader: 'https://evil.example'
    });
    assert.equal(wrongOrigin.res.status, 403);
    const ok = await ctx.request('POST', '/api/auth/sync-code', { body: { code: CODE } });
    assert.equal(ok.res.status, 200);
  } finally {
    await ctx.close();
  }
});

test('sync-code attempts are rate limited per IP with Retry-After', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    for (let i = 0; i < 10; i++) {
      const wrong = await ctx.request('POST', '/api/auth/sync-code', { body: { code: `wrong-${i}` } });
      assert.equal(wrong.res.status, 401);
    }
    const limited = await ctx.request('POST', '/api/auth/sync-code', { body: { code: CODE } });
    assert.equal(limited.res.status, 429);
    assert.equal(limited.json.error.code, 'rate_limited');
    assert.ok(limited.res.headers.get('retry-after'));
  } finally {
    await ctx.close();
  }
});

test('legacy email login still works alongside the internal sync-code owner', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    const syncLogin = await ctx.request('POST', '/api/auth/sync-code', { body: { code: CODE } });
    const syncMe = await ctx.request('GET', '/api/auth/me', { cookie: cookieFrom(syncLogin), originHeader: '' });

    const legacy = await loginAs(ctx, 'reader@example.com');
    const legacyMe = await ctx.request('GET', '/api/auth/me', { cookie: legacy.cookie, originHeader: '' });
    assert.equal(legacyMe.res.status, 200);
    assert.equal(legacyMe.json.user.email, 'reader@example.com');
    assert.notEqual(legacyMe.json.user.id, syncMe.json.user.id);
  } finally {
    await ctx.close();
  }
});
