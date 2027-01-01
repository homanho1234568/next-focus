// Next Focus - pure session logic, shared by the page and the node tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.NextFocusLogic = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEST_NAMES = {
    ADM: ['金鐘', 'Admiralty'], EXC: ['會展', 'Exhibition Centre'],
    HUH: ['紅磡', 'Hung Hom'], MKK: ['旺角東', 'Mong Kok East'],
    KOT: ['九龍塘', 'Kowloon Tong'], TAW: ['大圍', 'Tai Wai'],
    SHT: ['沙田', 'Sha Tin'], FOT: ['火炭', 'Fo Tan'],
    UNI: ['大學', 'University'], TAP: ['大埔墟', 'Tai Po Market'],
    TWO: ['太和', 'Tai Wo'], FAN: ['粉嶺', 'Fanling'],
    SHS: ['上水', 'Sheung Shui'], LOW: ['羅湖', 'Lo Wu'],
    LMC: ['落馬洲', 'Lok Ma Chau'],
    TSW: ['荃灣', 'Tsuen Wan'], TWH: ['大窩口', 'Tai Wo Hau'],
    KWH: ['葵興', 'Kwai Hing'], KWF: ['葵芳', 'Kwai Fong'],
    LAK: ['茘景', 'Lai King'], MEF: ['美孚', 'Mei Foo'],
    LCK: ['茘枝角', 'Lai Chi Kok'], CSW: ['長沙灣', 'Cheung Sha Wan'],
    SSP: ['深水埗', 'Sham Shui Po'], PRE: ['太子', 'Prince Edward'],
    MOK: ['旺角', 'Mong Kok'], YMT: ['油麻地', 'Yau Ma Tei'],
    JOR: ['佐敦', 'Jordan'], TST: ['尖沙咀', 'Tsim Sha Tsui'],
    ADM2: ['金鐘', 'Admiralty'], CEN: ['中環', 'Central'],
    CHW: ['柴灣', 'Chai Wan'], HFC: ['杏花邨', 'Heng Fa Chuen'],
    SKW: ['筲箕灣', 'Shau Kei Wan'], SWH: ['西灣河', 'Sai Wan Ho'],
    TAK: ['太古', 'Tai Koo'], QUB: ['鰂魚涌', 'Quarry Bay'],
    NOP: ['北角', 'North Point'], FOH: ['炮台山', 'Fortress Hill'],
    TIH: ['天后', 'Tin Hau'], CAB: ['銅鑼灣', 'Causeway Bay'],
    WAC: ['灣仔', 'Wan Chai'], KET: ['堅尼地城', 'Kennedy Town'],
    TCW: ['東涌西', 'Tung Chung West'], TUC: ['東涌', 'Tung Chung'],
    TCE: ['東涌東', 'Tung Chung East'], SUN: ['欣澳', 'Sunny Bay'],
    TSY: ['青衣', 'Tsing Yi'], NAC: ['南昌', 'Nam Cheong'],
    OLY: ['奧運', 'Olympic'], KOW: ['九龍', 'Kowloon'],
    HOK: ['香港', 'Hong Kong'],
    TIK: ['調景嶺', 'Tiu Keng Leng'], YAT: ['油塘', 'Yau Tong'],
    LAT: ['藍田', 'Lam Tin'], KWT: ['觀塘', 'Kwun Tong'],
    NTK: ['牛頭角', 'Ngau Tau Kok'], KOB: ['九龍灣', 'Kowloon Bay'],
    CHH: ['彩虹', 'Choi Hung'], DIH: ['鑽石山', 'Diamond Hill'],
    WTS: ['黃大仙', 'Wong Tai Sin'], LOF: ['樂富', 'Lok Fu'],
    SKM: ['石硤尾', 'Shek Kip Mei'], WHA: ['黃埔', 'Whampoa'],
    WEW: ['香港西九龍', 'Hong Kong West Kowloon'],
    FUT: ['福田', 'Futian'], SZN: ['深圳北', 'Shenzhen North'],
    GZN: ['廣州南', 'Guangzhou South'],
    HFS: ['海风坂', 'Haifengzaka'], YYT: ['雨夜踏切', 'Rainy Crossing'],
    HFE: ['海风坂終點', 'Haifengzaka Terminus']
  };

  // Under construction, expected to open Dec 2029 (Tung Chung Line
  // extension). Classic mode previews them; real-time mode must
  // never board/announce them as if in service.
  var FUTURE_STATIONS = { TCW: true, TCE: true };
  function station(code) {
    var n = DEST_NAMES[code];
    return { code: code, zh: n[0], en: n[1],
      future: !!FUTURE_STATIONS[code] };
  }

  // Classic-mode focus duration is freely chosen by the user.
  // DEFAULT_FOCUS_MINUTES is the only hard-coded duration; every
  // other surface (timer, ticket, stats, copy) derives from the
  // chosen value. Real-train mode ignores it (real journey time).
  var FOCUS_MIN_MINUTES = 5;
  var FOCUS_MAX_MINUTES = 60;
  var DEFAULT_FOCUS_MINUTES = 25;
  var FOCUS_PRESETS = [5, 10, 15, 25, 40, 60];
  function clampFocusMinutes(value) {
    if (value == null || (typeof value === 'string' && !value.trim())) {
      return DEFAULT_FOCUS_MINUTES;
    }
    var n = Number(value);
    if (!isFinite(n)) return DEFAULT_FOCUS_MINUTES;
    return Math.min(FOCUS_MAX_MINUTES,
      Math.max(FOCUS_MIN_MINUTES, Math.round(n)));
  }

  var ROUTES = [
    {
      id: 'eal-huh-tap', line: 'EAL', lineZh: '東鐵綫', lineEn: 'East Rail Line',
      color: '#53B7E8', dir: 'UP', env: 'newterritories',
      stations: ['HUH', 'MKK', 'KOT', 'TAW', 'SHT', 'FOT', 'UNI', 'TAP', 'TWO', 'FAN', 'SHS'].map(station),
      weights: [3, 4, 5, 3, 3, 5, 4, 3, 6, 3], beyond: ['LOW', 'LMC'],
      note: '馬場站僅在賽馬日開放，本趟行程不經馬場站。真實車程約 39 至 40 分鐘；經典專注時段可自選 5 至 60 分鐘。'
    },
    {
      id: 'tcl-tuc-hok', line: 'TCL', lineZh: '東涌綫', lineEn: 'Tung Chung Line',
      color: '#F7943E', dir: 'DOWN', env: 'coastal',
      stations: ['TCW', 'TUC', 'TCE', 'SUN', 'TSY', 'LAK', 'NAC', 'OLY', 'KOW', 'HOK'].map(station),
      weights: [2, 2, 5, 7, 3, 4, 2, 2, 3], beyond: [],
      note: '東涌西、東涌東興建中，預計 2029 年 12 月通車；經典模式可預覽全程，即時模式僅限現有路段，不停靠該兩站。真實車程約 34 分鐘；經典專注時段可自選 5 至 60 分鐘，站距依真實比例推算。'
    },
    {
      id: 'twl-tsw-jor', line: 'TWL', lineZh: '荃灣綫', lineEn: 'Tsuen Wan Line',
      color: '#ED1D24', dir: 'DOWN', env: 'urban',
      stations: ['TSW', 'TWH', 'KWH', 'KWF', 'LAK', 'MEF', 'LCK', 'CSW', 'SSP', 'PRE', 'MOK', 'YMT', 'JOR'].map(station),
      weights: [2, 2, 2, 3, 3, 2, 2, 2, 2, 2, 2, 2], beyond: ['TST', 'ADM', 'CEN'],
      note: '真實車程約 26 分鐘；經典專注時段可自選 5 至 60 分鐘。'
    },
    {
      id: 'ktl-tik-skm', line: 'KTL', lineZh: '觀塘綫', lineEn: 'Kwun Tong Line',
      color: '#00AB4E', dir: 'DOWN', env: 'urban',
      stations: ['TIK', 'YAT', 'LAT', 'KWT', 'NTK', 'KOB', 'CHH', 'DIH', 'WTS', 'LOF', 'KOT', 'SKM'].map(station),
      weights: [3, 2, 3, 2, 2, 3, 3, 2, 2, 3, 2], beyond: ['PRE', 'MOK', 'YMT', 'WHA'],
      note: '真實車程約 27 分鐘；經典專注時段可自選 5 至 60 分鐘。'
    },
    {
      id: 'isl-chw-adm', line: 'ISL', lineZh: '港島綫', lineEn: 'Island Line',
      color: '#007DC5', dir: 'DOWN', env: 'urban',
      stations: ['CHW', 'HFC', 'SKW', 'SWH', 'TAK', 'QUB', 'NOP', 'FOH', 'TIH', 'CAB', 'WAC', 'ADM'].map(station),
      weights: [2, 2, 2, 2, 3, 2, 2, 2, 3, 2, 2], beyond: ['CEN', 'SHW', 'SYP', 'HKU', 'KET'],
      note: '真實車程約 24 分鐘；經典專注時段可自選 5 至 60 分鐘。'
    },
    {
      id: 'hsr-wew-szn', line: 'HSR', lineZh: '高鐵', lineEn: 'High Speed Rail',
      color: '#C8102E', dir: 'UP', env: 'hsr', real: false,
      stations: ['WEW', 'FUT', 'SZN'].map(station),
      weights: [26, 9], beyond: [], maxSpeedKmh: 350,
      profile: 'hsr', visualMaxUnits: 24,
      note: '高鐵香港西九龍經福田往深圳北，全程 35 分鐘（西九龍至福田 26 分鐘、福田至深圳北 9 分鐘）；經典專注時段可自選 5 至 60 分鐘。路線與列車可自由搭配，速度依所選列車（CR450BF 線性加速至 350 km/h）；專注時長不變。走線為近似路線（大部分為隧道），跨境段無公開即時班次 API，僅設經典模式。'
    },
    {
      id: 'hyp-wew-gzn', line: 'HYP', lineZh: 'Hyperloop 真空管道', lineEn: 'Hyperloop',
      color: '#7C5CFF', dir: 'UP', env: 'hyperloop', real: false,
      stations: ['WEW', 'SZN', 'GZN'].map(station),
      weights: [8, 12], beyond: [], maxSpeedKmh: 1000,
      profile: 'hyperloop', visualMaxUnits: 42,
      note: '原創概念路線：香港西九龍經深圳北往廣州南。路線與列車可自由搭配，速度依所選列車（Hyperloop pod 線性加速至 1000 km/h）。僅設經典模式，專注時長自選 5 至 60 分鐘不變，景物速度依比例映射，以避免畫面閃爍。'
    },
    {
      id: 'haifeng-test', line: 'HFS', lineZh: '海风坂測試', lineEn: 'Haifengzaka Test',
      color: '#ffda87', dir: 'UP', env: 'haifeng', real: false, free: true,
      stations: ['HFS', 'YYT', 'HFE'].map(station),
      weights: [1, 1], beyond: [],
      note: '測試路線：月台自動上車，乘搭海风坂場景車輛（作者 Xsaku 已授權，署名保留）；上車全自動，唔使手動走或撳。僅設經典模式，專注時長自選 5 至 60 分鐘。'
    }
  ];

  // Trains are selectable independently of routes: any unlocked
  // train may run any unlocked route. A train unlocks with its
  // home route (M-train with any urban line). Speed profile,
  // displayed km/h and visual speed follow the TRAIN, not route.
  var TRAINS = [
    { id: 'r', nameZh: 'R-train', nameEn: 'R-train',
      homeRoutes: ['eal-huh-tap'], color: '#53B7E8' },
    { id: 'a', nameZh: 'A-stock', nameEn: 'A-stock',
      homeRoutes: ['tcl-tuc-hok'], color: '#F7943E' },
    { id: 'm', nameZh: 'M-train', nameEn: 'M-train',
      homeRoutes: ['twl-tsw-jor', 'ktl-tik-skm', 'isl-chw-adm'],
      color: '#ED1D24' },
    { id: 'hsr', nameZh: 'CR450BF 高鐵', nameEn: 'CR450BF',
      homeRoutes: ['hsr-wew-szn'], color: '#C8102E',
      maxSpeedKmh: 350, profile: 'hsr', visualMaxUnits: 24 },
    { id: 'hyperloop', nameZh: 'Hyperloop pod',
      nameEn: 'Hyperloop pod', homeRoutes: ['hyp-wew-gzn'],
      color: '#7C5CFF', maxSpeedKmh: 1000,
      profile: 'hyperloop', visualMaxUnits: 42 },
    { id: 'haifeng', nameZh: '海风坂場景車輛',
      nameEn: 'Haifengzaka Railcar', homeRoutes: ['haifeng-test'],
      color: '#ffda87', free: true }
  ];
  function trainUnlocked(train, unlockedIds) {
    if (train.free) return true;
    return train.homeRoutes.some(function (id) {
      return (unlockedIds || []).indexOf(id) >= 0;
    });
  }
  function defaultTrainForRoute(routeId) {
    var found = TRAINS.filter(function (t) {
      return t.homeRoutes.indexOf(routeId) >= 0;
    })[0];
    return found || TRAINS[0];
  }

  function clamp01(x) { return Math.min(1, Math.max(0, x)); }

  // progress 0..1 -> index of the station the train is heading to (1..last),
  // plus how far between the previous station and that station (0..1).
  function segmentAt(progress, stationCount, weights) {
    var p = clamp01(progress);
    var segments = stationCount - 1;
    if (p >= 1) return { nextIndex: stationCount - 1, segmentProgress: 1, arrived: true };
    var w = (weights && weights.length === segments) ? weights : null;
    var total = w ? w.reduce(function (a, b) { return a + b; }, 0) : segments;
    var pos = p * total;
    var acc = 0;
    for (var i = 0; i < segments; i++) {
      var len = w ? w[i] : 1;
      if (pos < acc + len) {
        return { nextIndex: i + 1, segmentProgress: (pos - acc) / len, arrived: false };
      }
      acc += len;
    }
    return { nextIndex: stationCount - 1, segmentProgress: 1, arrived: true };
  }

  function formatClock(totalSeconds) {
    var s = Math.max(0, Math.ceil(totalSeconds));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function hkDateKey(date) {
    // Hong Kong is UTC+8 year round.
    var hk = new Date(date.getTime() + 8 * 60 * 60 * 1000);
    return hk.toISOString().slice(0, 10);
  }

  function computeStats(sessions, now) {
    var today = hkDateKey(now);
    var todayCount = 0, todayMinutes = 0, totalMinutes = 0;
    var days = {};
    sessions.forEach(function (s) {
      if (s.abandoned) return;
      totalMinutes += s.minutes || 0;
      var key = hkDateKey(new Date(s.finishedAt));
      days[key] = true;
      if (key === today) { todayCount += 1; todayMinutes += s.minutes || 0; }
    });
    var streak = 0;
    var cursor = new Date(now.getTime());
    if (!days[hkDateKey(cursor)]) cursor = new Date(cursor.getTime() - 86400000);
    while (days[hkDateKey(cursor)]) {
      streak += 1;
      cursor = new Date(cursor.getTime() - 86400000);
    }
    return { todayCount: todayCount, todayMinutes: todayMinutes, totalMinutes: totalMinutes, streak: streak };
  }


  // Unlock price ladder by purchase order: 1, 3, 5, 7, 9... (2n-1).
  // Derived from how many paid lines are already unlocked, so existing
  // local data migrates without retro-charging.
  function nextUnlockPrice(unlockedIds, freeRouteId) {
    var paid = (unlockedIds || []).filter(function (id) { return id !== freeRouteId; }).length;
    return paid * 2 + 1;
  }

  // ----- real-train mode (推算跟車 from official arrival predictions) -----
  // The MTR Next Train API gives no train ID or GPS: a specific train is
  // followed by matching its destination and predicted arrival sequence.

  // "2026-12-22 22:37:35" is Hong Kong local time (UTC+8 year round).
  function parseHkTime(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(str || ''));
    if (!m) return NaN;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5], +(m[6] || 0));
  }

  // Where does boarding this train take the focus session?
  // Returns { endIndex, endsEarly } or null if the train terminates at or
  // before the boarding station (not boardable for this route).
  function planRealJourney(route, boardIndex, destCode) {
    var codes = route.stations.map(function (s) { return s.code; });
    var destIndex = codes.indexOf(destCode);
    if (destIndex > boardIndex) {
      return { endIndex: destIndex, endsEarly: destIndex < codes.length - 1 };
    }
    if ((route.beyond || []).indexOf(destCode) >= 0) {
      return { endIndex: codes.length - 1, endsEarly: false };
    }
    return null;
  }

  // Match the tracked train inside one station's prediction list.
  // predictions: [{ dest, plat, timeMs }]; target: { dest, expectedMs }.
  // Same destination, closest predicted time within the window; else null
  // (train disappeared from predictions).
  function matchTrain(predictions, target, windowMs) {
    var win = windowMs || 8 * 60 * 1000;
    var best = null;
    (predictions || []).forEach(function (p) {
      if (p.dest !== target.dest || !isFinite(p.timeMs)) return;
      // Optional plausibility bounds: a downstream prediction that would
      // imply an impossibly fast journey is a different (earlier) train,
      // not ours, however close it looks. The API lists only the next
      // few trains per station, so our train may legitimately be absent
      // from a far-downstream list; no match beats a wrong match.
      if (target.minTimeMs != null && p.timeMs < target.minTimeMs) return;
      if (target.maxTimeMs != null && p.timeMs > target.maxTimeMs) return;
      var diff = Math.abs(p.timeMs - target.expectedMs);
      if (diff <= win && (!best || diff < best.diff)) best = { train: p, diff: diff };
    });
    return best ? best.train : null;
  }

  // Scheduled minutes between two stations from route weights.
  function scheduledMinutes(route, fromIndex, toIndex) {
    var mins = 0;
    for (var i = fromIndex; i < toIndex; i++) mins += route.weights[i] || 2;
    return mins;
  }

  // Plausible arrival window at a downstream station for the tracked
  // train: trains can be delayed a lot, but they cannot run the route
  // dramatically faster than scheduled. Anything earlier than 82% of
  // scheduled time from boarding is a different train.
  function plausibleArrivalWindow(route, boardIndex, stationIndex, boardMs) {
    var schedMs = scheduledMinutes(route, boardIndex, stationIndex) * 60 * 1000;
    return {
      minTimeMs: boardMs + schedMs * 0.82,
      maxTimeMs: boardMs + schedMs + 45 * 60 * 1000,
      expectedMs: boardMs + schedMs
    };
  }

  // Boarding anchor guard. A train whose predicted arrival at the
  // boarding station is already well in the past has departed: using
  // that stale time as the journey anchor makes the estimate think
  // the train left minutes ago and skip stations. Within a short
  // dwell grace the train is at the platform now, so anchor to now.
  var BOARD_GRACE_MS = 90 * 1000;
  function boardingAnchor(trainTimeMs, nowMs) {
    if (!isFinite(trainTimeMs)) return { ok: false, reason: 'invalid' };
    if (trainTimeMs >= nowMs) return { ok: true, anchorMs: trainTimeMs, waiting: true };
    if (nowMs - trainTimeMs <= BOARD_GRACE_MS) {
      return { ok: true, anchorMs: nowMs, waiting: false };
    }
    return { ok: false, reason: 'departed' };
  }

  // Expected arrival at a downstream station, from the boarding time plus
  // the route's weighted segment minutes (weights are in minutes).
  function expectedArrivalMs(route, boardIndex, stationIndex, boardTimeMs) {
    var mins = 0;
    for (var i = boardIndex; i < stationIndex; i++) mins += route.weights[i] || 2;
    return boardTimeMs + mins * 60 * 1000;
  }


  // Per-segment schedule: weights are scheduled minutes between stations,
  // split into running time plus station dwell at the arrival end.
  var DWELL_SEC = 25;
  // Departure sequence at intermediate stops: doors close linearly
  // over DOOR_CLOSE_SEC (matching scene.js door animation), then the
  // train holds with doors fully closed for DEPART_HOLD_SEC before it
  // may move. This 'departing' phase is the final slice of the dwell,
  // so total dwell / departure time is unchanged, but position and
  // velocity stay exactly frozen through close + hold.
  var DOOR_CLOSE_SEC = 2.4;
  var DEPART_HOLD_SEC = 2;
  var DEPARTING_SEC = DOOR_CLOSE_SEC + DEPART_HOLD_SEC;
  function segmentSchedule(route) {
    return route.weights.map(function (w) {
      return { runningSec: Math.max(30, w * 60 - DWELL_SEC), dwellSec: DWELL_SEC };
    });
  }
  // Ease in/out near stations: smoothstep position, derivative speed.
  // Speed is exactly zero at both ends of a segment, so the world can
  // come to a complete stop at every station instead of creeping.
  function easeSegment(frac) {
    var f = clamp01(frac);
    var pos = f * f * (3 - 2 * f);
    return { position: pos, speedRatio: 4 * f * (1 - f) };
  }
  // Constant-acceleration speed profile: speed rises LINEARLY
  // from 0 to the line maximum, cruises, then falls linearly to
  // 0 at the next station. Position is the exact integral, and
  // the area under the velocity curve is normalised to 1, so
  // segment timing / chosen focus duration never changes.
  var SPEED_PROFILES = {
    hsr: { maxSpeedKmh: 350, accelFrac: 0.18, brakeFrac: 0.22,
      visualMaxUnits: 24 },
    hyperloop: { maxSpeedKmh: 1000, accelFrac: 0.12,
      brakeFrac: 0.18, visualMaxUnits: 42 }
  };
  function easeSegmentLinear(frac, accelFrac, brakeFrac, maxSpeedKmh) {
    var f = clamp01(frac);
    var a = accelFrac, d = brakeFrac;
    var peak = 1 / (1 - (a + d) / 2); // area under velocity = 1
    var pos, vel, speedPhase;
    if (f < a) {
      vel = peak * f / a; pos = peak * f * f / (2 * a);
      speedPhase = 'accelerating';
    } else if (f > 1 - d) {
      var g = 1 - f;
      vel = peak * g / d;
      pos = 1 - peak * g * g / (2 * d);
      speedPhase = 'braking';
    } else {
      vel = peak;
      pos = peak * a / 2 + peak * (f - a);
      speedPhase = 'cruising';
    }
    var ratio = vel / peak;
    return { position: clamp01(pos), speedRatio: ratio,
      speedKmh: ratio * (maxSpeedKmh || 0), speedPhase: speedPhase };
  }
  function easeSegmentHsr(frac) {
    var c = SPEED_PROFILES.hsr;
    return easeSegmentLinear(frac, c.accelFrac, c.brakeFrac,
      c.maxSpeedKmh);
  }
  function easeSegmentHyperloop(frac) {
    var c = SPEED_PROFILES.hyperloop;
    return easeSegmentLinear(frac, c.accelFrac, c.brakeFrac,
      c.maxSpeedKmh);
  }

  // Classic-mode motion profile. Each weighted segment is running time
  // plus a station dwell at its arrival end (except the terminus), so
  // velocity eases to exactly zero and stays zero while stopped.
  // durationSec is the chosen classic session length: it converts the
  // fixed real-second departure sequence (2.4s door close + 2s hold)
  // into a progress fraction. The dwell tail splits into doors-open
  // 'dwell' then 'departing' (close + hold, velocity 0, position
  // frozen); running only resumes in the next segment, i.e. the train
  // departs 2 seconds after the doors are fully closed.
  function classicMotion(progress, stationCount, weights, durationSec, profile) {
    var seg = segmentAt(progress, stationCount, weights);
    var segments = stationCount - 1;
    var w = (weights && weights.length === segments) ? weights : null;
    var total = w ? w.reduce(function (a, b) { return a + b; }, 0) : segments;
    var done = 0;
    for (var i = 0; i < seg.nextIndex - 1; i++) done += w ? w[i] : 1;
    var segWeight = w ? w[seg.nextIndex - 1] : 1;
    var totalSec = isFinite(durationSec) && durationSec > 0
      ? durationSec : DEFAULT_FOCUS_MINUTES * 60;
    var segmentSec = totalSec * segWeight / total;
    if (seg.arrived) {
      return { phase: 'arrived', velocityRatio: 0, segmentProgress: 1,
        positionProgress: 1, nextIndex: seg.nextIndex,
        currentIndex: stationCount - 1, rawSegmentProgress: 1,
        segmentSec: segmentSec, runningSec: segmentSec,
        dwellSec: 0, departingSec: 0, speedKmh: 0,
        speedPhase: 'stopped' };
    }
    var isLast = seg.nextIndex === stationCount - 1;
    var dwellFrac = isLast ? 0
      : Math.min(0.3, DWELL_SEC / Math.max(60, segWeight * 60));
    if (!isLast) {
      // Short chosen durations compress the proportional dwell below
      // the fixed close+hold sequence (doors would never fully open).
      // Expand the dwell tail so doors-open time survives, capped at
      // 45% of the segment so running still dominates. In accelerated
      // test durations the cap wins and the split scales down instead.
      var minDwellSec = DEPARTING_SEC + 3;
      dwellFrac = Math.min(0.45,
        Math.max(dwellFrac, minDwellSec / Math.max(1, segmentSec)));
    }
    var dwellSec = dwellFrac * segmentSec;
    var departingSec = isLast ? 0
      : Math.min(DEPARTING_SEC, dwellSec * 0.75);
    var departingFrac = segmentSec > 0 ? departingSec / segmentSec : 0;
    var raw = seg.segmentProgress;
    if (raw >= 1 - dwellFrac) {
      var departing = raw >= 1 - departingFrac;
      return { phase: departing ? 'departing' : 'dwell',
        velocityRatio: 0, segmentProgress: 1,
        positionProgress: clamp01((done + segWeight) / total),
        nextIndex: seg.nextIndex, currentIndex: seg.nextIndex,
        rawSegmentProgress: raw, segmentSec: segmentSec,
        runningSec: segmentSec - dwellSec,
        dwellSec: dwellSec, departingSec: departingSec,
        speedKmh: 0, speedPhase: 'stopped' };
    }
    var eased = (profile === 'hsr' ? easeSegmentHsr
      : profile === 'hyperloop' ? easeSegmentHyperloop
      : easeSegment)(raw / (1 - dwellFrac));
    return { phase: 'running', velocityRatio: eased.speedRatio,
      segmentProgress: eased.position,
      positionProgress: clamp01((done + segWeight * eased.position) / total),
      nextIndex: seg.nextIndex, currentIndex: seg.nextIndex - 1,
      rawSegmentProgress: raw, segmentSec: segmentSec,
      runningSec: segmentSec - dwellSec,
      dwellSec: dwellSec, departingSec: departingSec,
      speedKmh: eased.speedKmh || 0,
      speedPhase: eased.speedPhase || 'running' };
  }
  // Smooth-correct an anchor when a fresh poll shifts the prediction:
  // move part-way toward the new time, capped, instead of jumping.
  function smoothAnchorMs(oldMs, newMs, alpha, capMs) {
    if (!isFinite(oldMs)) return newMs;
    var a = alpha == null ? 0.45 : alpha;
    var shift = (newMs - oldMs) * a;
    var cap = capMs == null ? 90 * 1000 : capMs;
    if (shift > cap) shift = cap;
    if (shift < -cap) shift = -cap;
    return oldMs + shift;
  }
  // Real-train polling cadence. The tracked train is re-anchored every
  // 15 seconds (at most two station queries per poll, sent sequentially)
  // so position estimates refine from fresh predictions instead of
  // drifting for half a minute between anchors. Errors back off
  // exponentially from 30s to a 2-minute cap, respecting API limits;
  // segment-time interpolation carries the journey between polls.
  var REAL_POLL_INTERVAL_MS = 15000;
  var REAL_POLL_MAX_BACKOFF_MS = 120000;
  function realPollDelayMs(pollErrors) {
    if (!pollErrors || pollErrors < 1) return REAL_POLL_INTERVAL_MS;
    return Math.min(REAL_POLL_MAX_BACKOFF_MS,
      30000 * Math.pow(2, pollErrors - 1));
  }
  // Cap how far one poll may shift an anchor, scaled by the time since
  // the last anchor update: at the 15s cadence a single poll can move
  // an anchor by at most 6s, so fresher predictions refine the position
  // gradually over several polls instead of jumping it.
  function anchorCorrectionCapMs(elapsedMs) {
    if (!isFinite(elapsedMs) || elapsedMs <= 0) return 5000;
    return Math.max(5000, Math.min(30000, elapsedMs * 0.4));
  }
  function isStaleData(lastOkMs, nowMs) {
    // ~3 missed 15s poll cycles without a successful update.
    return !lastOkMs || (nowMs - lastOkMs) > 50000;
  }

  // Interpolate journey position from anchor arrival times.
  // anchors: { stationIndex: arrivalMs } with at least board and end.
  // Returns phase waiting | riding | arrived, progress 0..1 across the
  // boarded span, nextIndex and segmentProgress for the scene/announcements.
  function estimateRealProgress(route, boardIndex, endIndex, anchors, nowMs) {
    var times = [];
    var known = Object.keys(anchors).map(Number).sort(function (a, b) { return a - b; });
    for (var i = boardIndex; i <= endIndex; i++) {
      if (anchors[i] != null) { times[i] = anchors[i]; continue; }
      var prev = null, next = null;
      known.forEach(function (k) {
        if (k < i) prev = k;
        if (k > i && next === null) next = k;
      });
      if (prev === null || next === null) { times[i] = null; continue; }
      var spanWeight = 0, partWeight = 0, j;
      for (j = prev; j < next; j++) spanWeight += route.weights[j] || 2;
      for (j = prev; j < i; j++) partWeight += route.weights[j] || 2;
      times[i] = anchors[prev] + (anchors[next] - anchors[prev]) *
        (spanWeight ? partWeight / spanWeight : 0);
    }
    var boardMs = times[boardIndex];
    var endMs = times[endIndex];
    if (nowMs < boardMs) {
      return { phase: 'waiting', progress: 0, nextIndex: boardIndex,
        currentIndex: boardIndex, velocityRatio: 0, speedRatio: 0,
        segmentProgress: 0, boardMs: boardMs, endMs: endMs, times: times };
    }
    if (nowMs >= endMs) {
      return { phase: 'arrived', progress: 1, nextIndex: endIndex,
        currentIndex: endIndex, velocityRatio: 0, speedRatio: 0,
        segmentProgress: 1, boardMs: boardMs, endMs: endMs, times: times };
    }
    var totalWeight = 0, doneWeight = 0;
    for (var s2 = boardIndex; s2 < endIndex; s2++) totalWeight += route.weights[s2] || 2;
    for (var k2 = boardIndex; k2 < endIndex; k2++) {
      if (nowMs < times[k2 + 1]) {
        // Anchors are arrival times: the train dwells at station k2
        // after arriving, then runs to k2+1. Velocity is exactly zero
        // during the dwell, easing in/out either side of it.
        var segMs = Math.max(1, times[k2 + 1] - times[k2]);
        var dwellMs = Math.min(DWELL_SEC * 1000, segMs * 0.4);
        var departMs = times[k2] + dwellMs;
        if (nowMs < departMs) {
          // Final DEPARTING_SEC before departure: doors close over
          // DOOR_CLOSE_SEC, then hold fully closed for
          // DEPART_HOLD_SEC. Position/velocity stay frozen; the
          // train only starts moving at departMs.
          var departingStartMs = Math.max(times[k2],
            departMs - DEPARTING_SEC * 1000);
          return { phase: nowMs >= departingStartMs ? 'departing' : 'dwell',
            progress: clamp01(doneWeight / totalWeight),
            nextIndex: k2 + 1, currentIndex: k2, segmentProgress: 0,
            rawSegmentProgress: 0, speedRatio: 0, velocityRatio: 0,
            departMs: departMs, departingStartMs: departingStartMs,
            boardMs: boardMs, endMs: endMs, times: times };
        }
        var segFrac = (nowMs - departMs) / Math.max(1, times[k2 + 1] - departMs);
        var eased = easeSegment(segFrac);
        doneWeight += (route.weights[k2] || 2) * eased.position;
        return { phase: 'riding', progress: clamp01(doneWeight / totalWeight),
          nextIndex: k2 + 1, currentIndex: k2, segmentProgress: eased.position,
          rawSegmentProgress: clamp01(segFrac), speedRatio: eased.speedRatio,
          velocityRatio: eased.speedRatio,
          boardMs: boardMs, endMs: endMs, times: times };
      }
      doneWeight += route.weights[k2] || 2;
    }
    return { phase: 'arrived', progress: 1, nextIndex: endIndex,
      segmentProgress: 1, boardMs: boardMs, endMs: endMs, times: times };
  }

  // Station sign timing: the main sign stays on the current/departure
  // station through waiting, dwell and the early part of a segment, with
  // the next station shown separately and labelled. Only in the final
  // portion of the segment (aligned with the approaching announcement)
  // does the main sign transition to the next station.
  var APPROACHING_FRACTION = 0.8;
  function stationSignState(phase, currentIndex, nextIndex, segmentProgress, endIndex) {
    var end = endIndex == null ? nextIndex : endIndex;
    var labelledNext = null;
    if (nextIndex > currentIndex && nextIndex <= end) labelledNext = nextIndex;
    else if (currentIndex + 1 <= end) labelledNext = currentIndex + 1;
    if (phase === 'arrived' || phase === 'break' || phase === 'breakDone') {
      return { mainIndex: end, mainLabel: '終點站', labelledNextIndex: null,
        approaching: false };
    }
    if (phase === 'waiting') {
      return { mainIndex: currentIndex, mainLabel: '上車站',
        labelledNextIndex: labelledNext, approaching: false };
    }
    if (phase === 'idle') {
      return { mainIndex: currentIndex, mainLabel: '出發站',
        labelledNextIndex: labelledNext, approaching: false };
    }
    if (phase === 'boarding' || phase === 'dwell') {
      return { mainIndex: currentIndex, mainLabel: '已到站',
        labelledNextIndex: labelledNext, approaching: false };
    }
    if (phase === 'departing') {
      // Doors closing / closed-hold at the current station: main sign
      // stays here, next station remains separately labelled.
      return { mainIndex: currentIndex, mainLabel: '即將開車',
        labelledNextIndex: labelledNext, approaching: false };
    }
    // running / paused / disrupted
    if (labelledNext !== null && clamp01(segmentProgress || 0) >= APPROACHING_FRACTION) {
      return { mainIndex: labelledNext, mainLabel: '即將到達',
        labelledNextIndex: labelledNext, approaching: true };
    }
    return { mainIndex: currentIndex, mainLabel: '本站',
      labelledNextIndex: labelledNext, approaching: false };
  }

  // Scene scroll speed in units/sec, derived from the segment's scene
  // distance divided by its running duration, so track, poles and OSM
  // scenery all move at the same rate the journey progress implies.
  // (Previously the track scrolled at a fixed 23 units/sec while OSM
  // scenery moved at ~6-10, which felt like flying past stations.)
  var SCENE_TRAVEL_UNITS = 9000;
  function sceneSpeedUnits(route, currentIndex, velocityRatio, segmentDurationSec, train) {
    var total = route.weights.reduce(function (a, b) { return a + b; }, 0);
    var w = route.weights[currentIndex] || 2;
    var runningSec = segmentDurationSec && segmentDurationSec > 0
      ? segmentDurationSec : Math.max(30, w * 60 - DWELL_SEC);
    var segmentUnits = SCENE_TRAVEL_UNITS * w / total;
    // Speed lines: scenery speed is mapped directly from the
    // displayed km/h ratio (350 / 1000 km/h cruise = visualMaxUnits)
    // so acceleration, cruise and braking read exactly as the
    // speedometer shows, whatever focus duration was chosen.
    // The mapping is compressed (24 / 42 units) rather than literal
    // scale, which would strobe at 1000 km/h.
    var speedSrc = train && train.maxSpeedKmh ? train
      : (!train && route.maxSpeedKmh ? route : null);
    if (speedSrc) {
      return speedSrc.visualMaxUnits * clamp01(velocityRatio || 0);
    }
    // velocityRatio is normalised ease derivative (max 1); the true
    // derivative of smoothstep peaks at 1.5x the average speed.
    return segmentUnits * 1.5 * clamp01(velocityRatio || 0) / runningSec;
  }

  // ----- real route alignment (OSM route relations) -----
  // Points are [eastM, northM, typeCode] relative to the first station.
  // typeCode: 0 atgrade, 1 elevated, 2 tunnel, 3 cutting, 4 embankment,
  // classified from OSM tunnel/bridge/layer tags plus documented known
  // characteristics; indicative, not survey-accurate.
  var SECTION_TYPES = ['atgrade', 'elevated', 'tunnel', 'cutting', 'embankment'];
  var SECTION_ELEV_Y = { atgrade: 0, elevated: -4.2, tunnel: 0, cutting: 0, embankment: -2.2 };
  function alignmentIndex(data) {
    var pts = (data.points || []).map(function (p) {
      return { x: p[0], y: p[1], type: SECTION_TYPES[p[2]] || 'atgrade' };
    });
    var cum = [0];
    for (var i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    }
    var lengthM = cum[cum.length - 1] || 0;
    // Smoothed vertical profile: world drops below the train on elevated
    // sections, easing over roughly +/-90 m so portals/ramps are gradual.
    var elev = pts.map(function (p, idx) {
      var sum = 0, wsum = 0;
      for (var j = 0; j < pts.length; j++) {
        var d = Math.abs(cum[j] - cum[idx]);
        if (d > 90) continue;
        var w = 1 - d / 90;
        sum += SECTION_ELEV_Y[pts[j].type] * w;
        wsum += w;
      }
      return wsum ? sum / wsum : 0;
    });
    function sample(chainageM) {
      var s = Math.max(0, Math.min(lengthM, chainageM || 0));
      var lo = 0, hi = cum.length - 1;
      while (lo < hi - 1) {
        var mid = (lo + hi) >> 1;
        if (cum[mid] <= s) lo = mid; else hi = mid;
      }
      var segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
      var t = (s - cum[lo]) / segLen;
      var x = pts[lo].x + (pts[lo + 1].x - pts[lo].x) * t;
      var y = pts[lo].y + (pts[lo + 1].y - pts[lo].y) * t;
      // Heading from a +/-25 m lookahead window so curves turn smoothly
      // instead of snapping at polyline vertices.
      var a = samplePoint(Math.max(0, s - 25));
      var b = samplePoint(Math.min(lengthM, s + 25));
      var hx = b.x - a.x, hy = b.y - a.y;
      var hl = Math.hypot(hx, hy) || 1;
      return {
        x: x, y: y, chainageM: s,
        headingX: hx / hl, headingY: hy / hl,
        type: pts[lo].type,
        elevY: elev[lo] + (elev[lo + 1] - elev[lo]) * t
      };
    }
    function samplePoint(s) {
      var lo = 0, hi = cum.length - 1;
      while (lo < hi - 1) {
        var mid = (lo + hi) >> 1;
        if (cum[mid] <= s) lo = mid; else hi = mid;
      }
      var segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
      var t = (s - cum[lo]) / segLen;
      return {
        x: pts[lo].x + (pts[lo + 1].x - pts[lo].x) * t,
        y: pts[lo].y + (pts[lo + 1].y - pts[lo].y) * t
      };
    }
    function stationType(stationIndex) {
      var centre = (data.stationChainageM || [])[stationIndex];
      if (centre == null) return 'atgrade';
      var byType = {};
      for (var i = 0; i < pts.length - 1; i++) {
        var mid = (cum[i] + cum[i + 1]) / 2;
        if (Math.abs(mid - centre) <= 70) {
          byType[pts[i].type] = (byType[pts[i].type] || 0) + (cum[i + 1] - cum[i]);
        }
      }
      var best = 'atgrade', bestLen = -1;
      Object.keys(byType).forEach(function (k) {
        if (byType[k] > bestLen) { bestLen = byType[k]; best = k; }
      });
      return best;
    }
    function sectionLengths() {
      var byType = {};
      for (var i = 0; i < pts.length - 1; i++) {
        byType[pts[i].type] = (byType[pts[i].type] || 0) + (cum[i + 1] - cum[i]);
      }
      return byType;
    }
    return {
      lengthM: lengthM,
      stationChainageM: (data.stationChainageM || []).slice(),
      pointCount: pts.length,
      sample: sample, stationType: stationType, sectionLengths: sectionLengths
    };
  }
  function chainageForSegment(stationChainageM, fromIndex, toIndex, fraction) {
    var a = stationChainageM[fromIndex];
    var b = stationChainageM[toIndex];
    if (a == null) return 0;
    if (b == null) return a;
    return a + (b - a) * clamp01(fraction || 0);
  }

  return {
    ROUTES: ROUTES, TRAINS: TRAINS, trainUnlocked: trainUnlocked,
    defaultTrainForRoute: defaultTrainForRoute,
    DEST_NAMES: DEST_NAMES, station: station,
    SECTION_TYPES: SECTION_TYPES, alignmentIndex: alignmentIndex,
    chainageForSegment: chainageForSegment,
    SCENE_TRAVEL_UNITS: SCENE_TRAVEL_UNITS, sceneSpeedUnits: sceneSpeedUnits,
    APPROACHING_FRACTION: APPROACHING_FRACTION,
    stationSignState: stationSignState,
    clamp01: clamp01, segmentAt: segmentAt, formatClock: formatClock,
    hkDateKey: hkDateKey, computeStats: computeStats, parseHkTime: parseHkTime,
    planRealJourney: planRealJourney, matchTrain: matchTrain,
    scheduledMinutes: scheduledMinutes,
    plausibleArrivalWindow: plausibleArrivalWindow,
    boardingAnchor: boardingAnchor, BOARD_GRACE_MS: BOARD_GRACE_MS,
    expectedArrivalMs: expectedArrivalMs, estimateRealProgress: estimateRealProgress,
    nextUnlockPrice: nextUnlockPrice, segmentSchedule: segmentSchedule,
    easeSegment: easeSegment, easeSegmentHsr, easeSegmentHyperloop,
    easeSegmentLinear: easeSegmentLinear, SPEED_PROFILES: SPEED_PROFILES,
    classicMotion: classicMotion,
    FOCUS_MIN_MINUTES: FOCUS_MIN_MINUTES,
    FOCUS_MAX_MINUTES: FOCUS_MAX_MINUTES,
    DEFAULT_FOCUS_MINUTES: DEFAULT_FOCUS_MINUTES,
    FOCUS_PRESETS: FOCUS_PRESETS, clampFocusMinutes: clampFocusMinutes,
    DWELL_SEC: DWELL_SEC, DOOR_CLOSE_SEC: DOOR_CLOSE_SEC,
    DEPART_HOLD_SEC: DEPART_HOLD_SEC, DEPARTING_SEC: DEPARTING_SEC,
    smoothAnchorMs: smoothAnchorMs, isStaleData: isStaleData,
    REAL_POLL_INTERVAL_MS: REAL_POLL_INTERVAL_MS,
    REAL_POLL_MAX_BACKOFF_MS: REAL_POLL_MAX_BACKOFF_MS,
    realPollDelayMs: realPollDelayMs,
    anchorCorrectionCapMs: anchorCorrectionCapMs
  };
});
