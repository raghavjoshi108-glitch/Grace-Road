'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = __dirname;
const APP_NAME = 'grace-road';
const APP_VERSION = '1.6.0';

const ALLOWED_STATIC_FILES = new Map([
  ['/index.html', { file: 'index.html', cache: 'no-cache' }],
  ['/sw.js', { file: 'sw.js', cache: 'no-cache' }],
  ['/manifest.json', { file: 'manifest.json', cache: 'public, max-age=86400' }],
  ['/icon.svg', { file: 'icon.svg', cache: 'public, max-age=86400' }]
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.css': 'text/css; charset=utf-8',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg'
};

const AUDIO_ROUTE_RE = /^\/audio\/((?:[a-z0-9-]+\/)?[a-z0-9-]+\.mp3)$/;

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
}

function sendJson(res, statusCode, payload, method) {
  const body = JSON.stringify(payload);
  applySecurityHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(method === 'HEAD' ? undefined : body);
}

function sendText(res, statusCode, text, method) {
  applySecurityHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text)
  });
  res.end(method === 'HEAD' ? undefined : text);
}

function serveStaticFile(res, relativeFile, cacheControl, method) {
  const resolved = path.resolve(APP_ROOT, relativeFile);
  if (path.dirname(resolved) !== APP_ROOT && !resolved.startsWith(APP_ROOT + path.sep)) {
    sendText(res, 404, 'Not Found', method);
    return;
  }

  fs.readFile(resolved, (err, data) => {
    if (err) {
      sendText(res, 404, 'Not Found', method);
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    applySecurityHeaders(res);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'Content-Length': data.length
    });
    res.end(method === 'HEAD' ? undefined : data);
  });
}

function serveAudioFile(req, res, filename, method) {
  const audioRoot = path.join(APP_ROOT, 'audio');
  const resolved = path.resolve(audioRoot, filename);
  if (!resolved.startsWith(audioRoot + path.sep)) {
    sendText(res, 404, 'Not Found', method);
    return;
  }

  fs.stat(resolved, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      sendText(res, 404, 'Not Found', method);
      return;
    }

    const total = stats.size;
    const rangeHeader = req.headers.range;
    applySecurityHeaders(res);

    if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
      const start = startStr ? Number.parseInt(startStr, 10) : 0;
      const end = endStr ? Number.parseInt(endStr, 10) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || end >= total || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }

      res.writeHead(206, {
        'Content-Type': 'audio/mpeg',
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=86400',
        'Content-Length': end - start + 1
      });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(resolved, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'audio/mpeg',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=86400',
      'Content-Length': total
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(resolved).pipe(res);
  });
}

function hasDotSegment(pathname) {
  return pathname.split('/').some((segment) => segment.startsWith('.') && segment.length > 0);
}

function createServer() {
  return http.createServer((req, res) => {
    const method = req.method || 'GET';

    if (method !== 'GET' && method !== 'HEAD') {
      applySecurityHeaders(res);
      res.setHeader('Allow', 'GET, HEAD');
      sendText(res, 405, 'Method Not Allowed', method);
      return;
    }

    let pathname;
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      pathname = decodeURIComponent(parsed.pathname);
    } catch {
      sendText(res, 400, 'Bad Request', method);
      return;
    }

    if (pathname === '/healthz') {
      sendJson(res, 200, { status: 'ok', app: APP_NAME, version: APP_VERSION }, method);
      return;
    }

    if (pathname.includes('\0') || pathname.includes('\\') || hasDotSegment(pathname)) {
      sendText(res, 404, 'Not Found', method);
      return;
    }

    if (pathname === '/') {
      serveStaticFile(res, 'index.html', 'no-cache', method);
      return;
    }

    const allowlisted = ALLOWED_STATIC_FILES.get(pathname);
    if (allowlisted) {
      serveStaticFile(res, allowlisted.file, allowlisted.cache, method);
      return;
    }

    const audioMatch = AUDIO_ROUTE_RE.exec(pathname);
    if (audioMatch) {
      serveAudioFile(req, res, audioMatch[1], method);
      return;
    }

    const ext = path.extname(pathname);
    if (ext) {
      sendText(res, 404, 'Not Found', method);
      return;
    }

    // SPA fallback for unknown extensionless GET/HEAD routes
    serveStaticFile(res, 'index.html', 'no-cache', method);
  });
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 8080;
  const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`GraceRoad listening at http://localhost:${PORT}`);
  });
}

module.exports = { createServer };
