// Next Focus account API — Cloudflare Worker + D1.
// Security standard: PBKDF2 password hash, rotating refresh token in
// HttpOnly cookie (reuse detection), short-lived access token,
// guest login, rate limiting, server-side auth guard on sync routes.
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
    schemaReady = env.DB.batch([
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
    ]);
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
    'SELECT id, email, session_version FROM users WHERE id = ?').bind(claims.sub).first();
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
    user: { email: user.email, guest: false } }, status, [refreshCookie(refresh)]);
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
    if (!EMAIL_RE.test(em)) return err('invalid_email', '電郵格式唔正確，請檢查後再試。');
    if (!validPassword(password)) return err('weak_password', '密碼要最少 8 個字元，包含數字同符號。');
    if (!await rateLimit(env, 'register:' + ip, 10, 3600))
      return err('rate_limited', '註冊嘗試太頻密，請一小時後再試。', 429);
    const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(em).first();
    if (exists) return err('email_taken', '呢個電郵已經註冊，請直接登入。', 409);
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const user = { id: crypto.randomUUID(), email: em, session_version: 1 };
    await env.DB.prepare(
      'INSERT INTO users (id, email, pass_hash, salt, iterations, session_version, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .bind(user.id, em, await pbkdf2(password, salt, ITERATIONS), salt, ITERATIONS,
        Math.floor(Date.now() / 1000)).run();
    return authResponse(env, user, 201);
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const { email, password } = await readBody(request);
    const em = String(email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(em) || typeof password !== 'string' || !password)
      return err('invalid_input', '請填電郵同密碼。');
    if (!await rateLimit(env, 'login:' + ip + ':' + em, 10, 900))
      return err('rate_limited', '登入嘗試太多次，請 15 分鐘後再試。', 429);
    const row = await env.DB.prepare(
      'SELECT id, email, pass_hash, salt, iterations, session_version FROM users WHERE email = ?')
      .bind(em).first();
    // Hash even when the user does not exist, to avoid timing leaks.
    const hash = await pbkdf2(password, row ? row.salt : '00'.repeat(16),
      row ? row.iterations : ITERATIONS);
    if (!row || !timingSafeEqual(hash, row.pass_hash))
      return err('bad_credentials', '電郵或密碼唔正確，請檢查後再試。', 401);
    return authResponse(env, row);
  }

  if (path === '/api/auth/guest' && method === 'POST') {
    if (!await rateLimit(env, 'guest:' + ip, 30, 3600))
      return err('rate_limited', '訪客登入太頻密，請稍後再試。', 429);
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
      'SELECT id, email, session_version FROM users WHERE id = ?').bind(row.user_id).first();
    if (!user) return err('unauthorized', '帳戶不存在，請重新登入。', 401);
    await env.DB.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ?')
      .bind(row.token_hash).run();
    const refresh = await issueRefresh(env, user.id, row.family);
    return json({ ok: true, accessToken: await issueAccess(env, user),
      user: { email: user.email, guest: false } }, 200, [refreshCookie(refresh)]);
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
    if (user) return json({ ok: true, user: { email: user.email, guest: false } });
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
      return err('weak_password', '新密碼要最少 8 個字元，包含數字同符號。');
    if (!await rateLimit(env, 'chpw:' + user.id, 10, 900))
      return err('rate_limited', '嘗試太多次，請 15 分鐘後再試。', 429);
    const row = await env.DB.prepare(
      'SELECT pass_hash, salt, iterations FROM users WHERE id = ?').bind(user.id).first();
    const hash = await pbkdf2(String(currentPassword || ''), row.salt, row.iterations);
    if (!timingSafeEqual(hash, row.pass_hash))
      return err('bad_credentials', '現時密碼唔正確。', 401);
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE users SET pass_hash = ?, salt = ?, iterations = ?, session_version = session_version + 1 WHERE id = ?')
        .bind(await pbkdf2(newPassword, salt, ITERATIONS), salt, ITERATIONS, user.id),
      env.DB.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?').bind(user.id),
    ]);
    const fresh = await env.DB.prepare(
      'SELECT id, email, session_version FROM users WHERE id = ?').bind(user.id).first();
    return authResponse(env, fresh);
  }

  if (path === '/api/auth/account' && method === 'DELETE') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入。', 401);
    const { password } = await readBody(request);
    const row = await env.DB.prepare(
      'SELECT pass_hash, salt, iterations FROM users WHERE id = ?').bind(user.id).first();
    const hash = await pbkdf2(String(password || ''), row.salt, row.iterations);
    if (!timingSafeEqual(hash, row.pass_hash))
      return err('bad_credentials', '密碼唔正確，帳戶未刪除。', 401);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sync_state WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
    ]);
    return json({ ok: true }, 200, [refreshCookie('', 0)]);
  }

  if (path === '/api/sync' && method === 'GET') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入先可以同步；訪客資料只留喺本機。', 401);
    const row = await env.DB.prepare(
      'SELECT data, version, updated_at FROM sync_state WHERE user_id = ?').bind(user.id).first();
    if (!row) return json({ ok: true, data: null, version: 0, updatedAt: null });
    return json({ ok: true, data: JSON.parse(row.data), version: row.version, updatedAt: row.updated_at });
  }

  if (path === '/api/sync' && method === 'PUT') {
    const user = await verifyAccess(env, request);
    if (!user) return err('unauthorized', '請先登入先可以同步；訪客資料只留喺本機。', 401);
    if (!await rateLimit(env, 'sync:' + user.id, 120, 3600))
      return err('rate_limited', '同步太頻密，請稍後再試。', 429);
    const body = await readBody(request);
    const data = body && body.data;
    if (!data || typeof data !== 'object' || Array.isArray(data))
      return err('invalid_input', '同步資料格式唔正確。');
    const serialized = JSON.stringify(data);
    if (serialized.length > 512 * 1024)
      return err('too_large', '同步資料太大，未能儲存。', 413);
    const now = Math.floor(Date.now() / 1000);
    const row = await env.DB.prepare(
      'SELECT version FROM sync_state WHERE user_id = ?').bind(user.id).first();
    const current = row ? row.version : 0;
    if (typeof body.baseVersion === 'number' && body.baseVersion !== current) {
      const fresh = await env.DB.prepare(
        'SELECT data, version, updated_at FROM sync_state WHERE user_id = ?').bind(user.id).first();
      return json({ ok: false, error: 'version_conflict',
        message: '另一部裝置已經更新咗資料。',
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
