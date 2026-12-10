'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_BODY = 64 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/**
 * HTTP server for the UI. It can start, stop and delete containers, so it:
 *  - listens on loopback only (enforced by the caller's host),
 *  - rejects requests whose Host header is not loopback (DNS rebinding),
 *  - requires a per-launch token on every API call (cross-site requests
 *    from other pages in the browser cannot read or send it).
 */
function createServer({ api, port, token = crypto.randomBytes(24).toString('hex'), log = console }) {
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);

  const server = http.createServer(async (req, res) => {
    setSecurityHeaders(res);
    if (!allowedHosts.has(req.headers.host)) return sendJson(res, 421, fail('Bad Host header'));

    const url = new URL(req.url, `http://${req.headers.host}`);
    if (!url.pathname.startsWith('/api/')) return serveStatic(url.pathname, token, res);

    const supplied = req.headers['x-cd-token'] || url.searchParams.get('token');
    if (!safeEqual(supplied, token)) return sendJson(res, 403, fail('Missing or invalid token'));

    const found = api.match(req.method, url.pathname);
    if (!found) return sendJson(res, 404, fail('Not found'));
    if (found.methodNotAllowed) return sendJson(res, 405, fail('Method not allowed'));

    const { route, params } = found;
    try {
      if (route.kind === 'stream') {
        return route.handler({ params, query: url.searchParams, req, res });
      }
      const body = req.method === 'POST' ? await readJson(req) : undefined;
      const data = await route.handler({ params, query: url.searchParams, body });
      sendJson(res, 200, { success: true, data, error: null });
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) log.error(`[${req.method} ${url.pathname}]`, err.message);
      if (res.headersSent) return res.end();
      sendJson(res, status, fail(status === 500 ? 'Internal error' : err.message));
    }
  });

  return { server, token };
}

function serveStatic(pathname, token, res) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 404, fail('Not found'));
  fs.readFile(file, (err, buf) => {
    if (err) return sendJson(res, 404, fail('Not found'));
    const ext = path.extname(file);
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    if (ext === '.html') {
      res.setHeader('Cache-Control', 'no-store');
      return res.end(buf.toString('utf8').replace('__CD_TOKEN__', token));
    }
    res.end(buf);
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = req.headers['content-type'] || '';
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      if (!type.startsWith('application/json')) {
        return reject(Object.assign(new Error('Expected application/json'), { status: 415 }));
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'",
  );
}

const fail = (error) => ({ success: false, data: null, error });

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

module.exports = { createServer };
