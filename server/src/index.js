import http from 'node:http';
import { loadConfig, mailConfigured } from './config.js';
import { openDatabase, cleanupExpired } from './db.js';
import { createMailer } from './mail.js';
import { createApp } from './app.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);
const mailer = createMailer(config);
const app = createApp({ db, config, mailer });

if (!mailConfigured(config) && config.mailTransport !== 'memory') {
  console.error('WARNING: SMTP is not configured. Magic-link login will return 503 until SMTP_URL and MAIL_FROM are set.');
}

const server = http.createServer((req, res) => {
  app.handle(req, res);
});

const cleanupTimer = setInterval(() => {
  try { cleanupExpired(db); } catch (_) {}
}, 15 * 60 * 1000);
cleanupTimer.unref();

server.listen(config.port, config.host, () => {
  console.log(JSON.stringify({
    event: 'listening',
    host: config.host,
    port: config.port,
    mailConfigured: mailConfigured(config)
  }));
});

function shutdown() {
  server.close(() => {
    try { db.close(); } catch (_) {}
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
