// Next Focus account sheet (v48): real accounts via worker/auth-worker.js
// (Worker + D1). Access token lives in memory only; the rotating
// refresh token is an HttpOnly cookie. Login syncs tickets, unlocks,
// sessions and settings across devices. Google/Apple OAuth activates
// only when the Worker has credentials; passkeys are real WebAuthn.
// UI elements ported from Lucian UX/UI Prompt #402-#408 (MIT, see the
// per-element comments below and in account.css / index.html).
(function () {
  'use strict';
  var PROFILE_KEY = 'next-focus-local-profile-v1';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var rm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function loadProfile() {
    try {
      var p = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null');
      return p && typeof p.email === 'string' ? p : null;
    } catch (e) { return null; }
  }
  function saveProfile(email) {
    try {
      localStorage.setItem(PROFILE_KEY,
        JSON.stringify({ email: email, updatedAt: new Date().toISOString() }));
    } catch (e) { /* storage unavailable: preview still works in-page */ }
  }
  function clearProfile() {
    try { localStorage.removeItem(PROFILE_KEY); } catch (e) { /* ignore */ }
  }

  // ---------- auth + sync core ----------
  var accessToken = null;
  var authUser = null; // {email, guest}
  var syncVersion = 0;
  var syncTimer = 0;
  var TEST_MODE = new URLSearchParams(location.search).has('test');
  var SYNC_KEYS = {
    tickets: 'next-focus-tickets-v1', sessions: 'next-focus-sessions-v1',
    sound: 'next-focus-sound-v1', route: 'next-focus-route-v1',
    mode: 'next-focus-mode-v1', duration: 'next-focus-duration-v1',
    seat: 'nextfocus-seat', quality: 'next-focus-quality-v1',
    weather: 'nextfocus-weather-sync'
  };
  function api(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json' };
    if (accessToken) headers.Authorization = 'Bearer ' + accessToken;
    return fetch(path, {
      method: opts.method || 'GET', headers: headers,
      credentials: 'same-origin',
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        data._status = res.status;
        return data;
      });
    });
  }
  function snapshot() {
    var out = {};
    Object.keys(SYNC_KEYS).forEach(function (k) {
      try {
        var raw = localStorage.getItem(SYNC_KEYS[k]);
        if (raw != null) {
          try { out[k] = JSON.parse(raw); } catch (e2) { out[k] = raw; }
        }
      } catch (e) { /* skip unreadable key */ }
    });
    return out;
  }
  function mergeData(local, server) {
    if (!server) return local;
    var out = Object.assign({}, server, local);
    var lt = local.tickets || {}, st = server.tickets || {};
    out.tickets = {
      balance: Math.max(lt.balance || 0, st.balance || 0),
      unlocked: Array.from(new Set([].concat(lt.unlocked || [], st.unlocked || []))),
      credited: Array.from(new Set([].concat(lt.credited || [], st.credited || []))).slice(-200)
    };
    var seen = {}, sessions = [];
    [].concat(local.sessions || [], server.sessions || []).forEach(function (ses) {
      var key = [ses.finishedAt, ses.task, ses.routeId].join('|');
      if (!seen[key]) { seen[key] = 1; sessions.push(ses); }
    });
    sessions.sort(function (a, b) { return String(a.finishedAt).localeCompare(String(b.finishedAt)); });
    out.sessions = sessions.slice(-200);
    ['sound', 'route', 'mode', 'duration', 'seat', 'quality', 'weather'].forEach(function (k) {
      if (server[k] !== undefined) out[k] = server[k];
    });
    return out;
  }
  function applyData(data) {
    Object.keys(SYNC_KEYS).forEach(function (k) {
      if (data[k] !== undefined) {
        try {
          localStorage.setItem(SYNC_KEYS[k],
            typeof data[k] === 'string' ? data[k] : JSON.stringify(data[k]));
        } catch (e) {}
      }
    });
  }
  function pushSync() {
    if (!accessToken || TEST_MODE) return Promise.resolve();
    return api('/api/sync', { method: 'PUT',
      body: { data: snapshot(), baseVersion: syncVersion } }).then(function (res) {
      if (res.ok) { syncVersion = res.version; return; }
      if (res._status === 409) {
        var merged = mergeData(snapshot(), res.data);
        applyData(merged); syncVersion = res.version;
        return api('/api/sync', { method: 'PUT',
          body: { data: merged, baseVersion: syncVersion } }).then(function (r2) {
          if (r2.ok) syncVersion = r2.version;
        });
      }
    }).catch(function () { /* offline: local data kept, next change retries */ });
  }
  function pullMergePush() {
    if (!accessToken || TEST_MODE) return Promise.resolve(false);
    return api('/api/sync').then(function (res) {
      if (!res.ok) return false;
      var merged = mergeData(snapshot(), res.data);
      applyData(merged);
      syncVersion = res.version || 0;
      return pushSync().then(function () { return true; });
    }).catch(function () { return false; });
  }
  window.addEventListener('nf-state-changed', function () {
    if (!accessToken) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(pushSync, 1200);
  });
  function setAuthStatus(text) {
    var el = document.getElementById('authStatus');
    if (el) el.textContent = text;
  }
  function afterAuth(reload) {
    syncProfileChrome();
    return pullMergePush().then(function () {
      if (reload && !TEST_MODE) {
        toast('登入成功，資料已同步，正在重新載入…');
        setTimeout(function () { location.reload(); }, 700);
      }
    });
  }

  var toastTimer = 0;
  function toast(text) {
    var el = document.getElementById('eggToast');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 4500);
  }

  // ---------- providers / passkey helpers (v48) ----------
  var providers = { google: false, apple: false, passkey: true };
  var GOOGLE_CLIENT_ID =
    '680440687930-skmskbdda9lf54q13nj62tsb97cl8eul.apps.googleusercontent.com';
  var googleState = { ready: false, rendered: false, error: null,
    clientId: GOOGLE_CLIENT_ID };
  window.__googleSignInState = googleState;
  var googleInitPromise = null;
  function googleStatus(text) {
    var el = document.getElementById('googleSignInStatus');
    if (el) el.textContent = text;
    var live = document.querySelector('.u402-live');
    if (live) live.textContent = text;
  }
  function loadGoogleScript() {
    if (window.google && google.accounts && google.accounts.id)
      return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector(
        'script[src="https://accounts.google.com/gsi/client"]');
      if (existing) {
        existing.addEventListener('load', resolve, { once: true });
        existing.addEventListener('error', reject, { once: true });
        return;
      }
      var script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = resolve;
      script.onerror = function () {
        reject(new Error('無法載入 Google 登入元件，請檢查網路後再試。'));
      };
      document.head.appendChild(script);
    });
  }
  function handleGoogleCredential(response) {
    if (!response || !response.credential) {
      googleStatus('Google 未傳回登入憑證，請再試一次。');
      initGoogleSignIn(true);
      return;
    }
    googleStatus('已取得 Google 憑證，正在驗證並同步您的資料…');
    api('/api/auth/google', { method: 'POST',
      body: { credential: response.credential } }).then(function (res) {
      if (!res.ok) {
        googleStatus(res.message || 'Google 登入失敗，請再試一次。');
        toast(res.message || 'Google 登入失敗，請再試一次。');
        initGoogleSignIn(true);
        return;
      }
      accessToken = res.accessToken; authUser = res.user;
      if (authUser && authUser.email) saveProfile(authUser.email);
      googleStatus('Google 登入成功，正在同步您的資料…');
      syncProfileChrome();
      afterAuth(true);
    }).catch(function () {
      googleStatus('無法連接伺服器，Google 登入未完成，請檢查網路後再試。');
      initGoogleSignIn(true);
    });
  }
  function initGoogleSignIn(force) {
    if (!providers.google) return Promise.resolve(false);
    if (googleInitPromise && !force) return googleInitPromise;
    googleState.ready = false;
    googleState.rendered = false;
    googleState.error = null;
    googleStatus('正在準備 Google 登入…');
    googleInitPromise = api('/api/auth/google/nonce',
      { method: 'POST', body: {} }).then(function (res) {
      if (!res.ok || !res.nonce)
        throw new Error(res.message || '無法取得 Google 登入 nonce。');
      return loadGoogleScript().then(function () { return res.nonce; });
    }).then(function (nonce) {
      google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleCredential,
        nonce: nonce,
        auto_select: false,
        cancel_on_tap_outside: true,
        ux_mode: 'popup',
        use_fedcm_for_prompt: true
      });
      var host = document.getElementById('googleSignInButton');
      var custom = document.querySelector('.u402-google');
      if (!host) throw new Error('找不到 Google 登入按鈕位置。');
      host.innerHTML = '';
      host.hidden = false;
      google.accounts.id.renderButton(host, {
        type: 'standard', theme: 'outline', size: 'large',
        text: 'signin_with', shape: 'rectangular',
        logo_alignment: 'left', width: 280, locale: 'zh_TW'
      });
      if (custom) custom.hidden = true;
      googleState.ready = true;
      googleState.rendered = true;
      googleStatus('Google 登入可用，請按下上方 Google 按鈕。');
      return true;
    }).catch(function (e) {
      googleState.error = String(e && e.message || e);
      googleStatus('Google 登入準備失敗：' + googleState.error +
        ' 請檢查網路，或使用電子郵件／Passkey 登入。');
      var custom = document.querySelector('.u402-google');
      var host = document.getElementById('googleSignInButton');
      if (custom) custom.hidden = false;
      if (host) host.hidden = true;
      googleInitPromise = null;
      return false;
    });
    return googleInitPromise;
  }
  window.__initGoogleSignIn = initGoogleSignIn;
  function b64urlToBuf(v) {
    var b64 = String(v).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var bin = atob(b64), buf = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return buf.buffer;
  }
  function bufToB64url(buf) {
    var bytes = new Uint8Array(buf), bin = '';
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_')
      .replace(/=+$/, '');
  }
  function passkeySupported() {
    return !!(window.isSecureContext && window.PublicKeyCredential &&
      navigator.credentials && navigator.credentials.create);
  }
  function registerPasskey(statusEl) {
    function say(t) { if (statusEl) statusEl.textContent = t; }
    if (!accessToken) { say('請先登入，才可加入 Passkey。'); return Promise.resolve(false); }
    if (!passkeySupported()) {
      say('此裝置／瀏覽器不支援 WebAuthn，未建立 passkey。');
      return Promise.resolve(false);
    }
    say('準備加入 Passkey，請依裝置提示驗證…');
    return api('/api/auth/passkey/register/options',
      { method: 'POST', body: {} }).then(function (res) {
      if (!res.ok) throw new Error(res.message || '無法取得註冊選項');
      var o = res.options;
      o.challenge = b64urlToBuf(o.challenge);
      o.user.id = b64urlToBuf(o.user.id);
      (o.excludeCredentials || []).forEach(function (c) {
        c.id = b64urlToBuf(c.id);
      });
      return navigator.credentials.create({ publicKey: o });
    }).then(function (cred) {
      return api('/api/auth/passkey/register/verify', { method: 'POST',
        body: {
          id: cred.id,
          clientDataJSON: bufToB64url(cred.response.clientDataJSON),
          attestationObject: bufToB64url(cred.response.attestationObject),
          transports: cred.response.getTransports ?
            cred.response.getTransports() : [],
          name: 'Passkey · ' + (navigator.platform || '裝置')
        } });
    }).then(function (res) {
      if (!res.ok) throw new Error(res.message || '註冊失敗');
      say('Passkey 已加入，之後可使用指紋／臉部辨識登入。');
      toast('Passkey 已加入。');
      if (window.__loadSettings) window.__loadSettings();
      return true;
    }).catch(function (e) {
      say(e && e.name === 'NotAllowedError' ?
        '已取消或裝置未完成驗證，未建立 passkey。' :
        'Passkey 註冊失敗：' + (e.message || e) + '，請再試。');
      return false;
    });
  }
  function loginPasskey(statusEl) {
    function say(t) { if (statusEl) statusEl.textContent = t; }
    if (!passkeySupported()) {
      say('此裝置／瀏覽器不支援 WebAuthn，請使用電子郵件登入。');
      return Promise.resolve(false);
    }
    say('準備 Passkey 登入，請依裝置提示驗證…');
    var emailEl = emailInput403;
    return api('/api/auth/passkey/login/options', { method: 'POST',
      body: { email: emailEl ? emailEl.value.trim() : '' } })
    .then(function (res) {
      if (!res.ok) throw new Error(res.message || '無法取得登入選項');
      var o = res.options;
      o.challenge = b64urlToBuf(o.challenge);
      (o.allowCredentials || []).forEach(function (c) {
        c.id = b64urlToBuf(c.id);
      });
      return navigator.credentials.get({ publicKey: o });
    }).then(function (cred) {
      return api('/api/auth/passkey/login/verify', { method: 'POST',
        body: {
          id: cred.id,
          clientDataJSON: bufToB64url(cred.response.clientDataJSON),
          authenticatorData: bufToB64url(cred.response.authenticatorData),
          signature: bufToB64url(cred.response.signature)
        } });
    }).then(function (res) {
      if (!res.ok) throw new Error(res.message || '登入失敗');
      accessToken = res.accessToken; authUser = res.user;
      if (authUser.email) saveProfile(authUser.email);
      say('Passkey 登入成功，正在同步您的資料…');
      afterAuth(true);
      return true;
    }).catch(function (e) {
      say(e && e.name === 'NotAllowedError' ?
        '已取消或裝置未完成驗證，未登入。' :
        'Passkey 登入失敗：' + (e.message || e));
      return false;
    });
  }

  // ---------- sheet shell ----------
  var overlay = document.getElementById('accountOverlay');
  var sheet = overlay.querySelector('.account-sheet');
  var closeBtn = document.getElementById('accountClose');
  var lastFocus = null;
  function openSheet(targetId) {
    lastFocus = document.activeElement;
    overlay.hidden = false;
    document.body.classList.add('account-open');
    if (window.__acctPlacePasskey) window.__acctPlacePasskey();
    var target = targetId && targetId !== 'acctProfile' &&
      document.getElementById(targetId);
    if (target) {
      sheet.scrollTop = Math.max(0, target.offsetTop - 12);
    } else {
      sheet.scrollTop = 0;
    }
    closeBtn.focus({ preventScroll: true });
  }
  function closeSheet() {
    overlay.hidden = true;
    document.body.classList.remove('account-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }
  closeBtn.addEventListener('click', closeSheet);
  overlay.addEventListener('pointerdown', function (e) {
    if (e.target === overlay) closeSheet();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !overlay.hidden) closeSheet();
  });

  function syncProfileChrome() {
    var name = document.getElementById('acctMenuName');
    var sub = document.getElementById('acctMenuSub');
    var logoutBtn = document.getElementById('logoutBtn');
    var guestBtn = document.getElementById('guestBtn');
    var changeForm = document.getElementById('changePwForm');
    if (authUser && !authUser.guest) {
      if (name) name.textContent = authUser.displayName || authUser.email;
      if (sub) sub.textContent = '已登入 · 跨裝置同步';
      setAuthStatus('已登入：' + authUser.email + '。車票、解鎖、紀錄與設定將自動同步。');
      if (logoutBtn) logoutBtn.hidden = false;
      if (guestBtn) guestBtn.hidden = true;
      if (changeForm) changeForm.hidden = false;
    } else if (authUser && authUser.guest) {
      if (name) name.textContent = '訪客';
      if (sub) sub.textContent = '訪客模式 · 資料僅保留本機';
      setAuthStatus('訪客模式：資料僅保留在此裝置，不會同步。註冊帳戶才可跨裝置同步。');
      if (logoutBtn) logoutBtn.hidden = false;
      if (guestBtn) guestBtn.hidden = true;
      if (changeForm) changeForm.hidden = true;
    } else {
      if (name) name.textContent = '未登入';
      if (sub) sub.textContent = '登入後跨裝置同步';
      setAuthStatus('未登入。登入或註冊後，車票、解鎖、紀錄與設定將跨裝置同步。');
      if (logoutBtn) logoutBtn.hidden = true;
      if (guestBtn) guestBtn.hidden = false;
      if (changeForm) changeForm.hidden = true;
    }
    var pkText = document.getElementById('passkeyBtnText');
    if (pkText) pkText.textContent = (authUser && !authUser.guest) ?
      '加入 Passkey' : '使用 Passkey 登入';
    if (window.__acctChrome) window.__acctChrome(authUser);
    return authUser;
  }

  // Lucian UX/UI Prompt #408 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#408
  // Account menu as the entry point: avatar in the topbar, menu items
  // 帳戶 / 設定 / 說明 open the sheet at the matching section.
  (function () {
    var root = document.querySelector('.u408');
    if (!root) return;
    var av = root.querySelector('.u408-av'), m = root.querySelector('.u408-m'),
        w = root.querySelector('.u408-w');
    var its = [].slice.call(root.querySelectorAll('.u408-it'));
    var uid = 'u408' + Math.random().toString(36).slice(2, 7);
    m.id = uid; av.setAttribute('aria-controls', uid);
    function isOpen() { return root.classList.contains('is-open'); }
    function open(focusAt) {
      syncProfileChrome();
      root.classList.add('is-open'); av.setAttribute('aria-expanded', 'true');
      if (focusAt != null) its[(focusAt + its.length) % its.length].focus({ preventScroll: true });
    }
    function close(back) {
      if (!isOpen()) return;
      root.classList.remove('is-open'); av.setAttribute('aria-expanded', 'false');
      if (back) av.focus({ preventScroll: true });
    }
    av.addEventListener('click', function () { if (isOpen()) close(); else open(); });
    av.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); open(e.key === 'ArrowDown' ? 0 : -1);
      } else if (e.key === 'Escape' && isOpen()) { e.stopPropagation(); close(); }
    });
    m.addEventListener('keydown', function (e) {
      var i = its.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); its[(i + 1) % its.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); its[(i - 1 + its.length) % its.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); its[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); its[its.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'Tab') close();
    });
    its.forEach(function (it) {
      it.addEventListener('click', function () {
        close();
        openSheet(it.getAttribute('data-acct-target'));
      });
    });
    document.addEventListener('pointerdown', function (e) {
      if (isOpen() && !w.contains(e.target)) close();
    }, true);
  })();

  // Shared floating-label field behaviour (403/404/405).
  function wireField(f, input, eye) {
    function up() {
      f.classList.toggle('is-up', f.classList.contains('is-f') || !!input.value);
    }
    input.addEventListener('focus', function () { f.classList.add('is-f'); up(); });
    input.addEventListener('blur', function () { f.classList.remove('is-f'); up(); });
    input.addEventListener('input', function () {
      f.classList.remove('is-err');
      input.removeAttribute('aria-invalid');
      up();
    });
    if (eye) {
      eye.addEventListener('click', function () {
        var show = eye.getAttribute('aria-pressed') !== 'true';
        eye.setAttribute('aria-pressed', String(show));
        eye.setAttribute('aria-label', show ? '隱藏密碼' : '顯示密碼');
        input.type = show ? 'text' : 'password';
      });
    }
    up();
    return up;
  }
  function shake(f) {
    f.classList.remove('is-shake'); void f.offsetWidth;
    f.classList.add('is-err', 'is-shake');
  }

  // Lucian UX/UI Prompt #403 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#403
  // Email form: real login against /api/auth/login.
  var emailInput403 = null;
  (function () {
    var root = document.querySelector('.u403');
    if (!root) return;
    var form = root.querySelector('.u403-form'),
        fs = [].slice.call(root.querySelectorAll('.u403-f')),
        ins = root.querySelectorAll('.u403-in');
    var em = ins[0], pw = ins[1], eye = root.querySelector('.u403-eye'),
        go = root.querySelector('.u403-go'), msg = root.querySelector('.u403-msg'),
        live = root.querySelector('.u403-live');
    emailInput403 = em;
    var uid = 'u403' + Math.random().toString(36).slice(2, 7);
    fs.forEach(function (f, k) {
      ins[k].id = uid + k; f.querySelector('label').htmlFor = ins[k].id;
    });
    msg.id = uid + 'm';
    var ups = [wireField(fs[0], em), wireField(fs[1], pw, eye)];
    var p = loadProfile();
    if (p) { em.value = p.email; ups[0](); }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (go.classList.contains('is-busy') || go.classList.contains('is-ok')) return;
      var email = em.value.trim();
      if (!EMAIL_RE.test(email) || !pw.value) {
        shake(!EMAIL_RE.test(email) ? fs[0] : fs[1]);
        msg.textContent = !EMAIL_RE.test(email) ? '請檢查電子郵件格式。' : '請填密碼。';
        msg.classList.remove('is-ok-msg'); msg.classList.add('is-on');
        live.textContent = msg.textContent;
        return;
      }
      go.classList.add('is-busy'); go.setAttribute('aria-busy', 'true');
      live.textContent = '正在登入…';
      msg.classList.remove('is-on');
      api('/api/auth/login', { method: 'POST',
        body: { email: email, password: pw.value } }).then(function (res) {
        go.classList.remove('is-busy'); go.removeAttribute('aria-busy');
        if (!res.ok) {
          shake(fs[1]);
          msg.textContent = res.message || '登入失敗，請稍後再試。';
          msg.classList.remove('is-ok-msg'); msg.classList.add('is-on');
          live.textContent = msg.textContent;
          return;
        }
        accessToken = res.accessToken; authUser = res.user;
        saveProfile(email);
        pw.value = ''; pw.type = 'password';
        eye.setAttribute('aria-pressed', 'false'); ups[1]();
        go.classList.add('is-ok');
        msg.textContent = '登入成功，正在同步您的資料…';
        msg.classList.add('is-on', 'is-ok-msg');
        live.textContent = msg.textContent;
        afterAuth(true);
      }).catch(function () {
        go.classList.remove('is-busy'); go.removeAttribute('aria-busy');
        msg.textContent = '無法連接伺服器，請檢查網路後再試。';
        msg.classList.remove('is-ok-msg'); msg.classList.add('is-on');
        live.textContent = msg.textContent;
      });
    });
  })();

  // Lucian UX/UI Prompt #402 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#402
  // Social sign-in buttons: Google/Apple redirect to real OAuth when
  // the Worker reports credentials configured; otherwise the end state
  // honestly says 未提供. Kakao/NAVER are not offered.
  (function () {
    var root = document.querySelector('.u402');
    if (!root) return;
    var st = root.querySelector('.u402-st'), live = root.querySelector('.u402-live');
    var bs = [].slice.call(st.querySelectorAll('.u402-b'));
    bs.forEach(function (b) {
      var s = document.createElement('span');
      s.className = 'u402-ss'; s.setAttribute('aria-hidden', 'true');
      s.innerHTML = '<i><svg viewBox="0 0 18 18"><path d="M4 9.4l3.2 3.1L14 5.6"/></svg></i>' +
        '<em><span>檢查中…</span><span>未提供</span></em>';
      b.querySelector('.u402-lb').appendChild(s);
      b.setAttribute('aria-label', b.getAttribute('data-n') + ' 登入（未提供）');
    });
    bs.forEach(function (b, i) {
      b.addEventListener('click', function () {
        if (st.classList.contains('is-pick')) return;
        var name = b.getAttribute('data-n');
        var provider = b.getAttribute('data-provider');
        if (provider === 'google') {
          live.textContent = '正在準備 Google 登入…';
          initGoogleSignIn(true).then(function (ok) {
            if (ok) toast('Google 登入已準備好，請按下 Google 按鈕。');
          });
          return;
        }
        if (provider && providers[provider]) {
          live.textContent = '正在前往 ' + name + ' 登入…';
          toast('正在前往 ' + name + ' 登入…');
          location.href = '/api/auth/oauth/' + provider + '/start';
          return;
        }
        var mid = (st.offsetHeight - b.offsetHeight) / 2, top = b.offsetTop - st.offsetTop;
        st.classList.add('is-pick');
        bs.forEach(function (o, k) {
          o.style.setProperty('--y',
            (k === i ? mid - top : (mid - (o.offsetTop - st.offsetTop)) * 0.55) + 'px');
          o.style.setProperty('--d', Math.abs(k - i));
          o.classList.toggle('is-gone', k !== i);
          if (k !== i) { o.tabIndex = -1; o.setAttribute('aria-hidden', 'true'); }
        });
        b.classList.add('is-pick', 'is-busy'); b.setAttribute('aria-busy', 'true');
        live.textContent = name + ' 登入檢查中';
        setTimeout(function () {
          b.classList.remove('is-busy'); b.removeAttribute('aria-busy');
          b.classList.add('is-ok');
          live.textContent = name + ' 登入未提供';
          toast(provider ? name + ' 登入尚未設定（缺少 OAuth credentials），請用電子郵件、Passkey 或訪客登入。' : name + ' 登入未提供，請用電子郵件、Passkey 或訪客登入。');
          setTimeout(function () {
            b.classList.remove('is-ok', 'is-pick');
            bs.forEach(function (o, k) {
              o.style.setProperty('--y', '0px');
              o.style.setProperty('--d', Math.max(0, Math.abs(k - i) - 1));
              o.classList.remove('is-gone');
              o.removeAttribute('tabindex'); o.removeAttribute('aria-hidden');
            });
            setTimeout(function () {
              st.classList.remove('is-pick');
              bs.forEach(function (o) {
                o.style.removeProperty('--y'); o.style.removeProperty('--d');
              });
            }, rm ? 0 : 800);
          }, rm ? 800 : 1400);
        }, rm ? 300 : 900);
      });
    });
  })();

  // Lucian UX/UI Prompt #407 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#407
  // Passkey button: real WebAuthn register (signed in) or login.
  (function () {
    var root = document.querySelector('.u407');
    if (!root) return;
    var b = root.querySelector('.u407-b'), t = root.querySelector('.u407-t'),
        fp = root.querySelector('.u407-fp'), live = root.querySelector('.u407-live');
    var status = document.getElementById('passkeyStatus');
    var uid = 'u407' + Math.random().toString(36).slice(2, 7);
    var cp = fp.querySelector('.cp'), lg = fp.querySelector('.lg'),
        ac = fp.querySelector('.ac');
    cp.id = uid + 'c'; lg.id = uid + 'g';
    ac.innerHTML = fp.querySelector('.bs').innerHTML;
    ac.setAttribute('clip-path', 'url(#' + cp.id + ')');
    fp.querySelector('.sl rect').setAttribute('fill', 'url(#' + lg.id + ')');
    function place() { b.style.setProperty('--fx', (12 - t.offsetWidth / 2) + 'px'); }
    place();
    window.__acctPlacePasskey = place;
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(place);

    b.addEventListener('click', function () {
      if (root.classList.contains('is-scan')) return;
      place();
      root.classList.add('is-scan'); b.setAttribute('aria-busy', 'true');
      var done = function () {
        root.classList.remove('is-scan');
        b.removeAttribute('aria-busy');
      };
      var work = (authUser && !authUser.guest) ?
        registerPasskey(status) : loginPasskey(status);
      work.then(done, done);
      live.textContent = (authUser && !authUser.guest) ?
        '加入 Passkey' : 'Passkey 登入';
    });
  })();

  // Lucian UX/UI Prompt #404 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#404
  // Sign-up: email + password strength meter, registers a real account.
  (function () {
    var root = document.querySelector('.u404');
    if (!root) return;
    var LV = ['', '弱', '一般', '強', '非常強'];
    var f = root.querySelector('.u404-f'), inp = root.querySelector('.u404-in'),
        eye = root.querySelector('.u404-eye');
    var bars = [].slice.call(root.querySelectorAll('.u404-bars i')),
        meter = root.querySelector('.u404-bars'),
        lvl = root.querySelector('.u404-st em');
    var rules = [].slice.call(root.querySelectorAll('.u404-rules li')),
        go = root.querySelector('.u404-go'), live = root.querySelector('.u404-live');
    var uid = 'u404' + Math.random().toString(36).slice(2, 7), ready = false;
    inp.id = uid; f.querySelector('label').htmlFor = uid;
    rules.forEach(function (r, k) { r.id = uid + 'r' + k; });
    inp.setAttribute('aria-describedby', rules.map(function (r) { return r.id; }).join(' '));
    var CHECK = [
      function (v) { return v.length >= 8; },
      function (v) { return /\d/.test(v); },
      function (v) { return /[^A-Za-z0-9\s]/.test(v); }
    ];
    var up = wireField(f, inp, eye);
    function score(v) {
      return v ? Math.max(1, (v.length >= 8) + /\d/.test(v) +
        /[^A-Za-z0-9\s]/.test(v) +
        (v.length >= 12 || (/[a-z]/.test(v) && /[A-Z]/.test(v)))) : 0;
    }
    function sync() {
      var v = inp.value, lv = score(v), all = true;
      rules.forEach(function (r, k) {
        var ok = CHECK[k](v);
        if (ok !== r.classList.contains('is-ok')) r.classList.toggle('is-ok', ok);
        all = all && ok;
      });
      root.setAttribute('data-lv', lv);
      bars.forEach(function (bar, k) { bar.classList.toggle('is-on', k < lv); });
      meter.setAttribute('aria-valuenow', lv);
      meter.setAttribute('aria-valuetext', LV[lv] || '');
      lvl.textContent = LV[lv];
      if (all !== ready) {
        ready = all;
        go.classList.toggle('is-awake', all);
        go.setAttribute('aria-disabled', String(!all));
        if (all) live.textContent = '密碼達標，可以註冊帳戶';
      }
      up();
    }
    inp.addEventListener('input', sync);
    go.addEventListener('click', function () {
      if (go.classList.contains('is-ok') || go.classList.contains('is-busy')) return;
      var emailEl = document.getElementById('registerEmail');
      var email = emailEl ? emailEl.value.trim() : '';
      if (!EMAIL_RE.test(email)) {
        live.textContent = '請先填寫正確的註冊電子郵件。';
        toast('請先填寫正確的註冊電子郵件。');
        if (emailEl) emailEl.focus({ preventScroll: true });
        return;
      }
      if (!ready) {
        live.textContent = '密碼須至少 8 字元，並包含數字與符號。';
        toast('密碼須至少 8 字元，並包含數字與符號。');
        inp.focus({ preventScroll: true });
        return;
      }
      go.classList.add('is-busy'); go.setAttribute('aria-busy', 'true');
      live.textContent = '正在註冊…';
      api('/api/auth/register', { method: 'POST',
        body: { email: email, password: inp.value } }).then(function (res) {
        go.classList.remove('is-busy'); go.removeAttribute('aria-busy');
        if (!res.ok) {
          live.textContent = res.message || '註冊失敗，請稍後再試。';
          toast(live.textContent);
          return;
        }
        accessToken = res.accessToken; authUser = res.user;
        saveProfile(email);
        inp.value = ''; inp.type = 'password';
        eye.setAttribute('aria-pressed', 'false'); sync();
        go.classList.add('is-ok');
        live.textContent = '註冊成功，正在同步您的資料…';
        afterAuth(true);
      }).catch(function () {
        go.classList.remove('is-busy'); go.removeAttribute('aria-busy');
        live.textContent = '無法連接伺服器，請檢查網路後再試。';
        toast(live.textContent);
      });
    });
    sync();
  })();

  // Lucian UX/UI Prompt #405 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#405
  // Password reset by email is not configured: the envelope animation
  // ends in an honest 未設定 message. No email is ever sent.
  (function () {
    var root = document.querySelector('.u405');
    if (!root) return;
    var COOL = 20;
    var form = root.querySelector('.u405-a'), b = root.querySelector('.u405-b'),
        f = root.querySelector('.u405-f'), inp = root.querySelector('.u405-in');
    var send = root.querySelector('.u405-send'), plane = root.querySelector('.u405-plane'),
        em = root.querySelector('.u405-em');
    var re = root.querySelector('.u405-re'), rl = root.querySelector('.u405-rl'),
        pr = root.querySelector('.u405-ring .pr'), num = root.querySelector('.u405-ring em'),
        live = root.querySelector('.u405-live');
    var uid = 'u405' + Math.random().toString(36).slice(2, 7), tick = 0, left = 0;
    inp.id = uid; f.querySelector('label').htmlFor = uid;
    var up = wireField(f, inp);
    var p = loadProfile();
    if (p) { inp.value = p.email; up(); }

    function fly(from) {
      if (rm || !plane.animate) return;
      var box = root.querySelector('.u405-box'),
          r = from.getBoundingClientRect(), bb = box.getBoundingClientRect(),
          k = box.offsetWidth / (bb.width || 1);
      var x = (r.left + r.width / 2 - bb.left - bb.width / 2) * k,
          y = (r.top + r.height / 2 - bb.top - bb.height / 2) * k;
      plane.animate([
        { opacity: 0, transform: 'translate(' + x + 'px,' + y + 'px) rotate(10deg) scale(.6)' },
        { opacity: 1, transform: 'translate(' + (x + 10) + 'px,' + (y - 18) + 'px) rotate(-6deg) scale(1.1)', offset: .2 },
        { opacity: 1, transform: 'translate(' + (x + 70) + 'px,' + (y - 70) + 'px) rotate(-18deg) scale(1)', offset: .6 },
        { opacity: 0, transform: 'translate(' + (x + 150) + 'px,' + (y - 150) + 'px) rotate(-30deg) scale(.55)' }
      ], { duration: 1000, easing: 'cubic-bezier(.3,.1,.4,1)' });
    }
    function cool() {
      clearInterval(tick); left = COOL;
      re.disabled = true; re.classList.remove('is-ready');
      pr.style.transition = 'none'; pr.style.strokeDashoffset = '0';
      void pr.offsetWidth; pr.style.transition = '';
      num.textContent = left; rl.textContent = '再次檢查';
      re.setAttribute('aria-label', '再次檢查須等待 ' + left + ' 秒');
      tick = setInterval(function () {
        left -= 1;
        pr.style.strokeDashoffset = (62.8 * (1 - left / COOL)).toFixed(1);
        num.textContent = Math.max(0, left);
        if (left <= 0) {
          clearInterval(tick);
          re.disabled = false; re.classList.add('is-ready');
          re.removeAttribute('aria-label'); pr.style.strokeDashoffset = '0';
        } else {
          re.setAttribute('aria-label', '再次檢查須等待 ' + left + ' 秒');
        }
      }, 1000);
    }
    function doClear(email) {
      em.textContent = email;
      root.classList.add('is-sent');
      form.inert = true; b.inert = false;
      live.textContent = '電子郵件重設未設定，未寄出任何電子郵件';
      cool();
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = inp.value.trim();
      var current = loadProfile();
      if (!EMAIL_RE.test(v)) {
        shake(f);
        inp.setAttribute('aria-invalid', 'true');
        live.textContent = '請檢查電子郵件格式。';
        inp.focus();
        return;
      }

      f.classList.remove('is-f'); up();
      fly(send);
      setTimeout(function () { doClear(v); }, rm ? 0 : 420);
    });
    re.addEventListener('click', function () {
      if (re.disabled) return;
      fly(re);
      live.textContent = '電子郵件重設未設定，未寄出任何電子郵件';
      toast('電子郵件重設未設定，請使用密碼登入或註冊新帳戶。');
      cool();
    });
    root.querySelector('.u405-chg').addEventListener('click', function () {
      clearInterval(tick);
      root.classList.remove('is-sent');
      form.inert = false; b.inert = true;
      setTimeout(function () {
        inp.focus({ preventScroll: true }); inp.select();
      }, rm ? 0 : 300);
    });
    b.inert = true;
  })();

  // Guest login, logout, change password.
  (function () {
    var guestBtn = document.getElementById('guestBtn');
    var logoutBtn = document.getElementById('logoutBtn');
    var form = document.getElementById('changePwForm');
    if (guestBtn) guestBtn.addEventListener('click', function () {
      guestBtn.disabled = true;
      setAuthStatus('訪客正在登入…');
      api('/api/auth/guest', { method: 'POST', body: {} }).then(function (res) {
        guestBtn.disabled = false;
        if (!res.ok) { setAuthStatus(res.message || '訪客登入失敗，請稍後再試。'); return; }
        authUser = res.user; accessToken = null;
        syncProfileChrome();
        toast('訪客模式：資料僅保留在此裝置。');
      }).catch(function () {
        guestBtn.disabled = false;
        setAuthStatus('無法連接伺服器，請檢查網路後再試。');
      });
    });
    if (logoutBtn) logoutBtn.addEventListener('click', function () {
      logoutBtn.disabled = true;
      api('/api/auth/logout', { method: 'POST', body: {} }).then(function () {
        logoutBtn.disabled = false;
        accessToken = null; authUser = null; syncVersion = 0;
        syncProfileChrome();
        toast('已登出。本機資料保留在此裝置。');
      }).catch(function () {
        logoutBtn.disabled = false;
        toast('登出失敗，請檢查網路後再試。');
      });
    });
    if (form) form.addEventListener('submit', function (e) {
      e.preventDefault();
      var status = document.getElementById('changePwStatus');
      var cur = document.getElementById('curPw').value;
      var next = document.getElementById('newPw').value;
      if (!cur || next.length < 8 || !/\d/.test(next) || !/[^A-Za-z0-9\s]/.test(next)) {
        status.textContent = '新密碼須至少 8 字元，並包含數字與符號。';
        return;
      }
      status.textContent = '正在更改密碼…';
      api('/api/auth/change-password', { method: 'POST',
        body: { currentPassword: cur, newPassword: next } }).then(function (res) {
        if (!res.ok) { status.textContent = res.message || '更改失敗，請稍後再試。'; return; }
        accessToken = res.accessToken; authUser = res.user;
        document.getElementById('curPw').value = '';
        document.getElementById('newPw').value = '';
        status.textContent = '密碼已更改，其他裝置已登出。';
        syncProfileChrome();
      }).catch(function () {
        status.textContent = '無法連接伺服器，請檢查網路後再試。';
      });
    });
  })();

  // ---------- account settings + providers (v48) ----------
  (function () {
    var statusEl = document.getElementById('settingsStatus');
    var profileForm = document.getElementById('profileForm');
    var nameInput = document.getElementById('displayNameInput');
    var linkedEl = document.getElementById('linkedAccounts');
    var keysEl = document.getElementById('passkeyList');
    var actionsEl = document.getElementById('settingsActions');
    var deleteForm = document.getElementById('deleteAccountForm');
    function say(t) { if (statusEl) statusEl.textContent = t; }
    function fmtDate(sec) {
      return sec ? new Date(sec * 1000).toLocaleDateString('zh-TW') : '';
    }
    function renderSettings(data) {
      if (nameInput) nameInput.value =
        (data.user && data.user.displayName) || '';
      var ids = data.identities || [];
      var html = '<div class="settings-list"><h4>第三方綁定</h4>';
      ['google', 'apple'].forEach(function (prov) {
        var linked = ids.find(function (i) { return i.provider === prov; });
        var label = prov === 'google' ? 'Google' : 'Apple';
        html += '<div class="settings-row"><span>' + label +
          (linked ? '<small>已綁定 ' + (linked.email || '') + '</small>'
            : '<small>' + (providers[prov] ? '未綁定，登出後使用 ' + label +
                ' 登入同一電子郵件即自動綁定' : '尚未設定') +
              '</small>') + '</span>' +
          (linked ? '<button type="button" class="auth-btn danger" ' +
            'data-unlink="' + prov + '">解除綁定</button>' : '') + '</div>';
      });
      html += '</div>';
      if (linkedEl) linkedEl.innerHTML = html;
      var keys = data.passkeys || [];
      var kh = '<div class="settings-list"><h4>Passkey</h4>';
      if (!keys.length)
        kh += '<div class="settings-row"><span>尚無 Passkey<small>按下「加入 Passkey」以指紋／臉部辨識登入</small></span></div>';
      keys.forEach(function (k) {
        kh += '<div class="settings-row"><span>' + k.name +
          '<small>建立於 ' + fmtDate(k.createdAt) +
          (k.lastUsedAt ? ' · 最近使用 ' + fmtDate(k.lastUsedAt) : '') +
          '</small></span><button type="button" class="auth-btn danger" ' +
          'data-delkey="' + k.id + '">刪除</button></div>';
      });
      kh += '</div>';
      if (keysEl) keysEl.innerHTML = kh;
    }
    function loadSettings() {
      if (!accessToken) return;
      api('/api/auth/settings').then(function (res) {
        if (!res.ok) { say(res.message || '無法取得設定。'); return; }
        providers = res.providers || providers;
        renderSettings(res);
        say('已登入：' + res.user.email +
          (res.user.hasPassword ? '' : '（未設定密碼，可以在上方設定）'));
      }).catch(function () { say('無法連接伺服器，設定未載入。'); });
    }
    window.__loadSettings = loadSettings;
    window.__acctChrome = function (user) {
      var signedIn = !!(user && !user.guest);
      if (profileForm) profileForm.hidden = !signedIn;
      if (actionsEl) actionsEl.hidden = !signedIn;
      if (deleteForm) deleteForm.hidden = !signedIn;
      var pwLabel = document.getElementById('deletePwLabel');
      var cfLabel = document.getElementById('deleteConfirmLabel');
      if (pwLabel) pwLabel.hidden = signedIn && user.hasPassword === false;
      if (cfLabel) cfLabel.hidden = !(signedIn && user.hasPassword === false);
      var curPw = document.getElementById('curPw');
      if (curPw && curPw.parentElement)
        curPw.parentElement.hidden = signedIn && user.hasPassword === false;
      if (!signedIn) {
        say(user && user.guest ?
          '訪客模式沒有帳戶設定，註冊或登入後才可以管理。' :
          '登入後可修改顯示名稱、管理第三方綁定與 Passkey。');
        if (linkedEl) linkedEl.innerHTML = '';
        if (keysEl) keysEl.innerHTML = '';
      } else {
        loadSettings();
      }
    };
    if (profileForm) profileForm.addEventListener('submit', function (e) {
      e.preventDefault();
      say('正在儲存顯示名稱…');
      api('/api/auth/settings/profile', { method: 'POST',
        body: { displayName: nameInput.value.trim() } }).then(function (res) {
        if (!res.ok) { say(res.message || '儲存失敗，請再試。'); return; }
        if (authUser) authUser.displayName = res.displayName;
        syncProfileChrome();
        say('顯示名稱已儲存。');
      }).catch(function () { say('無法連接伺服器，請檢查網路後再試。'); });
    });
    var addBtn = document.getElementById('addPasskeyBtn');
    if (addBtn) addBtn.addEventListener('click', function () {
      addBtn.disabled = true;
      registerPasskey(statusEl).then(function () { addBtn.disabled = false; });
    });
    var allBtn = document.getElementById('logoutAllBtn');
    if (allBtn) allBtn.addEventListener('click', function () {
      allBtn.disabled = true;
      say('正在登出所有裝置…');
      api('/api/auth/logout-all', { method: 'POST', body: {} })
        .then(function (res) {
          allBtn.disabled = false;
          if (!res.ok) { say(res.message || '操作失敗，請再試。'); return; }
          accessToken = res.accessToken; authUser = res.user;
          syncProfileChrome();
          say('其他裝置已登出，此裝置保持登入。');
        }).catch(function () {
          allBtn.disabled = false;
          say('無法連接伺服器，請檢查網路後再試。');
        });
    });
    document.addEventListener('click', function (e) {
      var unlink = e.target.closest && e.target.closest('[data-unlink]');
      var delkey = e.target.closest && e.target.closest('[data-delkey]');
      if (unlink) {
        unlink.disabled = true;
        api('/api/auth/identity/' + unlink.getAttribute('data-unlink'),
          { method: 'DELETE' }).then(function (res) {
          if (!res.ok) { say(res.message || '解除綁定失敗。'); unlink.disabled = false; return; }
          say('已解除綁定。'); loadSettings();
        }).catch(function () { say('無法連接伺服器，請再試。'); unlink.disabled = false; });
      }
      if (delkey) {
        delkey.disabled = true;
        api('/api/auth/passkey/' + delkey.getAttribute('data-delkey'),
          { method: 'DELETE' }).then(function (res) {
          if (!res.ok) { say(res.message || '刪除 Passkey 失敗。'); delkey.disabled = false; return; }
          say('Passkey 已刪除。'); loadSettings();
        }).catch(function () { say('無法連接伺服器，請再試。'); delkey.disabled = false; });
      }
    });
    if (deleteForm) deleteForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var dStatus = document.getElementById('deleteStatus');
      var body = {};
      if (authUser && authUser.hasPassword === false) {
        body.confirm = document.getElementById('deleteConfirm').value.trim();
        if (body.confirm !== 'DELETE') {
          dStatus.textContent = '請輸入 DELETE 確認。'; return;
        }
      } else {
        body.password = document.getElementById('deletePw').value;
        if (!body.password) { dStatus.textContent = '請輸入密碼確認。'; return; }
      }
      dStatus.textContent = '正在刪除帳戶…';
      api('/api/auth/account', { method: 'DELETE', body: body })
        .then(function (res) {
          if (!res.ok) {
            dStatus.textContent = res.message || '刪除失敗，帳戶未刪除。';
            return;
          }
          accessToken = null; authUser = null; syncVersion = 0;
          clearProfile(); syncProfileChrome();
          dStatus.textContent = '帳戶已刪除。';
          toast('帳戶已刪除。');
        }).catch(function () {
          dStatus.textContent = '無法連接伺服器，帳戶未刪除。';
        });
    });
    // Provider availability + OAuth return handling.
    if (!TEST_MODE) {
      api('/api/auth/providers').then(function (res) {
        if (!res.ok) return;
        providers = res.providers || providers;
        var st = document.getElementById('oauthStatus');
        var ready = [];
        if (providers.google) ready.push('Google');
        if (providers.apple) ready.push('Apple');
        if (st) st.textContent = ready.length ?
          ready.join('、') + ' 登入可用；' +
            (providers.apple ? '' : 'Apple 尚未設定；') +
            'Kakao／NAVER 未提供。' :
          '第三方登入尚未設定，目前可使用電子郵件、Passkey 或訪客登入。';
        if (providers.google) initGoogleSignIn(false);
        document.querySelectorAll('.u402-b[data-provider]').forEach(
          function (b) {
            var prov = b.getAttribute('data-provider');
            var badge = b.querySelector('.u402-badge');
            if (badge) badge.textContent = providers[prov] ? '可用' : '未設定';
            b.setAttribute('aria-label', b.getAttribute('data-n') +
              (providers[prov] ? ' 登入' : ' 登入（未設定）'));
          });
      }).catch(function () { /* offline: buttons stay honest 未提供 */ });
      var params = new URLSearchParams(location.search);
      if (params.has('auth') || params.has('auth_error')) {
        toast(params.get('auth') === 'ok' ?
          '第三方登入成功，正在同步您的資料…' :
          '第三方登入失敗，請重試或使用電子郵件登入。');
        params.delete('auth'); params.delete('auth_error');
        history.replaceState(null, '', location.pathname +
          (params.toString() ? '?' + params : ''));
      }
    }
  })();


  syncProfileChrome();
  // Restore session from the HttpOnly refresh cookie, then sync.
  if (!TEST_MODE) {
    api('/api/auth/refresh', { method: 'POST', body: {} }).then(function (res) {
      if (res.ok) {
        accessToken = res.accessToken; authUser = res.user;
        syncProfileChrome();
        pullMergePush();
        return;
      }
      return api('/api/auth/me').then(function (me) {
        if (me.ok && me.user && me.user.guest) {
          authUser = me.user; syncProfileChrome();
        }
      });
    }).catch(function () { /* offline: stay signed out, local data works */ });
  }
})();
