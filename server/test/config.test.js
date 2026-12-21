import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { hashToken } from '../src/crypto-util.js';

test('cookieSecure follows an https appOrigin unless explicitly configured', () => {
  assert.equal(loadConfig({}, { appOrigin: 'http://example.test', mailTransport: 'memory' }).cookieSecure, false);
  assert.equal(loadConfig({}, { appOrigin: 'https://example.test', mailTransport: 'memory' }).cookieSecure, true);

  // An explicit value always wins over the appOrigin-derived default.
  assert.equal(loadConfig({}, { appOrigin: 'https://example.test', mailTransport: 'memory', cookieSecure: false }).cookieSecure, false);
  assert.equal(loadConfig({ APP_ORIGIN: 'https://example.test', COOKIE_SECURE: 'false' }, { mailTransport: 'memory' }).cookieSecure, false);
  assert.equal(loadConfig({ APP_ORIGIN: 'http://example.test', COOKIE_SECURE: 'yes' }, { mailTransport: 'memory' }).cookieSecure, true);
  assert.equal(loadConfig({ APP_ORIGIN: 'https://example.test', COOKIE_SECURE: '' }, { mailTransport: 'memory' }).cookieSecure, true);
});

test('loadConfig normalizes a valid origin and accepts port 0', () => {
  const config = loadConfig({ APP_ORIGIN: 'https://Example.test/' }, { mailTransport: 'memory' });
  assert.equal(config.appOrigin, 'https://example.test');
  assert.equal(loadConfig({}, { port: 0 }).port, 0);
});

test('loadConfig rejects invalid numeric and origin settings before startup', () => {
  assert.throws(() => loadConfig({}, { port: 'abc' }), /PORT/);
  assert.throws(() => loadConfig({}, { port: 70000 }), /PORT/);
  assert.throws(() => loadConfig({ SESSION_DAYS: 'abc' }), /SESSION_DAYS/);
  assert.throws(() => loadConfig({ SESSION_DAYS: '0' }), /SESSION_DAYS/);
  assert.throws(() => loadConfig({ MAGIC_LINK_TTL_MINUTES: '0' }), /MAGIC_LINK_TTL_MINUTES/);
  assert.throws(() => loadConfig({ MAGIC_LINK_TTL_MINUTES: 'abc' }), /MAGIC_LINK_TTL_MINUTES/);
  assert.throws(() => loadConfig({}, { bodyLimitBytes: 'x' }), /BODY_LIMIT_BYTES/);
  assert.throws(() => loadConfig({}, { noteMaxChars: 0 }), /NOTE_MAX_CHARS/);
  assert.throws(() => loadConfig({ APP_ORIGIN: 'not a url' }), /APP_ORIGIN/);
  assert.throws(() => loadConfig({ APP_ORIGIN: 'ftp://example.test' }), /APP_ORIGIN/);
  assert.throws(() => loadConfig({ APP_ORIGIN: 'https://example.test/path' }), /APP_ORIGIN/);
  assert.throws(() => loadConfig({ COOKIE_SECURE: 'maybe' }), /COOKIE_SECURE/);
  assert.throws(() => loadConfig({ MAIL_TRANSPORT: 'not-a-transport' }), /MAIL_TRANSPORT/);
});

test('state and sync-code configuration defaults and validation', () => {
  const config = loadConfig({}, { mailTransport: 'memory' });
  assert.equal(config.syncCodeHash, '');
  assert.ok(config.stateMaxBytes >= 512 * 1024);
  assert.ok(config.stateMaxBytes <= 1024 * 1024);
  assert.ok(config.bodyLimitBytes >= 1024 * 1024);
  assert.ok(config.stateMaxBytes <= config.bodyLimitBytes);

  const hash = hashToken('sync-code');
  assert.equal(loadConfig({}, { mailTransport: 'memory', syncCodeHash: hash }).syncCodeHash, hash);
  assert.throws(() => loadConfig({ SYNC_CODE_HASH: 'a'.repeat(63) }), /SYNC_CODE_HASH/);
  assert.throws(() => loadConfig({ SYNC_CODE_HASH: 'A'.repeat(64) }), /SYNC_CODE_HASH/);
  assert.throws(() => loadConfig({}, { stateMaxBytes: 0 }), /STATE_MAX_BYTES/);
  assert.throws(() => loadConfig({}, { stateMaxBytes: 3 * 1024 * 1024 }), /STATE_MAX_BYTES/);
});
