import process from 'node:process';
import console from 'node:console';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// A fresh test-only browser profile. NEVER attach to a user's existing browser.
// This copy grants the existing OPTIONAL permissions for the synthetic fixture;
// production output stays unmodified, and explicit consent is initially absent.
const dir = mkdtempSync(join(tmpdir(), 'phishguard-links-'));
const extension = join(dir, 'extension');
const profile = join(dir, 'profile');
const output = resolve(process.argv[2] ?? '.output/link-browser-validation');
mkdirSync(output, { recursive: true });
cpSync(resolve('.output/chrome-mv3'), extension, { recursive: true });
const manifestPath = join(extension, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
assert.equal(manifest.content_scripts, undefined);
assert.ok(!manifest.permissions.includes('scripting'));
manifest.permissions.push('tabs', 'scripting');
manifest.optional_permissions = manifest.optional_permissions.filter(
  (p) => !['tabs', 'scripting'].includes(p),
);
manifest.host_permissions.push(...manifest.optional_host_permissions);
delete manifest.optional_host_permissions;
writeFileSync(manifestPath, JSON.stringify(manifest));
const base = 8010;
const mail = `http://127.0.0.1:${base}`;
const risk = `http://127.0.0.1:${base + 1}`;
const safe = `http://127.0.0.1:${base + 2}`;
const failureOrigin = `http://127.0.0.1:${base + 3}`;
const calls = [];
let submitted = 0;
const loginHtml =
  '<!doctype html><meta charset="utf-8"><title>Local form fixture</title><h1>Local synthetic forms</h1>' +
  '<form action="/submit?private-action"><input type=password name=credential value=private-password></form>' +
  '<form action="https://login.example.invalid/secret?private-action"><input type=password name=credential value=private-password>' +
  '<input type=password></form>' +
  '<form action="mailto:private@example.invalid"><input type=password></form>' +
  '<form hidden action="/submit"><input type=password></form>' +
  '<form action="/submit"><input type=text></form>';
const servers = [];
let child;
const connections = [];
const html = `<!doctype html><meta charset="utf-8"><title>Webmail fixture | PhishGuard AI</title><style>
*{box-sizing:border-box}body{margin:0;font:15px system-ui;color:#172d32;background:#f4f7f8}header{background:#123b40;color:white;padding:19px 30px;font-weight:700;font-size:21px}header span{float:right;font-size:12px;font-weight:400;background:#30666c;padding:6px 12px;border-radius:20px}main{display:grid;grid-template-columns:220px 1fr;min-height:780px}aside{background:white;border-right:1px solid #dfe7ea;padding:28px 20px}aside div{padding:10px 12px;margin:6px 0;border-radius:9px}aside .active{background:#d9f0e9;color:#175a4b;font-weight:600}.panel{padding:34px 46px;max-width:980px}.label{font-size:12px;color:#577276;letter-spacing:1px;font-weight:700}article{background:white;border:1px solid #dfe7ea;border-radius:15px;padding:24px;margin-top:22px;box-shadow:0 4px 12px #20363808}h1{font-size:27px;margin:5px 0 15px}h2{font-size:20px;margin-top:8px}a{color:#17665f;font-weight:600;display:inline-block}p{line-height:1.55}.meta{color:#657b80;font-size:13px}.safe{margin-top:24px}.note{font-size:12px;color:#657b80}
</style><header>Correo de prueba <span>ENTORNO SINTÉTICO · SIN DATOS REALES</span></header><main><aside><div class="active">Bandeja de entrada</div><div>Enviados</div><div>Borradores</div><div>Archivados</div></aside><div class="panel"><div class="label">BANDEJA DE ENTRADA / MENSAJE DE PRUEBA</div><h1>Revisión de enlaces</h1><article id="message"><div class="meta">Remitente ficticio · Hoy</div><h2>Aviso de revisión</h2><p>Este mensaje contiene un enlace de demostración que la API de prueba clasificará como posible riesgo.</p><p><a id="risk" href="${risk}/preview?sample=private-fixture#fragment">Consultar aviso de prueba</a></p><p class="safe">Enlace sin señales detectadas: <a id="safe" href="${safe}/welcome?fixture=1">Ayuda de la aplicación</a></p></article><p class="note">Las respuestas del modelo son ficticias y proceden de una API local de pruebas.</p></div></main>`;
const intelligenceHtml = `<!doctype html><meta charset="utf-8"><meta http-equiv="x-dns-prefetch-control" content="off"><title>Webmail fixture | PhishGuard AI</title>
<style>body{margin:0;background:#f4f7f8;color:#172d32;font:15px system-ui}header{background:#123b40;color:white;padding:20px 36px;font-weight:700;font-size:21px}main{margin:24px auto;width:850px;background:white;border:1px solid #dfe7ea;border-radius:16px;padding:24px 60px}h2{margin:0 0 16px}p{margin:24px 0;min-height:44px}a{color:#17665f;font-weight:600;display:inline-block}small{color:#657b80}</style>
<header>Correo de prueba · PhishGuard AI</header><main><h2>Inteligencia de destino</h2><small>Enlaces sintéticos. Ningún destino se visita.</small>
<p>Texto y destino: <a id="mismatch" href="${risk}/private?secret=1#fragment">https://example.test</a></p>
<p>Marca declarada: <a id="brand" href="${safe}/private">PayPal</a></p>
<p>Dominio parecido: <a id="imitation" href="https://pay-pal.test/private">Consultar</a></p>
<p>Dominio internacional: <a id="idn" href="https://xn--bcher-kva.test/private">Ver información</a></p>
<p>Destino oculto: <a id="shortener" href="https://bit.ly/fixture-only">Leer aviso</a></p>
<p>Sin señales: <a id="clean" href="${safe}/welcome">Ayuda</a></p>
<p>Alojamiento compartido: <a id="hosting" href="https://sites.google.com/view/private">Página compartida</a></p>
</main>`;
async function listen(port, handler) {
  const server = createServer(handler);
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', ok);
  });
  servers.push(server);
}
async function until(fn, timeout = 20000) {
  const end = Date.now() + timeout;
  let error;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) {
      error = e;
    }
    await delay(150);
  }
  throw new Error('Timed out waiting for fixture state: ' + String(error ?? ''));
}
async function cdp(url) {
  const ws = new globalThis.WebSocket(url);
  connections.push(ws);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const requests = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    const waiter = requests.get(m.id);
    if (!waiter) return;
    requests.delete(m.id);
    if (m.error) waiter.reject(new Error(m.error.message));
    else waiter.resolve(m.result);
  });
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const ticket = ++id;
      requests.set(ticket, { resolve, reject });
      ws.send(JSON.stringify({ id: ticket, method, params }));
    });
}
const evalJs = async (call, expression) => {
  const result = await call('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails)
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
};
function* nodes(node) {
  yield node;
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) yield* nodes(child);
}
const text = (tree, needle) => [...nodes(tree)].some((node) => node.nodeValue?.includes(needle));
async function click(call, x, y) {
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await call('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    clickCount: 1,
  });
  await call('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x,
    y,
    button: 'left',
    clickCount: 1,
  });
}
async function screenshot(call, name) {
  const result = await call('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(output, name + '.png'), Buffer.from(result.data, 'base64'));
}
try {
  // Refuse to replace an already-running API; EADDRINUSE is a clean failure.
  await listen(8000, (req, res) => {
    if (req.method === 'GET' && req.url === '/api/v1/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'healthy', version: 'synthetic-fixture' }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/api/v1/analyze') {
      res.writeHead(404);
      res.end();
      return;
    }
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      let value;
      try {
        value = JSON.parse(body).url;
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
      calls.push(value);
      if (value === failureOrigin + '/') {
        res.writeHead(503);
        res.end();
        return;
      }
      const flagged = value === risk + '/';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          url: value,
          prediction: flagged ? 'potential_phishing' : 'not_flagged',
          phishing_score: flagged ? 0.9 : 0.1,
          threshold: 0.5,
          model_version: 'synthetic-fixture',
          calibrated: false,
          features_analyzed: 1,
        }),
      );
    });
  });
  await listen(base, (req, res) => {
    if (req.url?.startsWith('/submit')) submitted++;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      req.url?.startsWith('/forms')
        ? loginHtml
        : req.url?.startsWith('/empty')
          ? '<title>Empty fixture</title><p>No links</p>'
          : req.url?.startsWith('/intelligence')
            ? intelligenceHtml
            : req.url?.startsWith('/failure')
              ? `<title>Unavailable API fixture</title><a href="${failureOrigin}/test?x=private">Test unavailable</a>`
              : html,
    );
  });
  for (const port of [base + 1, base + 2])
    await listen(port, (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Synthetic destination. No real data.');
    });
  const executable =
    process.env.PHISHGUARD_CHROMIUM ??
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  assert.ok(
    existsSync(executable),
    'Set PHISHGUARD_CHROMIUM to a test-capable Chromium executable',
  );
  child = spawn(
    executable,
    [
      `--user-data-dir=${profile}`,
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      '--headless=new',
      '--remote-debugging-port=0',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-default-apps',
      '--no-first-run',
      '--disable-component-update',
      '--window-size=1280,900',
      mail,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
  );
  let stderr = '';
  child.stderr.on('data', (v) => {
    stderr += v;
  });
  const debugFile = join(profile, 'DevToolsActivePort');
  await until(() => existsSync(debugFile));
  const port = readFileSync(debugFile, 'utf8').split(/\r?\n/)[0];
  const targets = () =>
    globalThis.fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  const target = await until(async () =>
    (await targets()).find((x) => x.type === 'page' && x.url.startsWith(mail)),
  );
  const page = await cdp(target.webSocketDebuggerUrl);
  await page('Page.enable');
  await page('DOM.enable');
  const tree = async () => (await page('DOM.getDocument', { depth: -1, pierce: true })).root;
  const rect = await until(() =>
    evalJs(
      page,
      `JSON.stringify(document.querySelector('#risk').getBoundingClientRect().toJSON())`,
    ),
  );
  await delay(500);
  assert.deepEqual(calls, [], 'Disabled by default');
  const bg = await until(async () => {
    for (const candidate of (await targets()).filter(
      (x) => x.type === 'service_worker' && x.url.endsWith('/background.js'),
    )) {
      const call = await cdp(candidate.webSocketDebuggerUrl);
      if ((await evalJs(call, 'chrome.runtime?.getManifest?.()?.name ?? null')) === manifest.name)
        return call;
    }
  }, 12000).catch((e) => {
    throw new Error(
      'PhishGuard worker unavailable in isolated browser: ' + e.message + '\n' + stderr.slice(-900),
    );
  });
  await evalJs(
    bg,
    `chrome.storage.local.set({'phishguard:pageLinkScanEnabled':true,'phishguard:interfaceLanguage':'es'})`,
  );
  await until(async () => calls.length === 2 && text(await tree(), 'Posible phishing'));
  assert.ok(text(await tree(), 'PhishGuard AI'), 'Branded warning visible');
  assert.equal(
    [...nodes(await tree())].filter((n) => n.attributes?.includes('data-phishguard-seal')).length,
    1,
    'Only the flagged link has the selected protection seal',
  );
  assert.deepEqual(new Set(calls), new Set([risk + '/', safe + '/']));
  assert.equal(
    await evalJs(
      page,
      `JSON.stringify(document.querySelector('#risk').getBoundingClientRect().toJSON())`,
    ),
    rect,
    'No layout shift',
  );
  await screenshot(page, 'webmail-marcado');
  // Exercise the real toolbar popup on the already-active synthetic webmail tab.
  async function openPopup() {
    await evalJs(bg, 'chrome.action.openPopup()');
    const target = await until(
      async () => (await targets()).find((x) => x.url.endsWith('/popup.html')),
      10000,
    );
    const popup = await cdp(target.webSocketDebuggerUrl);
    await popup('Page.enable');
    await until(() => evalJs(popup, "!!document.querySelector('.popup-header')"));
    if ((await evalJs(popup, 'document.documentElement.lang')) !== 'es') {
      await evalJs(popup, "document.querySelector('.language-switcher__button').click()");
      await until(() =>
        evalJs(popup, "!!document.querySelector('.language-switcher__option[lang=es]')"),
      );
      await evalJs(popup, "document.querySelector('.language-switcher__option[lang=es]').click()");
      await until(() => evalJs(popup, "document.documentElement.lang==='es'"));
    }
    await until(() => evalJs(popup, "!!document.querySelector('.scan-button:not(:disabled)')"));
    return popup;
  }
  async function clickText(popup, label) {
    await evalJs(
      popup,
      `[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(label)}).click()`,
    );
  }
  async function closePopup(popup) {
    try {
      await evalJs(popup, 'window.close()');
    } catch {
      /* The target is destroyed on close. */
    }
    await until(async () => !(await targets()).some((x) => x.url.endsWith('/popup.html')));
  }
  const popup = await openPopup();
  await screenshot(popup, 'popup-inicio');
  const beforeCenter = calls.length;
  await clickText(popup, 'Centro de protección');
  await until(() => evalJs(popup, "document.querySelectorAll('.protection__stat').length===6"));
  assert.deepEqual(
    await evalJs(
      popup,
      "[...document.querySelectorAll('.protection__stat strong')].map(e=>Number(e.textContent))",
    ),
    [2, 1, 0, 0, 0, 0],
  );
  assert.ok((await evalJs(popup, 'document.body.innerText')).includes('Posible phishing'));
  assert.ok(!(await evalJs(popup, 'document.body.innerText')).includes('private-fixture'));
  await screenshot(popup, 'centro-proteccion');
  await evalJs(
    popup,
    "document.querySelector('.protection__list').scrollIntoView({block:'start'})",
  );
  await screenshot(popup, 'centro-proteccion-detalle');
  async function selectFilter(value, target = popup) {
    await evalJs(
      target,
      `(()=>{const s=document.querySelector('.protection__filter');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
  }
  await selectFilter('notFlagged');
  await until(() =>
    evalJs(
      popup,
      "document.querySelectorAll('.protection__list article').length===1 && !document.querySelector('.protection__list article button')",
    ),
  );
  await selectFilter('pending');
  await until(() =>
    evalJs(popup, "document.querySelectorAll('.protection__list article').length===0"),
  );
  await selectFilter('flagged');
  await until(() =>
    evalJs(
      popup,
      "document.querySelectorAll('.protection__list article').length===1 && !!document.querySelector('.protection__list article button')",
    ),
  );
  await selectFilter('all');
  await until(() =>
    evalJs(popup, "document.querySelectorAll('.protection__list article').length===2"),
  );
  assert.equal(await evalJs(popup, "document.querySelectorAll('.protection__card').length"), 2);
  await screenshot(popup, 'centro-todos');
  await evalJs(popup, "document.querySelector('.protection__card button').click()").catch(
    () => undefined,
  );
  await until(async () => !(await targets()).some((x) => x.url.endsWith('/popup.html')));
  assert.equal(await evalJs(page, 'location.origin'), mail);
  assert.equal(calls.length, beforeCenter, 'Center and locate must not make new analysis requests');
  assert.ok(
    [...nodes(await tree())].some((n) =>
      n.attributes?.some((a) => typeof a === 'string' && a.includes('border: 3px solid')),
    ),
    'Locate draws a temporary overlay',
  );
  await screenshot(page, 'centro-localizar');
  await delay(3100);

  const r = JSON.parse(rect);
  await page('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: r.x + r.width / 2,
    y: r.y + r.height / 2,
  });
  await until(async () => text(await tree(), 'Posible phishing detectado'));
  await screenshot(page, 'webmail-tooltip');
  await click(page, r.x + r.width / 2, r.y + r.height / 2);
  await until(async () =>
    [...nodes(await tree())].some((n) => n.attributes?.includes('alertdialog')),
  );
  assert.ok((await evalJs(page, 'location.origin')) === mail);
  await screenshot(page, 'webmail-confirmacion');
  await page('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  });
  await page('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  });
  await until(
    async () => ![...nodes(await tree())].some((n) => n.attributes?.includes('alertdialog')),
  );
  assert.equal(await evalJs(page, 'location.origin'), mail);
  await click(page, r.x + r.width / 2, r.y + r.height / 2);
  await until(async () => text(await tree(), 'Continuar al sitio'));
  const root = await tree();
  const button = [...nodes(root)].find(
    (n) => n.nodeName === 'BUTTON' && n.children?.some((c) => c.nodeValue === 'Continuar al sitio'),
  );
  assert.ok(button);
  const quad = (await page('DOM.getBoxModel', { nodeId: button.nodeId })).model.content;
  await click(page, (quad[0] + quad[2]) / 2, (quad[1] + quad[5]) / 2);
  await until(async () => (await evalJs(page, 'location.origin')) === risk);
  // Navigation retains the original link locally; the API saw only normalized origins.
  assert.ok((await evalJs(page, 'location.href')).includes('sample=private-fixture#fragment'));
  await evalJs(bg, `chrome.storage.local.set({'phishguard:pageLinkScanExclusions':['${mail}']})`);
  await page('Page.navigate', { url: mail });
  await delay(800);
  assert.equal(calls.length, 2, 'Excluded page sent no requests');
  assert.equal(text(await tree(), 'Posible phishing'), false);
  await evalJs(bg, `chrome.storage.local.set({'phishguard:pageLinkScanExclusions':[]})`);
  await page('Page.navigate', { url: mail + '/empty' });
  await delay(800);
  assert.equal(calls.length, 2, 'Empty page sent no requests');
  await page('Page.navigate', { url: mail + '/failure' });
  await until(() => calls.includes(failureOrigin + '/'));
  await delay(300);
  assert.equal(
    text(await tree(), 'Posible phishing'),
    false,
    'Unavailable API did not invent a verdict',
  );
  // No external destination is visited: the browser remains on the synthetic webmail.
  await page('Page.navigate', { url: mail + '/intelligence' });
  await until(
    async () =>
      [...nodes(await tree())].filter((n) => n.attributes?.includes('data-phishguard-seal'))
        .length === 5,
  );
  await screenshot(page, 'destinos-overview');
  for (const [id, reason] of [
    ['mismatch', 'no coincide'],
    ['brand', 'Marca conocida'],
    ['imitation', 'imitar una marca'],
    ['idn', 'caracteres internacionalizados'],
    ['shortener', 'destino final'],
  ]) {
    const rect = await evalJs(
      page,
      `document.querySelector('#${id}').getBoundingClientRect().toJSON()`,
    );
    await page('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    });
    await until(async () => text(await tree(), reason));
    await screenshot(page, 'destino-' + id);
  }
  const short = await evalJs(
    page,
    "document.querySelector('#shortener').getBoundingClientRect().toJSON()",
  );
  await click(page, short.x + short.width / 2, short.y + short.height / 2);
  await until(async () => text(await tree(), 'Destino que requiere revisión'));
  assert.equal(await evalJs(page, 'location.origin'), mail);
  await screenshot(page, 'destinos-pausa-local');
  await page('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  });
  await page('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  });
  assert.ok(
    calls.every((value) => value === new globalThis.URL(value).origin + '/'),
    'Only normalized origins were sent',
  );

  // API failure + local observations remain separately visible in the actual popup.
  const cautionsPopup = await openPopup();
  const beforeCautions = calls.length;
  await clickText(cautionsPopup, 'Centro de protección');
  await until(() =>
    evalJs(cautionsPopup, "document.querySelectorAll('.protection__stat').length===6"),
  );
  const counts = await evalJs(
    cautionsPopup,
    "[...document.querySelectorAll('.protection__stat strong')].map(e=>Number(e.textContent))",
  );
  assert.ok(counts[2] >= 5, 'Local cautions remain visible when the API fails');
  assert.ok(counts[4] > 0, 'No invented verdict for unavailable model');
  await screenshot(cautionsPopup, 'centro-cautelas-api');
  await selectFilter('unavailable', cautionsPopup);
  await until(() =>
    evalJs(
      cautionsPopup,
      `document.querySelectorAll('.protection__badge--unavailable').length===${counts[4]}`,
    ),
  );
  await selectFilter('cautions', cautionsPopup);
  await until(() =>
    evalJs(
      cautionsPopup,
      `document.querySelectorAll('.protection__list article').length===${counts[2]}`,
    ),
  );
  await evalJs(
    cautionsPopup,
    "document.querySelector('.protection__list').scrollIntoView({block:'start'})",
  );
  await screenshot(cautionsPopup, 'centro-motivos');
  await evalJs(cautionsPopup, "document.querySelector('.protection__list').scrollTop=300");
  await screenshot(cautionsPopup, 'centro-motivos-2');
  assert.equal(calls.length, beforeCautions);
  await closePopup(cautionsPopup);

  // Manual local form inspection on a document with no links: no API work.
  const beforeForms = calls.length;
  await page('Page.navigate', { url: mail + '/forms' });
  await until(() => evalJs(page, "document.title === 'Local form fixture'"));
  await delay(800);
  const formPopup = await openPopup();
  await clickText(formPopup, 'Centro de protección');
  await until(() =>
    evalJs(formPopup, "document.querySelectorAll('.protection__stat').length === 6"),
  );
  assert.ok(!(await evalJs(formPopup, 'document.body.innerText')).includes('Formularios: 3'));
  await clickText(formPopup, 'Inspeccionar formularios');
  const summary = await until(async () => {
    const body = await evalJs(formPopup, 'document.body.innerText');
    return body.includes('Formularios: 3') ? body : false;
  });
  assert.ok(summary.includes('Página o destino HTTP: 3'));
  assert.ok(summary.includes('Otro origen: 1'));
  assert.ok(summary.includes('Destino no determinado: 1'));
  for (const secret of [
    'private-action',
    'private-password',
    'credential',
    'login.example.invalid',
  ])
    assert.ok(!summary.includes(secret), 'Form metadata never appears in popup');
  assert.equal(submitted, 0, 'No submit or destination visit');
  assert.equal(calls.length, beforeForms, 'Form inspection sent no analysis requests');
  assert.equal(
    await evalJs(page, "document.querySelector('input[type=password]').value"),
    'private-password',
  );
  await screenshot(formPopup, 'inspector-formularios');
  // Opt-out clears the snapshot; no stale results.
  await evalJs(bg, "chrome.storage.local.set({'phishguard:pageLinkScanEnabled':false})");
  await until(() => evalJs(formPopup, "!document.body.innerText.includes('Formularios: 3')"));
  await closePopup(formPopup);
  // The fixture's earlier 503 activated the real cooldown. Observe its recovery
  // naturally (no mocking or modifying the circuit breaker).
  await evalJs(
    bg,
    "chrome.storage.local.set({'phishguard:pageLinkScanEnabled':false,'phishguard:saveAnalysisHistory':true})",
  );
  await delay(21000);
  for (const [site, expected, name] of [
    [safe, 'not_flagged', 'popup-no-marcado'],
    [risk, 'potential_phishing', 'popup-sospechoso'],
  ]) {
    await page('Page.navigate', { url: site + '/fixture' });
    await until(async () => (await evalJs(page, 'location.origin')) === site);
    const panel = await openPopup();
    await evalJs(panel, "document.querySelector('.scan-button').click()");
    await until(() => evalJs(panel, "!!document.querySelector('.analysis-result__banner')"), 18000);
    const body = await evalJs(panel, 'document.body.innerText');
    assert.ok(
      expected === 'potential_phishing'
        ? body.includes('Posible phishing')
        : !body.includes('Posible phishing'),
      'Expected model result',
    );
    await screenshot(panel, name);
    if (expected === 'potential_phishing') {
      await evalJs(panel, "document.querySelector('.analysis-result__details-button').click()");
      await until(() => evalJs(panel, "document.body.innerText.includes('synthetic-fixture')"));
      await screenshot(panel, 'popup-detalles');
      await evalJs(panel, "document.querySelector('.popup-header__history').click()");
      await until(() =>
        evalJs(
          panel,
          "!!document.querySelector('.history-page') && !document.querySelector('.deferred-view')",
        ),
      );
      await delay(300);
      await screenshot(panel, 'popup-historial');
      await evalJs(
        panel,
        "document.querySelector('.popup-header__settings:not(.popup-header__history)').click()",
      );
      await until(() =>
        evalJs(
          panel,
          "!!document.querySelector('.settings-page') && !document.querySelector('.deferred-view')",
        ),
      );
      await delay(250);
      await screenshot(panel, 'popup-ajustes');
      await evalJs(
        panel,
        "document.querySelector('#settings-link-scan-description').scrollIntoView({block:'start'})",
      );
      await screenshot(panel, 'popup-ajustes-enlaces');
      await evalJs(
        panel,
        "window.scrollTo(0,document.documentElement.scrollHeight); document.querySelector('.popup-content').scrollTop=9999",
      );
      await screenshot(panel, 'popup-privacidad');
    }
    await closePopup(panel);
  }
  assert.ok(calls.every((value) => value === new globalThis.URL(value).origin + '/'));

  writeFileSync(
    join(output, 'result.json'),
    JSON.stringify(
      {
        passed: true,
        requests: calls,
        productionManifestUntouched: true,
        isolatedTestProfile: true,
        formInspector: {
          forms: 3,
          http: 3,
          crossOrigin: 1,
          unknown: 1,
          newAnalysisRequests: 0,
          submissions: 0,
        },
      },
      null,
      2,
    ),
  );
  console.log(
    'PASS: consent, batch privacy, non-invasive badge, tooltip, cancel, actual confirmed navigation and exclusions.',
  );
} finally {
  for (const socket of connections) socket.close();
  if (child && !child.killed) child.kill();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
}
