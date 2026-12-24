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
  const CT = { html: 'text/html', css: 'text/css', js: 'text/javascript',
    webmanifest: 'application/manifest+json', png: 'image/png', txt: 'text/plain',
    json: 'application/json', webp: 'image/webp' };
  globalThis.__onRequestPaused = async params => {
    const url = new URL(params.request.url);
    const fulfill = (status, contentType, body) => send('Fetch.fulfillRequest', {
      requestId: params.requestId, responseCode: status,
      responseHeaders: [{ name: 'Content-Type', value: contentType },
        { name: 'Access-Control-Allow-Origin', value: '*' }],
      body: Buffer.from(body).toString('base64')
    }).catch(() => {});
    let path = decodeURIComponent(url.pathname);
    if (path === '/') path = '/index.html';
    const file = ROOT + path;
    if (url.hostname === 'nextfocus.test' && existsSync(file)) {
      const ext = path.split('.').pop();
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
  const waitFor = async (expr, timeoutMs, label) => {
    const start = Date.now();
    while (Date.now() - start < (timeoutMs || 10000)) {
      if (await evaluate(expr)) return true;
      await sleep(200);
    }
    throw new Error('timeout waiting: ' + label);
  };
  const shot = async () => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    return Buffer.from(s.data, 'base64');
  };

  await send('Page.navigate', { url: 'http://nextfocus.test/' });
  await sleep(1500);
  await waitFor('!!window.__nextFocus', 10000, 'app init');
  await evaluate('localStorage.clear(); location.reload()');
  await sleep(1500);
  await waitFor('!!window.__nextFocus', 10000, 'app reinit');

  check('build version v45',
    await evaluate("document.getElementById('buildVersion').textContent") === 'v45');
  check('avatar in topbar, sheet hidden',
    await evaluate("!!document.querySelector('.header-account .u408-av') && document.getElementById('accountOverlay').hidden"));
  check('no horizontal overflow at 390px',
    await evaluate('document.documentElement.scrollWidth <= 391'));

  const startShot = await shot();

  // 408 menu
  await evaluate("document.querySelector('.u408-av').click()");
  await sleep(500);
  check('408 menu opens with 本機檔案/設定/說明',
    await evaluate(`document.querySelector('.u408').classList.contains('is-open') &&
      [...document.querySelectorAll('.u408-it')].map(b=>b.textContent.trim()).join('/') === '本機檔案/設定/說明'`));
  await evaluate("document.querySelector('[data-acct-target=acctProfile]').click()");
  await sleep(600);
  check('sheet opens with local-only disclaimer',
    await evaluate(`!document.getElementById('accountOverlay').hidden &&
      document.querySelector('.account-disclaimer').textContent.includes('唔會上傳') &&
      document.querySelector('.account-disclaimer').textContent.includes('未連接任何帳戶服務')`));
  const sheetShot = await shot();

  // 403 invalid then valid email; password never stored
  await evaluate(`(() => { const ins=document.querySelectorAll('.u403-in');
    ins[0].value='not-an-email'; ins[0].dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('.u403-go').click(); })()`);
  await sleep(300);
  check('403 invalid email shakes with message, nothing stored',
    await evaluate(`document.querySelector('.u403-msg').textContent.includes('請檢查電郵格式') &&
      !localStorage.getItem('next-focus-local-profile-v1')`));
  await evaluate(`(() => { const ins=document.querySelectorAll('.u403-in');
    ins[0].value='rider@example.com'; ins[0].dispatchEvent(new Event('input',{bubbles:true}));
    ins[1].value='demo-pass-123'; ins[1].dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('.u403-go').click(); })()`);
  await waitFor("!!localStorage.getItem('next-focus-local-profile-v1')", 5000, 'profile saved');
  await sleep(300);
  check('403 saves email only, password absent from storage and field cleared',
    await evaluate(`(() => { const raw=localStorage.getItem('next-focus-local-profile-v1');
      const p=JSON.parse(raw);
      return p.email==='rider@example.com' && !raw.includes('demo-pass-123') &&
        document.querySelectorAll('.u403-in')[1].value==='' &&
        document.querySelector('.u403-msg').textContent.includes('唔係登入'); })()`));

  // 402 social: honest 未提供 toast, no fake connection
  await evaluate("document.querySelector('.u402-google').scrollIntoView(); document.querySelector('.u402-google').click()");
  await waitFor("document.getElementById('eggToast').textContent.includes('未提供')", 6000, 'social toast');
  check('402 social shows 未提供 toast', true);
  await sleep(2600);

  // 407 passkey: honest WebAuthn check result
  await evaluate("document.querySelector('.u407-b').scrollIntoView(); document.querySelector('.u407-b').click()");
  await waitFor("document.getElementById('passkeyStatus').textContent.includes('冇建立')", 8000, 'passkey status');
  check('407 passkey status honest (no credential created)',
    await evaluate("document.getElementById('passkeyStatus').textContent"),
    await evaluate("document.getElementById('passkeyStatus').textContent"));

  // 404 strength meter wakes, finish clears, nothing stored
  await evaluate(`(() => { const i=document.querySelector('.u404-in');
    i.scrollIntoView(); i.value='Abcdef1!xyz9'; i.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await sleep(300);
  check('404 meter full and button awake',
    await evaluate(`document.querySelector('.u404').dataset.lv==='4' &&
      document.querySelector('.u404-go').classList.contains('is-awake')`));
  await evaluate("document.querySelector('.u404-go').click()");
  await sleep(2600);
  check('404 demo finish clears field, password not in storage',
    await evaluate(`document.querySelector('.u404-in').value==='' &&
      !JSON.stringify({...localStorage}).includes('Abcdef1')`));

  // 406 PIN demo: mismatch resets, match confirms, never stored
  const typePin = async code => {
    await evaluate(`document.querySelector('.u406').scrollIntoView()`);
    for (let k = 0; k < 6; k++) {
      await evaluate(`(() => { const i=document.querySelectorAll('.u406-in')[${k}];
        i.focus(); i.value='${code[k]}'; i.dispatchEvent(new Event('input',{bubbles:true})); })()`);
      await sleep(90);
    }
    await sleep(1000);
  };
  await typePin('111111');
  check('406 first PIN asks to confirm',
    await evaluate("document.getElementById('pinStatus').textContent.includes('再輸入一次')"));
  await typePin('222222');
  await sleep(900);
  check('406 mismatch shakes and restarts',
    await evaluate("document.getElementById('pinStatus').textContent.includes('唔一致')"));
  await typePin('123456');
  await typePin('123456');
  check('406 match confirms demo, PIN not in storage',
    await evaluate(`document.getElementById('pinStatus').textContent.includes('確認完成') &&
      !JSON.stringify({...localStorage}).includes('123456')`));
  await sleep(2400);

  // 405 clear flow with countdown
  await evaluate(`(() => { const i=document.querySelector('.u405-in');
    i.scrollIntoView(); i.value='rider@example.com';
    i.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('.u405-send').click(); })()`);
  await waitFor("document.querySelector('.u405').classList.contains('is-sent')", 5000, '405 sent state');
  check('405 clears local profile, envelope state, countdown running',
    await evaluate(`!localStorage.getItem('next-focus-local-profile-v1') &&
      document.querySelector('.u405-b b').textContent.includes('已清除') &&
      document.querySelector('.u405-re').disabled &&
      Number(document.querySelector('.u405-ring em').textContent) > 0 &&
      document.querySelector('.u405-note').textContent.includes('冇寄出任何電郵')`));

  // close sheet, PIDS untouched
  await evaluate("document.getElementById('accountClose').click()");
  await sleep(300);
  check('sheet closes; arrival PIDS markup intact',
    await evaluate(`document.getElementById('accountOverlay').hidden &&
      !!document.getElementById('pids') && !!document.getElementById('pidsNext')`));
  console.log('errors', JSON.stringify(errors.slice(0, 5)));
  check('no page errors (404 tolerated)', errors.every(e => e.includes('404')),
    JSON.stringify(errors.slice(0, 3)));

  const outDir = process.env.HOME + '/workspace/your_files';
  mkdirSync(outDir, { recursive: true });
  writeFileSync('/tmp/next-focus-v45-start.png', startShot);
  writeFileSync('/tmp/next-focus-v45-sheet.png', sheetShot);
  console.log(passed + ' checks passed');
} catch (e) { console.error('V45-FAIL', e.message); process.exitCode = 1; } finally {
  chrome.kill();
  setTimeout(() => process.exit(process.exitCode || 0), 300);
}
