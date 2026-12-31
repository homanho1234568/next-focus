// v55 Google GIS ID token flow regression tests.
// Run: node tests/v55-google.test.mjs
import { readFileSync } from 'node:fs';
import worker from '../worker/auth-worker.js';

const CLIENT_ID =
  '680440687930-skmskbdda9lf54q13nj62tsb97cl8eul.apps.googleusercontent.com';
let passed = 0;
function check(name, cond) {
  if (!cond) throw new Error('FAIL: ' + name);
  passed += 1;
  console.log('ok -', name);
}
function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

// Minimal D1 mock: schema batch succeeds, rate-limit rows are absent,
// inserts/updates succeed. Enough for providers/nonce/rejection paths;
// a real Google credential is required to exercise account creation.
const env = {
  AUTH_SECRET: 'test-auth-secret',
  DB: {
    batch: async () => [],
    prepare(sql) {
      return {
        bind() { return this; },
        async first() { return null; },
        async all() { return { results: [] }; },
        async run() { return { success: true }; },
      };
    },
  },
};
const req = (path, method = 'GET', body) => new Request(
  'https://nextfocus.homanho.top' + path,
  { method, headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined });

const accountJs = readFileSync(new URL('../account.js', import.meta.url), 'utf8');
const workerJs = readFileSync(
  new URL('../worker/auth-worker.js', import.meta.url), 'utf8');
check('frontend and backend client ID match',
  accountJs.includes(CLIENT_ID) && workerJs.includes(CLIENT_ID));
check('GIS script and official button wired',
  accountJs.includes('https://accounts.google.com/gsi/client') &&
  accountJs.includes('renderButton') &&
  accountJs.includes('/api/auth/google'));

let res = await worker.fetch(req('/api/auth/providers'), env);
let data = await res.json();
check('providers google true without client secret',
  res.status === 200 && data.providers.google === true &&
  data.providers.passkey === true);

res = await worker.fetch(req('/api/auth/google/nonce', 'POST', {}), env);
data = await res.json();
check('nonce endpoint issues nonce', res.status === 200 && !!data.nonce);

res = await worker.fetch(req('/api/auth/google', 'POST', {}), env);
check('missing credential rejected', res.status === 400);

const wrongAud = [
  b64url({ alg: 'RS256', kid: 'test' }),
  b64url({ iss: 'https://accounts.google.com', aud: 'wrong-client',
    sub: '123', email: 'a@example.com', email_verified: true,
    nonce: data.nonce, exp: Math.floor(Date.now() / 1000) + 600 }),
  'invalid-signature',
].join('.');
res = await worker.fetch(
  req('/api/auth/google', 'POST', { credential: wrongAud }), env);
data = await res.json();
check('wrong aud rejected before account creation',
  res.status === 401 && data.error === 'google_failed');

console.log(passed + ' checks passed');
