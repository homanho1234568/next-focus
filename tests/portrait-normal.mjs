// Portrait-normal regression (v31): start/select portrait full
// screen no rotation; focus landscape. Run: node tests/portrait-normal.mjs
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
  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', { url: 'https://nextfocus.homanho.top/?test=60' });
  await sleep(3000);
  const m = await evaluate(`(() => {
    const r = document.getElementById('appShell').getBoundingClientRect();
    const h = document.querySelector('.hero-title').getBoundingClientRect();
    const cs = getComputedStyle(document.getElementById('appShell'));
    return { rect: [r.x, r.y, r.width, r.height], hero: [h.width, h.height],
      transform: cs.transform, screen: document.body.dataset.screen,
      build: document.getElementById('buildVersion').textContent };
  })()`);
  console.log('portrait start', JSON.stringify(m));
  check('portrait start full width, no rotation',
    Math.abs(m.rect[2] - 390) < 2 && m.transform === 'none' && m.screen === 'start',
    JSON.stringify(m));
  await shot('next-focus-v31-portrait-start.png');
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(1200);
  const sel = await evaluate(`document.body.dataset.screen`);
  check('select page portrait usable', sel === 'select', sel);
  await shot('next-focus-v31-portrait-select.png');
  await evaluate(`document.getElementById('taskInput').value = 'test'`);
  // Focus page: landscape (fullscreen+lock on real device)
  await send('Emulation.setDeviceMetricsOverride',
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await evaluate(`document.getElementById('startBtn').click()`);
  await sleep(4000);
  const f = await evaluate(`(() => {
    const st = document.querySelector('.screen-focus .stage').getBoundingClientRect();
    return { screen: document.body.dataset.screen, stage: [st.width, st.height],
      door: window.__nextFocus.scene.getDoorInfo() };
  })()`);
  console.log('focus', JSON.stringify(f));
  check('focus landscape stage fills', f.screen === 'focus' && Math.abs(f.stage[0] - 844) < 2,
    JSON.stringify(f));
  // Exterior doors closed (running) then open (dwell)
  const setJ = (phase, frac) => evaluate(
    `window.__shotTimer && clearInterval(window.__shotTimer);
     window.__shotTimer = setInterval(() =>
       window.__nextFocus.scene.setJourney({ mode: 'running',
       phase: '${phase}', velocityRatio: ${phase === 'running' ? 0.8 : 0},
       speedUnits: ${phase === 'running' ? 7 : 0},
       progress: 0.1, segmentProgress: ${frac},
       segFromIndex: 5, segToIndex: 6, segFraction: ${frac},
       stationZh: 'x', stationEn: 'x', color: '#53B7E8',
       nextStationZh: 'y', nextStationEn: 'y' }), 30)`);
  await evaluate(`window.__nextFocus.scene.setSkyHour(10)`);
  await evaluate(`window.__nextFocus.scene.setViewMode('follow')`);
  await setJ('running', 0.3);
  await sleep(4500);
  console.log('door closed', await evaluate('JSON.stringify(window.__nextFocus.scene.getDoorInfo())'));
  await shot('next-focus-v31-doors-closed-exterior.png');
  await setJ('dwell', 0);
  await sleep(4500);
  console.log('door open', await evaluate('JSON.stringify(window.__nextFocus.scene.getDoorInfo())'));
  await shot('next-focus-v31-doors-open-exterior.png');
  console.log('portrait-normal: ' + passed + '/' + passed + ' passed');
} finally {
  chrome.kill();
}
process.exit(0);
