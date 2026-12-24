// Headless frame-time measurement (SwiftShader software GL: relative only,
// not a phone FPS claim). Run: node tests/perf.mjs [seconds]
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SECONDS = Math.max(2, Number(process.argv[2]) || 5);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const profileDir = '/tmp/next-focus-perf-' + Date.now();
mkdirSync(profileDir, { recursive: true });
const chrome = spawn('/opt/hatch/bin/hatch-chromium-sandbox', [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--use-gl=angle', '--use-angle=swiftshader',
  '--autoplay-policy=no-user-gesture-required',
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
    const raw = buffer.slice(0, idx); buffer = buffer.slice(idx + 1);
    if (!raw.trim()) continue;
    let msg; try { msg = JSON.parse(raw); } catch { continue; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    } else if (msg.method === 'Fetch.requestPaused') {
      handleRequest(msg.params);
    }
  }
});
const rawSend = (method, params, withSession) => new Promise((resolve, reject) => {
  const mid = ++id; pending.set(mid, { resolve, reject });
  const payload = { id: mid, method, params: params || {} };
  if (withSession && sessionId) payload.sessionId = sessionId;
  chrome.stdio[3].write(JSON.stringify(payload) + '\0');
});
const send = (method, params) => rawSend(method, params, true);
const CT = { html: 'text/html', css: 'text/css', js: 'text/javascript',
  webmanifest: 'application/manifest+json', png: 'image/png', txt: 'text/plain', json: 'application/json', webp: 'image/webp' };
function handleRequest(params) {
  const url = new URL(params.request.url);
  const fulfill = (status, contentType, body) => send('Fetch.fulfillRequest', {
    requestId: params.requestId, responseCode: status,
    responseHeaders: [{ name: 'Content-Type', value: contentType },
      { name: 'Access-Control-Allow-Origin', value: '*' }],
    body: Buffer.from(body).toString('base64')
  }).catch(() => {});
  if (url.hostname === 'rt.data.gov.hk') {
    return fulfill(200, 'application/json', JSON.stringify({ status: 1, data: {} }));
  }
  let path = decodeURIComponent(url.pathname);
  if (path === '/') path = '/index.html';
  const file = ROOT + path;
  if (existsSync(file)) {
    return fulfill(200, CT[path.split('.').pop()] || 'application/octet-stream', readFileSync(file));
  }
  return fulfill(404, 'text/plain', 'not found');
}

try {
  const targets = await rawSend('Target.getTargets', {}, false);
  let target = targets.targetInfos.find(t => t.type === 'page');
  if (!target) {
    const created = await rawSend('Target.createTarget', { url: 'about:blank' }, false);
    target = { targetId: created.targetId };
  }
  sessionId = (await rawSend('Target.attachToTarget',
    { targetId: target.targetId, flatten: true }, false)).sessionId;
  await send('Page.enable'); await send('Runtime.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await send('Emulation.setDeviceMetricsOverride',
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };
  await send('Page.navigate', { url: 'http://nextfocus.test/?test=600' });
  await sleep(1500);
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(600);
  await evaluate(`document.getElementById('taskInput').value = 'perf'`);
  await evaluate(`document.getElementById('startBtn').click()`);
  // Wait for OSM scenery, then warm up.
  for (let i = 0; i < 30; i++) {
    if (await evaluate(`window.__nextFocus.scene.getOsmInfo().active`)) break;
    await sleep(300);
  }
  await sleep(2500);
  const result = await evaluate(`new Promise(resolve => {
    const deltas = [];
    let last = performance.now();
    const t0 = last;
    function tick(now) {
      deltas.push(now - last); last = now;
      if (now - t0 < ${SECONDS} * 1000) requestAnimationFrame(tick);
      else {
        deltas.sort((a, b) => a - b);
        const avg = deltas.reduce((a, b) => a + b, 0) / deltas.length;
        const scene = window.__nextFocus.scene;
        resolve({
          frames: deltas.length,
          avgMs: Math.round(avg * 100) / 100,
          p50Ms: Math.round(deltas[Math.floor(deltas.length * 0.5)] * 100) / 100,
          p95Ms: Math.round(deltas[Math.floor(deltas.length * 0.95)] * 100) / 100,
          fps: Math.round(1000 / avg * 10) / 10,
          canvas: [document.getElementById('scene').width,
            document.getElementById('scene').height],
          devicePixelRatio: window.devicePixelRatio,
          perf: scene.getPerfInfo ? scene.getPerfInfo() : null,
          motion: scene.getMotionInfo ? scene.getMotionInfo() : null
        });
      }
    }
    requestAnimationFrame(tick);
  })`);
  console.log('headless perf (SwiftShader, 844x390 @DSF2):', JSON.stringify(result, null, 2));
  const shot = async name => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const path = process.env.HOME + '/workspace/your_files/' + name;
    writeFileSync(path, Buffer.from(r.data, 'base64'));
    console.log('screenshot saved', path);
  };
  await evaluate(`window.__nextFocus.scene.setSkyHour(22)`);
  await sleep(700);
  await shot('next-focus-night-preview.png');
  await evaluate(`window.__nextFocus.scene.setSkyHour(10)`);
  await sleep(700);
  await shot('next-focus-day-preview.png');
} finally {
  chrome.kill();
}
