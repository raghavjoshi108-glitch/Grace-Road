'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createServer } = require('../server.js');

const ROOT = path.resolve(__dirname, '..');

function requestRaw(port, method, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: rawPath
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function assertSecurityHeaders(headers) {
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.equal(headers['x-frame-options'], 'SAMEORIGIN');
}

describe('GraceRoad HTTP server', () => {
  let server;
  let port;

  before(async () => {
    server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(async () => {
    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('GET / returns 200 text/html with GraceRoad, security headers, and no-cache', async () => {
    const res = await requestRaw(port, 'GET', '/');
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'] || '', /^text\/html/i);
    assert.equal(res.headers['cache-control'], 'no-cache');
    assertSecurityHeaders(res.headers);
    assert.match(res.body, /GraceRoad/);
  });

  it('GET /healthz returns 200 application/json with status ok', async () => {
    const res = await requestRaw(port, 'GET', '/healthz');
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'] || '', /^application\/json/i);
    assertSecurityHeaders(res.headers);
    const payload = JSON.parse(res.body);
    assert.equal(payload.status, 'ok');
    assert.equal(payload.app, 'grace-road');
  });

  it('GET /manifest.json returns valid manifest with required fields', async () => {
    const res = await requestRaw(port, 'GET', '/manifest.json');
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'] || '', /^application\/json/i);
    assertSecurityHeaders(res.headers);
    const manifest = JSON.parse(res.body);
    for (const field of ['name', 'short_name', 'icons', 'start_url', 'id']) {
      assert.ok(field in manifest, `manifest missing field: ${field}`);
    }
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
  });

  it('GET /sw.js returns 200 JS with Cache-Control: no-cache', async () => {
    const res = await requestRaw(port, 'GET', '/sw.js');
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'] || '', /javascript/i);
    assert.equal(res.headers['cache-control'], 'no-cache');
    assertSecurityHeaders(res.headers);
  });

  it('GET /icon.svg returns 200 image/svg+xml', async () => {
    const res = await requestRaw(port, 'GET', '/icon.svg');
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'] || '', /^image\/svg\+xml/i);
    assertSecurityHeaders(res.headers);
    assert.match(res.body, /<svg[\s>]/i);
  });

  it('blocks path traversal and forbidden files without leaking contents', async () => {
    const blockedPaths = [
      '/../package.json',
      '/%2e%2e/server.js',
      '/server.js',
      '/package.json',
      '/.gitignore'
    ];
    for (const p of blockedPaths) {
      const res = await requestRaw(port, 'GET', p);
      assert.ok(
        res.statusCode === 403 || res.statusCode === 404,
        `expected 403 or 404 for ${p}, got ${res.statusCode}`
      );
      assert.doesNotMatch(res.body, /createServer|"scripts"|node_modules\//);
    }
  });

  it('returns 405 for non-GET/HEAD requests', async () => {
    const res = await requestRaw(port, 'POST', '/');
    assert.equal(res.statusCode, 405);
    assertSecurityHeaders(res.headers);
  });

  it('returns 404 for unknown asset paths and falls back to index.html for extensionless routes', async () => {
    const assetRes = await requestRaw(port, 'GET', '/does-not-exist.js');
    assert.equal(assetRes.statusCode, 404);
    assertSecurityHeaders(assetRes.headers);

    const routeRes = await requestRaw(port, 'GET', '/some/tab');
    assert.equal(routeRes.statusCode, 200);
    assert.match(routeRes.headers['content-type'] || '', /^text\/html/i);
    assert.match(routeRes.body, /GraceRoad/);
  });

  it('serves audio/*.mp3 with audio/mpeg, Accept-Ranges, and 206 partial content', async () => {
    const res = await requestRaw(port, 'GET', '/audio/dev-0.mp3');
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-type'], 'audio/mpeg');
    assert.equal(res.headers['accept-ranges'], 'bytes');
    assertSecurityHeaders(res.headers);

    const rangeRes = await new Promise((resolve, reject) => {
      const req = require('node:http').request(
        { host: '127.0.0.1', port, method: 'GET', path: '/audio/dev-0.mp3', headers: { Range: 'bytes=0-15' } },
        (r) => {
          const chunks = [];
          r.on('data', (c) => chunks.push(c));
          r.on('end', () => resolve({ statusCode: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(rangeRes.statusCode, 206);
    assert.equal(rangeRes.body.length, 16);
    assert.match(rangeRes.headers['content-range'] || '', /^bytes 0-15\/\d+$/);

    const badAudio = await requestRaw(port, 'GET', '/audio/../server.js');
    assert.equal(badAudio.statusCode, 404);
  });
});

describe('index.html inline scripts', () => {
  it('parses all inline <script> blocks cleanly with vm.Script', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    const inlineBlocks = [];
    let match;

    while ((match = scriptRegex.exec(html)) !== null) {
      const attrs = match[1] || '';
      const code = match[2] || '';
      if (/\bsrc\s*=/i.test(attrs)) continue;
      if (code.trim().length === 0) continue;
      inlineBlocks.push(code);
    }

    assert.ok(inlineBlocks.length > 0, 'expected at least one inline <script> block');
    inlineBlocks.forEach((code, idx) => {
      assert.doesNotThrow(
        () => new vm.Script(code, { filename: `index.html#script-${idx}` }),
        `inline script #${idx} has a syntax error`
      );
    });
  });

  it('uses neural female audio files instead of robotic browser speechSynthesis', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.doesNotMatch(html, /speechSynthesis|SpeechSynthesisUtterance/);
    assert.match(html, /playAudioQueue/);
    assert.match(html, /renderVoicePicker/);
    assert.match(html, /\.\/audio\//);
  });
});

describe('sw.js fetch handler sanity', () => {
  it('skips caching /healthz and non-GET requests, handles normal GET requests', () => {
    const swCode = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const listeners = new Map();

    const sandbox = {
      URL,
      self: {
        addEventListener: (type, handler) => listeners.set(type, handler),
        skipWaiting: () => Promise.resolve(),
        clients: { claim: () => Promise.resolve() }
      },
      caches: {
        open: () => Promise.resolve({ addAll: () => Promise.resolve(), put: () => Promise.resolve() }),
        keys: () => Promise.resolve([]),
        delete: () => Promise.resolve(true),
        match: () => Promise.resolve(undefined)
      },
      fetch: () => Promise.resolve({ status: 200, type: 'basic', clone: () => ({}) })
    };

    vm.runInNewContext(swCode, sandbox, { filename: 'sw.js' });
    const fetchHandler = listeners.get('fetch');
    assert.equal(typeof fetchHandler, 'function', 'sw.js must register a fetch listener');

    const runFetchEvent = (method, url) => {
      let responded = false;
      const event = {
        request: { method, url },
        respondWith: () => {
          responded = true;
        }
      };
      fetchHandler(event);
      return responded;
    };

    assert.equal(runFetchEvent('POST', 'http://localhost/index.html'), false, 'POST must not be intercepted/cached');
    assert.equal(runFetchEvent('GET', 'http://localhost/healthz'), false, '/healthz must not be intercepted/cached');
    assert.equal(runFetchEvent('GET', 'http://localhost/index.html'), true, 'normal GET should be handled by sw.js');
  });
});
