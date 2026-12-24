// Portrait forced-landscape regression: rotated shell must fill the
// whole portrait viewport and touch-drag must scroll it.
// Run: node tests/portrait-rotate.mjs
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const profileDir = '/tmp/next-focus-portrait-' + Date.now();
mkdirSync(profileDir, { recursive: true });
const chrome = spawn('/opt/hatch/bin/hatch-chromium-sandbox', [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--use-gl=angle', '--use-angle=swiftshader',
  '--remote-debugging-pipe', '--user-data-dir=' + profileDir, 'about:blank'
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

let id = 0, sessionId = null;
const pending = new Map();
let buffer = '';
chrome.stdio[4].setEncoding('utf8');
chrome.stdio[4].on('data', chunk => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\0')) >= 0) {
    const raw = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    if (!raw.trim()) continue;
    const msg = JSON.parse(raw);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    } else if (msg.method === 'Fetch.requestPaused') {
      if (globalThis.__onRequestPaused) globalThis.__onRequestPaused(msg.params);
    }
  }
});
const rawSend = (method, params, withSession) => new Promise((resolve, reject) => {
  const mid = ++id;
  pending.set(mid, { resolve, reject });
  const payload = { id: mid, method, params: params || {} };
  if (withSession && sessionId) payload.sessionId = sessionId;
  chrome.stdio[3].write(JSON.stringify(payload) + '\0');
});

const targets = await rawSend('Target.getTargets', {}, false);
let target = targets.targetInfos.find(t => t.type === 'page');
if (!target) {
  const created = await rawSend('Target.createTarget', { url: 'about:blank' }, false);
  target = { targetId: created.targetId };
}
sessionId = (await rawSend('Target.attachToTarget',
  { targetId: target.targetId, flatten: true }, false)).sessionId;
const send = (method, params) => rawSend(method, params, true);

await send('Page.enable');
await send('Runtime.enable');
const CT = { html: 'text/html', css: 'text/css', js: 'text/javascript',
  webmanifest: 'application/manifest+json', png: 'image/png', json: 'application/json',
  webp: 'image/webp', mp3: 'audio/mpeg' };
globalThis.__onRequestPaused = async params => {
  const url = new URL(params.request.url);
  const fulfill = (status, contentType, body) => send('Fetch.fulfillRequest', {
    requestId: params.requestId, responseCode: status,
    responseHeaders: [{ name: 'Content-Type', value: contentType },
      { name: 'Access-Control-Allow-Origin', value: '*' }],
    body: Buffer.from(body).toString('base64')
  }).catch(() => {});
  if (url.hostname === 'rt.data.gov.hk') {
    return fulfill(200, 'application/json', JSON.stringify(
      { curr_time: '', isdelay: 'N', status: 1, data: {} }));
  }
  let path = decodeURIComponent(url.pathname);
  if (path === '/') path = '/index.html';
  const file = ROOT + path;
  if (existsSync(file)) {
    const ext = path.split('.').pop();
    return fulfill(200, CT[ext] || 'application/octet-stream', readFileSync(file));
  }
  return fulfill(404, 'text/plain', 'not found');
};
await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

const evaluate = async expression => {
  const r = await send('Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    throw new Error('evaluate failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  }
  return r.result.value;
};
const shot = async name => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  const path = process.env.HOME + '/workspace/your_files/' + name;
  writeFileSync(path, Buffer.from(s.data, 'base64'));
  console.log('shot', path);
};
let passed = 0;
const check = (name, cond, extra) => {
  if (!cond) throw new Error('FAIL: ' + name + (extra ? ' :: ' + extra : ''));
  passed += 1;
  console.log('ok -', name);
};

try {
  // Portrait 390x844
  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', { url: 'https://nextfocus.homanho.top/?test=portrait' });
  await sleep(2500);
  const m = await evaluate(`(() => {
    const s = document.getElementById('appShell');
    const r = s.getBoundingClientRect();
    return { inner: [innerWidth, innerHeight],
      rect: [r.x, r.y, r.width, r.height],
      scrollH: s.scrollHeight, clientH: s.clientHeight, scrollTop: s.scrollTop };
  })()`);
  console.log('portrait metrics', JSON.stringify(m));
  check('rotated shell fills portrait viewport',
    Math.abs(m.rect[0]) < 2 && Math.abs(m.rect[1]) < 2 &&
    Math.abs(m.rect[2] - 390) < 2 && Math.abs(m.rect[3] - 844) < 2,
    JSON.stringify(m.rect));
  await shot('next-focus-portrait-rotated.png');

  // Simulated touch drag: content is rotated 90deg CW, so scrolling
  // content down means dragging toward the content top (screen +x).
  const touch = async (type, x, y) => send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }]
  });
  await touch('touchStart', 90, 420);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', 90 + i * 18, 420);
    await sleep(30);
  }
  await touch('touchEnd', 270, 420);
  await sleep(600);
  const after = await evaluate(
    `document.getElementById('appShell').scrollTop`);
  console.log('scrollTop after drag', after);
  check('touch drag scrolls rotated shell', after > 40, 'scrollTop=' + after);
  await shot('next-focus-portrait-scrolled.png');

  // Tap the start button (wherever it now sits) via its centre point.
  await evaluate(`document.getElementById('appShell').scrollTop = 0`);
  await sleep(300);
  const btn = await evaluate(`(() => {
    const r = document.getElementById('toSelectBtn').getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`);
  console.log('start button centre', JSON.stringify(btn));
  await touch('touchStart', btn[0], btn[1]);
  await sleep(80);
  await touch('touchEnd', btn[0], btn[1]);
  await sleep(800);
  const screen = await evaluate(`document.body.dataset.screen`);
  check('tap start button works in rotated portrait', screen === 'select', screen);
  await shot('next-focus-portrait-select.png');

  // Multiple portrait sizes + browser-chrome height differences:
  // shell rect must exactly cover each viewport.
  for (const [w, h] of [[360, 740], [412, 915], [412, 800], [430, 932]]) {
    await send('Emulation.setDeviceMetricsOverride',
      { width: w, height: h, deviceScaleFactor: 2.625, mobile: true });
    await sleep(700);
    const r = await evaluate(`(() => {
      const b = document.getElementById('appShell').getBoundingClientRect();
      return [b.x, b.y, b.width, b.height, innerWidth, innerHeight];
    })()`);
    console.log('size', w, h, JSON.stringify(r));
    check('shell covers ' + w + 'x' + h,
      Math.abs(r[0]) < 2 && Math.abs(r[1]) < 2 &&
      Math.abs(r[2] - w) < 2 && Math.abs(r[3] - h) < 2, JSON.stringify(r));
  }
  // Late viewport expansion (Custom Tab sheet): load at half height,
  // then expand without reload; periodic recheck must fill screen.
  await send('Emulation.setDeviceMetricsOverride',
    { width: 412, height: 458, deviceScaleFactor: 2.625, mobile: true });
  await send('Page.navigate', { url: 'https://nextfocus.homanho.top/?diag=1' });
  await sleep(1500);
  await send('Emulation.setDeviceMetricsOverride',
    { width: 412, height: 915, deviceScaleFactor: 2.625, mobile: true });
  await sleep(3000);
  const late = await evaluate(`(() => {
    const b = document.getElementById('appShell').getBoundingClientRect();
    return { rect: [b.x, b.y, b.width, b.height],
      diag: document.getElementById('diagInfo').textContent };
  })()`);
  console.log('late expansion', JSON.stringify(late));
  check('shell fills after late viewport expansion',
    Math.abs(late.rect[2] - 412) < 2 && Math.abs(late.rect[3] - 915) < 2,
    JSON.stringify(late.rect));
  check('diag overlay shows size values',
    /inner \d+x\d+/.test(late.diag) && /shellRect/.test(late.diag), late.diag);
  await shot('next-focus-portrait-v29.png');

  // Landscape still normal
  await send('Emulation.setDeviceMetricsOverride',
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'https://nextfocus.homanho.top/?test=landscape' });
  await sleep(2000);
  const lm = await evaluate(`(() => {
    const r = document.getElementById('appShell').getBoundingClientRect();
    return [r.x, r.y, r.width, r.height, innerWidth, innerHeight];
  })()`);
  console.log('landscape metrics', JSON.stringify(lm));
  check('landscape shell fills width', Math.abs(lm[2] - 844) < 2, JSON.stringify(lm));
  await shot('next-focus-landscape.png');

  console.log('portrait-rotate: ' + passed + '/' + passed + ' passed');
} finally {
  chrome.kill();
}
process.exit(0);
