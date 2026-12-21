import { loadConfig } from './config.js';
import { openDatabase, cleanupExpired } from './db.js';
import { createMailer } from './mail.js';
import { createApp } from './app.js';
import { createHttpServer } from './http-server.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);
const mailer = createMailer(config);
const app = createApp({ db, config, mailer });

const server = createHttpServer(app);

const cleanupTimer = setInterval(() => {
  try { cleanupExpired(db); } catch (_) {}
}, 15 * 60 * 1000);
cleanupTimer.unref();

server.listen(config.port, config.host, () => {
  console.log(JSON.stringify({
    event: 'listening',
    host: config.host,
    port: config.port,
    syncConfigured: Boolean(config.syncCodeHash)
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
