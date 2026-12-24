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

const profileDir = '/tmp/next-focus-chrome-v45-' + Date.now();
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
  await send('WebAuthn.enable');
  const va = await send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
    hasUserVerification: true, isUserVerified: true,
    automaticPresenceSimulation: true } });
  console.log('virtual authenticator', va.authenticatorId);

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
    if (url.hostname !== 'nextfocus.homanho.top')
      return send('Fetch.continueRequest',
        { requestId: params.requestId }).catch(() => {});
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
  const email = 'v48pk' + Date.now() + '@example.com';
  await send('Page.navigate', { url: 'https://nextfocus.homanho.top/' });
  await sleep(2500);
  await waitFor('!!window.__nextFocus', 15000, 'app init');
  check('build v48', await evaluate(
    "document.getElementById('buildVersion').textContent") === 'v48');
  await evaluate("document.querySelector('.u408-av').click()");
  await sleep(400);
  await evaluate("document.querySelector('[data-acct-target=acctProfile]').click()");
  await sleep(600);
  await waitFor("document.getElementById('oauthStatus').textContent.includes('尚未設定')",
    10000, 'oauth status honest');
  check('oauth honest not configured', true);
  // register via UI
  await evaluate(`(() => {
    document.getElementById('registerEmail').value = '${email}';
    const i = document.querySelector('.u404-in');
    i.scrollIntoView(); i.value = 'Test123!pass';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.u404-go').click();
  })()`);
  await waitFor("document.getElementById('authStatus') && document.getElementById('authStatus').textContent.includes('已登入')",
    20000, 'registered and logged in after reload');
  check('register + login', true);
  await evaluate("document.querySelector('.u408-av').click()");
  await sleep(400);
  await evaluate("document.querySelector('[data-acct-target=acctSettings]').click()");
  await sleep(800);
  await waitFor("!document.getElementById('settingsActions').hidden", 10000, 'settings visible');
  await evaluate("document.getElementById('addPasskeyBtn').scrollIntoView(); document.getElementById('addPasskeyBtn').click()");
  await waitFor("document.getElementById('settingsStatus').textContent.includes('Passkey 已加入') || document.getElementById('passkeyList').textContent.includes('Passkey ·')",
    20000, 'passkey registered');
  check('passkey registered via virtual authenticator', true);
  await sleep(800);
  await evaluate("document.querySelector('.u408-av').click()");
  await sleep(400);
  await evaluate("document.querySelector('[data-acct-target=acctSettings]').click()");
  await sleep(900);
  await evaluate("document.getElementById('acctSettings').scrollIntoView()");
  await sleep(400);
  const s = await send('Page.captureScreenshot', { format: 'png' });
  const outDir = process.env.HOME + '/workspace/your_files';
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outDir + '/next-focus-v48-settings.png', Buffer.from(s.data, 'base64'));
  console.log('screenshot next-focus-v48-settings.png');
  // logout then passkey login
  await evaluate("document.getElementById('logoutBtn').scrollIntoView(); document.getElementById('logoutBtn').click()");
  await waitFor("document.getElementById('authStatus').textContent.includes('未登入')", 10000, 'logged out');
  await evaluate("document.querySelector('.u407-b').scrollIntoView(); document.querySelector('.u407-b').click()");
  await waitFor("document.getElementById('authStatus') && document.getElementById('authStatus').textContent.includes('已登入')",
    20000, 'passkey login');
  check('passkey login works', true);
  await sleep(2500); // afterAuth reload settles
  // delete test account via settings
  await evaluate("document.querySelector('.u408-av').click()");
  await sleep(400);
  await evaluate("document.querySelector('[data-acct-target=acctSettings]').click()");
  await waitFor("!document.getElementById('settingsActions').hidden && document.getElementById('passkeyList').textContent.includes('最近使用')", 15000, 'settings loaded with token');
  await sleep(500);
  await evaluate(`(() => {
    document.getElementById('deletePw').value = 'Test123!pass';
    document.getElementById('deleteAccountForm').requestSubmit();
  })()`);
  await waitFor("document.getElementById('deleteStatus').textContent.includes('帳戶已刪除')",
    15000, 'account deleted');
  check('test account deleted', true);
  console.log('errors', JSON.stringify(errors.slice(0, 5)));
  console.log(passed + ' checks passed');
} catch (e) { console.error('V48-FAIL', e.message); process.exitCode = 1; } finally {
  chrome.kill();
  setTimeout(() => process.exit(process.exitCode || 0), 300);
}
