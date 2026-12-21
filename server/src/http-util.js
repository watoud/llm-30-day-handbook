import { isIP } from 'node:net';

export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(body);
}

export function sendError(res, status, code, message, extra = {}, extraHeaders = {}) {
  sendJson(res, status, { error: { code, message }, ...extra }, extraHeaders);
}

export function sendEmpty(res, status, extraHeaders = {}) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end();
}

export function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(html);
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch (_) {
      // A malformed cookie must not turn an unauthenticated request into a 500.
    }
  }
  return out;
}

function isLoopback(address) {
  if (!address) return false;
  if (address === '::1') return true;
  const mapped = address.startsWith('::ffff:') ? address.slice(7) : address;
  return isIP(mapped) === 4 && mapped.startsWith('127.');
}

export function clientIp(req) {
  const remote = req.socket?.remoteAddress || '';
  // Only the local reverse proxy is trusted to supply a forwarding chain.
  // It appends the address it saw, so the right-most valid entry is the
  // value that cannot be supplied by the remote client.
  const forwarded = req.headers['x-forwarded-for'];
  if (isLoopback(remote) && typeof forwarded === 'string' && forwarded.trim()) {
    const hops = forwarded.split(',').map(part => part.trim()).filter(Boolean);
    const nearest = hops[hops.length - 1];
    if (nearest && isIP(nearest)) return nearest;
  }
  return remote || 'unknown';
}

export function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    let tooLarge = false;

    const payloadTooLarge = () => {
      const err = new Error('payload_too_large');
      err.code = 'payload_too_large';
      return err;
    };
    const settleReject = err => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(err);
    };
    const onData = chunk => {
      if (settled || tooLarge) return;
      size += chunk.length;
      if (size > limitBytes) {
        tooLarge = true;
        // Keep consuming (and discarding) the rest of the request so the
        // 413 response can still be written and the connection stays usable.
        settleReject(payloadTooLarge());
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      req.off('data', onData);
      if (settled) return;
      if (tooLarge) {
        settleReject(payloadTooLarge());
        return;
      }
      settled = true;
      resolve(Buffer.concat(chunks));
    };
    const onError = err => settleReject(err);
    const onAborted = () => {
      const err = new Error('request_aborted');
      err.code = 'request_aborted';
      settleReject(err);
    };

    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limitBytes) {
      // Drain instead of destroying the socket so the handler can send a
      // normal 413 JSON response.
      tooLarge = true;
    }

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);

    if (tooLarge) settleReject(payloadTooLarge());
  });
}

export function cookieHeader(name, value, { maxAgeSec, secure, clear = false } = {}) {
  const parts = [
    `${name}=${clear ? '' : encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (secure) parts.push('Secure');
  if (clear) parts.push('Max-Age=0');
  else if (Number.isFinite(maxAgeSec)) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`);
  return parts.join('; ');
}
