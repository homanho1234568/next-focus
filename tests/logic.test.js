// Run: node tests/logic.test.js
'use strict';
const assert = require('assert');
const L = require('../logic.js');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log('ok -', name); }

check('routes have ordered stations and no fixed session minutes', () => {
  assert.strictEqual(L.ROUTES.length, 8);
  L.ROUTES.forEach(r => {
    assert.strictEqual(r.minutes, undefined);
    assert.ok(r.note.includes('自選 5 至 60 分鐘'), r.id + ' note');
    assert.ok(r.stations.length >= 3);
    r.stations.forEach(s => { assert.ok(s.zh && s.en && s.code); });
  });
  const tcl = L.ROUTES.find(r => r.line === 'TCL');
  assert.deepStrictEqual(tcl.stations.map(s => s.code),
    ['TCW', 'TUC', 'TCE', 'SUN', 'TSY', 'LAK', 'NAC', 'OLY', 'KOW', 'HOK']);
  assert.strictEqual(tcl.stations[1].zh, '東涌');
  assert.strictEqual(tcl.stations[9].en, 'Hong Kong');
  assert.ok(tcl.stations[0].future && tcl.stations[2].future);
  assert.ok(!tcl.stations[1].future);
  assert.strictEqual(tcl.color, '#F7943E');
  assert.strictEqual(tcl.line, 'TCL');
  assert.strictEqual(tcl.dir, 'DOWN');
  const ids = L.ROUTES.map(r => r.line);
  assert.deepStrictEqual(ids, ['EAL', 'TCL', 'TWL', 'KTL', 'ISL', 'HSR', 'HYP', 'HFS']);
  assert.strictEqual(L.ROUTES[0].stations[0].zh, '紅磡');
  L.ROUTES.forEach(r => assert.strictEqual(r.weights.length, r.stations.length - 1));
});

check('segmentAt maps progress to next station', () => {
  assert.deepStrictEqual(L.segmentAt(0, 8), { nextIndex: 1, segmentProgress: 0, arrived: false });
  const mid = L.segmentAt(0.5, 8);
  assert.strictEqual(mid.nextIndex, 4);
  assert.ok(Math.abs(mid.segmentProgress - 0.5) < 1e-9);
  // weighted: first segment is half the journey
  const w = L.segmentAt(0.25, 3, [2, 2]);
  assert.strictEqual(w.nextIndex, 1);
  assert.ok(Math.abs(w.segmentProgress - 0.5) < 1e-9);
  assert.strictEqual(L.segmentAt(0.75, 3, [2, 2]).nextIndex, 2);
  assert.strictEqual(L.segmentAt(1, 8).arrived, true);
  assert.strictEqual(L.segmentAt(2, 8).arrived, true);
  assert.strictEqual(L.segmentAt(-1, 8).nextIndex, 1);
});

check('formatClock', () => {
  assert.strictEqual(L.formatClock(1500), '25:00');
  assert.strictEqual(L.formatClock(61), '01:01');
  assert.strictEqual(L.formatClock(0), '00:00');
  assert.strictEqual(L.formatClock(-5), '00:00');
  assert.strictEqual(L.formatClock(59.2), '01:00');
});

check('stats: today, total, streak across HK midnight', () => {
  const now = new Date('2026-12-22T14:00:00Z'); // 22:00 HKT
  const sessions = [
    { minutes: 25, finishedAt: '2026-12-22T13:00:00Z' },
    { minutes: 25, finishedAt: '2026-12-21T13:00:00Z' },
    { minutes: 25, finishedAt: '2026-12-20T13:00:00Z' },
    { minutes: 25, finishedAt: '2026-12-18T13:00:00Z' }
  ];
  const s = L.computeStats(sessions, now);
  assert.strictEqual(s.todayCount, 1);
  assert.strictEqual(s.todayMinutes, 25);
  assert.strictEqual(s.totalMinutes, 100);
  assert.strictEqual(s.streak, 3);
  assert.strictEqual(L.computeStats([], now).streak, 0);
});

check('destination names cover API termini', () => {
  ['SHS', 'LOW', 'LMC', 'ADM', 'CEN', 'TSW', 'KET', 'CHW', 'HOK', 'TUC', 'WHA', 'TIK'].forEach(c => {
    assert.ok(L.DEST_NAMES[c], c);
  });
});

check('unlock price ladder 1/3/5/7/9 by purchase order, migration by count', () => {
  const free = 'eal-huh-tap';
  assert.strictEqual(L.nextUnlockPrice([free], free), 1);
  assert.strictEqual(L.nextUnlockPrice([free, 'tcl-tuc-hok'], free), 3);
  assert.strictEqual(L.nextUnlockPrice([free, 'tcl-tuc-hok', 'twl-tsw-jor'], free), 5);
  assert.strictEqual(L.nextUnlockPrice([free, 'a', 'b', 'c'], free), 7);
  assert.strictEqual(L.nextUnlockPrice([free, 'a', 'b', 'c', 'd'], free), 9);
  // existing data with two paid lines already unlocked: next is 5, no retro-charge
  assert.strictEqual(L.nextUnlockPrice(['x', 'y'], free), 5);
  assert.strictEqual(L.nextUnlockPrice([], free), 1);
});

check('parseHkTime reads API local time as UTC+8', () => {
  assert.strictEqual(new Date(L.parseHkTime('2026-12-22 22:37:35')).toISOString(),
    '2026-12-22T14:37:35.000Z');
  assert.ok(isNaN(L.parseHkTime('nonsense')));
});

check('planRealJourney: beyond, early terminus, not boardable', () => {
  const eal = L.ROUTES[0];
  assert.deepStrictEqual(L.planRealJourney(eal, 0, 'LOW'), { endIndex: 10, endsEarly: false });
  assert.deepStrictEqual(L.planRealJourney(eal, 0, 'SHS'), { endIndex: 10, endsEarly: false });
  assert.deepStrictEqual(L.planRealJourney(eal, 0, 'FAN'), { endIndex: 9, endsEarly: true });
  assert.deepStrictEqual(L.planRealJourney(eal, 0, 'SHT'), { endIndex: 4, endsEarly: true });
  assert.strictEqual(L.planRealJourney(eal, 3, 'KOT'), null);
  assert.strictEqual(L.planRealJourney(eal, 0, 'ADM'), null);
  const tcl = L.ROUTES[1];
  assert.deepStrictEqual(L.planRealJourney(tcl, 2, 'HOK'), { endIndex: 9, endsEarly: false });
});

check('matchTrain follows the same slot, disappearance returns null', () => {
  const t0 = L.parseHkTime('2026-12-22 23:00:00');
  const preds = [
    { dest: 'LOW', plat: '1', timeMs: t0 + 2 * 60000 },
    { dest: 'LOW', plat: '1', timeMs: t0 + 8 * 60000 },
    { dest: 'SHS', plat: '1', timeMs: t0 + 5 * 60000 }
  ];
  // normal: closest same-destination prediction
  assert.strictEqual(L.matchTrain(preds, { dest: 'LOW', expectedMs: t0 + 7 * 60000 }).timeMs,
    t0 + 8 * 60000);
  // delay: prediction slipped 4 minutes, still matched within window
  const delayed = [{ dest: 'LOW', plat: '1', timeMs: t0 + 12 * 60000 }];
  assert.strictEqual(L.matchTrain(delayed, { dest: 'LOW', expectedMs: t0 + 8 * 60000 }).timeMs,
    t0 + 12 * 60000);
  // disappearance: no same-destination train near the expected slot
  assert.strictEqual(L.matchTrain(preds, { dest: 'LMC', expectedMs: t0 + 8 * 60000 }), null);
  assert.strictEqual(L.matchTrain([], { dest: 'LOW', expectedMs: t0 }), null);
  assert.strictEqual(L.matchTrain(
    [{ dest: 'LOW', plat: '1', timeMs: t0 + 40 * 60000 }],
    { dest: 'LOW', expectedMs: t0 }), null);
});

check('estimateRealProgress: waiting, riding, delay extends, arrived', () => {
  const eal = L.ROUTES[0];
  const t0 = L.parseHkTime('2026-12-22 23:00:00');
  const end = L.expectedArrivalMs(eal, 0, 7, t0);
  assert.strictEqual(end - t0, 27 * 60000);
  const anchors = { 0: t0, 7: end };
  assert.strictEqual(L.estimateRealProgress(eal, 0, 7, anchors, t0 - 60000).phase, 'waiting');
  const mid = L.estimateRealProgress(eal, 0, 7, anchors, t0 + 7 * 60000);
  assert.strictEqual(mid.phase, 'dwell'); // just arrived Kowloon Tong (3+4=7)
  assert.strictEqual(mid.currentIndex, 2);
  assert.strictEqual(mid.nextIndex, 3); // then heading to Tai Wai
  assert.strictEqual(mid.velocityRatio, 0);
  assert.ok(mid.progress > 0.2 && mid.progress < 0.32);
  // delay: end anchor slips 6 minutes, journey not arrived at old end
  const delayed = { 0: t0, 7: end + 6 * 60000 };
  assert.strictEqual(L.estimateRealProgress(eal, 0, 7, delayed, end + 60000).phase, 'riding');
  assert.strictEqual(L.estimateRealProgress(eal, 0, 7, delayed, end + 6 * 60000).phase, 'arrived');
  // mid-journey boarding span
  const span = L.estimateRealProgress(eal, 2, 7,
    { 2: t0, 7: L.expectedArrivalMs(eal, 2, 7, t0) }, t0 + 60000);
  assert.strictEqual(span.nextIndex, 3);
  assert.ok(span.progress > 0 && span.progress < 0.2);
});

check('stats exclude abandoned sessions', () => {
  const now = new Date('2026-12-22T14:00:00Z');
  const s = L.computeStats([
    { minutes: 25, finishedAt: '2026-12-22T13:00:00Z' },
    { minutes: 9, abandoned: true, finishedAt: '2026-12-22T12:00:00Z' }
  ], now);
  assert.strictEqual(s.todayCount, 1);
  assert.strictEqual(s.totalMinutes, 25);
});


check('segment schedule, easing, smoothing and stale data', () => {
  const eal = L.ROUTES[0];
  const sched = L.segmentSchedule(eal);
  assert.strictEqual(sched.length, 10);
  assert.strictEqual(sched[0].runningSec + sched[0].dwellSec, 180);
  assert.ok(sched.every(x => x.dwellSec === 25 && x.runningSec >= 30));
  // ease in/out: slow near stations, faster mid-segment, monotonic position
  assert.ok(L.easeSegment(0.05).speedRatio < L.easeSegment(0.5).speedRatio);
  assert.ok(L.easeSegment(0.95).speedRatio < L.easeSegment(0.5).speedRatio);
  assert.ok(L.easeSegment(0.25).position < 0.25);
  assert.ok(L.easeSegment(0.75).position > 0.75);
  // smoothing: partial move toward shifted prediction, capped at 90s
  const t0 = 1000000000000;
  assert.strictEqual(L.smoothAnchorMs(t0, t0 + 60000), t0 + 27000);
  assert.strictEqual(L.smoothAnchorMs(t0, t0 + 3600000), t0 + 90000);
  assert.strictEqual(L.smoothAnchorMs(NaN, t0), t0);
  // stale after ~3 missed 15s poll cycles without a successful poll
  assert.strictEqual(L.isStaleData(t0, t0 + 45000), false);
  assert.strictEqual(L.isStaleData(t0, t0 + 51000), true);
  assert.strictEqual(L.isStaleData(0, t0), true);
  // mocked sequence: prediction slips, smoothed anchor keeps position sane
  const board = L.parseHkTime('2026-12-22 23:00:00');
  let endAnchor = L.expectedArrivalMs(eal, 0, 7, board);
  endAnchor = L.smoothAnchorMs(endAnchor, endAnchor + 6 * 60000);
  const est = L.estimateRealProgress(eal, 0, 7, { 0: board, 7: endAnchor }, board + 10 * 60000);
  assert.strictEqual(est.phase, 'riding');
  assert.ok(est.speedRatio > 0 && est.speedRatio <= 1);
});


check('classic motion: dwell velocity exactly zero, position frozen', () => {
  const eal = L.ROUTES[0];
  const total = eal.weights.reduce((a, b) => a + b, 0);
  // First segment weight 3 of 39: dwell occupies its final portion.
  const dwellStart = (3 / total) * 0.9;
  const dwellEnd = (3 / total) * 0.999;
  const a = L.classicMotion(dwellStart, eal.stations.length, eal.weights);
  const b = L.classicMotion(dwellEnd, eal.stations.length, eal.weights);
  assert.strictEqual(a.phase, 'dwell');
  // Final slice of the dwell tail is 'departing' (door close + hold).
  assert.strictEqual(b.phase, 'departing');
  assert.strictEqual(a.velocityRatio, 0);
  assert.strictEqual(b.velocityRatio, 0);
  assert.strictEqual(a.positionProgress, b.positionProgress);
  assert.strictEqual(a.currentIndex, 1);
  // Departure accelerates from zero, mid-segment is fastest, arrival eases.
  const dep = L.classicMotion(0.001, eal.stations.length, eal.weights);
  const mid = L.classicMotion((3 / total) * 0.43, eal.stations.length, eal.weights);
  const arr = L.classicMotion((3 / total) * 0.82, eal.stations.length, eal.weights);
  assert.strictEqual(dep.phase, 'running');
  assert.ok(dep.velocityRatio < mid.velocityRatio);
  assert.ok(arr.velocityRatio < mid.velocityRatio);
  assert.ok(mid.velocityRatio > 0.9);
  // Position progress is monotonic and reaches 1 only at the terminus.
  let prev = -1;
  for (let i = 0; i <= 100; i++) {
    const m = L.classicMotion(i / 100, eal.stations.length, eal.weights);
    assert.ok(m.positionProgress >= prev);
    assert.ok(m.velocityRatio >= 0 && m.velocityRatio <= 1);
    prev = m.positionProgress;
  }
  assert.strictEqual(L.classicMotion(1, eal.stations.length, eal.weights).velocityRatio, 0);
  assert.strictEqual(L.easeSegment(0).speedRatio, 0);
  assert.strictEqual(L.easeSegment(1).speedRatio, 0);
});

check('real motion: dwell at intermediate station, zero velocity', () => {
  const eal = L.ROUTES[0];
  const t0 = L.parseHkTime('2026-12-22 23:00:00');
  const anchors = { 0: t0, 7: L.expectedArrivalMs(eal, 0, 7, t0) };
  // Arrives Mong Kok East at +3min, dwells 25s: frozen position.
  const d1 = L.estimateRealProgress(eal, 0, 7, anchors, t0 + 3 * 60000 + 5000);
  const d2 = L.estimateRealProgress(eal, 0, 7, anchors, t0 + 3 * 60000 + 20000);
  assert.strictEqual(d1.phase, 'dwell');
  assert.strictEqual(d1.velocityRatio, 0);
  assert.strictEqual(d1.progress, d2.progress);
  assert.strictEqual(d1.currentIndex, 1);
  // After departure it accelerates; before arrival it decelerates.
  const dep = L.estimateRealProgress(eal, 0, 7, anchors, t0 + 3 * 60000 + 40000);
  const mid = L.estimateRealProgress(eal, 0, 7, anchors, t0 + 5 * 60000);
  const arr = L.estimateRealProgress(eal, 0, 7, anchors, t0 + 6 * 60000 + 50000);
  assert.strictEqual(dep.phase, 'riding');
  assert.ok(dep.velocityRatio < mid.velocityRatio);
  assert.ok(arr.velocityRatio < mid.velocityRatio);
  // Waiting and arrived are exactly zero velocity.
  assert.strictEqual(L.estimateRealProgress(eal, 0, 7, anchors, t0 - 60000).velocityRatio, 0);
  assert.strictEqual(L.estimateRealProgress(eal, 0, 7, anchors, anchors[7]).velocityRatio, 0);
});


check('focus duration clamp: 5-60, default only when unset/invalid', () => {
  assert.strictEqual(L.DEFAULT_FOCUS_MINUTES, 25);
  assert.strictEqual(L.FOCUS_MIN_MINUTES, 5);
  assert.strictEqual(L.FOCUS_MAX_MINUTES, 60);
  assert.deepStrictEqual(L.FOCUS_PRESETS, [5, 10, 15, 25, 40, 60]);
  assert.strictEqual(L.clampFocusMinutes(null), 25);
  assert.strictEqual(L.clampFocusMinutes(undefined), 25);
  assert.strictEqual(L.clampFocusMinutes(''), 25);
  assert.strictEqual(L.clampFocusMinutes('nonsense'), 25);
  assert.strictEqual(L.clampFocusMinutes(NaN), 25);
  assert.strictEqual(L.clampFocusMinutes(1), 5);
  assert.strictEqual(L.clampFocusMinutes(5), 5);
  assert.strictEqual(L.clampFocusMinutes('40'), 40);
  assert.strictEqual(L.clampFocusMinutes(40.6), 41);
  assert.strictEqual(L.clampFocusMinutes(60), 60);
  assert.strictEqual(L.clampFocusMinutes(600), 60);
});

check('classic departing: 2.4s close + 2s hold frozen, then running', () => {
  assert.strictEqual(L.DOOR_CLOSE_SEC, 2.4);
  assert.strictEqual(L.DEPART_HOLD_SEC, 2);
  assert.strictEqual(L.DEPARTING_SEC, 4.4);
  const eal = L.ROUTES[0];
  // First segment ends after duration * 3/39 seconds; departing is
  // exactly the final 4.4 real seconds before that, at any chosen
  // duration (progress = elapsed / duration).
  [5, 25, 60].forEach(minutes => {
    const dur = minutes * 60;
    const segEndSec = dur * 3 / 39;
    const at = sec => L.classicMotion(sec / dur, eal.stations.length, eal.weights, dur);
    const before = at(segEndSec - L.DEPARTING_SEC - 0.1);
    const start = at(segEndSec - L.DEPARTING_SEC + 0.1);
    const hold = at(segEndSec - 0.1);
    const after = at(segEndSec + 1);
    assert.strictEqual(before.phase, 'dwell', minutes + 'min before');
    assert.strictEqual(start.phase, 'departing', minutes + 'min start');
    assert.strictEqual(hold.phase, 'departing', minutes + 'min hold');
    assert.strictEqual(start.departingSec, L.DEPARTING_SEC);
    assert.strictEqual(start.velocityRatio, 0);
    assert.strictEqual(hold.velocityRatio, 0);
    // Journey position does not advance through close + hold.
    assert.strictEqual(before.positionProgress, start.positionProgress);
    assert.strictEqual(start.positionProgress, hold.positionProgress);
    assert.strictEqual(start.currentIndex, 1);
    // Only after the hold does the next segment start running.
    assert.strictEqual(after.phase, 'running', minutes + 'min after');
    assert.strictEqual(after.currentIndex, 1);
    assert.strictEqual(after.nextIndex, 2);
  });
  // Shortest segments at 5 minutes still get the full 4.4s sequence
  // plus doors-open dwell (dwell tail expands, capped by segment).
  const twl = L.ROUTES.find(r => r.line === 'TWL');
  const m = L.classicMotion(0.08, twl.stations.length, twl.weights, 300);
  assert.strictEqual(m.departingSec, L.DEPARTING_SEC);
  assert.ok(m.dwellSec >= L.DEPARTING_SEC + 3, 'dwell ' + m.dwellSec);
  // Accelerated test durations scale the split down, never break it.
  const fast = L.classicMotion(0.07, eal.stations.length, eal.weights, 16);
  assert.ok(fast.departingSec > 0 && fast.departingSec < L.DEPARTING_SEC);
  assert.ok(['dwell', 'departing'].includes(fast.phase));
  // Default duration when omitted matches the default minutes.
  const dflt = L.classicMotion(0.07, eal.stations.length, eal.weights);
  const expl = L.classicMotion(0.07, eal.stations.length, eal.weights,
    L.DEFAULT_FOCUS_MINUTES * 60);
  assert.strictEqual(dflt.phase, expl.phase);
  assert.strictEqual(dflt.departingSec, L.DEPARTING_SEC);
});

check('real departing: last 4.4s before departMs, frozen, then riding', () => {
  const eal = L.ROUTES[0];
  const t0 = L.parseHkTime('2026-12-22 23:00:00');
  const anchors = { 0: t0, 7: L.expectedArrivalMs(eal, 0, 7, t0) };
  // Arrives Mong Kok East at +180s, dwell 25s, departs +205s;
  // departing starts at +200.6s (2.4s close + 2s closed hold).
  const at = sec => L.estimateRealProgress(eal, 0, 7, anchors, t0 + sec * 1000);
  assert.strictEqual(at(200.5).phase, 'dwell');
  const start = at(200.6);
  assert.strictEqual(start.phase, 'departing');
  assert.strictEqual(start.departingStartMs, t0 + 200600);
  assert.strictEqual(start.departMs, t0 + 205000);
  assert.strictEqual(start.currentIndex, 1);
  assert.strictEqual(start.nextIndex, 2);
  assert.strictEqual(start.velocityRatio, 0);
  const hold = at(204.9);
  assert.strictEqual(hold.phase, 'departing');
  assert.strictEqual(hold.progress, start.progress);
  assert.strictEqual(hold.progress, at(190).progress);
  assert.strictEqual(at(205).phase, 'riding');
  // Sign during departing: current station, labelled next.
  const sign = L.stationSignState('departing', 1, 2, 0, 7);
  assert.strictEqual(sign.mainIndex, 1);
  assert.strictEqual(sign.mainLabel, '即將開車');
  assert.strictEqual(sign.labelledNextIndex, 2);
  // Classic shape (current === next === dwell station) signs the same.
  const classicSign = L.stationSignState('departing', 1, 1, 1, 7);
  assert.strictEqual(classicSign.mainIndex, 1);
  assert.strictEqual(classicSign.mainLabel, '即將開車');
  assert.strictEqual(classicSign.labelledNextIndex, 2);
});

check('station sign: Hung Hom stays main until approaching Mong Kok East', () => {
  const eal = L.ROUTES[0];
  assert.strictEqual(eal.stations[0].zh, '紅磡');
  assert.strictEqual(eal.stations[1].zh, '旺角東');
  // Waiting and dwell: main is current station, next labelled separately.
  let sign = L.stationSignState('waiting', 0, 1, 0, 7);
  assert.strictEqual(sign.mainIndex, 0);
  assert.strictEqual(sign.labelledNextIndex, 1);
  sign = L.stationSignState('dwell', 0, 1, 0, 7);
  assert.strictEqual(sign.mainIndex, 0);
  assert.strictEqual(sign.mainLabel, '已到站');
  // Early segment (just departed, and up to 79%): still Hung Hom.
  [0, 0.1, 0.5, 0.79].forEach(f => {
    sign = L.stationSignState('running', 0, 1, f, 7);
    assert.strictEqual(sign.mainIndex, 0, 'fraction ' + f);
    assert.strictEqual(sign.labelledNextIndex, 1);
  });
  // Approaching (final portion): main transitions to Mong Kok East.
  sign = L.stationSignState('running', 0, 1, L.APPROACHING_FRACTION, 7);
  assert.strictEqual(sign.mainIndex, 1);
  assert.strictEqual(sign.mainLabel, '即將到達');
  // Paused early segment does not transition.
  sign = L.stationSignState('paused', 0, 1, 0.2, 7);
  assert.strictEqual(sign.mainIndex, 0);
  // Dwell at Mong Kok East, then early next segment stays Mong Kok East.
  sign = L.stationSignState('dwell', 1, 2, 0, 7);
  assert.strictEqual(sign.mainIndex, 1);
  sign = L.stationSignState('running', 1, 2, 0.1, 7);
  assert.strictEqual(sign.mainIndex, 1);
  assert.strictEqual(sign.labelledNextIndex, 2);
  // Arrival at terminus: no labelled next.
  sign = L.stationSignState('arrived', 7, 7, 1, 7);
  assert.strictEqual(sign.mainIndex, 7);
  assert.strictEqual(sign.labelledNextIndex, null);
});

check('real boarding: stale departed train rejected, dwell grace re-anchored', () => {
  const now = L.parseHkTime('2026-12-23 00:00:00');
  // Train predicted 6 minutes ago has departed: cannot board (this stale
  // anchor previously put the estimate at Kowloon Tong within a minute).
  assert.strictEqual(L.boardingAnchor(now - 6 * 60000, now).ok, false);
  assert.strictEqual(L.boardingAnchor(now - 91000, now).ok, false);
  // Within dwell grace: anchor to now, not the stale prediction.
  const grace = L.boardingAnchor(now - 30000, now);
  assert.strictEqual(grace.ok, true);
  assert.strictEqual(grace.anchorMs, now);
  assert.strictEqual(grace.waiting, false);
  // Future train: wait for it.
  const future = L.boardingAnchor(now + 120000, now);
  assert.strictEqual(future.ok, true);
  assert.strictEqual(future.anchorMs, now + 120000);
  assert.strictEqual(future.waiting, true);
});

check('real matching: earlier wrong train at downstream station rejected', () => {
  const eal = L.ROUTES[0];
  const t0 = L.parseHkTime('2026-12-23 00:00:00');
  // Boarding Hung Hom now; Tai Po Market is 27 scheduled minutes away.
  assert.strictEqual(L.scheduledMinutes(eal, 0, 7), 27);
  const win = L.plausibleArrivalWindow(eal, 0, 7, t0);
  assert.ok(win.minTimeMs > t0 + 20 * 60000);
  // Downstream list holds only earlier trains (chosen train not yet in the
  // next-few list): no match, never latch onto the previous train.
  const earlier = [4, 10, 16, 22].map(m => ({
    dest: 'TAP', timeMs: t0 + m * 60000, plat: '1' }));
  assert.strictEqual(L.matchTrain(earlier,
    { dest: 'TAP', expectedMs: t0 + 27 * 60000,
      minTimeMs: win.minTimeMs, maxTimeMs: win.maxTimeMs },
    5 * 60000), null);
  // The correct train, once listed, matches.
  const withOurs = earlier.concat([{ dest: 'TAP', timeMs: t0 + 27 * 60000, plat: '1' }]);
  assert.strictEqual(L.matchTrain(withOurs,
    { dest: 'TAP', expectedMs: t0 + 27 * 60000,
      minTimeMs: win.minTimeMs, maxTimeMs: win.maxTimeMs },
    5 * 60000).timeMs, t0 + 27 * 60000);
  // Mong Kok East: a previous train arriving in 1 minute is implausibly
  // early for a train boarding Hung Hom now (scheduled 3 minutes).
  const mkkWin = L.plausibleArrivalWindow(eal, 0, 1, t0);
  assert.strictEqual(L.matchTrain(
    [{ dest: 'TAP', timeMs: t0 + 60000, plat: '1' }],
    { dest: 'TAP', expectedMs: t0 + 3 * 60000,
      minTimeMs: mkkWin.minTimeMs, maxTimeMs: mkkWin.maxTimeMs },
    90000), null);
});

check('real Hung Hom: 60s wall clock, laggy frames, still first segment', () => {
  const eal = L.ROUTES[0];
  const t0 = L.parseHkTime('2026-12-23 00:00:00');
  const anchors = { 0: t0, 7: L.expectedArrivalMs(eal, 0, 7, t0) };
  // Irregular frame gaps (including 2s stalls): progress is a pure
  // function of wall clock, gaps never multiply it.
  let prevProgress = -1;
  let elapsed = 0;
  const gaps = [16, 250, 2000, 33, 900, 5000, 16, 120, 3000, 700, 16, 4000];
  let gi = 0;
  while (elapsed < 60000) {
    elapsed += gaps[gi++ % gaps.length];
    const est = L.estimateRealProgress(eal, 0, 7, anchors, t0 + Math.min(elapsed, 60000));
    assert.ok(est.progress >= prevProgress, 'monotonic');
    assert.ok(est.currentIndex <= 1 && est.nextIndex <= 1,
      'no station skipping at ' + elapsed + 'ms');
    prevProgress = est.progress;
  }
  const at60 = L.estimateRealProgress(eal, 0, 7, anchors, t0 + 60000);
  assert.strictEqual(at60.currentIndex, 0);
  assert.strictEqual(at60.nextIndex, 1);
  // Sign still shows Hung Hom main with Mong Kok East labelled next.
  const sign = L.stationSignState('running', at60.currentIndex,
    at60.nextIndex, at60.segmentProgress, 7);
  assert.strictEqual(sign.mainIndex, 0);
  assert.strictEqual(sign.labelledNextIndex, 1);
  // Scene speed at 60s is plausible (single digits), not flying.
  const speed = L.sceneSpeedUnits(eal, 0, at60.velocityRatio, 155);
  assert.ok(speed > 3 && speed < 9, 'speed ' + speed);
  // Mid-segment peak speed stays under the scene cap.
  assert.ok(L.sceneSpeedUnits(eal, 0, 1, 155) < 11);
});

check('real poll cadence, error backoff and correction cap', () => {
  // Tracked train re-anchored every 15 seconds while riding/waiting.
  assert.strictEqual(L.REAL_POLL_INTERVAL_MS, 15000);
  assert.strictEqual(L.realPollDelayMs(0), 15000);
  assert.strictEqual(L.realPollDelayMs(null), 15000);
  // Errors back off exponentially from 30s, capped at 2 minutes, so a
  // struggling API is never hammered at the fast cadence.
  assert.strictEqual(L.realPollDelayMs(1), 30000);
  assert.strictEqual(L.realPollDelayMs(2), 60000);
  assert.strictEqual(L.realPollDelayMs(3), 120000);
  assert.strictEqual(L.realPollDelayMs(9), 120000);
  // One poll at the 15s cadence may shift an anchor by at most 6s:
  // fresher predictions refine position gradually, never jump it.
  assert.strictEqual(L.anchorCorrectionCapMs(15000), 6000);
  assert.strictEqual(L.anchorCorrectionCapMs(0), 5000);
  assert.strictEqual(L.anchorCorrectionCapMs(NaN), 5000);
  assert.strictEqual(L.anchorCorrectionCapMs(10 * 60000), 30000);
  const t0 = 1000000000000;
  const shifted = L.smoothAnchorMs(t0, t0 + 5 * 60000, 0.45,
    L.anchorCorrectionCapMs(15000));
  assert.strictEqual(shifted, t0 + 6000);
  // Repeated 15s polls converge toward a slipped prediction smoothly:
  // each step is capped and the anchor never overshoots the target.
  let anchor = t0;
  const target = t0 + 120000;
  for (let i = 0; i < 20; i++) {
    const next = L.smoothAnchorMs(anchor, target, 0.45,
      L.anchorCorrectionCapMs(15000));
    assert.ok(next >= anchor && next <= target);
    assert.ok(next - anchor <= 6000);
    anchor = next;
  }
  assert.ok(target - anchor < 15000);
});

check('real alignment: station order, lengths, curves, section types', () => {
  const fs = require('fs');
  const path = require('path');
  const expected = {
    'eal-huh-tap': { minLen: 28000, maxLen: 31000 },
    'tcl-tuc-hok': { minLen: 29000, maxLen: 33000 },
    'twl-tsw-jor': { minLen: 11000, maxLen: 13000 },
    'ktl-tik-skm': { minLen: 11500, maxLen: 13500 },
    'isl-chw-adm': { minLen: 10000, maxLen: 11500 },
    'hsr-wew-szn': { minLen: 25000, maxLen: 27500 }
  };
  L.ROUTES.filter(r => expected[r.id]).forEach(route => {
    const data = JSON.parse(fs.readFileSync(
      path.join(__dirname, '..', 'data', 'align-' + route.id + '.json'), 'utf8'));
    const idx = L.alignmentIndex(data);
    const exp = expected[route.id];
    assert.ok(idx.lengthM > exp.minLen && idx.lengthM < exp.maxLen,
      route.id + ' length ' + idx.lengthM);
    assert.strictEqual(idx.stationChainageM.length, route.stations.length);
    for (let i = 1; i < idx.stationChainageM.length; i++) {
      assert.ok(idx.stationChainageM[i] > idx.stationChainageM[i - 1],
        route.id + ' station chainage monotonic at ' + i);
      const seg = idx.stationChainageM[i] - idx.stationChainageM[i - 1];
      assert.ok(seg > 400 && seg < 15000, route.id + ' segment ' + i + ' ' + seg);
    }
    // Not a straight line: total heading change across the route is large.
    let turn = 0, prev = null;
    for (let s = 0; s <= idx.lengthM; s += 200) {
      const sm = idx.sample(s);
      const ang = Math.atan2(sm.headingY, sm.headingX);
      if (prev != null) {
        let d = Math.abs(ang - prev);
        if (d > Math.PI) d = 2 * Math.PI - d;
        turn += d;
      }
      prev = ang;
    }
    // HSR alignment is an approximate mostly-straight tunnel; real
    // OSM lines must show large total heading change.
    assert.ok(turn > (route.id.startsWith('hsr') ? 0.3 : 2.5),
      route.id + ' heading change ' + turn);
    // Sample at stations lands near station chainage with a valid type.
    route.stations.forEach((st, i) => {
      const sm = idx.sample(idx.stationChainageM[i]);
      assert.ok(L.SECTION_TYPES.includes(sm.type));
      assert.ok(Math.abs(sm.chainageM - idx.stationChainageM[i]) < 1);
    });
    // chainageForSegment interpolates between station chainages.
    const mid = L.chainageForSegment(idx.stationChainageM, 0, 1, 0.5);
    assert.ok(mid > idx.stationChainageM[0] && mid < idx.stationChainageM[1]);
  });
  // Underground where underground: urban lines are mostly tunnel,
  // East Rail mostly open air.
  const frac = id => {
    const data = JSON.parse(fs.readFileSync(
      path.join(__dirname, '..', 'data', 'align-' + id + '.json'), 'utf8'));
    const idx = L.alignmentIndex(data);
    const lens = idx.sectionLengths();
    return { tunnel: (lens.tunnel || 0) / idx.lengthM,
      elevated: (lens.elevated || 0) / idx.lengthM, idx };
  };
  assert.ok(frac('twl-tsw-jor').tunnel > 0.55, 'TWL mostly tunnel');
  assert.ok(frac('ktl-tik-skm').tunnel > 0.6, 'KTL mostly tunnel');
  assert.ok(frac('isl-chw-adm').tunnel > 0.6, 'ISL mostly tunnel');
  assert.ok(frac('eal-huh-tap').tunnel < 0.3, 'EAL mostly open');
  assert.ok(frac('tcl-tuc-hok').elevated > 0.2, 'TCL elevated viaduct');
  // Known sections: Beacon Hill tunnel (Kowloon Tong -> Tai Wai) is
  // tunnel mid-segment; Sha Tin viaduct is elevated; Mei Foo -> Lai Chi
  // Kok is tunnel; Chai Wan -> Heng Fa Chuen is elevated.
  const eal = frac('eal-huh-tap').idx;
  const ealMid = (a, b) => eal.sample(
    (eal.stationChainageM[a] + eal.stationChainageM[b]) / 2).type;
  assert.strictEqual(ealMid(2, 3), 'tunnel');
  assert.strictEqual(ealMid(3, 4), 'elevated');
  const twl = frac('twl-tsw-jor').idx;
  assert.strictEqual(twl.sample(
    (twl.stationChainageM[5] + twl.stationChainageM[6]) / 2).type, 'tunnel');
  const isl = frac('isl-chw-adm').idx;
  assert.strictEqual(isl.sample(
    (isl.stationChainageM[0] + isl.stationChainageM[1]) / 2).type, 'elevated');
  assert.strictEqual(isl.stationType(11), 'tunnel'); // Admiralty underground
});

console.log(passed + ' tests passed');

check('HSR route: West Kowloon - Futian - Shenzhen North, classic only', () => {
  const hsr = L.ROUTES.find(r => r.line === 'HSR');
  assert.deepStrictEqual(hsr.stations.map(s => s.zh),
    ['香港西九龍', '福田', '深圳北']);
  assert.strictEqual(hsr.real, false);
  assert.deepStrictEqual(hsr.weights, [26, 9]);
  assert.strictEqual(hsr.weights.reduce((a, b) => a + b, 0), 35);
  // unlock ladder continues: all five MTR lines unlocked -> next is 9
  assert.strictEqual(L.nextUnlockPrice(
    ['eal-huh-tap', 'a', 'b', 'c', 'd'], 'eal-huh-tap'), 9);
});

check('HSR/Hyperloop linear acceleration to 350/1000 km/h', () => {
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  // HSR: 0 -> 175 (half accel) -> 350 cruise -> 175 braking -> 0
  assert.ok(near(L.easeSegmentHsr(0).speedKmh, 0));
  assert.ok(near(L.easeSegmentHsr(0.09).speedKmh, 175));
  assert.ok(near(L.easeSegmentHsr(0.5).speedKmh, 350));
  assert.strictEqual(L.easeSegmentHsr(0.5).speedPhase, 'cruising');
  assert.ok(near(L.easeSegmentHsr(0.89).speedKmh, 175));
  assert.ok(near(L.easeSegmentHsr(1).speedKmh, 0));
  // constant acceleration: equal time steps, equal speed steps
  const d1 = L.easeSegmentHsr(0.06).speedKmh - L.easeSegmentHsr(0.03).speedKmh;
  const d2 = L.easeSegmentHsr(0.12).speedKmh - L.easeSegmentHsr(0.09).speedKmh;
  assert.ok(near(d1, d2));
  // Hyperloop: 0 -> 500 -> 1000 cruise -> 500 -> 0
  assert.ok(near(L.easeSegmentHyperloop(0.06).speedKmh, 500));
  assert.ok(near(L.easeSegmentHyperloop(0.5).speedKmh, 1000));
  assert.ok(near(L.easeSegmentHyperloop(0.91).speedKmh, 500));
  assert.ok(near(L.easeSegmentHyperloop(1).speedKmh, 0));
  // position integral reaches exactly 1, monotonic
  let prev = -1;
  for (let i = 0; i <= 100; i++) {
    const pos = L.easeSegmentHyperloop(i / 100).position;
    assert.ok(pos >= prev); prev = pos;
  }
  assert.ok(near(prev, 1));
  // classic motion carries speed, dwell is 0, duration preserved
  const hyp = L.ROUTES.find(r => r.line === 'HYP');
  assert.strictEqual(hyp.real, false);
  assert.deepStrictEqual(hyp.stations.map(x => x.zh),
    ['香港西九龍', '深圳北', '廣州南']);
  const mid = L.classicMotion(0.2, hyp.stations.length, hyp.weights,
    25 * 60, hyp.profile);
  assert.ok(mid.speedKmh > 900 && mid.speedKmh <= 1000, mid.speedKmh);
  const hsr = L.ROUTES.find(r => r.line === 'HSR');
  const hmid = L.classicMotion(0.35, hsr.stations.length, hsr.weights,
    25 * 60, hsr.profile);
  assert.ok(hmid.speedKmh > 300 && hmid.speedKmh <= 350, hmid.speedKmh);
  // visual speed mapped from km/h ratio, independent of duration
  assert.strictEqual(L.sceneSpeedUnits(hsr, 0, 1, 60), 24);
  assert.strictEqual(L.sceneSpeedUnits(hsr, 0, 0.5, 3600), 12);
  assert.strictEqual(L.sceneSpeedUnits(hyp, 0, 1, 60), 42);
  assert.strictEqual(L.sceneSpeedUnits(hyp, 0, 0, 60), 0);
  // unlock ladder: hyperloop is a normal paid line
  assert.strictEqual(L.nextUnlockPrice(
    ['eal-huh-tap', 'a', 'b', 'c', 'd', 'e'], 'eal-huh-tap'), 11);
});

check('train/route independent: speed follows train', () => {
  assert.deepStrictEqual(L.TRAINS.map(t => t.id),
    ['r', 'a', 'm', 'hsr', 'hyperloop', 'haifeng']);
  const hypTrain = L.TRAINS.find(t => t.id === 'hyperloop');
  const hsrTrain = L.TRAINS.find(t => t.id === 'hsr');
  const eal = L.ROUTES[0];
  // locked until home route unlocked; M-train any urban line
  assert.strictEqual(L.trainUnlocked(hypTrain, ['eal-huh-tap']), false);
  assert.strictEqual(L.trainUnlocked(hypTrain,
    ['eal-huh-tap', 'hyp-wew-gzn']), true);
  const mTrain = L.TRAINS.find(t => t.id === 'm');
  assert.strictEqual(L.trainUnlocked(mTrain, ['ktl-tik-skm']), true);
  assert.strictEqual(L.defaultTrainForRoute('hyp-wew-gzn').id, 'hyperloop');
  // hyperloop pod on East Rail: 1000 km/h visual mapping
  assert.strictEqual(L.sceneSpeedUnits(eal, 0, 1, 60, hypTrain), 42);
  assert.strictEqual(L.sceneSpeedUnits(eal, 0, 0.5, 60, hsrTrain), 12);
  // R-train on hyperloop route: metro visual speed, no 1000 mapping
  const hypRoute = L.ROUTES.find(r => r.line === 'HYP');
  const rTrain = L.TRAINS[0];
  assert.ok(L.sceneSpeedUnits(hypRoute, 0, 1, 600, rTrain) < 42);
  // classic motion profile from train on any route weights
  const m = L.classicMotion(0.2, eal.stations.length, eal.weights,
    25 * 60, hypTrain.profile);
  assert.ok(m.speedKmh > 0 && m.speedKmh <= 1000);
});
