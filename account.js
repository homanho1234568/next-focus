// Next Focus local profile preview (v45).
// Next Focus has NO account system. This sheet is a local-only preview:
// the only value ever stored is the profile email in localStorage on
// this device. Passwords and PINs are never stored or verified, social
// sign-in is not provided, and passkey only checks WebAuthn support.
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

  var toastTimer = 0;
  function toast(text) {
    var el = document.getElementById('eggToast');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 4500);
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
    var p = loadProfile();
    var name = document.getElementById('acctMenuName');
    var sub = document.getElementById('acctMenuSub');
    if (name) name.textContent = p ? p.email : '本機檔案';
    if (sub) sub.textContent = p ? '本機檔案 · 未連接帳戶服務' : '未連接帳戶服務';
    return p;
  }

  // Lucian UX/UI Prompt #408 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#408
  // Account menu as the entry point: avatar in the topbar, menu items
  // 本機檔案 / 設定 / 說明 open the sheet at the matching section.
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
  // Email form: saves the local profile email only. The password field
  // is a visual demo, cleared on submit and never stored or verified.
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
      if (!EMAIL_RE.test(email)) {
        shake(fs[0]);
        em.setAttribute('aria-invalid', 'true');
        em.setAttribute('aria-describedby', msg.id);
        msg.textContent = '請檢查電郵格式，未儲存任何嘢。';
        msg.classList.remove('is-ok-msg'); msg.classList.add('is-on');
        live.textContent = msg.textContent;
        em.focus({ preventScroll: true });
        return;
      }
      go.classList.add('is-busy'); go.setAttribute('aria-busy', 'true');
      live.textContent = '儲存緊本機檔案';
      setTimeout(function () {
        go.classList.remove('is-busy'); go.removeAttribute('aria-busy');
        saveProfile(email);
        pw.value = ''; pw.type = 'password';
        eye.setAttribute('aria-pressed', 'false');
        ups[1]();
        syncProfileChrome();
        go.classList.add('is-ok');
        msg.textContent = '已儲存電郵到本機檔案；密碼冇儲存，呢個唔係登入。';
        msg.classList.add('is-on', 'is-ok-msg');
        live.textContent = msg.textContent;
        setTimeout(function () { go.classList.remove('is-ok'); }, rm ? 1200 : 2400);
      }, rm ? 200 : 650);
    });
  })();

  // Lucian UX/UI Prompt #402 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#402
  // Social sign-in buttons: not provided. The fold/spinner motion is
  // kept, but the end state says 未提供 instead of claiming a connection.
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
          toast(name + ' 登入未提供：Next Focus 未連接任何帳戶服務。');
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
  // Passkey button: runs the scan animation while honestly checking
  // WebAuthn availability. No credential is created, nobody signs in.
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

    function checkSupport() {
      if (!window.isSecureContext) {
        return Promise.resolve('呢個頁面唔係安全連接（HTTPS），瀏覽器唔會提供 WebAuthn，冇建立任何 passkey。');
      }
      if (!window.PublicKeyCredential) {
        return Promise.resolve('呢部裝置／瀏覽器唔支援 WebAuthn，冇建立任何 passkey。');
      }
      var fn = PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable;
      if (typeof fn !== 'function') {
        return Promise.resolve('瀏覽器有 WebAuthn，但查唔到平台驗證器；Next Focus 未連接帳戶服務，冇建立 passkey。');
      }
      return Promise.race([
        fn.call(PublicKeyCredential),
        new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 2500); })
      ]).then(function (available) {
        if (available === true) {
          return '呢部裝置支援平台驗證器（例如指紋／面容），但 Next Focus 未連接帳戶服務，冇建立 passkey，亦冇登入。';
        }
        if (available === false) {
          return '呢部裝置未有可用嘅平台驗證器，冇建立任何 passkey。';
        }
        return '查唔到平台驗證器狀態，冇建立任何 passkey。';
      }).catch(function () {
        return '檢查 WebAuthn 時出錯，冇建立任何 passkey。';
      });
    }

    b.addEventListener('click', function () {
      if (root.classList.contains('is-scan')) return;
      place();
      root.classList.add('is-scan'); b.setAttribute('aria-busy', 'true');
      live.textContent = '檢查緊 Passkey 支援';
      if (status) status.textContent = '檢查緊呢部裝置嘅 WebAuthn 支援…';
      var started = Date.now();
      checkSupport().then(function (text) {
        var wait = Math.max(0, (rm ? 400 : 1500) - (Date.now() - started));
        setTimeout(function () {
          root.classList.remove('is-scan');
          b.removeAttribute('aria-busy');
          live.textContent = text;
          if (status) status.textContent = text;
        }, wait);
      });
    });
  })();

  // Lucian UX/UI Prompt #404 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#404
  // Sign-up password strength meter, UI only: the typed value is never
  // stored or sent, and finishing the demo clears the field.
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
        if (all) live.textContent = '強度示範達標，可以完成示範（唔儲存）';
      }
      up();
    }
    inp.addEventListener('input', sync);
    go.addEventListener('click', function () {
      if (!ready || go.classList.contains('is-ok')) return;
      go.classList.add('is-ok');
      live.textContent = '示範完成，輸入內容冇儲存';
      toast('密碼強度示範完成，輸入內容冇儲存。');
      setTimeout(function () {
        go.classList.remove('is-ok');
        inp.value = ''; inp.type = 'password';
        eye.setAttribute('aria-pressed', 'false');
        sync();
      }, rm ? 1200 : 2200);
    });
    sync();
  })();

  // Lucian UX/UI Prompt #406 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#406
  // Six-box code input as a local PIN confirmation demo: enter a demo
  // PIN, enter it again to confirm. Held in memory only, never stored.
  (function () {
    var root = document.querySelector('.u406');
    if (!root) return;
    var row = root.querySelector('.u406-row'), live = root.querySelector('.u406-live');
    var status = document.getElementById('pinStatus');
    var vals = ['', '', '', '', '', ''], busy = false, pendingPin = null;
    var bs = [], ins = [], gs = [];
    for (var k = 0; k < 6; k++) {
      var b = document.createElement('div');
      b.className = 'u406-b'; b.style.setProperty('--i', k);
      b.style.setProperty('--mx', ((2.5 - k) * 50) + 'px');
      b.style.setProperty('--d', Math.abs(2.5 - k) * 2);
      b.innerHTML = '<input class="u406-in" inputmode="numeric" pattern="[0-9]*" ' +
        'autocomplete="off"><span class="u406-g" aria-hidden="true"></span>';
      b.querySelector('input').setAttribute('aria-label', '示範 PIN 第 ' + (k + 1) + ' 位');
      row.appendChild(b);
      bs.push(b); ins.push(b.querySelector('input')); gs.push(b.querySelector('.u406-g'));
    }
    function say(text) {
      live.textContent = text;
      if (status) status.textContent = text;
    }
    function render(popAt) {
      ins.forEach(function (d, j) {
        d.value = vals[j];
        bs[j].classList.toggle('is-fill', !!vals[j]);
        if (gs[j].textContent !== vals[j]) {
          gs[j].textContent = vals[j];
          if (vals[j] && popAt && popAt.indexOf(j) >= 0) {
            gs[j].classList.remove('is-pop'); void gs[j].offsetWidth;
            gs[j].classList.add('is-pop');
          }
        }
      });
    }
    function cur(j) {
      bs.forEach(function (b, n) { b.classList.toggle('is-cur', n === j); });
      if (j >= 0 && ins[j]) ins[j].focus({ preventScroll: true });
    }
    function fill(i, text) {
      var ds = String(text).replace(/\D/g, '').split('');
      if (!ds.length) return;
      if (ds.length >= 6) i = 0;
      var changed = [];
      ds.forEach(function (c, j) {
        if (i + j < 6) { vals[i + j] = c; changed.push(i + j); }
      });
      row.classList.remove('is-err');
      render(changed);
      var next = vals.indexOf('');
      if (next < 0) { cur(-1); ins[5].blur(); check(); }
      else cur(Math.max(next, Math.min(5, i + ds.length)));
    }
    function resetBoxes(focusFirst) {
      vals = ['', '', '', '', '', ''];
      render();
      row.classList.remove('is-err', 'is-merge');
      busy = false;
      if (focusFirst) cur(0);
    }
    function check() {
      busy = true; row.classList.add('is-busy');
      var code = vals.join('');
      setTimeout(function () {
        row.classList.remove('is-busy');
        if (pendingPin === null) {
          pendingPin = code;
          resetBoxes(true);
          say('再輸入一次，確認示範 PIN（唔會儲存）。');
          return;
        }
        if (code === pendingPin) {
          pendingPin = null;
          row.classList.add('is-merge');
          say('示範 PIN 確認完成，冇儲存任何 PIN。');
          setTimeout(function () {
            resetBoxes(false);
            say('先輸入 6 位示範 PIN。');
          }, rm ? 1200 : 2200);
          return;
        }
        pendingPin = null;
        row.classList.add('is-err');
        row.classList.remove('is-shake'); void row.offsetWidth;
        row.classList.add('is-shake');
        say('兩次輸入唔一致，示範重新開始，冇儲存任何 PIN。');
        setTimeout(function () { resetBoxes(true); }, rm ? 300 : 700);
      }, rm ? 200 : 700);
    }
    ins.forEach(function (d, i) {
      d.addEventListener('focus', function () {
        bs.forEach(function (b, n) { b.classList.toggle('is-cur', n === i); });
      });
      d.addEventListener('blur', function () { bs[i].classList.remove('is-cur'); });
      d.addEventListener('pointerdown', function () {
        if (!busy) bs.forEach(function (b, n) { b.classList.toggle('is-cur', n === i); });
      });
      d.addEventListener('input', function () {
        if (busy) { render(); return; }
        var v = d.value.replace(/\D/g, ''), old = vals[i];
        if (!v) { vals[i] = ''; render(); return; }
        var add = v;
        if (old && v.length > 1) {
          add = v.indexOf(old) === 0 ? v.slice(old.length)
            : v.slice(0, v.length - old.length) || v;
        }
        fill(i, add);
      });
      d.addEventListener('paste', function (e) {
        var t = e.clipboardData && e.clipboardData.getData('text');
        if (!t) return;
        e.preventDefault();
        if (!busy) fill(i, t);
      });
      d.addEventListener('keydown', function (e) {
        if (busy) return;
        if (e.key === 'Backspace') {
          e.preventDefault();
          if (vals[i]) { vals[i] = ''; render(); cur(i); }
          else if (i > 0) { vals[i - 1] = ''; render(); cur(i - 1); }
        } else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); cur(i - 1); }
        else if (e.key === 'ArrowRight' && i < 5) { e.preventDefault(); cur(i + 1); }
      });
    });
  })();

  // Lucian UX/UI Prompt #405 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#405
  // Password-reset flow adapted to clearing the local profile: confirm
  // the email, the stored email is removed, envelope morph + countdown
  // ring before clearing again. No email is ever sent.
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
      num.textContent = left; rl.textContent = '再次清除';
      re.setAttribute('aria-label', '再次清除要等 ' + left + ' 秒');
      tick = setInterval(function () {
        left -= 1;
        pr.style.strokeDashoffset = (62.8 * (1 - left / COOL)).toFixed(1);
        num.textContent = Math.max(0, left);
        if (left <= 0) {
          clearInterval(tick);
          re.disabled = false; re.classList.add('is-ready');
          re.removeAttribute('aria-label'); pr.style.strokeDashoffset = '0';
        } else {
          re.setAttribute('aria-label', '再次清除要等 ' + left + ' 秒');
        }
      }, 1000);
    }
    function doClear(email) {
      clearProfile();
      syncProfileChrome();
      if (emailInput403) {
        emailInput403.value = '';
        emailInput403.dispatchEvent(new Event('input'));
      }
      em.textContent = email;
      root.classList.add('is-sent');
      form.inert = true; b.inert = false;
      live.textContent = '本機檔案已清除，冇寄出任何電郵';
      cool();
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = inp.value.trim();
      var current = loadProfile();
      if (!EMAIL_RE.test(v)) {
        shake(f);
        inp.setAttribute('aria-invalid', 'true');
        live.textContent = '請檢查電郵格式，未清除任何嘢。';
        inp.focus();
        return;
      }
      if (current && current.email.toLowerCase() !== v.toLowerCase()) {
        shake(f);
        inp.setAttribute('aria-invalid', 'true');
        live.textContent = '電郵同本機檔案唔一致，未清除。';
        toast('電郵同本機檔案唔一致，未清除。');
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
      clearProfile();
      syncProfileChrome();
      live.textContent = '本機檔案已經係清除狀態，冇寄出任何電郵';
      toast('本機檔案已經係清除狀態。');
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

  syncProfileChrome();
})();
