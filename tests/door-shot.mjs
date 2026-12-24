// Headless interaction test + interior screenshot via Chrome DevTools Protocol.
// Run: node tests/headless.mjs
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PORT = 8937;
const CDP_PORT = 9231;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0;
function check(name, cond, extra) {
  if (!cond) throw new Error('FAIL: ' + name + (extra ? ' :: ' + extra : ''));
  passed += 1;
  console.log('ok -', name);
}

const profileDir = '/tmp/next-focus-chrome-' + Date.now();
mkdirSync(profileDir, { recursive: true });
const chrome = spawn('/opt/hatch/bin/hatch-chromium-sandbox', [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--use-gl=angle', '--use-angle=swiftshader',
  '--autoplay-policy=no-user-gesture-required',
  '--remote-debugging-pipe',
  '--user-data-dir=' + profileDir,
  'about:blank'
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

async function cdpClient() {
  // CDP over --remote-debugging-pipe: fd 3 in, fd 4 out, NUL-separated JSON.
  const writeFd = chrome.stdio[3];
  const readFd = chrome.stdio[4];
  let id = 0;
  let sessionId = null;
  const pending = new Map();
  const errors = [];
  let buffer = '';
  readFd.setEncoding('utf8');
  readFd.on('data', chunk => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\0')) >= 0) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (!raw.trim()) continue;
      let msg;
      try { msg = JSON.parse(raw); } catch { continue; }
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Fetch.requestPaused') {
        if (globalThis.__onRequestPaused) globalThis.__onRequestPaused(msg.params);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(JSON.stringify(msg.params.exceptionDetails).slice(0, 300));
      } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        errors.push(msg.params.entry.text.slice(0, 200));
      }
    }
  });
  const rawSend = (method, params, withSession) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    const payload = { id: mid, method, params: params || {} };
    if (withSession && sessionId) payload.sessionId = sessionId;
    writeFd.write(JSON.stringify(payload) + '\0');
  });
  const targets = await rawSend('Target.getTargets', {}, false);
  let target = targets.targetInfos.find(t => t.type === 'page');
  if (!target) {
    const created = await rawSend('Target.createTarget', { url: 'about:blank' }, false);
    target = { targetId: created.targetId };
  }
  const attached = await rawSend('Target.attachToTarget',
    { targetId: target.targetId, flatten: true }, false);
  sessionId = attached.sessionId;
  const send = (method, params) => rawSend(method, params, true);
  return { send, errors };
}

const MOCK_SCRIPT = `
window.__utterances = [];
(function () {
  var voices = [
    { lang: 'zh-HK', name: 'Mock Cantonese' },
    { lang: 'en-GB', name: 'Mock English' }
  ];
  var synth = {
    getVoices: function () { return voices; },
    speak: function (u) { window.__utterances.push(u.lang + ':' + u.text); },
    cancel: function () {},
    addEventListener: function () {}
  };
  try { Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true }); }
  catch (e) { window.speechSynthesis = synth; }
  var realFetch = window.fetch.bind(window);
  function hkTime(ms) {
    var d = new Date(ms + 8 * 3600 * 1000);
    return d.toISOString().slice(0, 19).replace('T', ' ');
  }
  window.fetch = function (url, opts) {
    var u = String(url);
    if (u.indexOf('rt.data.gov.hk') < 0) return realFetch(url, opts);
    var mock = new URLSearchParams(location.search).get('mock') || 'normal';
    var sta = new URL(u).searchParams.get('sta');
    var line = new URL(u).searchParams.get('line');
    var now = Date.now();
    var trains = [];
    if (mock === 'wait') {
      if (sta === 'UNI') trains = [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(now + 90000), ttnt: '2', valid: 'Y' }];
      else trains = [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(now + 9 * 60000), ttnt: '9', valid: 'Y' }];
    } else if (mock === 'disappear') {
      if (sta === 'UNI') trains = [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(now + 1000), ttnt: '0', valid: 'Y' }];
      else trains = [{ seq: '1', dest: 'SHS', plat: '2', time: hkTime(now + 20 * 60000), ttnt: '20', valid: 'Y' }];
    } else if (sta === 'UNI') {
      trains = [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(now + 1000), ttnt: '0', valid: 'Y' }];
    } else if (sta === 'TAP') {
      if (!window.__tapTime) window.__tapTime = now + 4 * 60000;
      trains = [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(window.__tapTime), ttnt: '0', valid: 'Y' }];
    } else {
      trains = [{ seq: '1', dest: line === 'EAL' ? 'LOW' : 'HOK', plat: '1',
        time: hkTime(now + 3 * 60000), ttnt: '3', valid: 'Y' }];
    }
    var data = { curr_time: hkTime(now), isdelay: 'N', status: 1, data: {} };
    data.data[line + '-' + sta] = { curr_time: hkTime(now), UP: trains, DOWN: trains };
    return Promise.resolve(new Response(JSON.stringify(data),
      { status: 200, headers: { 'Content-Type': 'application/json' } }));
  };
})();
`;

try {
  const { send, errors } = await cdpClient();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  // The sandbox Chromium has no network: fulfil every request from disk
  // (and mock the MTR API in Node) through the Fetch domain.
  let mockScenario = 'normal';
  let tapTime = 0;
  const hkTime = ms => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const CT = { html: 'text/html', css: 'text/css', js: 'text/javascript',
    webmanifest: 'application/manifest+json', png: 'image/png', txt: 'text/plain', json: 'application/json', webp: 'image/webp' };
  globalThis.__onRequestPaused = async params => {
    const url = new URL(params.request.url);
    const fulfill = (status, contentType, body) => send('Fetch.fulfillRequest', {
      requestId: params.requestId, responseCode: status,
      responseHeaders: [{ name: 'Content-Type', value: contentType },
        { name: 'Access-Control-Allow-Origin', value: '*' }],
      body: Buffer.from(body).toString('base64')
    }).catch(() => {});
    if (url.hostname === 'rt.data.gov.hk') {
      const sta = url.searchParams.get('sta');
      const line = url.searchParams.get('line');
      const now = Date.now();
      let trains = [];
      if (mockScenario === 'wait') {
        trains = sta === 'UNI'
          ? [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(now + 90000), ttnt: '2', valid: 'Y' }]
          : [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(now + 9 * 60000), ttnt: '9', valid: 'Y' }];
      } else if (mockScenario === 'disappear') {
        trains = sta === 'UNI'
          ? [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(now + 1000), ttnt: '0', valid: 'Y' }]
          : [{ seq: '1', dest: 'SHS', plat: '2', time: hkTime(now + 20 * 60000), ttnt: '20', valid: 'Y' }];
      } else if (sta === 'UNI') {
        trains = [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(now + 1000), ttnt: '0', valid: 'Y' }];
      } else if (sta === 'TAP') {
        if (!tapTime) tapTime = now + 4 * 60000;
        trains = [{ seq: '1', dest: 'LOW', plat: '1', time: hkTime(tapTime), ttnt: '0', valid: 'Y' }];
      } else {
        trains = [{ seq: '1', dest: line === 'EAL' ? 'LOW' : 'HOK', plat: '1',
          time: hkTime(now + 3 * 60000), ttnt: '3', valid: 'Y' }];
      }
      const data = { curr_time: hkTime(now), isdelay: 'N', status: 1, data: {} };
      data.data[line + '-' + sta] = { curr_time: hkTime(now), UP: trains, DOWN: trains };
      return fulfill(200, 'application/json', JSON.stringify(data));
    }
    let path = decodeURIComponent(url.pathname);
    if (path === '/') path = '/index.html';
    const file = ROOT + path;
    if (existsSync(file)) {
      const ext = path.rsplit ? '' : path.split('.').pop();
      return fulfill(200, CT[ext] || 'application/octet-stream', readFileSync(file));
    }
    return fulfill(404, 'text/plain', 'not found');
  };
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  const evaluate = async expression => {
    const r = await send('Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error('evaluate failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    }
    return r.result.value;
  };
  const navigate = async url => {
    await send('Page.navigate', { url });
    await sleep(900);
  };
  const waitFor = async (expr, timeoutMs, label) => {
    const start = Date.now();
    while (Date.now() - start < (timeoutMs || 15000)) {
      if (await evaluate(expr)) return true;
      await sleep(300);
    }
    throw new Error('timeout waiting: ' + label);
  };

  // --- three-page flow + screenshots ---
  const shotTo = async name => {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const path = process.env.HOME + '/workspace/your_files/' + name;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from(shot.data, 'base64'));
    console.log('screenshot saved', path);
  };
  await navigate('http://nextfocus.test/');
  await send('Emulation.setDeviceMetricsOverride',
    { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await navigate('http://nextfocus.test/');
  await waitFor('!!window.__nextFocus', 10000, 'app init');
  await sleep(2500);
  await evaluate(`(function(){var c=document.querySelector('canvas');
    document.body.appendChild(c);
    c.style.cssText='position:fixed;inset:0;width:100vw;height:100vh;z-index:9999;display:block';
    window.dispatchEvent(new Event('resize'));})()`);
  const setJ = (phase, segFrom, segTo, frac) => evaluate(
    `window.__shotTimer && clearInterval(window.__shotTimer);
     window.__shotTimer = setInterval(() =>
       window.__nextFocus.scene.setJourney({ mode: 'running',
       phase: '${phase}', velocityRatio: ${phase === 'running' ? 0.8 : 0},
       speedUnits: ${phase === 'running' ? 7 : 0},
       progress: 0.1, segmentProgress: ${frac},
       segFromIndex: ${segFrom}, segToIndex: ${segTo}, segFraction: ${frac},
       stationZh: '紅磡', stationEn: 'Hung Hom', color: '#53B7E8',
       nextStationZh: '旺角東', nextStationEn: 'Mong Kok East' }), 30)`);
  const cam = async name => {
    await evaluate(`window.__nextFocus.scene.setViewMode('${name}')`);
    await sleep(3500);
  };
  await evaluate(`window.__nextFocus.scene.setSkyHour(10)`);
  await evaluate(`window.__nextFocus.scene.setSeat({car:'middle',side:'right',type:'door'})`);
  await setJ('dwell', 5, 6, 0);
  await waitFor(`window.__nextFocus.scene.getDoorInfo().amount > 0.9`, 20000, 'doors open');
  await sleep(500);
  console.log('cam interior', await evaluate('JSON.stringify(window.__nextFocus.scene.getCameraInfo())'));
  await shotTo('next-focus-v25-doors-open-interior.png');
  console.log('door open', await evaluate('JSON.stringify(window.__nextFocus.scene.getDoorInfo())'));
  await cam('follow');
  await shotTo('next-focus-v25-doors-open-exterior.png');
  await setJ('running', 5, 6, 0.3);
  await waitFor(`window.__nextFocus.scene.getDoorInfo().amount < 0.01`, 20000, 'doors closed');
  await sleep(600);
  await shotTo('next-focus-v25-doors-closed-exterior.png');
  console.log('door closed', await evaluate('JSON.stringify(window.__nextFocus.scene.getDoorInfo())'));
  await cam('rear');
  await shotTo('next-focus-v25-front-rear.png');
  await cam('interior');
  await sleep(3500);
  await shotTo('next-focus-v25-doors-closed-interior.png');
  await setJ('running', 5, 6, 0.5);
  await cam('follow');
  await sleep(1500);
  await shotTo('next-focus-v25-elevated-exterior.png');
  await cam('cab');
  await sleep(1200);
  await shotTo('next-focus-v25-cab.png');
  console.log('cab', await evaluate('JSON.stringify(window.__nextFocus.scene.getCameraInfo())'));
  console.log('perf', await evaluate('JSON.stringify(window.__nextFocus.scene.getPerfInfo())'));
  console.log('announceSeq', await evaluate('JSON.stringify(window.__nextFocus.audio.lastSequence || [])'));
  console.log('camera', await evaluate('JSON.stringify(window.__nextFocus.scene.getCameraInfo())'));
  console.log('motion', await evaluate('JSON.stringify(window.__nextFocus.scene.getMotionInfo())'));
  console.log('errors', JSON.stringify(errors.slice(0, 5)));
} catch (e) { console.error('SHOT-FAIL', e.message); } finally {
  chrome.kill();
}
