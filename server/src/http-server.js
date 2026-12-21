import http from 'node:http';
import { sendError } from './http-util.js';

export function createHttpServer(app) {
  const server = http.createServer((req, res) => {
    Promise.resolve(app.handle(req, res)).catch(err => {
      console.error(JSON.stringify({
        event: 'request_unhandled',
        code: err && err.code ? String(err.code) : 'internal'
      }));
      try {
        if (!res.headersSent) sendError(res, 500, 'internal_error', '服务暂时不可用');
        else if (!res.writableEnded) res.end();
      } catch (_) {
        try { res.destroy(); } catch (_) {}
      }
    });
  });

  server.on('clientError', (err, socket) => {
    if (err.code === 'ECONNRESET' || !socket.writable) {
      socket.destroy();
      return;
    }
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });

  return server;
}
