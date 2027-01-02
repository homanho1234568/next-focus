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
    console.log('404', url.href); return fulfill(404, 'text/plain', 'not found');
  };
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

  await send('Emulation.setDeviceMetricsOverride',
    { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  // Reduced motion: camera transitions complete instantly, so
  // screenshots show the settled view (v64 top shot was mid-blend).
  await send('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-reduced-motion', value: 'reduce' }] });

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
  console.log('nav1'); await navigate('http://nextfocus.test/?test=120'); console.log('nav1 done');
  await waitFor('!!window.__nextFocus', 60000, 'app init'); console.log('init1');
  await evaluate(`localStorage.setItem('next-focus-tickets-v1-test',
    JSON.stringify({balance:99,unlocked:['eal-huh-tap'],credited:[]}));
    localStorage.setItem('next-focus-route-v1-test','eal-huh-tap')`);
  await navigate('http://nextfocus.test/?test=120');
  await waitFor('!!window.__nextFocus', 60000, 'app init 2');
  await evaluate(`window.__nextFocus.scene.setQuality('medium')`);
  await evaluate(`window.__nextFocus.scene.setEnvironment('newterritories', 'eal-huh-tap', 'r')`);
  console.log('waiting gov', JSON.stringify(await evaluate(`window.__nextFocus.scene.getOsmInfo()`)));
  await waitFor(`window.__nextFocus.scene.getOsmInfo().govChunks > 0`, 90000, 'gov load');
  console.log('gov loaded', JSON.stringify(await evaluate(`window.__nextFocus.scene.getOsmInfo()`)));
  console.log('cars', await evaluate(`window.__nextFocus.scene.getTrainInfo().cars`)); console.log('train', JSON.stringify(await evaluate(`window.__nextFocus.scene.getTrainInfo()`)));
  await evaluate(`document.getElementById('toSelectBtn').click()`);
  await sleep(600);
  await evaluate(`document.getElementById('taskInput').value='test';
    document.getElementById('startBtn').click()`);
  await sleep(1500);
  const overlapCheck = async label => {
    const r = await evaluate(`(() => {
      const box = sel => { const el = document.querySelector(sel);
        if (!el || el.hidden) return null;
        const b = el.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height,
          right: b.right, bottom: b.bottom }; };
      const hit = (a, b) => a && b && a.x < b.right && b.x < a.right &&
        a.y < b.bottom && b.y < a.bottom;
      const ens = [...document.querySelectorAll('.pm-en')].map(el => {
        const b = el.getBoundingClientRect();
        return { t: el.textContent, x: b.x, right: b.right, w: b.width }; });
      let enHit = '';
      for (let i = 0; i + 1 < ens.length; i++)
        if (ens[i].right > ens[i + 1].x + 0.5)
          enHit += ens[i].t + '|' + ens[i + 1].t + ' ';
      return { credit: box('.osm-credit'), badge: box('.test-badge'),
        cam: box('.cam-row'), focus: box('.focus-bar'),
        announce: box('.announce-bar'), strip: box('.pids-mtr'),
        creditBadgeHit: hit(box('.osm-credit'), box('.test-badge')),
        camFocusHit: hit(box('.cam-row'), box('.focus-bar')),
        enHit, ens };
    })()`);
    console.log('overlap', label, JSON.stringify(r));
    check(label + ' credit/badge no overlap', !r.creditBadgeHit);
    check(label + ' cam/focus no overlap', !r.camFocusHit);
    check(label + ' route EN no overlap', !r.enHit, r.enHit);
    return r;
  };
  const lodInfo = await evaluate(`window.__nextFocus.scene.getOsmInfo()`);
  console.log('lod info', JSON.stringify(lodInfo));
  check('gov fine chunks visible near train', lodInfo.govFineVisible > 0);
  check('gov lod switch is 1000m', lodInfo.govLodSwitchM === 1000);
  // Wait until the train reaches the surface section near Kowloon
  // Tong so follow/top shots show buildings, not the tunnel bore.
  await waitFor(`document.getElementById('pmNext').textContent.includes('大圍')`,
    180000, 'depart Kowloon Tong');
  await evaluate(`window.__nextFocus.scene.setSkyHour(10)`);
  await overlapCheck('mobile-844');
  // Freeze the train near Kowloon Tong for both shots (headless
  // rendering is slow; the timer would otherwise run to Tai Wai).
  await evaluate(`document.getElementById('pauseBtn').click()`);
  await sleep(600);
  for (const mode of ['follow', 'top']) {
    await evaluate(`document.querySelector('.cam-btn[data-cam="${mode}"]').click()`);
    await waitFor(`window.__nextFocus.scene.getAnimInfo().camTransition >= 1`,
      90000, mode + ' transition');
    await evaluate(`window.__nextFocus.scene.setSkyHour(10)`);
    await evaluate('window.__nextFocus.scene.setCameraAngles(' +
      (mode === 'top' ? '17,62' : '-30,18') + ')');
    await sleep(900);
    console.log('osm', mode, JSON.stringify(await evaluate(
      `window.__nextFocus.scene.getOsmInfo()`)),
      JSON.stringify(await evaluate(`window.__nextFocus.scene.getCameraInfo()`)),
      JSON.stringify(await evaluate(`window.__nextFocus.scene.getDoorInfo()`)));
    await shotTo('next-focus-v65-' + mode + '.png');
  }
  // Desktop + narrow-landscape overlap checks (layout only).
  await send('Emulation.setDeviceMetricsOverride',
    { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await sleep(900);
  await overlapCheck('desktop-1280');
  await shotTo('next-focus-v65-desktop.png');
  await send('Emulation.setDeviceMetricsOverride',
    { width: 568, height: 320, deviceScaleFactor: 2, mobile: true });
  await sleep(900);
  await overlapCheck('mobile-568');
  await shotTo('next-focus-v65-mobile568.png');
  console.log('V65 SHOTS DONE errors=' + errors.length);
} catch (err) {
  console.error(err);
  console.error('PAGE ERRORS', JSON.stringify(globalThis.__errors, null, 1));
  process.exitCode = 1;
} finally {
  chrome.kill();
}
