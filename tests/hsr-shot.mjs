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
  const { send, errors } = await cdpClient(); globalThis.__errors = errors;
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
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });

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
  for (let i=0;i<20;i++){ console.log('poll', await evaluate(`document.readyState+' '+typeof window.__nextFocus+' '+document.title`), JSON.stringify(globalThis.__errors)); if (await evaluate('!!window.__nextFocus')) break; await sleep(2000); }
  await waitFor('!!window.__nextFocus', 60000, 'app init');
  await sleep(1200);
  await evaluate(`localStorage.setItem('next-focus-tickets-v1-test',
    JSON.stringify({balance:9,unlocked:['eal-huh-tap','hsr-wew-szn'],credited:[]}));
    localStorage.setItem('next-focus-route-v1-test','hsr-wew-szn')`);
  console.log('step navigate'); await navigate('http://nextfocus.test/?test=40'); console.log('step init wait');
  await waitFor('!!window.__nextFocus', 60000, 'app init');
  await evaluate(`window.__nextFocus.scene.setQuality('low')`);
  await evaluate(`window.__nextFocus.scene.setEnvironment('hsr', 'hsr-wew-szn')`);
  await waitFor(`window.__nextFocus.scene.getTrainInfo().key === 'hsr' &&
    window.__nextFocus.scene.getAlignmentInfo().routeId === 'hsr-wew-szn'`,
    15000, 'hsr load');
  console.log('step hsr loaded'); await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(600);
  await evaluate(`document.getElementById('taskInput').value='test';
    document.getElementById('startBtn').click()`);
  await sleep(2000);
  console.log('screen', await evaluate(`window.__nextFocus.getState().screen`),
    'route', await evaluate(`window.__nextFocus.getState().routeId || ''`));
  await sleep(600);
  // platform waiting: train arriving
  await evaluate(`window.__nextFocus.scene.setJourney({ mode: 'waiting',
    phase: 'waiting', velocityRatio: 0, speedUnits: 0, waitSeconds: 4,
    progress: 0, segmentProgress: 0, segFromIndex: 0, segToIndex: 0,
    segFraction: 0, stationZh: '香港西九龍',
    stationEn: 'Hong Kong West Kowloon', color: '#C8102E',
    signLabel: '上車站', nextStationZh: '福田', nextStationEn: 'Futian',
    stations: [{zh:'香港西九龍',en:'Hong Kong West Kowloon',interchange:[]},
      {zh:'福田',en:'Futian',interchange:[]},
      {zh:'深圳北',en:'Shenzhen North',interchange:[]}],
    currentIndex: 0, nextIndex: 1, platformSide: 'right' })`);
  await sleep(3500);
  await shotTo('next-focus-hsr-platform-preview.png');
  // boarding: doors open
  await evaluate(`window.__nextFocus.scene.setJourney({ mode: 'boarding',
    phase: 'boarding', velocityRatio: 0, speedUnits: 0, waitSeconds: 0,
    progress: 0, segmentProgress: 0, segFromIndex: 0, segToIndex: 0,
    segFraction: 0, stationZh: '香港西九龍',
    stationEn: 'Hong Kong West Kowloon', color: '#C8102E',
    signLabel: '已到站', nextStationZh: '福田', nextStationEn: 'Futian',
    stations: [{zh:'香港西九龍',en:'Hong Kong West Kowloon',interchange:[]},
      {zh:'福田',en:'Futian',interchange:[]},
      {zh:'深圳北',en:'Shenzhen North',interchange:[]}],
    currentIndex: 0, nextIndex: 1, platformSide: 'right' })`);
  await sleep(2500);
  const doorOpen = await evaluate(`window.__nextFocus.scene.getDoorInfo()`);
  console.log('hsr door boarding', JSON.stringify(doorOpen));
  await shotTo('next-focus-hsr-boarding-preview.png');
  // interior running, doors must close before moving
  await evaluate(`window.__nextFocus.scene.setViewMode('interior')`);
  await evaluate(`window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'running', velocityRatio: 1, speedUnits: 8, progress: 0.2,
    segmentProgress: 0.3, segFromIndex: 0, segToIndex: 1, segFraction: 0.3,
    stationZh: '香港西九龍', stationEn: 'Hong Kong West Kowloon',
    color: '#C8102E', signLabel: '本站', nextStationZh: '福田',
    nextStationEn: 'Futian',
    stations: [{zh:'香港西九龍',en:'Hong Kong West Kowloon',interchange:[]},
      {zh:'福田',en:'Futian',interchange:[]},
      {zh:'深圳北',en:'Shenzhen North',interchange:[]}],
    currentIndex: 0, nextIndex: 1, platformSide: 'right' })`);
  let viol = 0, moved = false;
  for (let i = 0; i < 25; i++) {
    const d = await evaluate(`window.__nextFocus.scene.getDoorInfo()`);
    if (d.speed > 0.01) { moved = true; if (d.amount > 0.01) viol++; }
    await sleep(200);
  }
  console.log('door invariant violations', viol, 'moved', moved);
  check('HSR doors closed whenever moving', viol === 0 && moved);
  await shotTo('next-focus-hsr-interior-preview.png');
  await evaluate(`window.__nextFocus.scene.setViewMode('exterior')`);
  await sleep(1500);
  await shotTo('next-focus-hsr-exterior-preview.png');
  // animation states: camera transition runs and completes
  await evaluate(`window.__nextFocus.scene.setViewMode('interior')`);
  await sleep(300);
  const animMid = await evaluate(`window.__nextFocus.scene.getAnimInfo()`);
  await sleep(5000);
  const animEnd = await evaluate(`window.__nextFocus.scene.getAnimInfo()`);
  console.log('anim', JSON.stringify(animMid), JSON.stringify(animEnd));
  check('camera transition completes', animEnd.camTransition >= 1);
  for (const mode of ['cab','follow','rear','top','window']) {
    await evaluate(`document.querySelector('.cam-btn[data-cam="${mode}"]').click()`);
    await sleep(2200);
    const info = await evaluate(`window.__nextFocus.scene.getCameraInfo()`);
    console.log('cam', mode, JSON.stringify(info));
    check('cam mode ' + mode, info.view === (mode==='window'?'interior':mode));
    await shotTo('next-focus-cam-' + mode + '-preview.png');
  }
  const pids = await evaluate(`document.getElementById('pids').innerText`);
  console.log('PIDS:', pids.replace(/\n/g,' | '));
  check('pids card fields', /各站停車|實時班次/.test(pids) && /Local for/.test(pids));
  await evaluate(`localStorage.setItem('next-focus-route-v1-test','eal-huh-tap')`);
  await navigate('http://nextfocus.test/?test=60');
  await waitFor('!!window.__nextFocus', 60000, 'app init eal');
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(800);
  await evaluate(`document.getElementById('taskInput').value='test';
    document.getElementById('startBtn').click()`);
  await sleep(6000);
  const pm = await evaluate(`document.getElementById('pidsMtr').innerText + ' hidden=' + document.getElementById('pidsMtr').hidden + ' hsrHidden=' + document.getElementById('pids').hidden`);
  console.log('MTR PIDS:', pm.replace(/\n/g,' | '));
  check('mtr strip card shown, hsr card hidden',
    pm.includes('hidden=false') && pm.includes('hsrHidden=true'));
  await shotTo('next-focus-mtr-strip-preview.png');
  console.log('HSR SHOTS DONE errors=' + errors.length);
} catch (err) {
  console.error(err);
  console.error('PAGE ERRORS', JSON.stringify(globalThis.__errors, null, 1));
  process.exitCode = 1;
} finally {
  chrome.kill();
}
