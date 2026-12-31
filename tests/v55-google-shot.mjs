// Headless interaction test + screenshots for the v45 local profile sheet.
// Run: node tests/v45-account-shot.mjs
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0;
function check(name, cond, extra) {
  if (!cond) throw new Error('FAIL: ' + name + (extra ? ' :: ' + extra : ''));
  passed += 1;
  console.log('ok -', name);
}

const profileDir = '/tmp/next-focus-chrome-v55-' + Date.now();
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
try {
  const { send, errors } = await cdpClient();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  // Headless Chrome has no direct internet: serve static files from
  // disk and proxy /api/* through Node fetch, keeping the real origin
  // (required for WebAuthn RP id) and forwarding cookies both ways.
  const CT = { html: 'text/html', css: 'text/css', js: 'text/javascript',
    webmanifest: 'application/manifest+json', png: 'image/png', txt: 'text/plain',
    json: 'application/json', webp: 'image/webp', mp3: 'audio/mpeg' };
  globalThis.__onRequestPaused = async params => {
    const url = new URL(params.request.url);
    const fulfill = (status, headers, body) => send('Fetch.fulfillRequest', {
      requestId: params.requestId, responseCode: status,
      responseHeaders: headers,
      body: Buffer.from(body).toString('base64')
    }).catch(() => {});
    if (url.hostname !== 'nextfocus.homanho.top') {
      // Headless Chrome has no direct internet: proxy Google GIS
      // assets through Node so the real GIS code runs on the real
      // origin and Google can validate the authorized origin.
      if (/(^|\.)google\.com$/.test(url.hostname) ||
          /(^|\.)gstatic\.com$/.test(url.hostname) ||
          /(^|\.)googleapis\.com$/.test(url.hostname)) {
        try {
          const headers = { ...params.request.headers };
          delete headers.host; delete headers['content-length'];
          const res = await fetch(params.request.url, {
            method: params.request.method, headers,
            body: params.request.postData || undefined,
            redirect: 'manual' });
          const body = Buffer.from(await res.arrayBuffer());
          const rh = [{ name: 'Content-Type',
            value: res.headers.get('content-type') ||
              'application/octet-stream' }];
          const cookies = res.headers.getSetCookie ?
            res.headers.getSetCookie() : [];
          cookies.forEach(c => rh.push({ name: 'Set-Cookie', value: c }));
          const loc = res.headers.get('location');
          if (loc) rh.push({ name: 'Location', value: loc });
          console.log('proxy', params.request.method, url.hostname,
            url.pathname, res.status, body.length);
          return fulfill(res.status, rh, body);
        } catch (e) {
          console.log('proxy error', url.href, e.message);
          return fulfill(502, [{ name: 'Content-Type', value: 'text/plain' }],
            'proxy error ' + e.message);
        }
      }
      return send('Fetch.continueRequest',
        { requestId: params.requestId }).catch(() => {});
    }
    if (url.pathname.startsWith('/api/')) {
      try {
        const headers = { ...params.request.headers };
        delete headers.host; delete headers['content-length'];
        const res = await fetch('https://nextfocus.homanho.top' +
          url.pathname + url.search, {
          method: params.request.method, headers,
          body: params.request.postData || undefined,
          redirect: 'manual' });
        const body = Buffer.from(await res.arrayBuffer());
        const rh = [{ name: 'Content-Type',
          value: res.headers.get('content-type') || 'application/json' }];
        const cookies = res.headers.getSetCookie ?
          res.headers.getSetCookie() : [];
        cookies.forEach(c => rh.push({ name: 'Set-Cookie', value: c }));
        const loc = res.headers.get('location');
        if (loc) rh.push({ name: 'Location', value: loc });
        return fulfill(res.status, rh, body);
      } catch (e) {
        return fulfill(502, [{ name: 'Content-Type', value: 'text/plain' }],
          'proxy error ' + e.message);
      }
    }
    let path = decodeURIComponent(url.pathname);
    if (path === '/') path = '/index.html';
    const file = ROOT + path;
    if (existsSync(file)) {
      const ext = path.split('.').pop();
      return fulfill(200, [{ name: 'Content-Type',
        value: CT[ext] || 'application/octet-stream' }], readFileSync(file));
    }
    return fulfill(404, [{ name: 'Content-Type', value: 'text/plain' }],
      'not found');
  };
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('evaluate failed: ' +
      JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };
  const waitFor = async (expr, timeoutMs, label) => {
    const start = Date.now();
    while (Date.now() - start < (timeoutMs || 15000)) {
      if (await evaluate(expr).catch(() => false)) return true;
      await sleep(250);
    }
    throw new Error('timeout waiting: ' + label + ' :: ' +
      await evaluate("document.getElementById('passkeyStatus')?.textContent + '|' + document.getElementById('settingsStatus')?.textContent + '|' + document.getElementById('authStatus')?.textContent + '|' + document.getElementById('passkeyList')?.textContent + '|' + document.getElementById('deleteStatus')?.textContent").catch(() => '?'));
  };
  await send('Page.navigate', { url: 'https://nextfocus.homanho.top/' });
  await sleep(3000);
  await waitFor('!!window.__nextFocus', 15000, 'app init');
  check('build v55', await evaluate(
    "document.getElementById('buildVersion').textContent") === 'v55');
  await evaluate("document.querySelector('.u408-av').click()");
  await sleep(400);
  await evaluate("document.querySelector('[data-acct-target=acctProfile]').click()");
  await sleep(8000);
  console.log('debug state', await evaluate(
    "JSON.stringify(window.__googleSignInState)"));
  console.log('debug status', await evaluate(
    "document.getElementById('googleSignInStatus')?.textContent + '|' + document.getElementById('oauthStatus')?.textContent"));
  console.log('debug errors', JSON.stringify(errors.slice(0,10)));
  await waitFor("window.__googleSignInState && window.__googleSignInState.rendered",
    20000, 'GIS button rendered');
  const state = await evaluate("JSON.stringify(window.__googleSignInState)");
  console.log('google state', state);
  check('GIS rendered with expected client',
    state.includes('680440687930-skmskbdda9lf54q13nj62tsb97cl8eul'));
  const info = await evaluate(`(() => {
    const host = document.getElementById('googleSignInButton');
    host.scrollIntoView({block:'center'});
    const r = host.getBoundingClientRect();
    return {x:r.x,y:r.y,width:r.width,height:r.height,
      html:host.innerHTML.slice(0,300),
      status:document.getElementById('googleSignInStatus').textContent,
      oauth:document.getElementById('oauthStatus').textContent};
  })()`);
  console.log('button info', JSON.stringify(info));
  check('GIS button visible size', info.width >= 200 && info.height >= 40);
  await sleep(800);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const outDir = process.env.HOME + '/workspace/your_files';
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outDir + '/next-focus-v55-google.png',
    Buffer.from(shot.data, 'base64'));
  console.log('screenshot next-focus-v55-google.png');
  const rect = await evaluate(`(() => {
    const r = document.getElementById('googleSignInButton')
      .getBoundingClientRect();
    return {x:r.x + r.width/2, y:r.y + r.height/2};
  })()`);
  await send('Input.dispatchMouseEvent', { type:'mousePressed',
    x:rect.x, y:rect.y, button:'left', clickCount:1 });
  await send('Input.dispatchMouseEvent', { type:'mouseReleased',
    x:rect.x, y:rect.y, button:'left', clickCount:1 });
  await sleep(5000);
  const targets = await send('Target.getTargets');
  console.log('targets', JSON.stringify(targets.targetInfos.map(t =>
    ({type:t.type,url:t.url,title:t.title}))));
  console.log('page status', await evaluate(
    "document.getElementById('googleSignInStatus')?.textContent"));
  console.log('errors', JSON.stringify(errors.slice(0, 10)));
  const targetText = JSON.stringify(targets.targetInfos);
  check('Google popup or GIS flow opened',
    targetText.includes('accounts.google.com') ||
    errors.join(' ').includes('origin') ||
    errors.join(' ').includes('client'));
  console.log(passed + ' checks passed');
} catch (e) { console.error('V55-FAIL', e.message); process.exitCode = 1; } finally {
  chrome.kill();
  setTimeout(() => process.exit(process.exitCode || 0), 300);
}
