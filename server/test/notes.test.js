import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, loginAs } from './helpers.js';

test('notes can be created, listed, updated, and cleared without deleting the row', async () => {
  const ctx = await startTestServer();
  try {
    const login = await loginAs(ctx, 'reader@example.com');
    const created = await ctx.request('PUT', '/api/notes/3', {
      cookie: login.cookie,
      body: { text: 'day 3 note', baseRevision: 0 }
    });
    assert.equal(created.res.status, 200);
    assert.equal(created.json.note.dayId, 3);
    assert.equal(created.json.note.text, 'day 3 note');
    assert.equal(created.json.note.revision, 1);

    const listed = await ctx.request('GET', '/api/notes', { cookie: login.cookie, originHeader: '' });
    assert.equal(listed.json.notes.length, 1);
    assert.equal(listed.json.notes[0].text, 'day 3 note');

    const updated = await ctx.request('PUT', '/api/notes/3', {
      cookie: login.cookie,
      body: { text: 'day 3 updated', baseRevision: 1 }
    });
    assert.equal(updated.json.note.revision, 2);

    const cleared = await ctx.request('PUT', '/api/notes/3', {
      cookie: login.cookie,
      body: { text: '', baseRevision: 2 }
    });
    assert.equal(cleared.res.status, 200);
    assert.equal(cleared.json.note.text, '');
    assert.equal(cleared.json.note.revision, 3);

    const afterClear = await ctx.request('GET', '/api/notes', { cookie: login.cookie, originHeader: '' });
    assert.equal(afterClear.json.notes.length, 1);
    assert.equal(afterClear.json.notes[0].text, '');
    assert.equal(afterClear.json.notes[0].revision, 3);
  } finally {
    await ctx.close();
  }
});

test('stale revision returns 409 with current note', async () => {
  const ctx = await startTestServer();
  try {
    const login = await loginAs(ctx, 'reader@example.com');
    await ctx.request('PUT', '/api/notes/3', { cookie: login.cookie, body: { text: 'one', baseRevision: 0 } });
    const conflict = await ctx.request('PUT', '/api/notes/3', {
      cookie: login.cookie,
      body: { text: 'two', baseRevision: 0 }
    });
    assert.equal(conflict.res.status, 409);
    assert.equal(conflict.json.error.code, 'conflict');
    assert.equal(conflict.json.current.text, 'one');
    assert.equal(conflict.json.current.revision, 1);
  } finally {
    await ctx.close();
  }
});

test('retrying the same text after a lost response is not a false conflict at the data layer', async () => {
  const ctx = await startTestServer();
  try {
    const login = await loginAs(ctx, 'reader@example.com');
    const first = await ctx.request('PUT', '/api/notes/4', {
      cookie: login.cookie,
      body: { text: 'same text', baseRevision: 0 }
    });
    assert.equal(first.res.status, 200);
    const retry = await ctx.request('PUT', '/api/notes/4', {
      cookie: login.cookie,
      body: { text: 'same text', baseRevision: 0 }
    });
    assert.equal(retry.res.status, 409);
    assert.equal(retry.json.current.text, 'same text');
    assert.equal(retry.json.current.revision, 1);
  } finally {
    await ctx.close();
  }
});

test('invalid day, revision, json, and oversized notes are rejected', async () => {
  const ctx = await startTestServer();
  try {
    const login = await loginAs(ctx, 'reader@example.com');
    const badDay = await ctx.request('PUT', '/api/notes/99', {
      cookie: login.cookie,
      body: { text: 'x', baseRevision: 0 }
    });
    assert.equal(badDay.res.status, 400);

    for (const oddDay of ['1e1', '3.0', '0x1e', '%2B3']) {
      const rejected = await ctx.request('PUT', `/api/notes/${oddDay}`, {
        cookie: login.cookie,
        body: { text: 'x', baseRevision: 0 }
      });
      assert.equal(rejected.res.status, 400);
      assert.equal(rejected.json.error.code, 'invalid_day');
    }

    const badRev = await ctx.request('PUT', '/api/notes/1', {
      cookie: login.cookie,
      body: { text: 'x', baseRevision: 1.5 }
    });
    assert.equal(badRev.res.status, 400);

    const badJson = await fetch(`${ctx.origin}/api/notes/1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: ctx.origin, Cookie: login.cookie },
      body: '{not json'
    });
    assert.equal(badJson.status, 400);

    const tooLong = await ctx.request('PUT', '/api/notes/1', {
      cookie: login.cookie,
      body: { text: 'a'.repeat(16001), baseRevision: 0 }
    });
    assert.equal(tooLong.res.status, 413);
  } finally {
    await ctx.close();
  }
});

test('concurrent puts on the same revision allow only one success', async () => {
  const ctx = await startTestServer();
  try {
    const login = await loginAs(ctx, 'reader@example.com');
    await ctx.request('PUT', '/api/notes/5', { cookie: login.cookie, body: { text: 'base', baseRevision: 0 } });
    const [a, b] = await Promise.all([
      ctx.request('PUT', '/api/notes/5', { cookie: login.cookie, body: { text: 'from-a', baseRevision: 1 } }),
      ctx.request('PUT', '/api/notes/5', { cookie: login.cookie, body: { text: 'from-b', baseRevision: 1 } })
    ]);
    const statuses = [a.res.status, b.res.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const listed = await ctx.request('GET', '/api/notes', { cookie: login.cookie, originHeader: '' });
    assert.equal(listed.json.notes[0].revision, 2);
    assert.ok(['from-a', 'from-b'].includes(listed.json.notes[0].text));
  } finally {
    await ctx.close();
  }
});

test('accounts cannot read or write each other notes', async () => {
  const ctx = await startTestServer();
  try {
    const a = await loginAs(ctx, 'a@example.com');
    await ctx.request('PUT', '/api/notes/3', { cookie: a.cookie, body: { text: 'A private', baseRevision: 0 } });
    const b = await loginAs(ctx, 'b@example.com');
    const bList = await ctx.request('GET', '/api/notes', { cookie: b.cookie, originHeader: '' });
    assert.deepEqual(bList.json.notes, []);
    const bWrite = await ctx.request('PUT', '/api/notes/3', {
      cookie: b.cookie,
      body: { text: 'B note', baseRevision: 0 }
    });
    assert.equal(bWrite.res.status, 200);
    const aList = await ctx.request('GET', '/api/notes', { cookie: a.cookie, originHeader: '' });
    assert.equal(aList.json.notes[0].text, 'A private');
    const anon = await ctx.request('GET', '/api/notes', { originHeader: '' });
    assert.equal(anon.res.status, 401);
  } finally {
    await ctx.close();
  }
});

test('cross-device style updates are visible to the same account', async () => {
  const ctx = await startTestServer();
  try {
    const deviceA = await loginAs(ctx, 'reader@example.com');
    await ctx.request('PUT', '/api/notes/3', { cookie: deviceA.cookie, body: { text: 'from A', baseRevision: 0 } });
    const deviceB = await loginAs(ctx, 'reader@example.com');
    const seenByB = await ctx.request('GET', '/api/notes', { cookie: deviceB.cookie, originHeader: '' });
    assert.equal(seenByB.json.notes[0].text, 'from A');
    await ctx.request('PUT', '/api/notes/3', {
      cookie: deviceB.cookie,
      body: { text: 'from B', baseRevision: seenByB.json.notes[0].revision }
    });
    const seenByA = await ctx.request('GET', '/api/notes', { cookie: deviceA.cookie, originHeader: '' });
    assert.equal(seenByA.json.notes[0].text, 'from B');
    await ctx.request('PUT', '/api/notes/3', {
      cookie: deviceA.cookie,
      body: { text: '', baseRevision: seenByA.json.notes[0].revision }
    });
    const clearedForB = await ctx.request('GET', '/api/notes', { cookie: deviceB.cookie, originHeader: '' });
    assert.equal(clearedForB.json.notes[0].text, '');
  } finally {
    await ctx.close();
  }
});
