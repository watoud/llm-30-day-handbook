import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, cookieFrom } from './helpers.js';
import { hashToken } from '../src/crypto-util.js';

const CODE = 'ABCD-1234';
const CODE_HASH = hashToken('abcd1234');

function withSyncCode(extra = {}) {
  return { config: { syncCodeHash: CODE_HASH, ...extra } };
}

function emptyState() {
  return { completed: {}, notes: {}, answers: {}, checks: {} };
}

function fullState() {
  return {
    completed: { 1: true, 2: false, 30: true },
    notes: { 1: '第 1 天笔记', 30: '' },
    answers: { '1:0': 2, '30:1': 0 },
    checks: { 1: { 0: true, 1: false }, 30: { 2: true } }
  };
}

async function loginWithCode(ctx) {
  const res = await ctx.request('POST', '/api/auth/sync-code', { body: { code: CODE } });
  assert.equal(res.res.status, 200);
  return cookieFrom(res);
}

test('state starts empty, can be created with an empty state, then updated', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    const cookie = await loginWithCode(ctx);

    const initial = await ctx.request('GET', '/api/state', { cookie, originHeader: '' });
    assert.equal(initial.res.status, 200);
    assert.deepEqual(initial.json, { state: null, revision: 0, updatedAt: null });

    const empty = emptyState();
    const created = await ctx.request('PUT', '/api/state', {
      cookie,
      body: { state: empty, baseRevision: 0 }
    });
    assert.equal(created.res.status, 200);
    assert.equal(created.json.revision, 1);
    assert.deepEqual(created.json.state, empty);
    assert.ok(Number.isFinite(Date.parse(created.json.updatedAt)));

    const state = fullState();
    const updated = await ctx.request('PUT', '/api/state', {
      cookie,
      body: { state, baseRevision: 1 }
    });
    assert.equal(updated.res.status, 200);
    assert.equal(updated.json.revision, 2);
    assert.deepEqual(updated.json.state, state);
    assert.ok(Date.parse(updated.json.updatedAt) >= Date.parse(created.json.updatedAt));

    const fetched = await ctx.request('GET', '/api/state', { cookie, originHeader: '' });
    assert.equal(fetched.res.status, 200);
    assert.deepEqual(fetched.json, {
      state,
      revision: 2,
      updatedAt: updated.json.updatedAt
    });
  } finally {
    await ctx.close();
  }
});

test('stale revisions return 409 with the current state, and a missing row only accepts baseRevision 0', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    const cookie = await loginWithCode(ctx);
    const state = fullState();
    const first = await ctx.request('PUT', '/api/state', { cookie, body: { state, baseRevision: 0 } });
    assert.equal(first.res.status, 200);

    const other = emptyState();
    other.notes[2] = 'conflicting change';
    const conflict = await ctx.request('PUT', '/api/state', { cookie, body: { state: other, baseRevision: 0 } });
    assert.equal(conflict.res.status, 409);
    assert.equal(conflict.json.error.code, 'conflict');
    assert.deepEqual(conflict.json.state, state);
    assert.equal(conflict.json.revision, 1);
    assert.equal(conflict.json.updatedAt, first.json.updatedAt);

    const fetched = await ctx.request('GET', '/api/state', { cookie, originHeader: '' });
    assert.deepEqual(fetched.json.state, state);
    assert.equal(fetched.json.revision, 1);
  } finally {
    await ctx.close();
  }

  const fresh = await startTestServer(withSyncCode());
  try {
    const cookie = await loginWithCode(fresh);
    const missing = await fresh.request('PUT', '/api/state', { cookie, body: { state: fullState(), baseRevision: 1 } });
    assert.equal(missing.res.status, 409);
    assert.equal(missing.json.error.code, 'conflict');
    assert.equal(missing.json.state, null);
    assert.equal(missing.json.revision, 0);
    assert.equal(missing.json.updatedAt, null);
  } finally {
    await fresh.close();
  }
});

test('concurrent state puts at the same revision allow only one success', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    const cookie = await loginWithCode(ctx);
    const first = await ctx.request('PUT', '/api/state', { cookie, body: { state: emptyState(), baseRevision: 0 } });
    assert.equal(first.json.revision, 1);

    const stateA = fullState();
    const stateB = fullState();
    stateB.notes[1] = 'changed by B';
    stateB.completed[2] = true;
    const [a, b] = await Promise.all([
      ctx.request('PUT', '/api/state', { cookie, body: { state: stateA, baseRevision: 1 } }),
      ctx.request('PUT', '/api/state', { cookie, body: { state: stateB, baseRevision: 1 } })
    ]);
    assert.deepEqual([a.res.status, b.res.status].sort(), [200, 409]);
    const winner = a.res.status === 200 ? a : b;
    const loser = a.res.status === 409 ? a : b;

    const fetched = await ctx.request('GET', '/api/state', { cookie, originHeader: '' });
    assert.equal(fetched.json.revision, 2);
    assert.deepEqual(fetched.json.state, winner.json.state);
    assert.equal(loser.json.error.code, 'conflict');
    assert.equal(loser.json.revision, 2);
    assert.deepEqual(loser.json.state, fetched.json.state);
    assert.equal(loser.json.updatedAt, fetched.json.updatedAt);
  } finally {
    await ctx.close();
  }
});

test('invalid state shapes and revisions are rejected without creating a row', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    const cookie = await loginWithCode(ctx);
    const invalidStates = [
      [],
      null,
      'not-an-object',
      { completed: {}, notes: {}, answers: {} },
      { ...emptyState(), extra: {} },
      { ...emptyState(), completed: [] },
      { ...emptyState(), completed: { 1: 'true' } },
      { ...emptyState(), completed: { 0: true } },
      { ...emptyState(), notes: { 1: 42 } },
      { ...emptyState(), notes: { 31: 'x' } },
      { ...emptyState(), notes: { '01': 'x' } },
      { ...emptyState(), notes: ['x'] },
      { ...emptyState(), answers: { '1-0': 1 } },
      { ...emptyState(), answers: { '31:0': 1 } },
      { ...emptyState(), answers: { '1:0': 1.5 } },
      { ...emptyState(), answers: { '1:0': '2' } },
      { ...emptyState(), checks: { 1: true } },
      { ...emptyState(), checks: { 1: { 0: 'yes' } } },
      { ...emptyState(), checks: { 1: [true] } },
      { ...emptyState(), checks: { 31: { 0: true } } }
    ];
    for (const state of invalidStates) {
      const res = await ctx.request('PUT', '/api/state', { cookie, body: { state, baseRevision: 0 } });
      assert.equal(res.res.status, 400, `expected invalid_state for ${JSON.stringify(state)}`);
      assert.equal(res.json.error.code, 'invalid_state');
    }

    for (const baseRevision of [-1, 1.5, '0', null]) {
      const res = await ctx.request('PUT', '/api/state', {
        cookie,
        body: { state: emptyState(), baseRevision }
      });
      assert.equal(res.res.status, 400);
      assert.equal(res.json.error.code, 'invalid_revision');
    }

    const fetched = await ctx.request('GET', '/api/state', { cookie, originHeader: '' });
    assert.deepEqual(fetched.json, { state: null, revision: 0, updatedAt: null });
  } finally {
    await ctx.close();
  }
});

test('states over STATE_MAX_BYTES are rejected with 413', async () => {
  const ctx = await startTestServer(withSyncCode({ stateMaxBytes: 1024 }));
  try {
    const cookie = await loginWithCode(ctx);
    const tooLarge = { ...emptyState(), notes: { 1: 'x'.repeat(2000) } };
    const rejected = await ctx.request('PUT', '/api/state', { cookie, body: { state: tooLarge, baseRevision: 0 } });
    assert.equal(rejected.res.status, 413);
    assert.equal(rejected.json.error.code, 'state_too_large');

    const ok = { ...emptyState(), notes: { 1: 'x'.repeat(300) } };
    const accepted = await ctx.request('PUT', '/api/state', { cookie, body: { state: ok, baseRevision: 0 } });
    assert.equal(accepted.res.status, 200);
    assert.equal(accepted.json.revision, 1);
  } finally {
    await ctx.close();
  }
});

test('state API requires a session and Origin on writes', async () => {
  const ctx = await startTestServer(withSyncCode());
  try {
    const anonymousGet = await ctx.request('GET', '/api/state', { originHeader: '' });
    assert.equal(anonymousGet.res.status, 401);
    assert.equal(anonymousGet.json.error.code, 'unauthorized');

    const anonymousPut = await ctx.request('PUT', '/api/state', {
      body: { state: emptyState(), baseRevision: 0 }
    });
    assert.equal(anonymousPut.res.status, 401);

    const cookie = await loginWithCode(ctx);
    const noOrigin = await ctx.request('PUT', '/api/state', {
      cookie,
      originHeader: '',
      body: { state: emptyState(), baseRevision: 0 }
    });
    assert.equal(noOrigin.res.status, 403);
  } finally {
    await ctx.close();
  }
});

test('study state survives a database reopen and the sync-code owner is reused', async () => {
  const first = await startTestServer(withSyncCode());
  const dbPath = first.dbPath;
  let second = null;
  try {
    const cookie = await loginWithCode(first);
    const me = await first.request('GET', '/api/auth/me', { cookie, originHeader: '' });
    const state = fullState();
    const saved = await first.request('PUT', '/api/state', { cookie, body: { state, baseRevision: 0 } });
    assert.equal(saved.json.revision, 1);
    await first.close();

    second = await startTestServer({ dbPath, config: { syncCodeHash: CODE_HASH } });
    const withOldCookie = await second.request('GET', '/api/state', { cookie, originHeader: '' });
    assert.equal(withOldCookie.res.status, 200);
    assert.deepEqual(withOldCookie.json.state, state);
    assert.equal(withOldCookie.json.revision, 1);

    const cookie2 = await loginWithCode(second);
    const me2 = await second.request('GET', '/api/auth/me', { cookie: cookie2, originHeader: '' });
    assert.equal(me2.json.user.id, me.json.user.id);

    const fetched = await second.request('GET', '/api/state', { cookie: cookie2, originHeader: '' });
    assert.equal(fetched.res.status, 200);
    assert.deepEqual(fetched.json.state, state);
    assert.equal(fetched.json.revision, 1);
  } finally {
    if (second) {
      await second.close();
    } else {
      try { await first.close(); } catch (_) {}
    }
  }
});
