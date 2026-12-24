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
  await waitFor('!!window.__nextFocus', 10000, 'app init');
  await sleep(1200);
  check('page 1 start screen shown',
    await evaluate('window.__nextFocus.getState().screen') === 'start');
  check('default view is window (interior)',
    await evaluate('window.__nextFocus.getState().viewMode') === 'window');
  await shotTo('next-focus-start-preview.png');
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(900);
  check('page 2 selection screen shown',
    await evaluate('window.__nextFocus.getState().screen') === 'select');
  await shotTo('next-focus-select-preview.png');
  // Seat selection: front car left window changes camera side/position.
  await evaluate(`document.querySelector('.seat-btn[data-car="front"][data-side="left"]').click()`);
  await sleep(400);
  const seatCam = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getCameraInfo())').then(JSON.parse);
  check('seat selection front-left moves interior camera',
    seatCam.seat.car === 'front' && seatCam.seat.side === 'left' &&
    seatCam.cameraPos[0] < 0 && seatCam.cameraPos[2] < -2 &&
    await evaluate(`JSON.parse(localStorage.getItem('nextfocus-seat')).car`) === 'front',
    JSON.stringify(seatCam));
  await evaluate(`document.getElementById('seatDiagram').scrollIntoView()`);
  await sleep(300);
  await shotTo('next-focus-seat-preview.png');
  await evaluate(`document.querySelector('.seat-btn[data-car="middle"][data-side="right"][data-type="window"]').click()`);
  await sleep(300);
  await evaluate(`document.getElementById('backToStartBtn').click()`);
  await sleep(300);
  check('back to start works',
    await evaluate('window.__nextFocus.getState().screen') === 'start');

  // Stopped-at-station: world offset must not move during dwell or pause.
  const motionAt = async () => evaluate(
    'JSON.stringify(window.__nextFocus.scene.getMotionInfo())').then(JSON.parse);
  await evaluate(`window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'running', velocityRatio: 1, progress: 0.05, segmentProgress: 0.5,
    stationZh: '旺角東', stationEn: 'Mong Kok East', color: '#53B7E8' })`);
  await sleep(1200);
  const running1 = await motionAt();
  await sleep(800);
  const running2 = await motionAt();
  check('world scrolls while running', running2.worldOffset > running1.worldOffset,
    JSON.stringify([running1, running2]));
  await evaluate(`window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'dwell', velocityRatio: 0, progress: 0.111, segmentProgress: 1,
    stationZh: '旺角東', stationEn: 'Mong Kok East', color: '#53B7E8' })`);
  await sleep(600);
  const dwell1 = await motionAt();
  await sleep(900);
  const dwell2 = await motionAt();
  check('track/world exactly still during station dwell',
    dwell1.worldOffset === dwell2.worldOffset && dwell2.speed === 0 &&
    dwell1.platformZ === dwell2.platformZ && dwell1.osmZ === dwell2.osmZ,
    JSON.stringify([dwell1, dwell2]));
  await evaluate(`window.__nextFocus.scene.setJourney({ mode: 'paused',
    phase: 'paused', velocityRatio: 0, progress: 0.2, segmentProgress: 0.5,
    stationZh: '九龍塘', stationEn: 'Kowloon Tong', color: '#53B7E8' })`);
  await sleep(500);
  const pause1 = await motionAt();
  await sleep(800);
  const pause2 = await motionAt();
  check('world exactly still during pause',
    pause1.worldOffset === pause2.worldOffset && pause2.speed === 0,
    JSON.stringify([pause1, pause2]));

  // Manual quality setting caps pixel ratio; auto restores scaling.
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(400);
  await evaluate(`(function(){var q=document.getElementById('qualitySelect');
    q.value='low'; q.dispatchEvent(new Event('change'));})()`);
  await sleep(400);
  const lowPerf = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getPerfInfo())').then(JSON.parse);
  check('low quality caps DPR at or below 1', lowPerf.qualityTier === 'low' &&
    lowPerf.pixelRatio <= 1, JSON.stringify(lowPerf));
  await evaluate(`(function(){var q=document.getElementById('qualitySelect');
    q.value='auto'; q.dispatchEvent(new Event('change'));})()`);
  await sleep(300);
  check('auto quality restored',
    await evaluate(`window.__nextFocus.scene.getPerfInfo().qualitySetting`) === 'auto');

  // Real alignment: East Rail follows OSM route relation, not straight.
  await waitFor(`window.__nextFocus.scene.getAlignmentInfo().active`, 10000,
    'alignment load');
  const alignInfo = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getAlignmentInfo())').then(JSON.parse);
  check('real alignment active with plausible length and stations',
    alignInfo.routeId === 'eal-huh-tap' && alignInfo.lengthM > 19000 &&
    alignInfo.stationChainageM.length === 8 &&
    alignInfo.stationChainageM[7] > alignInfo.stationChainageM[0] &&
    alignInfo.curvedPlatforms === 8,
    JSON.stringify(alignInfo));
  await waitFor(`window.__nextFocus.scene.getTrainInfo().loaded`, 10000,
    'train model load');
  const trainInfo = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getTrainInfo())').then(JSON.parse);
  check('MTR mod R-train model loaded for East Rail',
    trainInfo.key === 'r' && trainInfo.triangles > 2500 &&
    trainInfo.trainLength > 50, JSON.stringify(trainInfo));
  check('model carriage interior and sliding doors loaded',
    trainInfo.interior === true && trainInfo.doors === true &&
    trainInfo.bucketTriangles.interior > 1000 &&
    trainInfo.bucketTriangles.doorPosInterior > 100 &&
    trainInfo.bucketTriangles.doorPosExterior > 100,
    JSON.stringify(trainInfo.bucketTriangles));
  check('Beacon Hill section is tunnel, Sha Tin section elevated',
    await evaluate(`window.__nextFocus.scene.sampleAlignment(6200).type`) === 'tunnel' &&
    await evaluate(`window.__nextFocus.scene.sampleAlignment(9150).type`) === 'elevated');
  // Enter focus screen so the canvas is visible for screenshots.
  await evaluate(`document.getElementById('taskInput').value = 'alignment'`);
  await evaluate(`document.getElementById('startBtn').click()`);
  await sleep(700);
  await evaluate(`document.querySelectorAll('.pids,.focus-bar,.view-toggle,.announce-bar,.stage-hint,.topbar,.footer').forEach(el => el.style.visibility = 'hidden')`);
  // Curved section screenshot (Fo Tan -> University, exterior).
  await send('Emulation.setDeviceMetricsOverride',
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await evaluate(`window.__nextFocus.scene.setSkyHour(10)`);
  await evaluate(`window.__nextFocus.scene.setViewMode('exterior')`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'dwell', velocityRatio: 0, speedUnits: 0, progress: 0.62,
    segmentProgress: 0.55, segFromIndex: 5, segToIndex: 6, segFraction: 0.55,
    stationZh: '火炭', stationEn: 'Fo Tan', color: '#53B7E8' }), 30)`);
  await sleep(500);
  await evaluate(`clearInterval(window.__shotTimer)`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'running', velocityRatio: 0.8, speedUnits: 7, progress: 0.62,
    segmentProgress: 0.86, segFromIndex: 5, segToIndex: 6, segFraction: 0.86,
    stationZh: '火炭', stationEn: 'Fo Tan', color: '#53B7E8',
    nextStationZh: '大學', nextStationEn: 'University' }), 30)`);
  await waitFor(`window.__nextFocus.scene.getMotionInfo().chainageM > 12500 &&
    window.__nextFocus.scene.getMotionInfo().chainageM < 14500`,
    30000, 'curved section chainage');
  const curveMotion = await motionAt();
  check('curved section chainage follows alignment',
    curveMotion.chainageM > 12500 && curveMotion.chainageM < 14500,
    JSON.stringify(curveMotion));
  await waitFor(`window.__nextFocus.getState().state === 'running'`,
    20000, 'boarding finished before articulation check');
  await shotTo('next-focus-curve-preview.png');
  await shotTo('next-focus-curve-articulation-preview.png');
  const carInfoCurve = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getCarInfo())').then(JSON.parse);
  check('per-car articulation: car headings differ on curve',
    Math.abs(carInfoCurve[0].rotYDeg - carInfoCurve[1].rotYDeg) > 0.5,
    JSON.stringify(carInfoCurve));
  await evaluate(`clearInterval(window.__shotTimer)`);
  // Underground section screenshot (Tsuen Wan line, interior).
  await evaluate(`window.__nextFocus.scene.setEnvironment('urban', 'twl-tsw-jor')`);
  await waitFor(
    `window.__nextFocus.scene.getAlignmentInfo().routeId === 'twl-tsw-jor' &&
     window.__nextFocus.scene.getAlignmentInfo().curvedPlatforms === 13`,
    10000, 'twl alignment load');
  await evaluate(`window.__nextFocus.scene.setViewMode('interior')`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'dwell', velocityRatio: 0, speedUnits: 0, progress: 0.5,
    segmentProgress: 0.5, segFromIndex: 5, segToIndex: 6, segFraction: 0.5,
    stationZh: '美孚', stationEn: 'Mei Foo', color: '#ED1D24' }), 30)`);
  await sleep(1800);
  await evaluate(`clearInterval(window.__shotTimer)`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'running', velocityRatio: 0.8, speedUnits: 6, progress: 0.5,
    segmentProgress: 0.5, segFromIndex: 5, segToIndex: 6, segFraction: 0.5,
    stationZh: '美孚', stationEn: 'Mei Foo', color: '#ED1D24',
    nextStationZh: '茘枝角', nextStationEn: 'Lai Chi Kok' }), 30)`);
  await waitFor(`window.__nextFocus.scene.getMotionInfo().chainageM > 1000`,
    15000, 'twl chainage snap');
  await sleep(600);
  const tunnelMotion = await motionAt();
  check('underground section reports tunnel type',
    tunnelMotion.sectionType === 'tunnel', JSON.stringify(tunnelMotion));
  await shotTo('next-focus-underground-preview.png');
  await evaluate(`clearInterval(window.__shotTimer)`);
  // Island Line elevated viaduct regression (Chai Wan -> Heng Fa Chuen):
  // deck/parapets/piers must sit at train level, ground dropped below.
  await evaluate(`window.__nextFocus.scene.setEnvironment('urban', 'isl-chw-adm')`);
  await waitFor(
    `window.__nextFocus.scene.getAlignmentInfo().routeId === 'isl-chw-adm'`,
    10000, 'isl alignment load');
  await evaluate(`window.__nextFocus.scene.setViewMode('exterior')`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'dwell', velocityRatio: 0, speedUnits: 0, progress: 0.066,
    segmentProgress: 0.5, segFromIndex: 0, segToIndex: 1, segFraction: 0.5,
    stationZh: '柴灣', stationEn: 'Chai Wan', color: '#007DC5',
    nextStationZh: '杏花邨', nextStationEn: 'Heng Fa Chuen' }), 30)`);
  await waitFor(`window.__nextFocus.scene.getMotionInfo().chainageM > 400 &&
    window.__nextFocus.scene.getMotionInfo().chainageM < 1100`,
    30000, 'isl elevated chainage');
  const islMotion = await motionAt();
  check('Island Line elevated section is elevated with viaduct',
    islMotion.sectionType === 'elevated' && islMotion.chainageM > 400 &&
    islMotion.chainageM < 1100, JSON.stringify(islMotion));
  await waitFor(`window.__nextFocus.scene.getDoorInfo().amount > 0.9`,
    20000, 'doors open dwell');
  await shotTo('next-focus-island-elevated-preview.png');
  await shotTo('next-focus-doors-open-platform-preview.png');
  const doorOpenInfo = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getDoorInfo())').then(JSON.parse);
  check('doors open during dwell at platform',
    doorOpenInfo.amount > 0.9,
    JSON.stringify(doorOpenInfo));
  await evaluate(`clearInterval(window.__shotTimer)`);
  // Underground platform details through the window (Causeway Bay dwell):
  // screen doors, tactile strip, hanging signs, indicator, exit, ads.
  await evaluate(`window.__nextFocus.scene.setViewMode('interior')`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'dwell', velocityRatio: 0, speedUnits: 0, progress: 0.914,
    segmentProgress: 0, segFromIndex: 10, segToIndex: 11, segFraction: 0,
    stationZh: '銅鑼灣', stationEn: 'Causeway Bay', color: '#007DC5',
    nextStationZh: '金鐘', nextStationEn: 'Admiralty' }), 30)`);
  await sleep(2400);
  await waitFor(`window.__nextFocus.scene.getDoorInfo().amount > 0.9 &&
    window.__nextFocus.scene.getDoorInfo().psdVisible`,
    20000, 'psd synced dwell');
  await shotTo('next-focus-underground-platform-preview.png');
  await shotTo('next-focus-interior-door-preview.png');
  const psdInfo = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getDoorInfo())').then(JSON.parse);
  check('platform screen doors visible and synced underground',
    psdInfo.amount > 0.9,
    JSON.stringify(psdInfo));
  // In-carriage screens: wide = route map only, square = focus countdown.
  await evaluate(`window.__nextFocus.scene.setSeat(
    { car: 'middle', side: 'right', type: 'door' })`);
  await evaluate(`window.__nextFocus.scene.resetView()`);
  await waitFor(`Math.abs(window.__nextFocus.scene.getCameraInfo().yawDeg
    - 20) < 15`, 20000, 'door seat camera facing door');
  await sleep(1500);
  const lcdInfo = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getScreenInfo())').then(JSON.parse);
  check('wide LCD is route-map only with station data',
    lcdInfo.mode === 'route' && lcdInfo.meshes === 4 &&
    lcdInfo.stations >= 5 &&
    ['stand-back', 'mind-gap'].includes(lcdInfo.banner), JSON.stringify(lcdInfo));
  check('square screens present both cars/sides with countdown',
    lcdInfo.timerMeshes === 4 && lcdInfo.timerScreensPerCarSide === 4 &&
    /^\d{2}:\d{2}$/.test(lcdInfo.timerText), JSON.stringify(lcdInfo));
  await shotTo('next-focus-lcd-route-preview.png');
  await sleep(4600);
  const lcdInfo2 = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getScreenInfo())').then(JSON.parse);
  check('wide LCD stays on route map (no next-station takeover)',
    lcdInfo2.mode === 'route', JSON.stringify(lcdInfo2));
  await evaluate(`window.__nextFocus.scene.setSeat(
    { car: 'middle', side: 'right', type: 'window' })`);
  await evaluate(`clearInterval(window.__shotTimer)`);
  await evaluate(`document.querySelectorAll('.pids,.focus-bar,.view-toggle,.announce-bar,.stage-hint,.topbar,.footer').forEach(el => el.style.visibility = '')`);
  await evaluate(`window.__nextFocus.scene.setEnvironment('newterritories', 'eal-huh-tap')`);
  await sleep(600);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'running', velocityRatio: 0.8, speedUnits: 7, progress: 0.3,
    segmentProgress: 0.5, segFromIndex: 2, segToIndex: 3, segFraction: 0.5,
    stationZh: '九龍塘', stationEn: 'Kowloon Tong', color: '#53B7E8' }), 30)`);
  await waitFor(`window.__nextFocus.scene.getDoorInfo().amount < 0.01`,
    45000, 'doors close running');
  const doorClosedInfo = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getDoorInfo())').then(JSON.parse);
  check('doors close while running',
    doorClosedInfo.amount < 0.1,
    JSON.stringify(doorClosedInfo));
  // Flicker regression (Homan device report): train bob must stay
  // bounded (was accumulated with +=, carriage drifted ~9 cm around
  // the camera), and interior/exterior at Chai Wan must render the
  // lit carriage with see-through windows, not black panels.
  let maxTrainY = 0;
  for (let i = 0; i < 10; i++) {
    const m = await motionAt();
    maxTrainY = Math.max(maxTrainY, Math.abs(m.trainY || 0));
    await sleep(200);
  }
  check('train bob bounded, no accumulated drift', maxTrainY < 0.03,
    'maxTrainY=' + maxTrainY);
  // Hard rule: doors closed before moving; closed whenever velocity > 0.
  await evaluate(`clearInterval(window.__shotTimer)`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'dwell', velocityRatio: 0, speedUnits: 0, progress: 0.02,
    segmentProgress: 0, segFromIndex: 0, segToIndex: 0, segFraction: 0 }), 30)`);
  await waitFor(`window.__nextFocus.scene.getDoorInfo().amount > 0.9`,
    20000, 'doors open at dwell');
  const openInfo = await evaluate(
    `window.__nextFocus.scene.getDoorInfo()`);
  check('doors open at dwell', openInfo.amount > 0.9, JSON.stringify(openInfo));
  await evaluate(`clearInterval(window.__shotTimer)`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'running', velocityRatio: 1, speedUnits: 8, progress: 0.03,
    segmentProgress: 0.05, segFromIndex: 0, segToIndex: 1, segFraction: 0.05 }), 30)`);
  let doorViolation = 0, sawMoving = false, closingHeld = false;
  for (let i = 0; i < 120 && !sawMoving; i++) {
    const d = await evaluate(`window.__nextFocus.scene.getDoorInfo()`);
    if (d.speed > 0.01) {
      sawMoving = true;
      if (d.amount > 0.01) doorViolation += 1;
    }
    if (d.amount > 0.01 && d.speed <= 0.01) closingHeld = true;
    await sleep(200);
  }
  check('train held until doors fully closed', closingHeld);
  check('doors closed whenever velocity > 0', doorViolation === 0 && sawMoving,
    'violations=' + doorViolation + ' sawMoving=' + sawMoving);
  await evaluate(`clearInterval(window.__shotTimer)`);
  await evaluate(`window.__nextFocus.scene.setEnvironment('urban', 'isl-chw-adm')`);
  await waitFor(
    `window.__nextFocus.scene.getAlignmentInfo().routeId === 'isl-chw-adm' &&
     window.__nextFocus.scene.getTrainInfo().key === 'm' &&
     window.__nextFocus.scene.getTrainInfo().loaded`,
    10000, 'isl m-train load');
  await evaluate(`window.__nextFocus.scene.setSeat(
    { car: 'front', side: 'left', type: 'window' })`);
  await evaluate(`window.__nextFocus.scene.resetView()`);
  await evaluate(`window.__nextFocus.scene.setViewMode('interior')`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'dwell', velocityRatio: 0, speedUnits: 0, progress: 0.02,
    segmentProgress: 0, segFromIndex: 0, segToIndex: 1, segFraction: 0,
    stationZh: '柴灣', stationEn: 'Chai Wan', color: '#007DC5',
    nextStationZh: '杏花邨', nextStationEn: 'Heng Fa Chuen' }), 30)`);
  await sleep(2200);
  await shotTo('next-focus-chaiwan-interior-preview.png');
  await sleep(700);
  await shotTo('next-focus-chaiwan-interior-frame2.png');
  await evaluate(`window.__nextFocus.scene.setViewMode('exterior')`);
  await sleep(900);
  await shotTo('next-focus-chaiwan-exterior-preview.png');
  await evaluate(`clearInterval(window.__shotTimer)`);
  await evaluate(`window.__nextFocus.scene.setEnvironment('newterritories', 'eal-huh-tap')`);
  await waitFor(
    `window.__nextFocus.scene.getTrainInfo().key === 'r' &&
     window.__nextFocus.scene.getTrainInfo().loaded`,
    10000, 'eal r-train reload');
  await evaluate(`window.__nextFocus.scene.setSeat(
    { car: 'middle', side: 'right', type: 'window' })`);
  await evaluate(`window.__nextFocus.scene.resetView()`);
  await evaluate(`window.__nextFocus.scene.setViewMode('interior')`);
  await evaluate(`window.__shotTimer = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'running',
    phase: 'running', velocityRatio: 0.8, speedUnits: 7, progress: 0.3,
    segmentProgress: 0.5, segFromIndex: 2, segToIndex: 3, segFraction: 0.5,
    stationZh: '九龍塘', stationEn: 'Kowloon Tong', color: '#53B7E8',
    nextStationZh: '大圍', nextStationEn: 'Tai Wai' }), 30)`);
  await sleep(1800);
  await shotTo('next-focus-eastrail-interior-preview.png');
  await evaluate(`clearInterval(window.__shotTimer)`);

  // --- classic mode with mocked API + speech ---
  await send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK_SCRIPT });
  mockScenario = 'normal'; tapTime = 0;
  await navigate('http://nextfocus.test/?test=16&mock=normal');
  await waitFor('!!window.__nextFocus', 10000, 'classic init');
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(500);
  await send('Emulation.setDeviceMetricsOverride',
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await evaluate(`document.getElementById('taskInput').value = 'ICT 練習'`);
  await evaluate(`document.getElementById('startBtn').click()`);
  // Classic starts on the platform (waiting + boarding) before running.
  await waitFor(`window.__nextFocus.getState().state === 'running'`,
    8000, 'classic boarding then running');
  check('classic running, pause visible',
    await evaluate(`window.__nextFocus.getState().state`) === 'running' &&
    await evaluate(`!document.getElementById('pauseBtn').hidden`));
  check('audio context running after gesture',
    await evaluate(`window.__nextFocus.audio.state`) === 'running');
  await evaluate(`document.getElementById('pauseBtn').click()`);
  await sleep(300);
  check('classic pause works',
    await evaluate(`window.__nextFocus.getState().state`) === 'paused');
  await evaluate(`document.getElementById('pauseBtn').click()`);
  check('page 3 focus screen shown after departure',
    await evaluate('window.__nextFocus.getState().screen') === 'focus');
  await waitFor(`window.__nextFocus.scene.getOsmInfo().active`, 8000, 'OSM scenery loaded');
  check('OSM scenery active for East Rail',
    await evaluate(`window.__nextFocus.scene.getOsmInfo().routeId`) === 'eal-huh-tap');
  await sleep(900);
  await shotTo('next-focus-interior-preview.png');
  // Free 360-degree camera: drag far beyond the old yaw limits.
  const dragCanvas = async (dxTotal, dyTotal) => {
    await evaluate(`(function(){
      var c = document.getElementById('scene');
      var r = c.getBoundingClientRect();
      var x = r.left + r.width / 2, y = r.top + r.height / 2;
      function ev(type, cx, cy) {
        c.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: cx,
          clientY: cy, bubbles: true, pointerType: 'touch', isPrimary: true }));
      }
      ev('pointerdown', x, y);
      var steps = 24;
      for (var i = 1; i <= steps; i++) {
        ev('pointermove', x + ${dxTotal} * i / steps,
          y + ${dyTotal} * i / steps);
      }
      ev('pointerup', x + ${dxTotal}, y + ${dyTotal});
    })()`);
    await sleep(1400);
  };
  await dragCanvas(-640, 0);
  const turnedCam = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getCameraInfo())').then(JSON.parse);
  check('interior drag turns around beyond old limits (~180 deg)',
    turnedCam.view === 'interior' && turnedCam.targetYawDeg > 150,
    JSON.stringify(turnedCam));
  await shotTo('next-focus-interior-turned-preview.png');
  await evaluate(`document.getElementById('viewReset').click()`);
  await waitFor(`Math.abs(((window.__nextFocus.scene.getCameraInfo().yawDeg
    + 60.2 + 540) % 360) - 180) < 12`, 30000, 'reset view settle');
  const resetCam = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getCameraInfo())').then(JSON.parse);
  const resetDiff = Math.abs(((resetCam.yawDeg + 60.2 + 540) % 360) - 180);
  check('reset view returns to default window framing', resetDiff < 12,
    JSON.stringify(resetCam));
  await evaluate(`window.__nextFocus.scene.setSkyHour(10)`);
  await evaluate(`document.querySelector('.cam-btn[data-cam="follow"]').click()`);
  await sleep(500);
  await dragCanvas(-1500, 0);
  const orbitCam = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getCameraInfo())').then(JSON.parse);
  check('exterior drag orbits a full 360 degrees',
    orbitCam.view === 'follow' && orbitCam.targetYawDeg > 360,
    JSON.stringify(orbitCam));
  await shotTo('next-focus-exterior-preview.png');
  await evaluate(`document.getElementById('viewReset').click()`);
  await evaluate(`document.querySelector('.cam-btn[data-cam="cab"]').click()`);
  await sleep(1400);
  const cabCam = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getCameraInfo())').then(JSON.parse);
  check('cab view looks forward along track', cabCam.view === 'cab',
    JSON.stringify(cabCam));
  await shotTo('next-focus-cab-preview.png');
  await evaluate(`document.querySelector('.cam-btn[data-cam="window"]').click()`);
  await sleep(600);
  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  check('portrait forced landscape: no rotate prompt, shell rotated',
    await evaluate(`!document.getElementById('rotateOverlay') &&
      getComputedStyle(document.getElementById('appShell')).transform !== 'none' &&
      document.getElementById('appShell').clientWidth > document.getElementById('appShell').clientHeight`));
  await shotTo('next-focus-portrait-landscape-preview.png');
  await send('Emulation.setDeviceMetricsOverride',
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  await waitFor(`window.__nextFocus.getState().state === 'arrived'`, 25000, 'classic arrival');
  await sleep(2200);
  check('classic earns 1 ticket',
    await evaluate(`window.__nextFocus.getState().balance`) === 1);
  check('arrival ticket shows +1',
    (await evaluate(`document.getElementById('ticketEarn').textContent`)).includes('+1 車票'));
  const utterances = await evaluate(`JSON.stringify(window.__utterances)`);
  const voiceInfo = await evaluate(`JSON.stringify(window.__nextFocus.audio.voiceInfo(),
    (k, v) => k === 'cantonese' || k === 'english' ? (v && v.lang) : v)`);
  check('announcements spoken zh then en',
    utterances.includes('zh-HK:') && utterances.includes('en-GB:'),
    utterances + ' voices=' + voiceInfo);

  // unlock ladder: first line 1 ticket, next price 3, insufficient message
  await evaluate(`document.getElementById('againBtn').click()`);
  await sleep(400);
  check('again returns to selection page',
    await evaluate('window.__nextFocus.getState().screen') === 'select');
  await evaluate(`document.querySelectorAll('.route-chip')[1].click()`);
  await sleep(300);
  check('unlock box shows price 1',
    (await evaluate(`document.getElementById('unlockConfirm').textContent`)).includes('1 車票'));
  await evaluate(`document.getElementById('unlockConfirm').click()`);
  await sleep(500);
  check('balance 0 after first unlock',
    await evaluate(`window.__nextFocus.getState().balance`) === 0);
  check('next locked chip shows 3 tickets',
    (await evaluate(`document.querySelectorAll('.route-chip')[2].textContent`)).includes('3 車票'));
  await evaluate(`document.querySelectorAll('.route-chip')[2].click()`);
  await sleep(300);
  const insuff = await evaluate(`document.getElementById('unlockMsg').textContent`);
  check('insufficient message states price and balance',
    insuff.includes('需要 3 車票') && insuff.includes('現有 0'), insuff);

  // --- real train mode: board at University, arrive Tai Po Market, +2 ---
  await evaluate(`localStorage.clear()`);
  mockScenario = 'normal'; tapTime = 0;
  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await navigate('http://nextfocus.test/?test=6&mock=normal');
  await waitFor('!!window.__nextFocus', 10000, 'real init');
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(400);
  await evaluate(`document.getElementById('modeReal').click()`);
  await sleep(600);
  await evaluate(`(function(){var s=document.getElementById('boardStation');
    s.value='6'; s.dispatchEvent(new Event('change'));})()`);
  await waitFor(`document.querySelectorAll('.train-row').length > 0`, 8000, 'real train list');
  check('real list shows 2-ticket reward',
    (await evaluate(`document.querySelector('.train-row').textContent`)).includes('2 車票'));
  await evaluate(`document.getElementById('taskInput').value = '中文範文'`);
  await evaluate(`document.querySelector('.train-row').click()`);
  await sleep(700);
  const realState = await evaluate(`window.__nextFocus.getState().state`);
  check('real train riding/waiting after boarding',
    ['waiting', 'running'].includes(realState), realState);
  check('pause hidden in real mode, no-pause note shown',
    await evaluate(`document.getElementById('pauseBtn').hidden &&
      !document.getElementById('noPauseNote').hidden`));
  // Repeated polls must not compress the journey or skip the station:
  // scheduled University -> Tai Po Market is 4 minutes.
  for (let i = 0; i < 4; i++) {
    await evaluate(`window.__nextFocus.pollReal()`);
    await sleep(500);
  }
  const overlapOk = await evaluate(`(async function(){
    var a = window.__nextFocus.pollReal();
    var during = window.__nextFocus.getState().real.polling;
    var b = window.__nextFocus.pollReal();
    await Promise.all([a, b]);
    return during && !window.__nextFocus.getState().real.polling;
  })()`);
  check('concurrent poll calls never overlap requests', overlapOk === true);
  check('real polls do not skip station or arrive early',
    ['waiting', 'running'].includes(
      await evaluate(`window.__nextFocus.getState().state`)));
  check('real sign main is boarding station, next labelled',
    (await evaluate(`document.getElementById('pidsNext').textContent`)) === '大學' &&
    (await evaluate(`document.getElementById('pidsNextLine').textContent`))
      .includes('下一站 大埔墟'));
  await evaluate(`window.__nextFocus.debugAdvanceReal(5 * 60000)`);
  await waitFor(`window.__nextFocus.getState().state === 'arrived'`, 20000, 'real arrival');
  await sleep(400);
  check('real train earns 2 tickets',
    await evaluate(`window.__nextFocus.getState().balance`) === 2);
  check('arrival ticket shows +2',
    (await evaluate(`document.getElementById('ticketEarn').textContent`)).includes('+2 車票'));

  // --- platform waiting: view is on the platform, not inside the train ---
  await evaluate(`localStorage.clear()`);
  mockScenario = 'wait'; tapTime = 0;
  await send('Emulation.setDeviceMetricsOverride',
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await navigate('http://nextfocus.test/?test=30&mock=wait');
  await waitFor('!!window.__nextFocus', 10000, 'wait init');
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(400);
  await evaluate(`document.getElementById('modeReal').click()`);
  await sleep(600);
  await evaluate(`(function(){var s=document.getElementById('boardStation');
    s.value='6'; s.dispatchEvent(new Event('change'));})()`);
  await waitFor(`document.querySelectorAll('.train-row').length > 0`, 8000, 'wait train list');
  await evaluate(`document.getElementById('taskInput').value = 'ICT 練習'`);
  await evaluate(`document.querySelector('.train-row').click()`);
  await sleep(900);
  check('waiting state on platform view',
    await evaluate(`window.__nextFocus.getState().state`) === 'waiting' &&
    await evaluate(`window.__nextFocus.scene.getMotionInfo().view`) === 'platform');
  const waitMotion1 = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getMotionInfo())').then(JSON.parse);
  await sleep(900);
  const waitMotion2 = await evaluate(
    'JSON.stringify(window.__nextFocus.scene.getMotionInfo())').then(JSON.parse);
  check('platform scene still, train approaching from distance',
    waitMotion1.worldOffset === waitMotion2.worldOffset &&
    waitMotion2.trainZ > 0 && waitMotion2.trainZ <= waitMotion1.trainZ,
    JSON.stringify([waitMotion1, waitMotion2]));
  // Screenshot with the train visibly arriving at the platform.
  await evaluate(`window.__nextFocus.scene.setSkyHour(10)`);
  await evaluate(`window.__stageWait = setInterval(() =>
    window.__nextFocus.scene.setJourney({ mode: 'waiting',
    phase: 'waiting', velocityRatio: 0, waitSeconds: 7, progress: 0,
    segmentProgress: 0, segFromIndex: 6, segToIndex: 6, segFraction: 0,
    stationZh: '大學', stationEn: 'University', color: '#53B7E8',
    signLabel: '上車站', nextStationZh: '大埔墟',
    nextStationEn: 'Tai Po Market' }), 40)`);
  await sleep(500);
  await shotTo('next-focus-platform-preview.png');
  await evaluate(`clearInterval(window.__stageWait)`);
  await evaluate(`document.getElementById('abandonBtn').click()`);
  await sleep(300);
  await evaluate(`document.getElementById('abandonBtn').click()`);
  await sleep(500);

  // --- disappearance -> disruption -> switch to classic ---
  await evaluate(`localStorage.clear()`);
  mockScenario = 'disappear'; tapTime = 0;
  await navigate('http://nextfocus.test/?test=30&mock=disappear');
  await waitFor('!!window.__nextFocus', 10000, 'disappear init');
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(400);
  await evaluate(`document.getElementById('modeReal').click()`);
  await sleep(600);
  await evaluate(`(function(){var s=document.getElementById('boardStation');
    s.value='6'; s.dispatchEvent(new Event('change'));})()`);
  await waitFor(`document.querySelectorAll('.train-row').length > 0`, 8000, 'disappear list');
  await evaluate(`document.getElementById('taskInput').value = '數學練習'`);
  await evaluate(`document.querySelector('.train-row').click()`);
  await sleep(1600);
  // Disappearance grace is ~60s wall clock: 4 missed polls at the 15s
  // cadence (the boarding poll plus manual ones here).
  for (let i = 0; i < 5; i++) {
    if (await evaluate(`window.__nextFocus.getState().state`) === 'disrupted') break;
    await evaluate(`window.__nextFocus.pollReal()`);
    await sleep(600);
  }
  check('disruption state after train disappears',
    await evaluate(`window.__nextFocus.getState().state`) === 'disrupted' &&
    await evaluate(`!document.getElementById('disruptBox').hidden`));
  await evaluate(`document.getElementById('toClassicBtn').click()`);
  await sleep(500);
  check('switch to classic keeps session, pause returns',
    await evaluate(`window.__nextFocus.getState().sessionMode`) === 'classic' &&
    await evaluate(`window.__nextFocus.getState().state`) === 'running' &&
    await evaluate(`!document.getElementById('pauseBtn').hidden`));

  // --- Hung Hom departure: main sign Hung Hom, next labelled ---
  await evaluate(`localStorage.clear()`);
  mockScenario = 'normal'; tapTime = 0;
  await send('Emulation.setDeviceMetricsOverride',
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await navigate('http://nextfocus.test/?mock=normal');
  await waitFor('!!window.__nextFocus', 10000, 'hung hom init');
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(500);
  await evaluate(`document.getElementById('taskInput').value = 'ICT 練習'`);
  await evaluate(`document.getElementById('startBtn').click()`);
  await sleep(2500);
  check('Hung Hom departure sign: main Hung Hom, next labelled Mong Kok East',
    (await evaluate(`document.getElementById('pidsNext').textContent`)) === '紅磡' &&
    (await evaluate(`document.getElementById('pidsNextLine').textContent`))
      .includes('下一站 旺角東'),
    await evaluate(`document.getElementById('pidsLabel').textContent + ' ' +
      document.getElementById('pidsNext').textContent + ' / ' +
      document.getElementById('pidsNextLine').textContent`));
  await shotTo('next-focus-hung-hom-departure.png');

  const pageErrors = errors.filter(e => !e.includes('favicon') && !e.includes('navigator.vibrate'));
  // Easter egg: 9 taps grant nothing, 10th grants exactly 1000,
  // and the balance persists after reload (test-mode storage).
  await evaluate(`localStorage.clear()`);
  await navigate('http://nextfocus.test/?test=16&mock=normal');
  await waitFor('!!window.__nextFocus', 10000, 'easter init');
  const tapBalance = n => evaluate(`for (let i = 0; i < ${n}; i++)
    document.querySelector('.ticket-balance').click()`);
  const tapTarget = await evaluate(`(() => {
    const el = document.querySelector('.ticket-balance');
    const r = el.getBoundingClientRect();
    return { tag: el.tagName, h: r.height, w: r.width,
      touchAction: getComputedStyle(el).touchAction,
      pointerEvents: getComputedStyle(el).pointerEvents };
  })()`);
  check('ticket balance is a large tappable button',
    tapTarget.tag === 'BUTTON' && tapTarget.h >= 44 &&
    tapTarget.touchAction === 'manipulation' &&
    tapTarget.pointerEvents === 'auto', JSON.stringify(tapTarget));
  await tapBalance(9);
  await sleep(200);
  check('easter egg 9 taps grant nothing, count badge shows 9/10',
    await evaluate(`window.__nextFocus.getState().balance`) === 0 &&
    await evaluate(`document.getElementById('ticketTapCount').textContent`) === '9/10' &&
    await evaluate(`document.getElementById('ticketTapCount').hidden`) === false);
  await tapBalance(1);
  await sleep(200);
  check('easter egg 10th tap grants exactly 1000 with visible toast',
    await evaluate(`window.__nextFocus.getState().balance`) === 1000 &&
    await evaluate(`document.getElementById('ticketBalance').textContent`) === '1000' &&
    await evaluate(`document.getElementById('eggToast').hidden`) === false);
  await navigate('http://nextfocus.test/?test=16&mock=normal');
  await waitFor('!!window.__nextFocus', 10000, 'easter reload init');
  check('easter egg balance persists after reload',
    await evaluate(`window.__nextFocus.getState().balance`) === 1000 &&
    await evaluate(`document.getElementById('ticketBalance').textContent`) === '1000');
  const fragCount = await evaluate(
    `fetch('data/fragments.json').then(r => r.json())
      .then(m => m.fragments.length)`);
  check('announcement fragment manifest ready for drop-in clips',
    fragCount >= 150, String(fragCount));

  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  console.log(passed + ' headless checks passed');
} finally {
  chrome.kill();
}
