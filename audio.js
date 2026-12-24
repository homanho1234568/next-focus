// Next Focus - original synthesized carriage sounds and announcements.
// Everything is generated with Web Audio / speechSynthesis in the browser:
// no recorded announcements, chimes or audio files are used. (MTR mod
// sound assets were not copied: their recording provenance is unclear,
// so the soundscape is fully synthesized instead.)

export function createAudio(options) {
  const opts = Object.assign({
    enabled: true, volume: 0.55, announcements: true, onAnnounceText: null
  }, options || {});

  let ctx = null;
  let master = null;
  let ambience = null; // { gain, nodes, clatterTimer, motor, brake, squeal, wet }
  let platform = null; // gentle station ambience while waiting
  let speedTarget = 0;
  let speedNow = 0;
  let trainType = 'r'; // r | m | a - traction motor character
  let tunnelMix = 0;   // 0 open air .. 1 underground (reverb + body)
  let curveSharp = 0;  // 0 straight .. 1 sharp curve (flange squeal)
  const MOTOR_BASE = { r: 96, m: 72, a: 118 };
  let lastError = '';

  function ensureContext() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { lastError = '此瀏覽器不支援 Web Audio'; return null; }
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = opts.enabled ? opts.volume : 0;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -24;
      comp.ratio.value = 6;
      master.connect(comp);
      comp.connect(ctx.destination);
    } catch (err) {
      lastError = String(err && err.message || err);
      ctx = null;
    }
    return ctx;
  }

  function noiseBuffer(seconds, brown) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      } else {
        data[i] = white;
      }
    }
    return buf;
  }

  function impulseBuffer(seconds, decay) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  function startAmbience() {
    if (!ensureContext() || ambience) return;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(master);
    const nodes = [];

    // Low carriage rumble.
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = noiseBuffer(4, true);
    rumbleSrc.loop = true;
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 140;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.5;
    rumbleSrc.connect(rumbleFilter); rumbleFilter.connect(rumbleGain); rumbleGain.connect(gain);
    rumbleSrc.start();
    nodes.push(rumbleSrc);

    // Soft wind / air noise with a slow swell.
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuffer(3, false);
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 520;
    windFilter.Q.value = 0.55;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.045;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.02;
    lfo.connect(lfoGain); lfoGain.connect(windGain.gain);
    windSrc.connect(windFilter); windFilter.connect(windGain); windGain.connect(gain);
    windSrc.start(); lfo.start();
    nodes.push(windSrc, lfo);

    // Tunnel reverb send: wet level follows tunnelMix.
    const convolver = ctx.createConvolver();
    convolver.buffer = impulseBuffer(1.9, 2.6);
    const wet = ctx.createGain();
    wet.gain.value = 0;
    gain.connect(convolver); convolver.connect(wet); wet.connect(master);

    // Traction motor whine: sawtooth + harmonic through a lowpass,
    // pitch and level follow speed/acceleration in the tick loop.
    const motorOsc = ctx.createOscillator();
    motorOsc.type = 'sawtooth';
    motorOsc.frequency.value = MOTOR_BASE[trainType];
    const motorOsc2 = ctx.createOscillator();
    motorOsc2.type = 'sine';
    motorOsc2.frequency.value = MOTOR_BASE[trainType] * 2;
    const motorFilter = ctx.createBiquadFilter();
    motorFilter.type = 'lowpass';
    motorFilter.frequency.value = 900;
    const motorGain = ctx.createGain();
    motorGain.gain.value = 0;
    motorOsc.connect(motorFilter); motorOsc2.connect(motorFilter);
    motorFilter.connect(motorGain); motorGain.connect(gain);
    motorOsc.start(); motorOsc2.start();
    nodes.push(motorOsc, motorOsc2);

    // Braking: soft filtered noise, level follows deceleration.
    const brakeSrc = ctx.createBufferSource();
    brakeSrc.buffer = noiseBuffer(2, false);
    brakeSrc.loop = true;
    const brakeFilter = ctx.createBiquadFilter();
    brakeFilter.type = 'bandpass';
    brakeFilter.frequency.value = 2300;
    brakeFilter.Q.value = 2.2;
    const brakeGain = ctx.createGain();
    brakeGain.gain.value = 0;
    brakeSrc.connect(brakeFilter); brakeFilter.connect(brakeGain);
    brakeGain.connect(gain);
    brakeSrc.start();
    nodes.push(brakeSrc);

    // Curve flange squeal: narrow sine, level follows curveSharp.
    const squealOsc = ctx.createOscillator();
    squealOsc.type = 'sine';
    squealOsc.frequency.value = 3100;
    const squealGain = ctx.createGain();
    squealGain.gain.value = 0;
    squealOsc.connect(squealGain); squealGain.connect(gain);
    squealOsc.start();
    nodes.push(squealOsc);

    ambience = { gain, nodes, clatterTimer: 0, nextClatterAt: 0,
      wet, rumbleFilter, windFilter,
      motorOsc, motorOsc2, motorGain, brakeGain, squealOsc, squealGain };
    scheduleClatter();
  }

  function clatterClick(at, strength) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(0.09, false);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1650;
    filter.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.16 * strength, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.085);
    src.connect(filter); filter.connect(g); g.connect(ambience.gain);
    src.start(at);
    src.stop(at + 0.1);
    // Low thump under each click.
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(82, at);
    osc.frequency.exponentialRampToValueAtTime(52, at + 0.09);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.12 * strength, at);
    og.gain.exponentialRampToValueAtTime(0.001, at + 0.1);
    osc.connect(og); og.connect(ambience.gain);
    osc.start(at); osc.stop(at + 0.11);
  }

  function scheduleClatter() {
    if (!ambience) return;
    const tick = () => {
      if (!ambience) return;
      const prevSpeed = speedNow;
      speedNow += (speedTarget - speedNow) * 0.12;
      const accel = (speedNow - prevSpeed) / 0.14; // per second, rough
      const target = opts.enabled ? Math.min(1, speedNow) * 0.85 : 0;
      const nowT = ctx.currentTime;
      ambience.gain.gain.setTargetAtTime(target, nowT, 0.4);
      // Tunnel character: reverb wet, deeper rumble, brighter wind.
      ambience.wet.gain.setTargetAtTime(tunnelMix * 0.55, nowT, 0.5);
      ambience.rumbleFilter.frequency.setTargetAtTime(
        140 + tunnelMix * 90, nowT, 0.5);
      ambience.windFilter.frequency.setTargetAtTime(
        520 + tunnelMix * 420, nowT, 0.5);
      // Traction motor: pitch rises with speed, louder while accelerating.
      const base = MOTOR_BASE[trainType] || MOTOR_BASE.r;
      const motorFreq = base * (0.55 + speedNow * 2.6);
      ambience.motorOsc.frequency.setTargetAtTime(motorFreq, nowT, 0.12);
      ambience.motorOsc2.frequency.setTargetAtTime(motorFreq * 2.02, nowT, 0.12);
      const motorLevel = opts.enabled && speedNow > 0.03
        ? Math.min(0.05, 0.012 + Math.max(0, accel) * 0.05 + speedNow * 0.012)
        : 0;
      ambience.motorGain.gain.setTargetAtTime(motorLevel, nowT, 0.18);
      // Braking noise while decelerating at speed.
      const brakeLevel = opts.enabled && speedNow > 0.15 && accel < -0.04
        ? Math.min(0.055, -accel * 0.09) : 0;
      ambience.brakeGain.gain.setTargetAtTime(brakeLevel, nowT, 0.2);
      // Curve squeal, gentle and speed-gated.
      const squealLevel = opts.enabled && speedNow > 0.25
        ? curveSharp * 0.016 * Math.min(1, speedNow) : 0;
      ambience.squealOsc.frequency.setTargetAtTime(
        2900 + curveSharp * 700 + Math.sin(nowT * 7) * 60, nowT, 0.1);
      ambience.squealGain.gain.setTargetAtTime(squealLevel, nowT, 0.25);
      if (speedNow > 0.12 && opts.enabled) {
        const now = ctx.currentTime;
        if (ambience.nextClatterAt < now) ambience.nextClatterAt = now + 0.05;
        // Clickety-clack pairs; interval shortens as the train speeds up.
        const interval = 0.95 - speedNow * 0.52;
        while (ambience.nextClatterAt < now + 0.35) {
          clatterClick(ambience.nextClatterAt, 0.55 + speedNow * 0.45);
          clatterClick(ambience.nextClatterAt + 0.11, 0.4 + speedNow * 0.35);
          ambience.nextClatterAt += interval;
        }
      }
      ambience.clatterTimer = setTimeout(tick, 140);
    };
    tick();
  }

  function stopAmbience(fadeSeconds) {
    if (!ambience) { speedTarget = 0; return; }
    const dying = ambience;
    ambience = null;
    speedTarget = 0;
    speedNow = 0;
    clearTimeout(dying.clatterTimer);
    if (ctx) {
      dying.gain.gain.setTargetAtTime(0, ctx.currentTime, (fadeSeconds || 0.6) / 3);
      setTimeout(() => {
        dying.nodes.forEach(n => { try { n.stop(); } catch { /* already stopped */ } });
        try { dying.gain.disconnect(); } catch { /* noop */ }
      }, (fadeSeconds || 0.6) * 1000 + 250);
    }
  }

  function tone(freq, at, dur, type, level) {
    const osc = ctx.createOscillator();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(level || 0.12, at + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, at + dur);
    osc.connect(g); g.connect(master);
    osc.start(at); osc.stop(at + dur + 0.05);
  }

  function whoosh(at, dur, fromFreq, toFreq, level) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(dur + 0.1, false);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(fromFreq, at);
    filter.frequency.exponentialRampToValueAtTime(toFreq, at + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(level, at + dur * 0.35);
    g.gain.linearRampToValueAtTime(0, at + dur);
    src.connect(filter); filter.connect(g); g.connect(master);
    src.start(at); src.stop(at + dur + 0.05);
  }

  const api = {
    // Must be called from a user gesture at least once.
    unlock() { return !!ensureContext(); },
    get ready() { return !!ctx; },
    get state() { return ctx ? ctx.state : 'unavailable'; },
    get error() { return lastError; },
    setEnabled(on) {
      opts.enabled = !!on;
      if (master && ctx) {
        master.gain.setTargetAtTime(opts.enabled ? opts.volume : 0, ctx.currentTime, 0.08);
      }
      if (!opts.enabled) api.cancelAnnouncements();
    },
    setVolume(v) {
      opts.volume = Math.min(1, Math.max(0, Number(v) || 0));
      if (master && ctx && opts.enabled) {
        master.gain.setTargetAtTime(opts.volume, ctx.currentTime, 0.05);
      }
    },
    setAnnouncements(on) {
      opts.announcements = !!on;
      if (!opts.announcements) api.cancelAnnouncements();
    },
    // speedRatio 0..1 while riding; 0 eases the ambience down.
    setRunning(speedRatio) {
      speedTarget = Math.min(1, Math.max(0, speedRatio || 0));
      if (speedTarget > 0) startAmbience();
    },
    setTrainType(key) {
      if (MOTOR_BASE[key]) trainType = key;
    },
    // tunnel/curve 0..1 from the alignment; platform while waiting.
    setEnvironment(env) {
      if (!env) return;
      if (env.tunnel != null) {
        tunnelMix = Math.min(1, Math.max(0, env.tunnel));
      }
      if (env.curve != null) {
        curveSharp = Math.min(1, Math.max(0, env.curve));
      }
      if (env.platform != null) {
        if (env.platform) api.startPlatform();
        else api.stopPlatform();
      }
    },
    startPlatform() {
      if (!ensureContext() || platform) return;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(master);
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(4, true);
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      const srcGain = ctx.createGain();
      srcGain.gain.value = 0.32;
      src.connect(filter); filter.connect(srcGain); srcGain.connect(gain);
      src.start();
      // Faint ventilation hum.
      const hum = ctx.createOscillator();
      hum.type = 'sine';
      hum.frequency.value = 118;
      const humGain = ctx.createGain();
      humGain.gain.value = 0.012;
      hum.connect(humGain); humGain.connect(gain);
      hum.start();
      platform = { gain, nodes: [src, hum] };
      gain.gain.setTargetAtTime(opts.enabled ? 0.16 : 0, ctx.currentTime, 0.8);
    },
    stopPlatform() {
      if (!platform) return;
      const dying = platform;
      platform = null;
      if (ctx) {
        dying.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
        setTimeout(() => {
          dying.nodes.forEach(n => { try { n.stop(); } catch { /* stopped */ } });
          try { dying.gain.disconnect(); } catch { /* noop */ }
        }, 900);
      }
    },
    stopAll() { stopAmbience(0.7); api.stopPlatform(); },
    uiClick() {
      if (!opts.enabled || !ensureContext()) return;
      tone(660, ctx.currentTime, 0.09, 'sine', 0.05);
    },
    doorClosing() {
      if (!opts.enabled || !ensureContext()) return 0;
      const t = ctx.currentTime + 0.02;
      // Beeps span the full 2.4 s linear close, whoosh under them.
      [0, 0.45, 0.9, 1.35, 1.8].forEach(d =>
        tone(880, t + d, 0.2, 'sine', 0.09));
      whoosh(t + 0.1, 2.2, 900, 240, 0.06);
      return 2400;
    },
    doorOpening() {
      if (!opts.enabled || !ensureContext()) return 0;
      const t = ctx.currentTime + 0.02;
      [0, 0.4].forEach(d => tone(740, t + d, 0.2, 'sine', 0.08));
      whoosh(t + 0.1, 1.8, 260, 820, 0.06);
      return 2000;
    },
    arrivalChime() {
      if (!opts.enabled || !ensureContext()) return 0;
      const t = ctx.currentTime + 0.02;
      // Original soft three-note chime.
      [[659.25, 0], [783.99, 0.22], [987.77, 0.44]].forEach(([f, d]) =>
        tone(f, t + d, 0.85, 'triangle', 0.1));
      return 1400;
    },
    softBeep() {
      if (!opts.enabled || !ensureContext()) return;
      tone(587.33, ctx.currentTime, 0.22, 'sine', 0.07);
    },

    // ----- modular announcement fragments -----
    // Sequence of { id, text, lang }: plays audio/fragments/<id>.mp3
    // when the manifest marks it ready (generated clips dropped in),
    // otherwise falls back to speechSynthesis for that fragment.
    // Small natural gap between fragments. Clips generated with the
    // Fish Audio MTR VOICE V3 voice model via the Fish Audio API.
    announceFragments(items, announceOpts) {
      api.lastSequence = items.map(i =>
        (i.id || 'synth') + ':' + i.lang + ':' + i.text);
      const display = (announceOpts && announceOpts.display) ||
        items.map(i => i.text).join(' ');
      if (opts.onAnnounceText) opts.onAnnounceText(display);
      if (!opts.enabled || !opts.announcements) {
        return { spoken: false, reason: 'off' };
      }
      const play = async () => {
        if (announceOpts && announceOpts.chime && ensureContext()) {
          const t = ctx.currentTime + 0.02;
          tone(783.99, t, 0.55, 'triangle', 0.07);
          tone(659.25, t + 0.24, 0.65, 'triangle', 0.07);
          await new Promise(r => setTimeout(r, 720));
        }
        let manifest = api._fragmentManifest;
        if (!manifest) {
          try {
            const res = await fetch('data/fragments.json');
            manifest = res.ok ? await res.json() : { fragments: [] };
          } catch { manifest = { fragments: [] }; }
          api._fragmentManifest = manifest;
        }
        const ready = new Map((manifest.fragments || [])
          .filter(f => f.status === 'ready').map(f => [f.id, f.file]));
        const gap = manifest.gapMs != null ? manifest.gapMs : 120;
        for (const item of items) {
          if (!opts.enabled || !opts.announcements) break;
          const file = ready.get(item.id);
          let played = false;
          if (file) {
            played = await new Promise(resolve => {
              const el = new Audio(file);
              el.volume = Math.min(1, 0.35 + opts.volume * 0.65);
              const done = ok => resolve(ok);
              el.onended = () => done(true);
              el.onerror = () => done(false);
              el.play().catch(() => done(false));
              setTimeout(() => done(false), 8000);
            });
          }
          if (!played) {
            await new Promise(resolve => {
              const synth = window.speechSynthesis;
              if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
                resolve(); return;
              }
              const info = api.voiceInfo();
              const voice = item.lang === 'en' ? info.english : info.cantonese;
              if (!voice && item.lang !== 'en') { resolve(); return; }
              const u = new SpeechSynthesisUtterance(item.text);
              u.lang = item.lang === 'en' ? 'en-GB' : 'zh-HK';
              if (voice) { try { u.voice = voice; } catch { /* default */ } }
              u.rate = 0.92;
              u.volume = Math.min(1, 0.35 + opts.volume * 0.65);
              u.onend = resolve; u.onerror = resolve;
              try { synth.speak(u); } catch { resolve(); }
              setTimeout(resolve, 6000);
            });
          }
          await new Promise(r => setTimeout(r, gap));
        }
      };
      play();
      return { spoken: true, reason: 'fragments' };
    },

    // Pre-fetch announcement clips during platform waiting so the
    // boarding moment does no network/decode work (cache warm-up).
    async warmFragments(ids) {
      try {
        let manifest = api._fragmentManifest;
        if (!manifest) {
          const res = await fetch('data/fragments.json');
          manifest = res.ok ? await res.json() : { fragments: [] };
          api._fragmentManifest = manifest;
        }
        const ready = new Map((manifest.fragments || [])
          .filter(f => f.status === 'ready').map(f => [f.id, f.file]));
        await Promise.all((ids || []).map(id => {
          const file = ready.get(id);
          return file ? fetch(file).then(r => r.arrayBuffer())
            .catch(() => null) : null;
        }));
      } catch { /* warm-up is best-effort only */ }
    },

    // ----- announcements (speechSynthesis, original script) -----
    voiceInfo() {
      const synth = window.speechSynthesis;
      if (!synth) return { available: false, cantonese: null, english: null };
      const voices = synth.getVoices() || [];
      const pick = prefs => {
        for (const pref of prefs) {
          const v = voices.find(vv => (vv.lang || '').toLowerCase().startsWith(pref));
          if (v) return v;
        }
        return null;
      };
      return {
        available: true,
        cantonese: pick(['zh-hk', 'yue', 'zh-tw', 'zh-cn', 'zh']),
        english: pick(['en-gb', 'en-us', 'en'])
      };
    },
    cancelAnnouncements() {
      if (window.speechSynthesis) {
        try { window.speechSynthesis.cancel(); } catch { /* noop */ }
      }
    },
    // lines: [{ text, lang: 'zh' | 'en' }]. Always reports the text for
    // on-screen display; speaks only when enabled and a voice exists.
    announce(lines, announceOpts) {
      api.lastSequence = lines.map(l =>
        (l.id || 'synth') + ':' + l.lang + ':' + l.text);
      const display = lines.map(l => l.text).join(' ');
      if (announceOpts && announceOpts.chime && opts.enabled &&
          opts.announcements && ensureContext()) {
        // Soft original two-note pre-chime, speech follows after it.
        const t = ctx.currentTime + 0.02;
        tone(783.99, t, 0.55, 'triangle', 0.07);
        tone(659.25, t + 0.24, 0.65, 'triangle', 0.07);
        setTimeout(() => api.announce(lines), 720);
        if (opts.onAnnounceText) opts.onAnnounceText(display);
        return { spoken: true, reason: 'chime-first' };
      }
      if (opts.onAnnounceText) opts.onAnnounceText(display);
      if (!opts.enabled || !opts.announcements) return { spoken: false, reason: 'off' };
      const synth = window.speechSynthesis;
      if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
        return { spoken: false, reason: 'unavailable' };
      }
      const info = api.voiceInfo();
      let spoken = false;
      lines.forEach(line => {
        const voice = line.lang === 'en' ? info.english : info.cantonese;
        if (!voice && line.lang !== 'en') return;
        const u = new SpeechSynthesisUtterance(line.text);
        u.lang = line.lang === 'en' ? 'en-GB' : 'zh-HK';
        if (voice) { try { u.voice = voice; } catch { /* keep default voice */ } }
        u.rate = 0.92;
        u.pitch = 1;
        u.volume = Math.min(1, 0.35 + opts.volume * 0.65);
        try { synth.speak(u); spoken = true; } catch { /* keep text-only */ }
      });
      return { spoken, reason: spoken ? '' : 'no-voice' };
    }
  };

  if (window.speechSynthesis && window.speechSynthesis.addEventListener) {
    // Voices often load asynchronously; warm the list up.
    window.speechSynthesis.addEventListener('voiceschanged', () => api.voiceInfo());
    api.voiceInfo();
  }
  return api;
}
