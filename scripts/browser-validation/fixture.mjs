import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createServer } from 'node:http';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

// Development fixture only. Never contacts a target or runs the model.
const HOST = '127.0.0.1';
const API_PORT = 8000;
const PAGE_PORTS = [8001, 8002];
const MODES = ['ok', 'flagged', 'timeout', 'rate-limit', 'unavailable', 'invalid-json'];
const TIMEOUT_DELAY_MS = 18_000;
const origin = (port) => `http://${HOST}:${port}`;

function send(res, status, body, type = 'application/json', headers = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}
function json(res, status, body, headers) {
  send(res, status, JSON.stringify(body), 'application/json', headers);
}
function createPage() {
  return createServer((req, res) => {
    if (req.method !== 'GET' || !['/', '/other'].includes(req.url?.split('?')[0])) {
      return json(res, 404, { error: 'fixture route not found' });
    }
    send(res, 200, '<!doctype html><html lang="es"><meta charset="utf-8"><title>PhishGuard BVR — fixture local</title><h1>PhishGuard BVR</h1><p>Página sintética local. No contiene phishing real ni solicita datos.</p><a href="/other?fixture=1">Otra ruta del mismo origen</a></html>', 'text/html; charset=utf-8');
  });
}
// Mirror the local FastAPI Firefox CORS contract. A temporary install has a
// per-profile UUID, not the manifest add-on ID. Never reflect arbitrary origins
// or authorize credentials; target URLs remain restricted to synthetic origins.
const firefoxOrigin = /^moz-extension:\/\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function firefoxCors(req, res) {
  const requestOrigin = req.headers.origin;
  const allowed = typeof requestOrigin === 'string' && firefoxOrigin.test(requestOrigin);
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method !== 'OPTIONS') return false;
  const method = req.headers['access-control-request-method'];
  const headers = (req.headers['access-control-request-headers'] ?? '')
    .split(',').map((header) => header.trim().toLowerCase()).filter(Boolean);
  if (!allowed || !['GET', 'POST'].includes(method) ||
      headers.some((header) => header !== 'content-type')) {
    res.writeHead(403);
  } else {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.writeHead(204);
  }
  res.end();
  return true;
}

function createApi(mode, allowed, timeoutMs = TIMEOUT_DELAY_MS) {
  let calls = 0;
  return createServer(async (req, res) => {
    if (firefoxCors(req, res)) return;
    try {
      if (req.method === 'GET' && req.url === '/api/v1/health') {
        return json(res, 200, { status: 'healthy', version: 'bvr-001-fixture' });
      }
      if (req.method !== 'POST' || req.url !== '/api/v1/analyze') {
        return json(res, 404, { error: 'fixture route not found' });
      }
      if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) {
        return json(res, 415, { error: 'expected JSON' });
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size <= 4096) chunks.push(chunk);
      }
      if (size > 4096) return json(res, 413, { error: 'fixture body too large' });
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return json(res, 422, { error: 'invalid JSON' }); }
      // Only accept exact synthetic local origins, never analyze arbitrary websites.
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).length !== 1 || !allowed.has(body.url)) {
        return json(res, 422, { error: 'only fixture origins are accepted' });
      }
      calls++;
      console.log(`[fixture] analyze #${calls} mode=${mode}`);
      if (mode === 'rate-limit') return json(res, 429, { error: 'synthetic rate limit' }, { 'Retry-After': '20' });
      if (mode === 'unavailable') return json(res, 503, { error: 'synthetic unavailable' }, { 'Retry-After': '20' });
      if (mode === 'invalid-json') return send(res, 200, '{invalid');
      if (mode === 'timeout') {
        // Stop waiting if the extension closes the response after its own deadline.
        const controller = new globalThis.AbortController();
        const closed = () => controller.abort();
        res.once('close', closed);
        try { await delay(timeoutMs, undefined, { signal: controller.signal }); }
        catch { return; }
        finally { res.removeListener('close', closed); }
        if (res.destroyed) return;
      }
      const flagged = mode === 'flagged';
      return json(res, 200, {
        url: body.url,
        prediction: flagged ? 'potential_phishing' : 'not_flagged',
        phishing_score: flagged ? 0.9 : 0.1,
        threshold: 0.5,
        calibrated: false,
        model_version: 'bvr-001-fixture',
        features_analyzed: 1,
      });
    } catch {
      if (!res.headersSent && !res.destroyed) json(res, 400, { error: 'fixture request failed' });
      else if (!res.destroyed) res.end();
    }
  });
}
function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}
function close(server) {
  return new Promise((resolve) => {
    if (!server.listening) return resolve();
    server.close(resolve);
    server.closeAllConnections();
  });
}
async function selfTest() {
  const page = createPage();
  try {
    const pagePort = await listen(page, 0);
    const target = `${origin(pagePort)}/`;
    assert.match(await (await globalThis.fetch(target)).text(), /Página sintética local/);
    const expected = { ok: 200, flagged: 200, timeout: 200, 'rate-limit': 429, unavailable: 503, 'invalid-json': 200 };
    for (const mode of MODES) {
      const server = createApi(mode, new Set([target]), 20);
      try {
        const port = await listen(server, 0);
        const base = `${origin(port)}/api/v1`;
        const health = await globalThis.fetch(`${base}/health`);
        assert.equal((await health.json()).status, 'healthy');
        const post = (body) => globalThis.fetch(`${base}/analyze`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const rejected = await post({ url: 'https://example.test/' });
        assert.equal(rejected.status, 422);
        const path = await post({ url: `${target}other?fixture=1` });
        assert.equal(path.status, 422);
        const extensionOrigin = 'moz-extension://01234567-89ab-cdef-0123-456789abcdef';
        const preflight = (origin, method = 'POST', headers = 'content-type') =>
          globalThis.fetch(`${base}/analyze`, {
            method: 'OPTIONS',
            headers: {
              Origin: origin,
              'Access-Control-Request-Method': method,
              'Access-Control-Request-Headers': headers,
            },
          });
        const allowedPreflight = await preflight(extensionOrigin);
        assert.equal(allowedPreflight.status, 204);
        assert.equal(allowedPreflight.headers.get('access-control-allow-origin'), extensionOrigin);
        assert.equal(allowedPreflight.headers.get('access-control-allow-credentials'), null);
        const hostilePreflight = await preflight('https://example.test');
        assert.equal(hostilePreflight.status, 403);
        assert.equal(hostilePreflight.headers.get('access-control-allow-origin'), null);
        assert.equal((await preflight('moz-extension://not-a-uuid')).status, 403);
        assert.equal((await preflight(extensionOrigin, 'DELETE')).status, 403);
        assert.equal((await preflight(extensionOrigin, 'POST', 'authorization')).status, 403);
        const extensionHealth = await globalThis.fetch(`${base}/health`, {
          headers: { Origin: extensionOrigin },
        });
        assert.equal(extensionHealth.headers.get('access-control-allow-origin'), extensionOrigin);
        const result = await post({ url: target });
        assert.equal(result.status, expected[mode]);
        if (mode === 'invalid-json') await assert.rejects(result.json());
        else if (result.ok) {
          const body = await result.json();
          assert.equal(body.url, target);
          assert.equal(body.prediction, mode === 'flagged' ? 'potential_phishing' : 'not_flagged');
          assert.equal(body.model_version, 'bvr-001-fixture');
        } else assert.equal(result.headers.get('retry-after'), '20');
        console.log(`[PASS] fixture ${mode}`);
      } finally { await close(server); }
    }
    console.log('[PASS] BVR-001 fixture self-test (ephemeral loopback ports; no browser).');
  } finally { await close(page); }
}
async function main() {
  const [role, mode = 'ok', ...extra] = process.argv.slice(2);
  if (extra.length || !['pages', 'api', 'self-test'].includes(role) ||
      (role !== 'api' && process.argv.length !== 3) || !MODES.includes(mode)) {
    throw new Error(`Usage: fixture.mjs pages | api [${MODES.join('|')}] | self-test`);
  }
  if (role === 'self-test') return selfTest();
  const servers = [];
  try {
    if (role === 'pages') {
      for (const port of PAGE_PORTS) {
        const server = createPage();
        servers.push(server);
        await listen(server, port);
        console.log(`Fixture page: ${origin(port)}/`);
      }
    } else {
      const server = createApi(mode, new Set(PAGE_PORTS.map((port) => `${origin(port)}/`)));
      servers.push(server);
      await listen(server, API_PORT);
      console.log(`Fixture API: ${origin(API_PORT)}/api/v1 mode=${mode}`);
    }
    console.log('Local synthetic data only. Ctrl+C to stop.');
  } catch (error) {
    await Promise.all(servers.map(close));
    throw error;
  }
  async function stop() { await Promise.all(servers.map(close)); }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
