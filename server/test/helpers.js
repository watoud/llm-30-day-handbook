import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { openDatabase, checkpointAndClose } from '../src/db.js';
import { createMemoryMailer } from '../src/mail.js';
import { createApp } from '../src/app.js';
import { createHttpServer } from '../src/http-server.js';

export async function startTestServer(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm30-notes-'));
  const dbPath = overrides.dbPath || path.join(dir, 'notes.sqlite');
  const mailer = overrides.mailer || createMemoryMailer();
  const db = openDatabase(dbPath);
  const config = loadConfig({}, {
    port: 0,
    host: '127.0.0.1',
    dbPath,
    appOrigin: 'http://127.0.0.1',
    cookieSecure: false,
    mailTransport: 'memory',
    magicLinkTtlMinutes: overrides.magicLinkTtlMinutes ?? 15,
    sessionDays: 30,
    allowedEmails: overrides.allowedEmails || [],
    syncCodeHash: overrides.syncCodeHash,
    stateMaxBytes: overrides.stateMaxBytes,
    bodyLimitBytes: overrides.bodyLimitBytes,
    ...overrides.config
  });
  const app = createApp({ db, config, mailer });
  const server = createHttpServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  config.appOrigin = origin;

  async function request(method, pathname, { body, cookie, originHeader = origin, headers = {} } = {}) {
    const payload = body == null ? null : JSON.stringify(body);
    const res = await fetch(`${origin}${pathname}`, {
      method,
      headers: {
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
        ...(originHeader ? { Origin: originHeader } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers
      },
      body: payload,
      redirect: 'manual'
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = null; }
    return { res, text, json, cookie: res.headers.getSetCookie?.() || [] };
  }

  async function close() {
    await new Promise(resolve => server.close(resolve));
    checkpointAndClose(db);
  }

  return { dir, dbPath, db, config, mailer, server, origin, request, close, app };
}

export function cookieFrom(response) {
  const cookies = response.cookie || [];
  const session = cookies.find(item => item.startsWith('llm30_session='));
  return session ? session.split(';')[0] : '';
}

export function tokenFromMail(mailer) {
  const last = mailer.sent[mailer.sent.length - 1];
  if (!last) return '';
  const match = /token=([^&\s]+)/.exec(last.text);
  return match ? decodeURIComponent(match[1]) : '';
}

export async function loginAs(ctx, email) {
  const send = await ctx.request('POST', '/api/auth/magic-link', { body: { email } });
  if (send.res.status !== 202) {
    throw new Error(`magic-link failed: ${send.res.status} ${send.text}`);
  }
  const token = tokenFromMail(ctx.mailer);
  const verify = await ctx.request('GET', `/api/auth/verify?token=${encodeURIComponent(token)}`, { originHeader: '' });
  return { send, verify, cookie: cookieFrom(verify), token };
}
