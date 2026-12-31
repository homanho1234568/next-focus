// Next Focus account API — Cloudflare Worker + D1.
// Security standard: PBKDF2 password hash, rotating refresh token in
// HttpOnly cookie (reuse detection), short-lived access token,
// guest login, rate limiting, server-side auth guard on sync routes.
// v48: Apple OAuth (active only when credentials are set as Worker
// secrets; never faked), WebAuthn passkeys, account settings.
// v55: Google Sign-In via GIS ID token flow. The client ID is public;
// no client secret is needed because the Worker verifies Google's
// RS256 ID token against Google JWKS and checks aud/iss/exp/nonce.
const enc = new TextEncoder();
const ACCESS_TTL = 15 * 60;
const REFRESH_TTL = 30 * 24 * 3600;
const ITERATIONS = 100000; // Workers PBKDF2 cap
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function hex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function unhex(s) {
  const a = new Uint8Array(s.length / 2);
  for (let i = 0; i < a.length; i++) a[i] = parseInt(s.substr(i * 2, 2), 16);
  return a;
}
function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function sha256(text) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}
async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text))));
}
async function pbkdf2(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: unhex(saltHex), iterations, hash: 'SHA-256' }, key, 256);
  return hex(bits);
}
function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function json(data, status = 200, cookies = []) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const res = new Response(JSON.stringify(data), { status, headers });
  for (const c of cookies) res.headers.append('Set-Cookie', c);
  return res;
}
function err(code, message, status = 400) {
  return json({ ok: false, error: code, message }, status);
}

let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) {
    schemaReady = (async () => {
    await env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL,
        salt TEXT NOT NULL, iterations INTEGER NOT NULL,
        session_version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS refresh_tokens (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, family TEXT NOT NULL,
        expires_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS sync_state (
        user_id TEXT PRIMARY KEY, data TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS rate_limits (
        key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS identities (
        provider TEXT NOT NULL, subject TEXT NOT NULL, user_id TEXT NOT NULL,
        email TEXT, created_at INTEGER NOT NULL,
        PRIMARY KEY (provider, subject))`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS passkeys (
        credential_id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
        public_key_jwk TEXT NOT NULL, sign_count INTEGER NOT NULL DEFAULT 0,
        transports TEXT, name TEXT, created_at INTEGER NOT NULL,
        last_used_at INTEGER)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS challenges (
        challenge TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT,
        expires_at INTEGER NOT NULL)`),
    ]);
    for (const sql of [
      'ALTER TABLE users ADD COLUMN display_name TEXT',
      'ALTER TABLE users ADD COLUMN has_password INTEGER NOT NULL DEFAULT 1',
    ]) { try { await env.DB.prepare(sql).run(); } catch (e) { /* exists */ } }
    })();
  }
  return schemaReady;
}

// Fixed-window rate limit in D1. Returns true when allowed.
async function rateLimit(env, key, limit, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare('SELECT window_start, count FROM rate_limits WHERE key = ?')
    .bind(key).first();
  if (!row || now - row.window_start >= windowSec) {
    await env.DB.prepare(
      'INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ' +
      'ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1')
      .bind(key, now).run();
    return true;
  }
  if (row.count >= limit) return false;
  await env.DB.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').bind(key).run();
  return true;
}

async function issueAccess(env, user) {
  const payload = b64url(enc.encode(JSON.stringify({
    sub: user.id, email: user.email, ver: user.session_version,
    exp: Math.floor(Date.now() / 1000) + ACCESS_TTL,
  })));
  return payload + '.' + await hmac(env.AUTH_SECRET, payload);
}
async function verifyAccess(env, request) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  if (!timingSafeEqual(token.slice(dot + 1), await hmac(env.AUTH_SECRET, payload))) return null;
  let claims;
  try { claims = JSON.parse(new TextDecoder().decode(unb64url(payload))); } catch { return null; }
  if (!claims.sub || claims.exp < Math.floor(Date.now() / 1000)) return null;
  const user = await env.DB.prepare(
    'SELECT id, email, session_version, display_name, has_password FROM users WHERE id = ?').bind(claims.sub).first();
  if (!user || user.session_version !== claims.ver) return null;
  return user;
}
function refreshCookie(token, maxAge = REFRESH_TTL) {
  return `nf_refresh=${token}; HttpOnly; Secure; SameSite=Lax; Path=/api/auth; Max-Age=${maxAge}`;
}
async function issueRefresh(env, userId, family) {
  const token = randomToken();
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    'INSERT INTO refresh_tokens (token_hash, user_id, family, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, 0, ?)')
    .bind(await sha256(token), userId, family || randomToken(16), now + REFRESH_TTL, now).run();
  return token;
}
async function authResponse(env, user, status = 200) {
  const refresh = await issueRefresh(env, user.id);
  return json({ ok: true, accessToken: await issueAccess(env, user),
    user: publicUser(user) }, status, [refreshCookie(refresh)]);
}
function publicUser(user) {
  return { email: user.email, guest: false,
    displayName: user.display_name || null,
    hasPassword: user.has_password === undefined ? true : !!user.has_password };
}
function cookieValue(request, name) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}
async function readBody(request) {
  try { return await request.json(); } catch { return {}; }
}
function validPassword(pw) {
  return typeof pw === 'string' && pw.length >= 8 && /\d/.test(pw) && /[^A-Za-z0-9\s]/.test(pw);
}

// ---------- OAuth (Google / Apple) + Passkey + settings (v48) ----------
const RP_ID = 'nextfocus.homanho.top';
const ORIGIN = 'https://nextfocus.homanho.top';
// Public OAuth client identifier (not a secret). It is also embedded
// in account.js for GIS; backend aud must match it exactly.
const GOOGLE_CLIENT_ID =
  '680440687930-skmskbdda9lf54q13nj62tsb97cl8eul.apps.googleusercontent.com';
function googleClientId(env) {
  return env.GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID;
}
function providerConfig(env) {
  return {
    google: !!googleClientId(env),
    apple: !!(env.APPLE_CLIENT_ID && env.APPLE_TEAM_ID &&
      env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY),
    passkey: true,
  };
}
function redirectTo(location, cookies = []) {
  const res = new Response(null, { status: 302,
    headers: { Location: location, 'Cache-Control': 'no-store' } });
  for (const c of cookies) res.headers.append('Set-Cookie', c);
  return res;
}
async function signedState(env, data) {
  const payload = b64url(enc.encode(JSON.stringify(data)));
  return payload + '.' + await hmac(env.AUTH_SECRET, 'oauth:' + payload);
}
async function readSignedState(env, request) {
  const v = cookieValue(request, 'nf_oauth');
  if (!v) return null;
  const dot = v.lastIndexOf('.');
  if (dot < 1) return null;
  const payload = v.slice(0, dot);
  if (!timingSafeEqual(v.slice(dot + 1),
      await hmac(env.AUTH_SECRET, 'oauth:' + payload))) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(unb64url(payload)));
    if (!data.exp || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch { return null; }
}
function oauthCookie(value, maxAge = 600) {
  // SameSite=None: Apple returns via cross-site form_post.
  return `nf_oauth=${value}; HttpOnly; Secure; SameSite=None; Path=/api/auth/oauth; Max-Age=${maxAge}`;
}
let jwksCache = {};
async function verifyIdToken(token, jwksUrl, aud, issuers, nonce) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('bad token');
  const header = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
  if (header.alg !== 'RS256') throw new Error('bad alg');
  if (!issuers.includes(claims.iss)) throw new Error('bad iss');
  if (claims.aud !== aud) throw new Error('bad aud');
  const now = Math.floor(Date.now() / 1000);
  if (!claims.sub) throw new Error('missing sub');
  if (!claims.exp || claims.exp < now) throw new Error('expired');
  if (claims.nbf && claims.nbf > now + 60) throw new Error('not yet valid');
  if (claims.iat && claims.iat > now + 300) throw new Error('bad iat');
  if (nonce && claims.nonce !== nonce) throw new Error('bad nonce');
  let jwks = jwksCache[jwksUrl];
  if (!jwks || jwks.exp < Date.now()) {
    const r = await fetch(jwksUrl);
    if (!r.ok) throw new Error('jwks fetch failed');
    jwks = { keys: (await r.json()).keys, exp: Date.now() + 3600e3 };
    jwksCache[jwksUrl] = jwks;
  }
  const jwk = jwks.keys.find(k => k.kid === header.kid);
  if (!jwk) throw new Error('unknown kid');
  const key = await crypto.subtle.importKey('jwk', jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key,
    unb64url(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('bad signature');
  return claims;
}
async function appleClientSecret(env) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(enc.encode(JSON.stringify(
    { alg: 'ES256', kid: env.APPLE_KEY_ID })));
  const payload = b64url(enc.encode(JSON.stringify({
    iss: env.APPLE_TEAM_ID, iat: now, exp: now + 3600,
    aud: 'https://appleid.apple.com', sub: env.APPLE_CLIENT_ID })));
  const pem = String(env.APPLE_PRIVATE_KEY).replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', unb64url(
    pem.replace(/\+/g, '-').replace(/\//g, '_')),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, key,
    enc.encode(header + '.' + payload));
  return header + '.' + payload + '.' + b64url(new Uint8Array(sig));
}
async function oauthUser(env, provider, claims, displayName) {
  const subject = String(claims.sub);
  const email = claims.email ? String(claims.email).toLowerCase() : null;
  const linked = await env.DB.prepare(
    'SELECT user_id FROM identities WHERE provider = ? AND subject = ?')
    .bind(provider, subject).first();
  let user = null;
  if (linked) {
    user = await env.DB.prepare(
      'SELECT id, email, session_version, display_name, has_password FROM users WHERE id = ?')
      .bind(linked.user_id).first();
  }
  if (!user && email && claims.email_verified !== false &&
      claims.email_verified !== 'false') {
    // Verified email links to an existing account with that email.
    user = await env.DB.prepare(
      'SELECT id, email, session_version, display_name, has_password FROM users WHERE email = ?')
      .bind(email).first();
  }
  if (!user) {
    if (!email) throw new Error('provider gave no email');
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    user = { id: crypto.randomUUID(), email, session_version: 1,
      display_name: displayName || null, has_password: 0 };
    await env.DB.prepare(
      'INSERT INTO users (id, email, pass_hash, salt, iterations, session_version, created_at, display_name, has_password) VALUES (?, ?, ?, ?, ?, 1, ?, ?, 0)')
      .bind(user.id, email, await sha256(randomToken()), salt, ITERATIONS,
        Math.floor(Date.now() / 1000), displayName || null).run();
  }
  await env.DB.prepare(
    'INSERT INTO identities (provider, subject, user_id, email, created_at) VALUES (?, ?, ?, ?, ?) ' +
    'ON CONFLICT(provider, subject) DO UPDATE SET user_id = excluded.user_id, email = excluded.email')
    .bind(provider, subject, user.id, email,
      Math.floor(Date.now() / 1000)).run();
  return user;
}
async function oauthFinish(env, user) {
  const refresh = await issueRefresh(env, user.id);
  return redirectTo('/?auth=ok', [refreshCookie(refresh), oauthCookie('', 0)]);
}
function oauthFail(provider) {
  return redirectTo('/?auth_error=' + provider, [oauthCookie('', 0)]);
}

// Minimal CBOR decoder (maps, arrays, strings, bytes, ints, bool/null).
function cborDecode(bytes, offset = 0) {
  const readLen = (ai, pos) => {
    if (ai < 24) return [ai, pos];
    if (ai === 24) return [bytes[pos], pos + 1];
    if (ai === 25) return [(bytes[pos] << 8) | bytes[pos + 1], pos + 2];
    if (ai === 26) return [((bytes[pos] << 24) | (bytes[pos + 1] << 16) |
      (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0, pos + 4];
    throw new Error('cbor length unsupported');
  };
  const decode = pos => {
    const ib = bytes[pos++];
    const major = ib >> 5, ai = ib & 31;
    if (major === 0) { const [v, p] = readLen(ai, pos); return [v, p]; }
    if (major === 1) { const [v, p] = readLen(ai, pos); return [-1 - v, p]; }
    if (major === 2 || major === 3) {
      const [len, p] = readLen(ai, pos);
      const slice = bytes.slice(p, p + len);
      return [major === 2 ? slice : new TextDecoder().decode(slice), p + len];
    }
    if (major === 4) {
      const [len, p0] = readLen(ai, pos);
      const arr = []; let p = p0;
      for (let i = 0; i < len; i++) { const [v, np] = decode(p); arr.push(v); p = np; }
      return [arr, p];
    }
    if (major === 5) {
      const [len, p0] = readLen(ai, pos);
      const map = new Map(); let p = p0;
      for (let i = 0; i < len; i++) {
        const [k, np] = decode(p); const [v, np2] = decode(np);
        map.set(k, v); p = np2;
      }
      return [map, p];
    }
    if (major === 7) {
      if (ai === 20) return [false, pos];
      if (ai === 21) return [true, pos];
      if (ai === 22) return [null, pos];
      throw new Error('cbor simple unsupported');
    }
    throw new Error('cbor major unsupported');
  };
  return decode(offset)[0];
}
function coseToJwk(cose) {
  const kty = cose.get(1), alg = cose.get(3);
  if (kty === 2 && alg === -7) { // EC2 ES256
    return { kty: 'EC', crv: 'P-256',
      x: b64url(cose.get(-2)), y: b64url(cose.get(-3)) };
  }
  if (kty === 3 && alg === -257) { // RSA RS256
    return { kty: 'RSA', n: b64url(cose.get(-1)), e: b64url(cose.get(-2)) };
  }
  throw new Error('unsupported passkey algorithm');
}
function parseAuthData(bytes) {
  const flags = bytes[32];
  const signCount = ((bytes[33] << 24) | (bytes[34] << 16) |
    (bytes[35] << 8) | bytes[36]) >>> 0;
  let credId = null, cose = null;
  if (flags & 0x40) { // attested credential data
    const len = (bytes[53] << 8) | bytes[54];
    credId = bytes.slice(55, 55 + len);
    cose = cborDecode(bytes, 55 + len);
  }
  return { rpIdHash: bytes.slice(0, 32), flags, signCount, credId, cose };
}
async function checkClientData(jsonText, type, challenge) {
  const data = JSON.parse(jsonText);
  if (data.type !== type) throw new Error('bad type');
  if (data.challenge !== challenge) throw new Error('bad challenge');
  if (data.origin !== ORIGIN) throw new Error('bad origin');
}
async function newChallenge(env, kind, userId) {
  const challenge = randomToken(32);
  await env.DB.prepare(
    'INSERT INTO challenges (challenge, kind, user_id, expires_at) VALUES (?, ?, ?, ?)')
    .bind(challenge, kind, userId || null,
      Math.floor(Date.now() / 1000) + 300).run();
  return challenge;
}
async function consumeChallenge(env, kind, challenge) {
  const row = await env.DB.prepare(
    'SELECT user_id, expires_at FROM challenges WHERE challenge = ? AND kind = ?')
    .bind(challenge, kind).first();
  await env.DB.prepare('DELETE FROM challenges WHERE challenge = ?')
    .bind(challenge).run();
  if (!row || row.expires_at < Math.floor(Date.now() / 1000)) return undefined;
  return row.user_id;
}
function derToRawEcdsa(der) {
  // DER SEQUENCE of two INTEGERs -> raw r||s (32 bytes each, P-256).
  let pos = 0;
  if (der[pos++] !== 0x30) throw new Error('bad der');
  pos++; // sequence length (short form for P-256)
  const readInt = () => {
    if (der[pos++] !== 0x02) throw new Error('bad der int');
    const len = der[pos++];
    let v = der.slice(pos, pos + len); pos += len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = readInt(), s = readInt();
  const raw = new Uint8Array(64);
  raw.set(r); raw.set(s, 32);
  return raw;
}


async function handle(env, request) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (!path.startsWith('/api/')) return err('not_found', 'Not found.', 404);
  await ensureSchema(env);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

  if (path === '/api/auth/register' && method === 'POST') {
    const { email, password } = await readBody(request);
    const em = String(email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(em)) return err('invalid_email', '電子郵件格式不正確，請檢查後再試。');
    if (!validPassword(password)) return err('weak_password', '密碼須至少 8 個字元，並包含數字與符號。');
    if (!await rateLimit(env, 'register:' + ip, 10, 3600))
      return err('rate_limited', '註冊嘗試過於頻繁，請一小時後再試。', 429);
    const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(em).first();
    if (exists) return err('email_taken', '此電子郵件已經註冊，請直接登入。', 409);
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const user = { id: crypto.randomUUID(), email: em, session_version: 1 };
    await env.DB.prepare(
      'INSERT INTO users (id, email, pass_hash, salt, iterations, session_version, created_at, has_password) VALUES (?, ?, ?, ?, ?, 1, ?, 1)')
      .bind(user.id, em, await pbkdf2(password, salt, ITERATIONS), salt, ITERATIONS,
        Math.floor(Date.now() / 1000)).run();
    return authResponse(env, user, 201);
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const { email, password } = await readBody(request);
    const em = String(email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(em) || typeof password !== 'string' || !password)
      return err('invalid_input', '請填寫電子郵件與密碼。');
    if (!await rateLimit(env, 'login:' + ip + ':' + em, 10, 900))
      return err('rate_limited', '登入嘗試太多次，請 15 分鐘後再試。', 429);
    const row = await env.DB.prepare(
      'SELECT id, email, pass_hash, salt, iterations, session_version, display_name, has_password FROM users WHERE email = ?')
      .bind(em).first();
    // Hash even when the user does not exist, to avoid timing leaks.
    const hash = await pbkdf2(password, row ? row.salt : '00'.repeat(16),
      row ? row.iterations : ITERATIONS);
    if (!row || !timingSafeEqual(hash, row.pass_hash))
      return err('bad_credentials', '電子郵件或密碼不正確，請檢查後再試。', 401);
    return authResponse(env, row);
  }

  if (path === '/api/auth/guest' && method === 'POST') {
    if (!await rateLimit(env, 'guest:' + ip, 30, 3600))
      return err('rate_limited', '訪客登入過於頻繁，請稍後再試。', 429);
    const guestId = 'guest-' + randomToken(12);
    const sig = await hmac(env.AUTH_SECRET, 'guest:' + guestId);
    const cookie = `nf_guest=${guestId}.${sig}; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=${7 * 24 * 3600}`;
    return json({ ok: true, user: { email: null, guest: true } }, 200, [cookie]);
  }

  if (path === '/api/auth/refresh' && method === 'POST') {
    const token = cookieValue(request, 'nf_refresh');
    if (!token) return err('unauthorized', '登入已過期，請重新登入。', 401);
    const row = await env.DB.prepare(
      'SELECT token_hash, user_id, family, expires_at, revoked FROM refresh_tokens WHERE token_hash = ?')
      .bind(await sha256(token)).first();
    const now = Math.floor(Date.now() / 1000);
    if (!row || row.expires_at < now)
      return err('unauthorized', '登入已過期，請重新登入。', 401);
    if (row.revoked) {
      // Rotated token presented again: treat as theft, kill the family.
      await env.DB.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE family = ?')
        .bind(row.family).run();
      return err('unauthorized', '登入憑證已失效，請重新登入。', 401);
    }
    const user = await env.DB.prepare(
      'SELECT id, email, session_version, display_name, has_password FROM users WHERE id = ?').bind(row.user_id).first();
    if (!user) return err('unauthorized', '帳戶不存在，請重新登入。', 401);
    await env.DB.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ?')
      .bind(row.token_hash).run();
    const refresh = await issueRefresh(env, user.id, row.family);
    return json({ ok: true, accessToken: await issueAccess(env, user),
      user: publicUser(user) }, 200, [refreshCookie(refresh)]);
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const token = cookieValue(request, 'nf_refresh');
    if (token) {
      await env.DB.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ?')
        .bind(await sha256(token)).run();
    }
    return json({ ok: true }, 200, [
      refreshCookie('', 0),
      'nf_guest=; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=0',
    ]);
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const user = await verifyAccess(env, request);
    if (user) return json({ ok: true, user: publicUser(user) });
    const guest = cookieValue(request, 'nf_guest');
    if (guest) {
      const dot = guest.lastIndexOf('.');
      if (dot > 0 && timingSafeEqual(guest.slice(dot + 1),
          await hmac(env.AUTH_SECRET, 'guest:' + guest.slice(0, dot))))
        return json({ ok: true, user: { email: null, guest: true } });
    }
    return err('unauthorized', '未登入。', 401);
  }

  if (path === '/api/auth/change-password' && method === 'POST') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入。', 401);
    const { currentPassword, newPassword } = await readBody(request);
    if (!validPassword(newPassword))
      return err('weak_password', '新密碼須至少 8 個字元，並包含數字與符號。');
    if (!await rateLimit(env, 'chpw:' + user.id, 10, 900))
      return err('rate_limited', '嘗試太多次，請 15 分鐘後再試。', 429);
    const row = await env.DB.prepare(
      'SELECT pass_hash, salt, iterations, has_password FROM users WHERE id = ?').bind(user.id).first();
    if (row.has_password) {
      const hash = await pbkdf2(String(currentPassword || ''), row.salt, row.iterations);
      if (!timingSafeEqual(hash, row.pass_hash))
        return err('bad_credentials', '目前密碼不正確。', 401);
    }
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE users SET pass_hash = ?, salt = ?, iterations = ?, has_password = 1, session_version = session_version + 1 WHERE id = ?')
        .bind(await pbkdf2(newPassword, salt, ITERATIONS), salt, ITERATIONS, user.id),
      env.DB.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?').bind(user.id),
    ]);
    const fresh = await env.DB.prepare(
      'SELECT id, email, session_version, display_name, has_password FROM users WHERE id = ?').bind(user.id).first();
    return authResponse(env, fresh);
  }

  if (path === '/api/auth/account' && method === 'DELETE') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入。', 401);
    const { password, confirm } = await readBody(request);
    const row = await env.DB.prepare(
      'SELECT pass_hash, salt, iterations, has_password FROM users WHERE id = ?').bind(user.id).first();
    if (row.has_password) {
      const hash = await pbkdf2(String(password || ''), row.salt, row.iterations);
      if (!timingSafeEqual(hash, row.pass_hash))
        return err('bad_credentials', '密碼不正確，帳戶未刪除。', 401);
    } else if (confirm !== 'DELETE') {
      return err('bad_credentials', '請輸入 DELETE 確認刪除帳戶。', 401);
    }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sync_state WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM identities WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM challenges WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
    ]);
    return json({ ok: true }, 200, [refreshCookie('', 0)]);
  }

  // ----- providers / OAuth / passkey / settings (v48) -----
  if (path === '/api/auth/providers' && method === 'GET') {
    return json({ ok: true, providers: providerConfig(env) });
  }

  // Google Identity Services (GIS) ID token flow: frontend obtains a
  // credential from Google and posts it here. No client secret: trust
  // comes from verifying Google's signature plus aud/iss/exp/nonce.
  if (path === '/api/auth/google/nonce' && method === 'POST') {
    if (!await rateLimit(env, 'google-nonce:' + ip, 60, 900))
      return err('rate_limited', '嘗試過於頻繁，請稍後再試。', 429);
    return json({ ok: true,
      nonce: await newChallenge(env, 'google-login', null) });
  }

  if (path === '/api/auth/google' && method === 'POST') {
    if (!await rateLimit(env, 'google-login:' + ip, 30, 900))
      return err('rate_limited', 'Google 登入嘗試太多次，請 15 分鐘後再試。', 429);
    try {
      const { credential } = await readBody(request);
      if (!credential || typeof credential !== 'string')
        return err('google_failed', '未收到 Google 登入憑證，請再試一次。', 400);
      const claims = await verifyIdToken(credential,
        'https://www.googleapis.com/oauth2/v3/certs',
        googleClientId(env),
        ['https://accounts.google.com', 'accounts.google.com']);
      if (!claims.nonce)
        return err('google_failed', 'Google 登入憑證缺少 nonce，請重新登入。', 401);
      const nonceOwner = await consumeChallenge(env, 'google-login',
        String(claims.nonce));
      if (nonceOwner === undefined)
        return err('google_failed',
          'Google 登入憑證已過期或已使用，請重新登入。', 401);
      if (!claims.email ||
          (claims.email_verified !== true &&
           claims.email_verified !== 'true'))
        return err('google_failed',
          'Google 帳戶電子郵件未驗證，無法登入。', 401);
      const user = await oauthUser(env, 'google', claims, claims.name);
      return authResponse(env, user);
    } catch (e) {
      return err('google_failed',
        'Google 登入驗證失敗，請重新登入；如持續失敗，請檢查 Google Cloud 的 Authorized JavaScript origins 是否包含 https://nextfocus.homanho.top。',
        401);
    }
  }

  const oauthStart = path.match(/^\/api\/auth\/oauth\/(google|apple)\/start$/);
  if (oauthStart && method === 'GET') {
    const provider = oauthStart[1];
    if (provider === 'google' && !env.GOOGLE_CLIENT_SECRET)
      return err('use_gis',
        'Google 登入使用 GIS ID token 流程，請返回帳戶面板按下 Google 登入按鈕。', 501);
    if (!providerConfig(env)[provider])
      return err('not_configured',
        provider + ' 登入尚未設定（缺少 OAuth credentials），請使用電子郵件或 Passkey。', 501);
    if (!await rateLimit(env, 'oauth:' + ip, 30, 3600))
      return err('rate_limited', '嘗試過於頻繁，請稍後再試。', 429);
    const state = randomToken(24), nonce = randomToken(24);
    const exp = Math.floor(Date.now() / 1000) + 600;
    if (provider === 'google') {
      const verifier = randomToken(48);
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest(
        'SHA-256', enc.encode(verifier))));
      const cookie = oauthCookie(await signedState(env,
        { provider, state, nonce, verifier, exp }));
      const q = new URLSearchParams({
        client_id: googleClientId(env),
        redirect_uri: ORIGIN + '/api/auth/oauth/google/callback',
        response_type: 'code', scope: 'openid email profile',
        state, nonce, code_challenge: challenge,
        code_challenge_method: 'S256', prompt: 'select_account' });
      return redirectTo('https://accounts.google.com/o/oauth2/v2/auth?' + q,
        [cookie]);
    }
    const cookie = oauthCookie(await signedState(env,
      { provider, state, nonce, exp }));
    const q = new URLSearchParams({
      client_id: env.APPLE_CLIENT_ID,
      redirect_uri: ORIGIN + '/api/auth/oauth/apple/callback',
      response_type: 'code', scope: 'name email', state, nonce,
      response_mode: 'form_post' });
    return redirectTo('https://appleid.apple.com/auth/authorize?' + q, [cookie]);
  }

  if (path === '/api/auth/oauth/google/callback' && method === 'GET') {
    try {
      const saved = await readSignedState(env, request);
      if (!saved || saved.provider !== 'google' ||
          url.searchParams.get('state') !== saved.state)
        return oauthFail('google');
      const code = url.searchParams.get('code');
      if (!code) return oauthFail('google');
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code, client_id: googleClientId(env),
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: ORIGIN + '/api/auth/oauth/google/callback',
          grant_type: 'authorization_code',
          code_verifier: saved.verifier }) });
      if (!tokenRes.ok) return oauthFail('google');
      const tokens = await tokenRes.json();
      const claims = await verifyIdToken(tokens.id_token,
        'https://www.googleapis.com/oauth2/v3/certs',
        googleClientId(env),
        ['https://accounts.google.com', 'accounts.google.com'], saved.nonce);
      const user = await oauthUser(env, 'google', claims, claims.name);
      return oauthFinish(env, user);
    } catch (e) { return oauthFail('google'); }
  }

  if (path === '/api/auth/oauth/apple/callback' &&
      (method === 'POST' || method === 'GET')) {
    try {
      const saved = await readSignedState(env, request);
      let code, state, userJson = null;
      if (method === 'POST') {
        const form = await request.formData();
        code = form.get('code'); state = form.get('state');
        userJson = form.get('user');
      } else {
        code = url.searchParams.get('code');
        state = url.searchParams.get('state');
      }
      if (!saved || saved.provider !== 'apple' || state !== saved.state ||
          !code) return oauthFail('apple');
      const tokenRes = await fetch('https://appleid.apple.com/auth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code, client_id: env.APPLE_CLIENT_ID,
          client_secret: await appleClientSecret(env),
          redirect_uri: ORIGIN + '/api/auth/oauth/apple/callback',
          grant_type: 'authorization_code' }) });
      if (!tokenRes.ok) return oauthFail('apple');
      const tokens = await tokenRes.json();
      const claims = await verifyIdToken(tokens.id_token,
        'https://appleid.apple.com/auth/keys', env.APPLE_CLIENT_ID,
        ['https://appleid.apple.com'], saved.nonce);
      let name = null;
      try {
        const u = userJson ? JSON.parse(userJson) : null;
        if (u && u.name)
          name = [u.name.firstName, u.name.lastName].filter(Boolean).join(' ');
      } catch (e) { /* name only sent on first consent */ }
      const user = await oauthUser(env, 'apple', claims, name);
      return oauthFinish(env, user);
    } catch (e) { return oauthFail('apple'); }
  }

  if (path === '/api/auth/passkey/register/options' && method === 'POST') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入才可加入 Passkey。', 401);
    const existing = await env.DB.prepare(
      'SELECT credential_id, transports FROM passkeys WHERE user_id = ?')
      .bind(user.id).all();
    return json({ ok: true, options: {
      challenge: await newChallenge(env, 'passkey-register', user.id),
      rp: { id: RP_ID, name: 'Next Focus' },
      user: { id: b64url(enc.encode(user.id)), name: user.email,
        displayName: user.display_name || user.email },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'preferred',
        userVerification: 'preferred' },
      attestation: 'none', timeout: 120000,
      excludeCredentials: (existing.results || []).map(r => ({
        type: 'public-key', id: r.credential_id,
        transports: r.transports ? JSON.parse(r.transports) : undefined })),
    } });
  }

  if (path === '/api/auth/passkey/register/verify' && method === 'POST') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入。', 401);
    try {
      const body = await readBody(request);
      const clientDataText = new TextDecoder().decode(
        unb64url(body.clientDataJSON));
      const clientData = JSON.parse(clientDataText);
      const owner = await consumeChallenge(env, 'passkey-register',
        clientData.challenge);
      if (owner !== user.id) throw new Error('challenge owner mismatch');
      await checkClientData(clientDataText, 'webauthn.create',
        clientData.challenge);
      const att = cborDecode(unb64url(body.attestationObject));
      const authData = parseAuthData(att.get('authData'));
      const rpHash = new Uint8Array(await crypto.subtle.digest(
        'SHA-256', enc.encode(RP_ID)));
      if (!timingSafeEqual(hex(authData.rpIdHash), hex(rpHash)))
        throw new Error('rp mismatch');
      if (!(authData.flags & 0x01)) throw new Error('user presence missing');
      if (!authData.credId || !authData.cose) throw new Error('no credential');
      const credId = b64url(authData.credId);
      await env.DB.prepare(
        'INSERT INTO passkeys (credential_id, user_id, public_key_jwk, sign_count, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(credential_id) DO UPDATE SET user_id = excluded.user_id, public_key_jwk = excluded.public_key_jwk, sign_count = excluded.sign_count')
        .bind(credId, user.id, JSON.stringify(coseToJwk(authData.cose)),
          authData.signCount,
          body.transports ? JSON.stringify(body.transports) : null,
          String(body.name || 'Passkey').slice(0, 60),
          Math.floor(Date.now() / 1000)).run();
      return json({ ok: true, credentialId: credId });
    } catch (e) {
      return err('passkey_failed', 'Passkey 註冊失敗，請再試一次。', 400);
    }
  }

  if (path === '/api/auth/passkey/login/options' && method === 'POST') {
    if (!await rateLimit(env, 'passkey-login:' + ip, 30, 900))
      return err('rate_limited', '嘗試過於頻繁，請稍後再試。', 429);
    const { email } = await readBody(request);
    let allow = [];
    if (email) {
      const u = await env.DB.prepare('SELECT id FROM users WHERE email = ?')
        .bind(String(email).trim().toLowerCase()).first();
      if (u) {
        const rows = await env.DB.prepare(
          'SELECT credential_id, transports FROM passkeys WHERE user_id = ?')
          .bind(u.id).all();
        allow = (rows.results || []).map(r => ({ type: 'public-key',
          id: r.credential_id,
          transports: r.transports ? JSON.parse(r.transports) : undefined }));
      }
    }
    return json({ ok: true, options: {
      challenge: await newChallenge(env, 'passkey-login', null),
      rpId: RP_ID, timeout: 120000, userVerification: 'preferred',
      allowCredentials: allow } });
  }

  if (path === '/api/auth/passkey/login/verify' && method === 'POST') {
    try {
      const body = await readBody(request);
      const clientDataText = new TextDecoder().decode(
        unb64url(body.clientDataJSON));
      const clientData = JSON.parse(clientDataText);
      const owner = await consumeChallenge(env, 'passkey-login',
        clientData.challenge);
      if (owner === undefined) throw new Error('challenge expired');
      await checkClientData(clientDataText, 'webauthn.get',
        clientData.challenge);
      const row = await env.DB.prepare(
        'SELECT credential_id, user_id, public_key_jwk, sign_count FROM passkeys WHERE credential_id = ?')
        .bind(String(body.id || '')).first();
      if (!row) throw new Error('unknown credential');
      const authDataBytes = unb64url(body.authenticatorData);
      const authData = parseAuthData(authDataBytes);
      const rpHash = new Uint8Array(await crypto.subtle.digest(
        'SHA-256', enc.encode(RP_ID)));
      if (!timingSafeEqual(hex(authData.rpIdHash), hex(rpHash)))
        throw new Error('rp mismatch');
      if (!(authData.flags & 0x01)) throw new Error('user presence missing');
      const clientHash = new Uint8Array(await crypto.subtle.digest(
        'SHA-256', enc.encode(clientDataText)));
      const signed = new Uint8Array(authDataBytes.length + clientHash.length);
      signed.set(authDataBytes); signed.set(clientHash, authDataBytes.length);
      const jwk = JSON.parse(row.public_key_jwk);
      let verified = false;
      if (jwk.kty === 'EC') {
        const key = await crypto.subtle.importKey('jwk', jwk,
          { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        verified = await crypto.subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' }, key,
          derToRawEcdsa(unb64url(body.signature)), signed);
      } else {
        const key = await crypto.subtle.importKey('jwk', jwk,
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
        verified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key,
          unb64url(body.signature), signed);
      }
      if (!verified) throw new Error('bad signature');
      if (authData.signCount > 0 && row.sign_count > 0 &&
          authData.signCount <= row.sign_count)
        throw new Error('counter regression');
      await env.DB.prepare(
        'UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE credential_id = ?')
        .bind(authData.signCount, Math.floor(Date.now() / 1000),
          row.credential_id).run();
      const user = await env.DB.prepare(
        'SELECT id, email, session_version, display_name, has_password FROM users WHERE id = ?')
        .bind(row.user_id).first();
      if (!user) throw new Error('user missing');
      return authResponse(env, user);
    } catch (e) {
      return err('passkey_failed', 'Passkey 登入失敗，請重試或使用電子郵件登入。', 401);
    }
  }

  if (path === '/api/auth/settings' && method === 'GET') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入。', 401);
    const ids = await env.DB.prepare(
      'SELECT provider, email, created_at FROM identities WHERE user_id = ?')
      .bind(user.id).all();
    const keys = await env.DB.prepare(
      'SELECT credential_id, name, created_at, last_used_at FROM passkeys WHERE user_id = ?')
      .bind(user.id).all();
    return json({ ok: true, user: publicUser(user),
      providers: providerConfig(env),
      identities: ids.results || [],
      passkeys: (keys.results || []).map(k => ({
        id: k.credential_id, name: k.name || 'Passkey',
        createdAt: k.created_at, lastUsedAt: k.last_used_at })) });
  }

  if (path === '/api/auth/settings/profile' && method === 'POST') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入。', 401);
    const { displayName } = await readBody(request);
    const name = String(displayName || '').trim().slice(0, 60);
    await env.DB.prepare('UPDATE users SET display_name = ? WHERE id = ?')
      .bind(name || null, user.id).run();
    return json({ ok: true, displayName: name || null });
  }

  const passkeyDelete = path.match(/^\/api\/auth\/passkey\/([A-Za-z0-9_-]+)$/);
  if (passkeyDelete && method === 'DELETE') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入。', 401);
    await env.DB.prepare(
      'DELETE FROM passkeys WHERE credential_id = ? AND user_id = ?')
      .bind(passkeyDelete[1], user.id).run();
    return json({ ok: true });
  }

  const identityDelete = path.match(/^\/api\/auth\/identity\/(google|apple)$/);
  if (identityDelete && method === 'DELETE') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入。', 401);
    // Never strand an account with no way back in.
    const counts = await env.DB.prepare(
      'SELECT (SELECT COUNT(*) FROM identities WHERE user_id = ?) AS ids, ' +
      '(SELECT COUNT(*) FROM passkeys WHERE user_id = ?) AS keys')
      .bind(user.id, user.id).first();
    const remaining = (counts.ids - 1) + counts.keys +
      (user.has_password ? 1 : 0);
    if (remaining < 1)
      return err('last_login_method',
        '此為唯一登入方式，請先設定密碼或加入 Passkey，才可以解除綁定。', 409);
    await env.DB.prepare(
      'DELETE FROM identities WHERE provider = ? AND user_id = ?')
      .bind(identityDelete[1], user.id).run();
    return json({ ok: true });
  }

  if (path === '/api/auth/logout-all' && method === 'POST') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入。', 401);
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE users SET session_version = session_version + 1 WHERE id = ?')
        .bind(user.id),
      env.DB.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?')
        .bind(user.id),
    ]);
    const fresh = await env.DB.prepare(
      'SELECT id, email, session_version, display_name, has_password FROM users WHERE id = ?')
      .bind(user.id).first();
    return authResponse(env, fresh);
  }


  if (path === '/api/sync' && method === 'GET') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入才可同步；訪客資料僅保留在本機。', 401);
    const row = await env.DB.prepare(
      'SELECT data, version, updated_at FROM sync_state WHERE user_id = ?').bind(user.id).first();
    if (!row) return json({ ok: true, data: null, version: 0, updatedAt: null });
    return json({ ok: true, data: JSON.parse(row.data), version: row.version, updatedAt: row.updated_at });
  }

  if (path === '/api/sync' && method === 'PUT') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入才可同步；訪客資料僅保留在本機。', 401);
    if (!await rateLimit(env, 'sync:' + user.id, 120, 3600))
      return err('rate_limited', '同步過於頻繁，請稍後再試。', 429);
    const body = await readBody(request);
    const data = body && body.data;
    if (!data || typeof data !== 'object' || Array.isArray(data))
      return err('invalid_input', '同步資料格式不正確。');
    const serialized = JSON.stringify(data);
    if (serialized.length > 512 * 1024)
      return err('too_large', '同步資料過大，無法儲存。', 413);
    const now = Math.floor(Date.now() / 1000);
    const row = await env.DB.prepare(
      'SELECT version FROM sync_state WHERE user_id = ?').bind(user.id).first();
    const current = row ? row.version : 0;
    if (typeof body.baseVersion === 'number' && body.baseVersion !== current) {
      const fresh = await env.DB.prepare(
        'SELECT data, version, updated_at FROM sync_state WHERE user_id = ?').bind(user.id).first();
      return json({ ok: false, error: 'version_conflict',
        message: '另一台裝置已經更新資料。',
        data: fresh ? JSON.parse(fresh.data) : null,
        version: fresh ? fresh.version : 0 }, 409);
    }
    const version = current + 1;
    await env.DB.prepare(
      'INSERT INTO sync_state (user_id, data, version, updated_at) VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, version = excluded.version, updated_at = excluded.updated_at')
      .bind(user.id, serialized, version, now).run();
    return json({ ok: true, version, updatedAt: now });
  }

  return err('not_found', 'Not found.', 404);
}

export default {
  async fetch(request, env) {
    try {
      return await handle(env, request);
    } catch (e) {
      return err('server_error', '伺服器出錯，請稍後再試。', 500);
    }
  },
};
