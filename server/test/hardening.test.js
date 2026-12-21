import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { startTestServer, loginAs } from './helpers.js';
import { clientIp } from '../src/http-util.js';
import { createHttpServer } from '../src/http-server.js';

function rawExchange(port, payload) {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => socket.write(payload));
    let data = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => { data += chunk; });
    const finish = () => { socket.destroy(); resolve(data); };
    socket.on('close', finish);
    socket.on('error', finish);
    socket.setTimeout(2000, finish);
  });
}

function chunkedPut(port, origin, cookie, pathname, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: pathname,
      method: 'PUT',
      headers: {
        Origin: origin,
        Cookie: cookie,
        'Content-Type': 'application/json'
      }
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.write(payload.slice(0, 1000));
    req.write(payload.slice(1000));
    req.end();
  });
}

test('a malformed request-target returns 400 and does not crash the server', async () => {
  const ctx = await startTestServer();
  try {
    const raw = await rawExchange(ctx.server.address().port, 'GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
    assert.match(raw, /^HTTP\/1\.1 400 /);
    const health = await ctx.request('GET', '/api/health', { originHeader: '' });
    assert.equal(health.res.status, 200);
  } finally {
    await ctx.close();
  }
});

test('invalid HTTP triggers clientError handling and keeps the server alive', async () => {
  const ctx = await startTestServer();
  try {
    const raw = await rawExchange(ctx.server.address().port, 'GET / HTTP/1.1\r\nHost: x\r\nBad Header\r\n\r\n');
    assert.match(raw, /^HTTP\/1\.1 400 Bad Request/);
    const health = await ctx.request('GET', '/api/health', { originHeader: '' });
    assert.equal(health.res.status, 200);
  } finally {
    await ctx.close();
  }
});

test('createHttpServer catches a rejected async handler and answers 500', async () => {
  const server = createHttpServer({ handle: async () => { throw new Error('boom'); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/x`);
    assert.equal(res.status, 500);
    const json = await res.json();
    assert.equal(json.error.code, 'internal_error');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('clientIp uses the right-most forwarded hop only from a loopback proxy', () => {
  const forwarded = '198.51.100.1, 203.0.113.7';
  assert.equal(clientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': forwarded } }), '203.0.113.7');
  assert.equal(clientIp({ socket: { remoteAddress: '::1' }, headers: { 'x-forwarded-for': forwarded } }), '203.0.113.7');
  assert.equal(clientIp({ socket: { remoteAddress: '::ffff:127.0.0.1' }, headers: { 'x-forwarded-for': forwarded } }), '203.0.113.7');
  assert.equal(clientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '203.0.113.7, not-an-ip' } }), '127.0.0.1');
  assert.equal(clientIp({ socket: { remoteAddress: '198.51.100.20' }, headers: { 'x-forwarded-for': '203.0.113.7' } }), '198.51.100.20');
  assert.equal(clientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }), '127.0.0.1');
});

test('an unauthenticated client cannot bypass the IP limit by prefixing X-Forwarded-For', async () => {
  const ctx = await startTestServer();
  try {
    for (let i = 0; i < 20; i++) {
      const allowed = await ctx.request('POST', '/api/auth/magic-link', {
        body: { email: `xff-${i}@example.com` },
        headers: { 'X-Forwarded-For': `10.1.${i}.1, 203.0.113.77` }
      });
      assert.equal(allowed.res.status, 202);
    }
    const limited = await ctx.request('POST', '/api/auth/magic-link', {
      body: { email: 'xff-over@example.com' },
      headers: { 'X-Forwarded-For': '10.9.9.9, 203.0.113.77' }
    });
    assert.equal(limited.res.status, 429);
    assert.ok(limited.res.headers.get('retry-after'));
  } finally {
    await ctx.close();
  }
});

test('malformed cookie values are treated as unauthenticated instead of returning 500', async () => {
  const ctx = await startTestServer();
  try {
    const headers = { Cookie: 'llm30_session=%E0%A4%A' };
    const me = await ctx.request('GET', '/api/auth/me', { originHeader: '', headers });
    assert.equal(me.res.status, 200);
    assert.deepEqual(me.json, { user: null });

    const notes = await ctx.request('GET', '/api/notes', { originHeader: '', headers });
    assert.equal(notes.res.status, 401);
    assert.equal(notes.json.error.code, 'unauthorized');
  } finally {
    await ctx.close();
  }
});

test('bodies over the limit get a 413 JSON response without disconnecting the server', async () => {
  const ctx = await startTestServer({ config: { bodyLimitBytes: 64 * 1024, stateMaxBytes: 64 * 1024 } });
  try {
    const login = await loginAs(ctx, 'big-body@example.com');

    const declared = await ctx.request('PUT', '/api/notes/1', {
      cookie: login.cookie,
      body: { text: 'a'.repeat(70000), baseRevision: 0 }
    });
    assert.equal(declared.res.status, 413);
    assert.equal(declared.json.error.code, 'payload_too_large');

    const chunked = await chunkedPut(
      ctx.server.address().port,
      ctx.origin,
      login.cookie,
      '/api/notes/2',
      JSON.stringify({ text: 'x'.repeat(70000), baseRevision: 0 })
    );
    assert.equal(chunked.status, 413);
    assert.equal(JSON.parse(chunked.text).error.code, 'payload_too_large');

    const health = await ctx.request('GET', '/api/health', { originHeader: '' });
    assert.equal(health.res.status, 200);
    const after = await ctx.request('PUT', '/api/notes/3', {
      cookie: login.cookie,
      body: { text: 'still works', baseRevision: 0 }
    });
    assert.equal(after.res.status, 200);
  } finally {
    await ctx.close();
  }
});
