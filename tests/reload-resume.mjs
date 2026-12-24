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
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'https://nextfocus.homanho.top/?test=60' });
  await sleep(3000);
  await evaluate(`localStorage.clear()`);
  await send('Page.navigate', { url: 'https://nextfocus.homanho.top/?test=60' });
  await sleep(3000);
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(600);
  await evaluate(`document.getElementById('taskInput').value = 'reload-test'`);
  await evaluate(`document.getElementById('startBtn').click()`);
  await sleep(4000);
  const before = await evaluate(`(() => ({
    state: window.__nextFocus.getState().state,
    timer: document.getElementById('timer').textContent,
    snap: localStorage.getItem('next-focus-active-v1-test') }))()`);
  console.log('before reload', JSON.stringify(before).slice(0, 300));
  check('session running + snapshot saved',
    before.state === 'running' && !!before.snap, JSON.stringify(before));
  await send('Page.reload');
  await sleep(4500);
  const after = await evaluate(`(() => ({
    state: window.__nextFocus.getState().state,
    screen: document.body.dataset.screen,
    timer: document.getElementById('timer').textContent,
    task: document.getElementById('taskInput').value }))()`);
  console.log('after reload', JSON.stringify(after));
  check('reload resumes same session on focus page',
    after.state === 'running' && after.screen === 'focus' &&
    after.task === 'reload-test', JSON.stringify(after));
  const secs = after.timer.split(':').reduce((a, b) => a * 60 + Number(b), 0);
  check('wall-clock counted during reload (timer < 56s left)',
    secs < 56 && secs > 40, after.timer);
  await shot('next-focus-v32-reload-resumed.png');
  console.log('reload-resume: ' + passed + '/' + passed + ' passed');
} finally {
  chrome.kill();
}
process.exit(0);
