// Next Focus - app logic: focus sessions (classic + real train), sound,
// announcements, real-time MTR data, PWA install.
import { createScene } from './scene.js?v=48';
const BUILD = 'v59';
import { createAudio } from './audio.js?v=48';

const L = window.NextFocusLogic;
const $ = id => document.getElementById(id);

// Orientation approach (v31): start/select pages are portrait-normal
// full screen (CSS rotation filled only half the screen on real
// Chrome). Entering the focus page requests fullscreen +
// orientation.lock('landscape'); installed PWA uses manifest
// landscape. No rotate prompt anywhere.

// Accelerated duration for automated tests only, e.g. ?test=8 means 8 seconds.
// Normal UI never exposes it; a badge is shown so it cannot pass as real time.
const testParam = Number(new URLSearchParams(location.search).get('test'));
const TEST_SECONDS = Number.isFinite(testParam) && testParam > 0 && testParam <= 120 ? testParam : 0;
if (TEST_SECONDS) $('testBadge').hidden = false;

const BREAK_SECONDS = TEST_SECONDS ? Math.max(3, Math.round(TEST_SECONDS / 3)) : 5 * 60;
// Test mode uses fully separate storage so it can never mint real tickets
// or pollute the production history/balance.
const SUFFIX = TEST_SECONDS ? '-test' : '';
const STORE_KEY = 'next-focus-sessions-v1' + SUFFIX;
const ROUTE_KEY = 'next-focus-route-v1' + SUFFIX;
const TRAIN_KEY = 'next-focus-train-v1' + SUFFIX;
const TICKET_KEY = 'next-focus-tickets-v1' + SUFFIX;
const VIEW_KEY = 'next-focus-view-v1';
const SOUND_KEY = 'next-focus-sound-v1';
const MODE_KEY = 'next-focus-mode-v1' + SUFFIX;
const QUALITY_KEY = 'next-focus-quality-v1';
const ACTIVE_KEY = 'next-focus-active-v1' + SUFFIX;
const DURATION_KEY = 'next-focus-duration-v1' + SUFFIX;
const FREE_ROUTE_ID = 'eal-huh-tap';
const CLASSIC_REWARD = 1;
const REAL_REWARD = 2;

function loadTickets() {
  try {
    const raw = JSON.parse(localStorage.getItem(TICKET_KEY) || 'null');
    if (raw && typeof raw.balance === 'number' && Array.isArray(raw.unlocked)) {
      return { balance: Math.max(0, Math.floor(raw.balance)),
               unlocked: raw.unlocked, credited: Array.isArray(raw.credited) ? raw.credited : [] };
    }
  } catch { /* fall through to fresh state */ }
  return { balance: 0, unlocked: [FREE_ROUTE_ID], credited: [] };
}
let tickets = loadTickets();
function saveTickets() { localStorage.setItem(TICKET_KEY, JSON.stringify(tickets)); window.dispatchEvent(new Event('nf-state-changed')); }
function isUnlocked(r) { return tickets.unlocked.includes(r.id); }
function unlockPrice() { return L.nextUnlockPrice(tickets.unlocked, FREE_ROUTE_ID); }
function renderBalance() { $('ticketBalance').textContent = String(tickets.balance); }

// ----- sound + announcements -----
function loadSoundSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SOUND_KEY) || 'null');
    if (raw) return {
      enabled: raw.enabled !== false,
      volume: Math.min(1, Math.max(0, Number(raw.volume ?? 0.55))),
      announcements: raw.announcements !== false,
      trilingual: raw.trilingual === true
    };
  } catch { /* fresh settings */ }
  return { enabled: true, volume: 0.55, announcements: true, trilingual: false };
}
const soundSettings = loadSoundSettings();
let announceBarTimer = 0;
const audio = createAudio({
  enabled: soundSettings.enabled,
  volume: soundSettings.volume,
  announcements: soundSettings.announcements,
  onAnnounceText: text => {
    const bar = $('announceBar');
    bar.textContent = text;
    bar.hidden = false;
    clearTimeout(announceBarTimer);
    announceBarTimer = setTimeout(() => { bar.hidden = true; }, 7000);
  }
});
function saveSoundSettings() { localStorage.setItem(SOUND_KEY, JSON.stringify(soundSettings)); window.dispatchEvent(new Event('nf-state-changed')); }
function renderSoundControls() {
  $('soundToggle').textContent = '聲音：' + (soundSettings.enabled ? '開' : '關');
  $('soundToggle').setAttribute('aria-pressed', String(soundSettings.enabled));
  $('announceToggle').textContent = '報站：' + (soundSettings.announcements ? '開' : '關');
  $('announceToggle').setAttribute('aria-pressed', String(soundSettings.announcements));
  const tri = $('trilingualToggle');
  if (tri) { tri.textContent = '三語報站：' + (soundSettings.trilingual ? '開' : '關');
    tri.setAttribute('aria-pressed', String(soundSettings.trilingual)); }
  $('soundVolume').value = String(Math.round(soundSettings.volume * 100));
}
function announce(lines, announceOpts) {
  // Lines carrying fragment ids must use the pre-generated
  // corresponding-language MTR TTS clips, not system speech.
  const result = lines.some(l => l.id)
    ? audio.announceFragments(lines, announceOpts || {})
    : audio.announce(lines, announceOpts);
  if (soundSettings.enabled && soundSettings.announcements && !result.spoken &&
      (result.reason === 'unavailable' || result.reason === 'no-voice')) {
    setMsg('soundMsg', '此裝置尚無可用的報站語音，報站將以文字顯示。', 'error');
  }
  return result;
}
const INTERCHANGE_LINES = {
  HUH: ['TML'], KOT: ['EAL', 'KTL'], TAW: ['TML'], DIH: ['TML'],
  LAK: ['TCL', 'TWL'], NAC: ['TML'], SUN: ['DRL'], TSY: ['AEL'],
  KOW: ['AEL'], HOK: ['AEL'], MOK: ['KTL', 'TWL'], PRE: ['KTL', 'TWL'],
  YMT: ['KTL', 'TWL'], TIK: ['TKL'], QUB: ['TKL'], NOP: ['TKL'],
  ADM: ['ISL', 'TWL', 'EAL', 'SIL'], CEN: ['ISL', 'TWL']
};
const LINE_COLORS = {
  EAL: '#53B7E8', TCL: '#F7943E', TWL: '#ED1D24', KTL: '#00AB4E',
  ISL: '#007DC5', TML: '#923011', TKL: '#7D499D', SIL: '#CBD300', HYP: '#7C5CFF',
  AEL: '#00888A', DRL: '#F173AC'
};
const LINE_NAMES = {
  EAL: ['東鐵綫', 'the East Rail Line'], TCL: ['東涌綫', 'the Tung Chung Line'],
  TWL: ['荃灣綫', 'the Tsuen Wan Line'], KTL: ['觀塘綫', 'the Kwun Tong Line'],
  ISL: ['港島綫', 'the Island Line'], TML: ['屯馬綫', 'the Tuen Ma Line'],
  TKL: ['將軍澳綫', 'the Tseung Kwan O Line'],
  SIL: ['南港島綫', 'the South Island Line'],
  AEL: ['機場快綫', 'the Airport Express'],
  DRL: ['迪士尼綫', 'the Disneyland Resort Line'],
  HSR: ['高鐵', 'the High Speed Rail'],
  HYP: ['Hyperloop 真空管道', 'the Hyperloop']
};
// Announcement template library: skeleton phrases + variable
// fragments, sequenced Cantonese -> Putonghua -> English.
// Spec: docs/announcement-templates.md
const FRAG_TEXT = {
  'next-station': ['下一站，', '下一站，', 'Next station, '],
  'door-right': ['車門將會喺右邊打開。', '车门将会在右边打开。',
    'Doors will open on the right. '],
  'door-left': ['車門將會喺左邊打開。', '车门将会在左边打开。',
    'Doors will open on the left. '],
  interchange: ['乘客可以轉乘', '乘客可以换乘',
    'Passengers can change here for '],
  'interchange-ael': ['前往機場及博覽館嘅乘客，請轉乘機場快綫。',
    '前往机场及博览馆的乘客，请换乘机场快线。',
    'Passengers for the Airport and AsiaWorld-Expo, please change ' +
    'here for the Airport Express. '],
  'interchange-hsr-walk': ['前往高鐵站嘅乘客，請步行前往香港西九龍站。',
    '前往高铁站的乘客，请步行前往香港西九龙站。',
    'Passengers for the High Speed Rail, please walk to Hong Kong ' +
    'West Kowloon Station. '],
  'stand-back': ['請勿靠近車門。', '请勿靠近车门。',
    'Please stand back from the doors.'],
  arrived: ['已到達。', '已到达。', 'We have arrived. '],
  'mind-gap': ['請小心月台空隙。', '请小心月台空隙。',
    'Please mind the gap.'],
  terminus: ['終點站，', '终点站，', 'This is the terminus, '],
  'please-exit': ['請所有乘客落車。', '请所有乘客下车。',
    'All passengers, please alight. '],
  'please-board': ['請上車。', '请上车。', 'Please board the train.'],
  'thank-you': ['多謝乘搭。', '感谢乘坐。',
    'Thank you for travelling with us. '],
  'platform-arriving': ['列車即將抵達', '列车即将到达',
    'The train is now arriving at '],
  'platform-stand-back': ['請企喺黃線後面。', '请站在黄线后面。',
    'Please stand behind the yellow line.'],
  'not-in-service': ['呢班列車不載客，請勿上車。',
    '本班列车不载客，请勿上车。',
    'This train is not in service. Please do not board.'],
  'disruption-due-to': ['由於', '由于', 'Due to '],
  'cause-data': ['未能更新列車預測，', '未能更新列车预测，',
    'an inability to update train predictions, '],
  'impact-disrupted': ['列車服務受阻。', '列车服务受阻。',
    'train services are disrupted. '],
  'advice-check-screen': ['請留意畫面指示。', '请留意画面指示。',
    'Please check the screen for options.']
};
const frag = (lang, key, text) => {
  let t = text;
  if (!t && FRAG_TEXT[key]) {
    t = FRAG_TEXT[key][lang === 'en' ? 2 : lang === 'pu' ? 1 : 0];
  }
  if (!t && key.startsWith('platform-')) {
    const n = key.slice(9);
    t = lang === 'en' ? 'Platform ' + n + '. '
      : n + (lang === 'pu' ? '号月台。' : '號月台。');
  }
  return { id: lang + '-' + key, text: t || key, lang };
};
function triLangs() { return ['zh', 'pu', 'en']; }
function announceTemplate(build, display, chime) {
  const items = [];
  triLangs().forEach(lang => items.push(...build(lang)));
  const result = audio.announceFragments(items, { chime: !!chime, display });
  if (soundSettings.enabled && soundSettings.announcements &&
      result.missing && result.missing.length) {
    const names = { zh: '廣東話', pu: '普通話', en: '英文' };
    setMsg('soundMsg', '此裝置冇' +
      result.missing.map(l => names[l] || l).join('、') +
      ' TTS voice，該語言只以文字顯示，其餘語言照常播報。', 'error');
  }
  return result;
}
const stationFrag = (lang, station) =>
  frag(lang, 'station-' + station.code, lang === 'en' ? station.en + '. ' : station.zh + '。');
const lineFrag = (lang, code) =>
  frag(lang, 'line-' + code, LINE_NAMES[code][lang === 'en' ? 1 : 0] + (lang === 'en' ? '. ' : '。'));

function announceNextStation(station) {
  const others = (INTERCHANGE_LINES[station.code] || [])
    .filter(code => code !== route.line);
  const display = '下一站：' + station.zh + '。車門將於右側開啟。' +
    (others.length ? '乘客可以轉乘' +
      others.map(c => LINE_NAMES[c][0]).join('、') + '。' : '') +
    '請勿靠近車門。 Next station, ' + station.en +
    '. Doors will open on the right. Please stand back from the doors.';
  announceTemplate(lang => {
    const items = [frag(lang, 'next-station'), stationFrag(lang, station),
      frag(lang, 'door-right')];
    others.forEach(code => {
      if (code === 'AEL') items.push(frag(lang, 'interchange-ael'));
      else {
        items.push(frag(lang, 'interchange'), lineFrag(lang, code));
      }
    });
    if (station.code === 'KOW' || station.code === 'HOK') {
      items.push(frag(lang, 'interchange-hsr-walk'));
    }
    items.push(frag(lang, 'stand-back'));
    return items;
  }, display, true);
}
function announceArrivedAt(station, terminus) {
  const display = station.zh + '站，已到達。請小心月台空隙。' +
    (terminus ? '終點站，請所有乘客下車。感謝搭乘。' : '') +
    ' We have arrived at ' + station.en + '. Please mind the gap.';
  announceTemplate(lang => {
    const items = terminus
      ? [frag(lang, 'terminus'), stationFrag(lang, station),
         frag(lang, 'arrived'), frag(lang, 'please-exit'),
         frag(lang, 'thank-you'), frag(lang, 'mind-gap')]
      : [stationFrag(lang, station), frag(lang, 'arrived'),
         frag(lang, 'mind-gap')];
    return items;
  }, display, false);
}
function announceStandBack() {
  announceTemplate(lang => [frag(lang, 'stand-back')],
    '請勿靠近車門。 Please stand back from the doors.', false);
}
function announcePlatformArriving(platformNo) {
  const p = Math.min(4, Math.max(1, platformNo || 1));
  announceTemplate(lang => [frag(lang, 'platform-arriving'),
    frag(lang, 'platform-' + p), frag(lang, 'platform-stand-back')],
    '列車即將抵達' + p + '號月台，請站於黃線後方。' +
    ' The train is now arriving at Platform ' + p + '.', true);
}
function announceNotInService() {
  announceTemplate(lang => [frag(lang, 'not-in-service')],
    '本班列車不載客，請勿上車。 This train is not in service.', true);
}
function announceDisruption(causeKey) {
  announceTemplate(lang => [frag(lang, 'disruption-due-to'),
    frag(lang, causeKey || 'cause-data'), frag(lang, 'impact-disrupted'),
    frag(lang, 'advice-check-screen')],
    '由於無法更新列車預測，列車服務受阻，請留意畫面指示。' +
    ' Train services are disrupted. Please check the screen for options.', true);
}

let route = L.ROUTES.find(r => r.id === localStorage.getItem(ROUTE_KEY) && isUnlocked(r)) || L.ROUTES[0];
// Train is independent of route: any unlocked train, any route.
let train = (() => {
  const saved = L.TRAINS.find(t => t.id === localStorage.getItem(TRAIN_KEY));
  if (saved && L.trainUnlocked(saved, tickets.unlocked)) return saved;
  const dflt = L.defaultTrainForRoute(route.id);
  return L.trainUnlocked(dflt, tickets.unlocked) ? dflt : L.TRAINS[0];
})();
let pendingUnlock = null;
let sessionId = '';
let creditedSessionId = '';
let testSpeed = 1; let testSpeedUsed = false;
let sessionMode = localStorage.getItem(MODE_KEY) === 'real' ? 'real' : 'classic';
let state = 'idle';
let boardingSeq = null; // HSR boarding sequence { phase, until } // idle | running | paused | waiting | disrupted | arrived | break | breakDone
// Classic focus duration, freely chosen 5-60 minutes and persisted.
// Real-train mode ignores it and follows the real journey instead.
let focusMinutes = L.clampFocusMinutes(localStorage.getItem(DURATION_KEY));
let sessionFocusMinutes = focusMinutes; // minutes of the current/last classic session
function classicDurationSec() { return TEST_SECONDS || focusMinutes * 60; }
let duration = classicDurationSec();
let remaining = duration;
let endAt = 0;
let tickTimer = 0;
let currentTask = '';
let abandonArmed = false;
let boardIndex = 0;
let real = null; // tracked real-train session, see boardRealTrain
let approachingFor = -1;
let dwellDoorStation = -1; // station index whose doors already opened
let dwellClosingStation = -1;
const SEAT_KEY = 'nextfocus-seat';
const SEAT_CARS = [['front', '前卡'], ['middle', '中卡'], ['rear', '後卡']];
let seatChoice = { car: 'middle', side: 'right', type: 'window' };
try {
  const savedSeat = JSON.parse(localStorage.getItem(SEAT_KEY) || 'null');
  if (savedSeat) seatChoice = { ...seatChoice, ...savedSeat };
} catch { /* keep default seat */ }
function seatLabelText() {
  const car = (SEAT_CARS.find(c => c[0] === seatChoice.car) || [])[1] || '中卡';
  return car + ' · ' + (seatChoice.type === 'door' ? '車門站位'
    : seatChoice.side === 'left' ? '左邊窗' : '右邊窗');
}
function applySeatChoice() {
  scene.setSeat(seatChoice);
  localStorage.setItem(SEAT_KEY, JSON.stringify(seatChoice));
  const chosen = $('seatChosen');
  if (chosen) chosen.textContent = '（' + seatLabelText() + '）';
  const label = $('seatLabel');
  if (label) label.textContent = '座位：' + seatLabelText();
  document.querySelectorAll('.seat-btn').forEach(btn => {
    const on = btn.dataset.car === seatChoice.car &&
      btn.dataset.type === seatChoice.type &&
      (seatChoice.type === 'door' || btn.dataset.side === seatChoice.side);
    btn.setAttribute('aria-checked', String(on));
  });
}
function buildSeatPicker() {
  const diagram = $('seatDiagram');
  if (!diagram || diagram.dataset.built) return;
  diagram.dataset.built = '1';
  SEAT_CARS.forEach(([car, carZh]) => {
    const row = document.createElement('div');
    row.className = 'seat-car';
    const lab = document.createElement('div');
    lab.className = 'seat-car-label';
    lab.textContent = carZh;
    row.appendChild(lab);
    [['left', 'window', '左窗', '窗邊座'],
     ['right', 'door', '車門', '站位'],
     ['right', 'window', '右窗', '窗邊座']].forEach(([side, type, zh, sub]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seat-btn';
      btn.setAttribute('role', 'radio');
      btn.dataset.car = car; btn.dataset.side = side; btn.dataset.type = type;
      btn.innerHTML = zh + '<small>' + sub + '</small>';
      btn.setAttribute('aria-label', carZh + zh + sub);
      btn.addEventListener('click', () => {
        seatChoice = { car, side, type };
        applySeatChoice();
        audio.unlock(); audio.uiClick();
      });
      row.appendChild(btn);
    });
    diagram.appendChild(row);
  });
}
let lastHeadingDeg = null;
let lastHeadingAt = 0;
let departureAnnounced = false;
let boardingUntil = 0;
let currentVelocity = 0;

const scene = createScene($('scene'));

// ----- graphics quality (auto scales down if frame time stays high) -----
let qualitySetting = localStorage.getItem(QUALITY_KEY) || 'auto';
if (!['auto', 'high', 'medium', 'low'].includes(qualitySetting)) qualitySetting = 'auto';
scene.setQuality(qualitySetting);
// ----- live weather sync (Hong Kong Observatory open data) -----
// Sun position is always computed for Hong Kong in scene.js;
// this toggle controls rain/cloud/fog from real HKO readings.
const WEATHER_KEY = 'nextfocus-weather-sync' + SUFFIX;
let weatherSync = localStorage.getItem(WEATHER_KEY) !== 'off';
function applyWeatherToggle() {
  $('weatherToggle').textContent = '即時天氣：' + (weatherSync ? '開' : '關');
  $('weatherToggle').setAttribute('aria-pressed', String(weatherSync));
}
async function refreshWeather() {
  if (!weatherSync) {
    scene.setWeather(null);
    $('weatherInfo').textContent =
      '太陽位置依香港即時資料計算；即時天氣同步已關閉。';
    return;
  }
  try {
    const res = await fetch(
      'https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc');
    if (!res.ok) throw new Error('HKO HTTP ' + res.status);
    const data = await res.json();
    const icon = Array.isArray(data.icon) ? data.icon[0] : data.icon;
    const rainMm = Math.max(0, ...((data.rainfall && data.rainfall.data) || [])
      .map(r => Number(r.max) || 0));
    const RAIN_ICON = { 53: 0.35, 54: 0.55, 62: 0.4, 63: 0.7, 64: 1, 65: 1 };
    const CLOUD_ICON = { 51: 0.25, 52: 0.4, 53: 0.6, 54: 0.8, 60: 0.85,
      61: 1, 62: 0.9, 63: 1, 64: 1, 65: 1, 76: 0.8, 83: 0.7, 84: 0.6, 85: 0.5 };
    const rain = Math.max(RAIN_ICON[icon] || 0,
      Math.min(1, rainMm / 12));
    const cloud = CLOUD_ICON[icon] || 0;
    const fog = icon === 83 ? 1 : icon === 84 ? 0.6 : icon === 85 ? 0.4 : 0;
    const temp = data.temperature && data.temperature.data &&
      data.temperature.data[0] ? data.temperature.data[0].value : null;
    const label = (rain > 0.6 ? '大雨' : rain > 0.05 ? '有雨'
      : fog > 0 ? '有霧' : cloud > 0.7 ? '多雲' : cloud > 0.2 ? '部分時間有陽光'
      : '天晴') + (temp != null ? ' · ' + temp + '°C' : '');
    const updated = data.updateTime
      ? new Date(data.updateTime).toLocaleTimeString('zh-TW',
        { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    scene.setWeather({ rain, cloud, fog, label,
      source: '香港天文台開放數據' });
    $('weatherInfo').textContent = '即時天氣：' + label +
      '（香港天文台開放數據' + (updated ? '，' + updated + ' 更新' : '') +
      '）；太陽位置依香港即時資料計算。';
  } catch (err) {
    // Offline / blocked: keep real sun position, no fake weather.
    scene.setWeather(null);
    $('weatherInfo').textContent =
      '太陽位置依香港即時資料計算；天氣資料暫時無法載入，稍後將自動重試。';
  }
}
applyWeatherToggle();
refreshWeather();
setInterval(refreshWeather, 15 * 60 * 1000);
$('weatherToggle').addEventListener('click', () => {
  weatherSync = !weatherSync;
  localStorage.setItem(WEATHER_KEY, weatherSync ? 'on' : 'off');
  applyWeatherToggle();
  refreshWeather();
});

$('qualitySelect').value = qualitySetting;
$('qualitySelect').addEventListener('change', e => {
  qualitySetting = e.target.value;
  localStorage.setItem(QUALITY_KEY, qualitySetting);
  scene.setQuality(qualitySetting);
  audio.uiClick();
  setMsg('soundMsg', '畫質已設為「' + e.target.selectedOptions[0].textContent + '」。', 'ok');
});

// ----- camera modes: follow/rear/cab/window/top (window default) -----
const CAM_MODES = ['follow', 'rear', 'cab', 'window', 'top'];
let viewMode = localStorage.getItem(VIEW_KEY);
if (viewMode === 'interior') viewMode = 'window';
if (viewMode === 'exterior') viewMode = 'follow';
if (!CAM_MODES.includes(viewMode)) viewMode = 'window';
function applyViewMode() {
  scene.setViewMode(viewMode);
  document.querySelectorAll('.cam-btn[data-cam]').forEach(btn => {
    const on = btn.dataset.cam === viewMode;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  $('scene').setAttribute('aria-label', viewMode === 'window'
    ? '3D 車內景觀：坐在車廂內望向車窗，列車行經香港鐵路沿線。拖曳可 360 度旋轉視角。'
    : '3D 列車景觀：列車行經香港鐵路沿線。拖曳可 360 度旋轉視角。');
}
document.querySelectorAll('.cam-btn[data-cam]').forEach(btn => {
  btn.addEventListener('click', () => {
    viewMode = btn.dataset.cam;
    localStorage.setItem(VIEW_KEY, viewMode);
    applyViewMode(); audio.uiClick();
  });
});
$('viewReset').addEventListener('click', () => {
  scene.resetView(); audio.uiClick();
});

// ---------- route picker + station line ----------
function sessionActive() {
  return ['running', 'paused', 'waiting', 'disrupted', 'break'].includes(state);
}
function buildRoutePicker() {
  const picker = $('routePicker');
  picker.innerHTML = '';
  L.ROUTES.forEach(r => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'route-chip';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(r.id === route.id));
    btn.disabled = sessionActive();
    const locked = !isUnlocked(r);
    btn.classList.toggle('locked', locked);
    const from = r.stations[0], to = r.stations[r.stations.length - 1];
    btn.innerHTML =
      '<span class="chip-line"><span class="chip-dot" style="background:' + (locked ? '#9fb0bc' : r.color) + '"></span>' +
      r.lineZh + '</span><span class="chip-route">' + from.zh + ' → ' + to.zh + ' · 經典模式 ' + focusMinutes + ' 分鐘</span>' +
      (locked ? '<br><span class="chip-price">' + unlockPrice() + ' 車票解鎖</span>' : '');
    btn.setAttribute('aria-label', locked
      ? r.lineZh + '，未解鎖，以 ' + unlockPrice() + ' 車票解鎖'
      : r.lineZh + '，' + from.zh + '到' + to.zh);
    btn.addEventListener('click', () => locked ? askUnlock(r) : selectRoute(r));
    picker.appendChild(btn);
  });
  const testBtn = document.createElement('button');
  testBtn.type = 'button';
  testBtn.className = 'route-chip';
  testBtn.innerHTML = '<span class="chip-line"><span class="chip-dot" style="background:#ffda87"></span>海风坂測試地圖</span>' +
    '<span class="chip-route">雨夜踏切 · 場景作者 Xsaku（已授權）· 測試用途</span>';
  testBtn.setAttribute('aria-label', '海风坂測試地圖，雨夜踏切，場景作者 Xsaku');
  testBtn.addEventListener('click', () => { location.href = 'haifeng/'; });
  picker.appendChild(testBtn);
}

function buildTrainPicker() {
  const picker = $('trainPicker');
  if (!picker) return;
  picker.innerHTML = '';
  L.TRAINS.forEach(t => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'route-chip';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(t.id === train.id));
    btn.disabled = sessionActive();
    const locked = !L.trainUnlocked(t, tickets.unlocked);
    btn.classList.toggle('locked', locked);
    const home = L.ROUTES.find(r => r.id === t.homeRoutes[0]);
    btn.innerHTML =
      '<span class="chip-line"><span class="chip-dot" style="background:' +
      (locked ? '#9fb0bc' : t.color) + '"></span>' + t.nameZh + '</span>' +
      '<span class="chip-route">' +
      (t.maxSpeedKmh ? '最高 ' + t.maxSpeedKmh + ' km/h · 線性加速'
        : '市區／近郊列車') + '</span>' +
      (locked ? '<br><span class="chip-price">解鎖' +
        (home ? home.lineZh : '') + '後可用</span>' : '');
    btn.setAttribute('aria-label', locked
      ? t.nameZh + '，未解鎖，解鎖' + (home ? home.lineZh : '') + '後可用'
      : t.nameZh);
    btn.addEventListener('click', () => {
      if (locked) {
        const target = L.ROUTES.find(r => t.homeRoutes.includes(r.id) &&
          !isUnlocked(r));
        if (target) askUnlock(target);
        setMsg('trainMsg', t.nameZh + '未解鎖：先解鎖' +
          (home ? home.lineZh : '對應路線') + '，列車會一齊解鎖。', 'error');
        return;
      }
      selectTrain(t);
    });
    picker.appendChild(btn);
  });
}
function selectTrain(t) {
  train = t;
  localStorage.setItem(TRAIN_KEY, t.id);
  buildTrainPicker();
  scene.setEnvironment(route.env, route.id, train.id);
  setMsg('trainMsg', '已選擇列車' + t.nameZh + '，行' + route.lineZh +
    (t.maxSpeedKmh ? '，速度線性加速至 ' + t.maxSpeedKmh + ' km/h。'
      : '。'), 'ok');
  render();
}

let stationEls = [];
function buildStationLine() {
  const wrap = $('stationLine');
  if (!wrap) { stationEls = []; return; }
  wrap.innerHTML = '';
  stationEls = [];
  route.stations.forEach((s, i) => {
    const el = document.createElement('div');
    el.className = 'station';
    el.dataset.index = String(i);
    el.innerHTML = '<span class="dot"></span><div class="st-zh">' + s.zh +
      (s.future ? '（興建中）' : '') +
      '</div><div class="st-en">' + s.en +
      (s.future ? ' · 2029' : '') + '</div>';
    wrap.appendChild(el);
    stationEls.push(el);
  });
}

function buildBoardStations() {
  const sel = $('boardStation');
  sel.innerHTML = '';
  route.stations.slice(0, -1).forEach((s, i) => {
    if (s.future) return; // under construction: no real-time service
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = s.zh + '站（' + s.en + '）';
    sel.appendChild(opt);
  });
  boardIndex = Math.min(boardIndex, route.stations.length - 2);
  if (route.stations[boardIndex].future) {
    boardIndex = route.stations.findIndex(st => !st.future);
  }
  sel.value = String(boardIndex);
  sel.disabled = sessionActive();
}
$('boardStation').addEventListener('change', e => {
  boardIndex = Number(e.target.value) || 0;
  audio.uiClick();
  loadRealTrains();
  render();
});

function selectRoute(r) {
  route = r;
  boardIndex = 0;
  localStorage.setItem(ROUTE_KEY, r.id);
  resetSession('idle');
  applyRouteChrome();
  buildRoutePicker();
  buildTrainPicker();
  buildStationLine();
  buildBoardStations();
  refreshRealtime(true);
  if (sessionMode === 'real') loadRealTrains();
  setMsg('controlMsg', '已選擇' + r.lineZh + '：' + r.stations[0].zh + ' → ' +
    r.stations[r.stations.length - 1].zh +
    (sessionMode === 'classic' ? '，經典模式 ' + focusMinutes + ' 分鐘一趟' : '') +
    '。', 'ok');
}

function askUnlock(r) {
  const price = unlockPrice();
  if (tickets.balance < price) {
    $('unlockBox').hidden = true;
    setMsg('unlockMsg', '車票不足：解鎖下一條路線需要 ' + price + ' 張車票，您現有 ' +
      tickets.balance + ' 張。完成專注可取得車票（經典模式 1 張、即時班次 2 張）後再解鎖' + r.lineZh + '。', 'error');
    return;
  }
  pendingUnlock = r;
  $('unlockText').textContent = '以 ' + price + ' 張車票解鎖' + r.lineZh + '（' +
    r.stations[0].zh + ' → ' + r.stations[r.stations.length - 1].zh +
    '）？解鎖後永久可用，您現有 ' + tickets.balance + ' 張車票。下一條路線將為' +
    (price + 2) + ' 車票。';
  $('unlockConfirm').textContent = '以 ' + price + ' 張車票解鎖';
  $('unlockBox').hidden = false;
  setMsg('unlockMsg', '');
}

function confirmUnlock() {
  const r = pendingUnlock;
  if (!r) return;
  const price = unlockPrice();
  if (tickets.balance < price) {
    $('unlockBox').hidden = true;
    setMsg('unlockMsg', '車票不足：解鎖需要 ' + price + ' 張車票，您現有 ' + tickets.balance + ' 張。', 'error');
    pendingUnlock = null;
    return;
  }
  tickets.balance -= price;
  if (!tickets.unlocked.includes(r.id)) tickets.unlocked.push(r.id);
  saveTickets();
  pendingUnlock = null;
  $('unlockBox').hidden = true;
  renderBalance();
  buildRoutePicker();
  buildTrainPicker();
  selectRoute(r);
  setMsg('unlockMsg', '已解鎖' + r.lineZh + '，已扣除 ' + price + ' 張車票，餘下 ' +
    tickets.balance + ' 張。下一條線解鎖價 ' + unlockPrice() + ' 車票。', 'ok');
}

$('unlockConfirm').addEventListener('click', confirmUnlock);
$('unlockCancel').addEventListener('click', () => {
  pendingUnlock = null;
  $('unlockBox').hidden = true;
  setMsg('unlockMsg', '已取消解鎖，未扣除車票。', '');
});

function applyRouteChrome() {
  document.documentElement.style.setProperty('--line', route.color);
  const to = route.stations[route.stations.length - 1];
  $('pidsDir').textContent = '往' + to.zh;
  $('routeNote').textContent = route.note || '';
  scene.setRouteColor(route.color);
  scene.setEnvironment(route.env, route.id, train.id);
  if (route.real === false && sessionMode === 'real' && !sessionActive()) {
    sessionMode = 'classic';
    localStorage.setItem(MODE_KEY, sessionMode);
  }
}

// ---------- mode picker ----------
function applyModeChrome() {
  const rtPanel = $('realtimePanel');
  if (rtPanel) rtPanel.hidden = sessionMode !== 'real';
  $('modeClassic').classList.toggle('active', sessionMode === 'classic');
  $('modeReal').classList.toggle('active', sessionMode === 'real');
  $('modeClassic').setAttribute('aria-checked', String(sessionMode === 'classic'));
  $('modeReal').setAttribute('aria-checked', String(sessionMode === 'real'));
  $('modeClassic').disabled = sessionActive();
  $('modeReal').disabled = sessionActive() || route.real === false;
  $('modeReal').querySelector('span:last-child').textContent = route.real === false
    ? route.lineZh + '無公開即時班次，僅設經典模式'
    : '完成可獲得 2 張車票 · 無法暫停';
  $('modeClassicTitle').textContent = '經典模式 ' + focusMinutes + ' 分鐘';
  $('realPanel').hidden = sessionMode !== 'real';
  renderDurationPicker();
}
function setSessionMode(mode) {
  if (sessionActive()) return;
  if (mode === 'real' && route.real === false) {
    setMsg('controlMsg', route.lineZh + '無公開即時班次 API，僅設經典模式，不會假裝為即時模式。', 'error');
    return;
  }
  sessionMode = mode;
  localStorage.setItem(MODE_KEY, mode);
  resetSession('idle');
  applyModeChrome();
  buildRoutePicker();
  buildTrainPicker();
  audio.uiClick();
  if (mode === 'real') {
    loadRealTrains();
    setMsg('controlMsg', '即時班次模式：選擇上車站，再選擇下一班實際列車上車。完成可獲得 2 張車票，無法暫停。', 'ok');
  } else {
    setMsg('controlMsg', '經典模式：' + focusMinutes + ' 分鐘一趟，可臨時停車，完成可獲得 1 張車票。', 'ok');
  }
}
$('modeClassic').addEventListener('click', () => setSessionMode('classic'));
$('modeReal').addEventListener('click', () => setSessionMode('real'));

// ---------- classic duration picker (5-60 minutes) ----------
function renderDurationPicker() {
  const picker = $('durationPicker');
  if (!picker) return;
  picker.classList.toggle('is-real', sessionMode === 'real');
  $('durationValue').textContent = focusMinutes + ' 分鐘';
  const range = $('durationRange');
  if (document.activeElement !== range) range.value = String(focusMinutes);
  const number = $('durationNumber');
  if (document.activeElement !== number) number.value = String(focusMinutes);
  number.removeAttribute('aria-invalid');
  document.querySelectorAll('.duration-preset').forEach(btn => {
    const on = Number(btn.dataset.minutes) === focusMinutes;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.disabled = sessionActive();
  });
  range.disabled = sessionActive();
  number.disabled = sessionActive();
  $('durationMinus').disabled = sessionActive() ||
    focusMinutes <= L.FOCUS_MIN_MINUTES;
  $('durationPlus').disabled = sessionActive() ||
    focusMinutes >= L.FOCUS_MAX_MINUTES;
  $('durationNote').textContent = sessionMode === 'real'
    ? '即時班次依實際車程行駛，不受此設定影響；切換至經典模式將以 ' +
      focusMinutes + ' 分鐘一趟。'
    : '經典模式一趟 ' + focusMinutes + ' 分鐘，可臨時停車，完成可獲得 1 張車票。';
}
function setFocusMinutes(value) {
  focusMinutes = L.clampFocusMinutes(value);
  try { localStorage.setItem(DURATION_KEY, String(focusMinutes)); }
  catch { /* storage blocked: choice still applies this visit */ }
  if (state === 'idle') {
    duration = classicDurationSec();
    remaining = duration;
  }
  // Immediate visible feedback: value, presets, route chips, mode
  // button and the focus timer all update in the same frame.
  renderDurationPicker();
  buildRoutePicker();
  buildTrainPicker();
  render();
}
document.querySelectorAll('.duration-preset').forEach(btn => {
  btn.addEventListener('click', () => {
    if (sessionActive()) return;
    audio.unlock(); audio.uiClick();
    setFocusMinutes(Number(btn.dataset.minutes));
    setMsg('controlMsg', '經典專注時長已設為 ' + focusMinutes + ' 分鐘。', 'ok');
  });
});
$('durationRange').addEventListener('input', e => {
  if (sessionActive()) return;
  setFocusMinutes(Number(e.target.value));
});
$('durationRange').addEventListener('change', () => {
  audio.unlock(); audio.uiClick();
  setMsg('controlMsg', '經典專注時長已設為 ' + focusMinutes + ' 分鐘。', 'ok');
});
$('durationMinus').addEventListener('click', () => {
  if (sessionActive()) return;
  audio.unlock(); audio.uiClick();
  setFocusMinutes(focusMinutes - 1);
});
$('durationPlus').addEventListener('click', () => {
  if (sessionActive()) return;
  audio.unlock(); audio.uiClick();
  setFocusMinutes(focusMinutes + 1);
});
$('durationNumber').addEventListener('input', e => {
  if (sessionActive()) return;
  const raw = e.target.value.trim();
  const n = Number(raw);
  if (raw && isFinite(n) && n >= L.FOCUS_MIN_MINUTES &&
      n <= L.FOCUS_MAX_MINUTES) {
    setFocusMinutes(n);
  } else if (raw) {
    e.target.setAttribute('aria-invalid', 'true');
    $('durationNote').textContent = '請輸入 ' + L.FOCUS_MIN_MINUTES +
      ' 至 ' + L.FOCUS_MAX_MINUTES + ' 分鐘。';
  }
});
$('durationNumber').addEventListener('change', e => {
  if (sessionActive()) return;
  const before = e.target.value.trim();
  setFocusMinutes(before === '' ? focusMinutes : Number(before));
  e.target.value = String(focusMinutes);
  setMsg('controlMsg', '經典專注時長已設為 ' + focusMinutes + ' 分鐘。', 'ok');
});

// ---------- session state ----------
function progress() {
  if (state === 'arrived' || state === 'break' || state === 'breakDone') return 1;
  return L.clamp01(1 - remaining / duration);
}
function overallProgress(board, end, spanProgress) {
  let total = 0, done = 0;
  route.weights.forEach((w, i) => {
    total += w;
    if (i < board) done += w;
    else if (i < end) done += w * spanProgress;
  });
  return L.clamp01(done / total);
}
function realEstimate(nowMs) {
  if (!real) return null;
  return L.estimateRealProgress(route, real.boardIndex, real.endIndex, real.anchors, nowMs || Date.now());
}
function realElapsedSeconds(nowMs) {
  if (!real) return 0;
  const now = nowMs || Date.now();
  const riding = real.focusStartMs ? Math.max(0, (now - real.focusStartMs) / 1000) : 0;
  return real.elapsedBaseSec + riding;
}

function setMsg(id, text, kind) {
  const el = $(id);
  el.textContent = text || '';
  el.className = 'field-msg' + (kind ? ' ' + kind : '');
}

function render() {
  const now = Date.now();
  const from = route.stations[0];
  const to = route.stations[route.stations.length - 1];
  let shown = from;
  let nextIndex = 1;
  // Station sign state: main sign follows current/departure station
  // until the approaching portion of the segment (see logic.js).
  let signCurrentIndex = sessionMode === 'real' ? boardIndex : 0;
  let signNextIndex = signCurrentIndex + 1;
  let signEndIndex = route.stations.length - 1;
  let signPhase = state;
  let segmentDurationSec = 0;
  let segProgress = 0;
  let segFromIndex = 0;
  let segToIndex = 1;
  let sceneProgress = 0;
  let sceneMode = state;
  let velocityRatio = 0;
  let speedKmh = 0;
  let speedPhase = 'stopped';
  let motionPhase = 'idle';
  let waitSeconds = 0;
  let waitTotalSeconds = 0;
  let boardingProgress = 0;
  let dwellStation = null;
  let departing = false;
  let timerText = L.formatClock(remaining);
  let etaText = from.zh + ' → ' + to.zh;

  if (sessionMode === 'real' && real && state !== 'idle') {
    const est = realEstimate(now);
    const boardStation = route.stations[real.boardIndex];
    const endStation = route.stations[real.endIndex];
    nextIndex = est.nextIndex;
    segProgress = est.segmentProgress;
    segFromIndex = est.currentIndex;
    segToIndex = est.nextIndex;
    signCurrentIndex = est.currentIndex;
    signNextIndex = est.nextIndex;
    signEndIndex = real.endIndex;
    signPhase = est.phase === 'riding' ? 'running' : est.phase;
    if (est.times && est.times[est.nextIndex] && est.times[est.currentIndex]) {
      segmentDurationSec = Math.max(30,
        (est.times[est.nextIndex] - est.times[est.currentIndex]) / 1000 -
        L.DWELL_SEC);
    }
    sceneProgress = overallProgress(real.boardIndex, real.endIndex, est.progress);
    // Progress is monotonic: anchor corrections must never move the
    // train backwards on screen.
    real.maxProgress = Math.max(real.maxProgress || 0, sceneProgress);
    sceneProgress = real.maxProgress;
    if (state === 'waiting') {
      shown = boardStation;
      nextIndex = real.boardIndex;
      signCurrentIndex = real.boardIndex;
      signNextIndex = real.boardIndex + 1;
      signPhase = 'waiting';
      segProgress = 0;
      segFromIndex = real.boardIndex;
      segToIndex = real.boardIndex;
      sceneMode = 'waiting';
      motionPhase = 'waiting';
      waitSeconds = Math.max(0, (real.anchors[real.boardIndex] - now) / 1000);
      timerText = L.formatClock(Math.max(0, (real.anchors[real.boardIndex] - now) / 1000));
      etaText = '月台等候 · ' + boardStation.zh + '站 ' + real.plat + ' 號月台 · 往' +
        (L.DEST_NAMES[real.dest] || [real.dest])[0];
    } else if (state === 'arrived' || state === 'break' || state === 'breakDone') {
      shown = endStation;
      nextIndex = real.endIndex;
      signCurrentIndex = real.endIndex;
      signNextIndex = real.endIndex;
      signPhase = state;
      segProgress = 1;
      segFromIndex = real.endIndex;
      segToIndex = real.endIndex;
      sceneProgress = 1;
      timerText = L.formatClock(remaining);
      etaText = boardStation.zh + ' → ' + endStation.zh + ' · 已到站';
    } else {
      velocityRatio = est.velocityRatio || 0;
      motionPhase = est.phase;
      if (est.phase === 'dwell' || est.phase === 'departing') {
        dwellStation = route.stations[est.currentIndex];
        departing = est.phase === 'departing';
        shown = dwellStation;
        nextIndex = est.currentIndex;
      } else {
        shown = route.stations[est.nextIndex];
      }
      timerText = L.formatClock(Math.max(0, (est.endMs - now) / 1000));
      const elapsedMin = Math.floor(realElapsedSeconds(now) / 60);
      etaText = '推算跟車 · 已專注 ' + elapsedMin + ' 分鐘 · 預計 ' +
        hkClock(est.endMs) + ' 到' + endStation.zh +
        (real.delayMin > 0 ? ' · 延誤約 ' + real.delayMin + ' 分鐘' : '') +
        ((real.estimating || L.isStaleData(real.lastPollOkMs, now))
          ? ' · 推算中（API 未更新，最後更新 ' + hkClock(real.lastPollOkMs) + '）' : ' · 位置為推算');
      sceneMode = state === 'disrupted' ? 'running' : state;
      if (est.phase === 'dwell' || est.phase === 'departing') {
        etaText = (departing ? '車門關閉 · 即將開車 · ' : '停站中 · ') +
          dwellStation.zh + '站 · 下一站 ' +
          route.stations[est.nextIndex].zh + ' · 預計 ' + hkClock(est.endMs) +
          ' 到' + endStation.zh;
      }
      if (est.phase === 'riding') {
        maybeAnnounceApproaching(est.nextIndex, est.segmentProgress);
      }
    }
  } else {
    const p = progress();
    const motion = L.classicMotion(p, route.stations.length, route.weights, duration,
      train.profile);
    segProgress = motion.segmentProgress;
    segFromIndex = motion.currentIndex;
    segToIndex = motion.nextIndex;
    signCurrentIndex = motion.currentIndex;
    signNextIndex = motion.nextIndex;
    signEndIndex = route.stations.length - 1;
    signPhase = state === 'idle' || state === 'arrived' ||
      state === 'break' || state === 'breakDone' ? state
      : state === 'paused' && motion.phase === 'running' ? 'paused'
      : motion.phase;
    sceneProgress = motion.positionProgress;
    motionPhase = state === 'paused' ? 'paused' : motion.phase;
    velocityRatio = state === 'running' ? motion.velocityRatio : 0;
    speedKmh = state === 'running' ? (motion.speedKmh || 0) : 0;
    speedPhase = state === 'running' ? (motion.speedPhase || 'stopped')
      : 'stopped';
    segmentDurationSec = motion.runningSec || 0;
    if ((motion.phase === 'dwell' || motion.phase === 'departing') &&
        (state === 'running' || state === 'paused')) {
      dwellStation = route.stations[motion.currentIndex];
      departing = motion.phase === 'departing';
      shown = dwellStation;
      nextIndex = motion.currentIndex;
    } else {
      nextIndex = motion.nextIndex;
      shown = state === 'idle' ? from : route.stations[motion.nextIndex];
    }
    etaText = state === 'break' || state === 'breakDone'
      ? '休息後再出發'
      : dwellStation
        ? (departing ? '車門關閉 · 即將開車 · ' : '停站中 · ') +
          dwellStation.zh + '站 · 下一站 ' +
          route.stations[Math.min(motion.nextIndex + 1,
            route.stations.length - 1)].zh
        : from.zh + ' → ' + to.zh + (state === 'running' || state === 'paused'
          ? ' · 下一站 ' + route.stations[motion.nextIndex].zh : '');
    if (state === 'running' && motion.phase === 'running') {
      maybeAnnounceApproaching(motion.nextIndex, motion.segmentProgress);
    }
  }

  if (boardingSeq) {
    dwellStation = null; departing = false;
    sceneMode = boardingSeq.phase;
    motionPhase = boardingSeq.phase;
    velocityRatio = 0;
    waitSeconds = boardingSeq.phase === 'waiting'
      ? Math.max(0, (boardingSeq.until - now) / 1000) : 0;
    waitTotalSeconds = boardingSeq.totalMs ? boardingSeq.totalMs / 1000 : 0;
    boardingProgress = boardingSeq.phase === 'boarding' && boardingSeq.totalMs
      ? Math.min(1, Math.max(0, 1 - (boardingSeq.until - now) / boardingSeq.totalMs))
      : 0;
    timerText = L.formatClock(remaining);
    shown = route.stations[0];
    nextIndex = 1;
    signCurrentIndex = 0;
    signNextIndex = 1;
    signPhase = boardingSeq.phase === 'waiting' ? 'waiting' : 'boarding';
    segProgress = 0;
    segFromIndex = 0;
    segToIndex = 0;
    etaText = boardingSeq.phase === 'waiting'
      ? '月台等候 · 列車約 ' + Math.ceil(waitSeconds) +
        ' 秒後到站 · 專注計時上車後開始'
      : '列車已到站 · 車門開啟 · 正在上車 · 計時即將開始';
  }
  // Boarding transition: train stopped at the platform, then interior.
  if (sessionMode === 'real' && state === 'running' && now < boardingUntil) {
    dwellStation = null; departing = false;
    sceneMode = 'boarding';
    motionPhase = 'boarding';
    velocityRatio = 0;
    shown = route.stations[real.boardIndex];
    nextIndex = real.boardIndex;
    signCurrentIndex = real.boardIndex;
    signNextIndex = real.boardIndex + 1;
    signEndIndex = real.endIndex;
    signPhase = 'boarding';
    segProgress = 0;
    segFromIndex = real.boardIndex;
    segToIndex = real.boardIndex;
    etaText = '列車已到站 · 正在上車';
  }
  // Main sign: current/departure station until approaching the next one;
  // the next station is always shown separately, explicitly labelled.
  if (sceneMode === 'boarding' || sceneMode === 'waiting') {
    speedKmh = 0; speedPhase = 'stopped';
  }
  const sign = L.stationSignState(signPhase, signCurrentIndex, signNextIndex,
    segProgress, signEndIndex);
  shown = route.stations[sign.mainIndex];
  const labelledNext = sign.labelledNextIndex == null
    ? null : route.stations[sign.labelledNextIndex];
  const speedUnits = L.sceneSpeedUnits(route, signCurrentIndex,
    velocityRatio, segmentDurationSec, train);
  if (sessionMode === 'real' && train.maxSpeedKmh) {
    speedKmh = velocityRatio * train.maxSpeedKmh;
    speedPhase = velocityRatio <= 0 ? 'stopped'
      : velocityRatio >= 0.99 ? 'cruising' : 'accelerating';
  }
  currentVelocity = Math.min(1, speedUnits / (train.visualMaxUnits || 11));
  audio.setRunning(state === 'running' || state === 'disrupted' ? velocityRatio : 0);
  // Soundscape follows the real alignment: tunnel reverb underground,
  // curve squeal from heading change rate, platform ambience waiting,
  // traction motor character per train type.
  audio.setTrainType(train.id === 'r' ? 'r' : train.id === 'a' ? 'a' : 'm');
  {
    const motionInfo = scene.getMotionInfo();
    let curve = 0;
    if (motionInfo.headingDeg != null && state === 'running') {
      const nowMs = performance.now();
      if (lastHeadingDeg != null && nowMs > lastHeadingAt) {
        let dHeading = motionInfo.headingDeg - lastHeadingDeg;
        if (dHeading > 180) dHeading -= 360;
        if (dHeading < -180) dHeading += 360;
        const rate = Math.abs(dHeading) / ((nowMs - lastHeadingAt) / 1000);
        curve = Math.min(1, Math.max(0, (rate - 1.2) / 4));
      }
      lastHeadingDeg = motionInfo.headingDeg;
      lastHeadingAt = nowMs;
    }
    audio.setEnvironment({
      tunnel: motionInfo.sectionType === 'tunnel' ? 1 : 0,
      curve,
      platform: state === 'waiting'
    });
  }

  $('timer').textContent = timerText;
  $('timerState').textContent = departing && state === 'running' ? '即將開車'
    : dwellStation && state === 'running' ? '停站中' : {
    idle: sessionMode === 'real' ? '選擇一班實際列車' : '未出發',
    running: sessionMode === 'real' ? '實際列車行駛中' : '行駛中',
    paused: '臨時停車', waiting: '月台等候', disrupted: '班次受阻',
    arrived: '已到站', break: '到站轉車 · 休息中', breakDone: '休息完成'
  }[state];
  const etaEl = $('timerEta');
  if (etaEl) {
    let posText = '';
    if (state === 'running' || state === 'paused' || state === 'disrupted') {
      const mi = scene.getMotionInfo();
      const fromSt = route.stations[Math.min(segFromIndex, route.stations.length - 1)];
      const toSt = route.stations[Math.min(segToIndex, route.stations.length - 1)];
      const segPct = Math.round(Math.max(0, Math.min(1, segProgress || 0)) * 100);
      posText = ' · 推算位置 ' + fromSt.zh + '→' + toSt.zh + ' ' + segPct + '%' +
        (mi.chainageM > 0 ? ' · 里程 ' + (mi.chainageM / 1000).toFixed(2) + ' km' : '') +
        (sessionMode === 'real' && real && real.estimating ? '（推算中）' : '（推算）');
    }
    etaEl.textContent = etaText + posText;
  }
  const speedEl = $('speedKmh');
  if (speedEl) {
    speedEl.hidden = !train.maxSpeedKmh;
    if (train.maxSpeedKmh) {
      const phaseZh = { accelerating: '加速中', cruising: '巡航',
        braking: '制動中', stopped: '停站' }[speedPhase] || '';
      speedEl.textContent = Math.round(speedKmh) + ' km/h' +
        (phaseZh ? ' · ' + phaseZh : '');
    }
  }

  if ($('pidsNext').textContent !== shown.zh &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const pids = document.querySelector('.pids');
    if (pids && !pids.classList.contains('sign-changing')) {
      pids.classList.add('sign-changing');
      setTimeout(() => pids.classList.remove('sign-changing'), 320);
    }
  }
  $('pidsLabel').textContent = sign.mainLabel;
  $('pidsNext').textContent = shown.zh;
  $('pidsNextEn').textContent = shown.en;
  $('pidsNextLine').hidden = !labelledNext;
  $('pidsNextLine').textContent = labelledNext
    ? '下一站 ' + labelledNext.zh + ' · ' + labelledNext.en : '';
  // Reference PIDS card: service chip, destination, clock, station
  // code chip, transfer box, route line with dots.
  {
    const dest = route.stations[route.stations.length - 1];
    $('pidsService').textContent = sessionMode === 'real' ? '即時班次' : '各站停靠';
    $('pidsDestEn').textContent = 'Local for ' + dest.en;
    $('pidsClock').textContent = hkClock(now);
    $('pidsCode').textContent = shown.code;
    const transfers = (INTERCHANGE_LINES[shown.code] || [])
      .filter(code => code !== route.line);
    const tBox = $('pidsTransfer');
    if (transfers.length) {
      tBox.hidden = false;
      tBox.innerHTML = '<span class="t-head">轉乘 Transfer</span>' +
        transfers.map(code =>
          '<span class="t-row"><span class="t-dot" style="background:' +
          LINE_COLORS[code] + '"></span>' + LINE_NAMES[code][0] + '</span>'
        ).join('');
    } else {
      tBox.hidden = true;
      tBox.innerHTML = '';
    }
    const routeEl = $('pidsRoute');
    const stops = route.stations;
    const key = route.id + ':' + sign.mainIndex;
    if (routeEl.dataset.key !== key) {
      routeEl.dataset.key = key;
      routeEl.innerHTML = stops.map((st, i) => {
        const left = stops.length === 1 ? 50
          : 4 + (i / (stops.length - 1)) * 92;
        const showName = i === sign.mainIndex ||
          i === stops.length - 1 || i === 0;
        return '<span class="r-stop' + (i === sign.mainIndex ? ' current' : '') +
          '" style="left:' + left + '%"><span class="r-dot"></span>' +
          (showName ? '<span class="r-name">' + st.zh + '</span>' : '') +
          '</span>';
      }).join('');
    }
  }
  // Two PIDS layouts, kept separate: HSR next-station card,
  // MTR route-strip card.
  {
    const isHsr = train.id === 'hsr' || train.id === 'hyperloop';
    $('pids').hidden = !isHsr;
    $('pidsMtr').hidden = isHsr;
    if (!isHsr) {
      $('pmLineName').textContent = route.lineZh;
      const exitThisSide = seatChoice.side === 'right';
      $('pmExit').innerHTML = (exitThisSide
        ? '請在此側下車<span>Please exit this side</span>'
        : '請在另一側下車<span>Please exit the other side</span>');
      $('pmNext').textContent = sign.mainLabel + ' ' + shown.zh + ' · ' +
        shown.en + (labelledNext
          ? '　下一站 ' + labelledNext.zh + ' · ' + labelledNext.en : '');
      const stops = route.stations;
      const cur = sign.mainIndex;
      const from = Math.max(0, Math.min(cur - 2, stops.length - 7));
      const win = stops.slice(from, from + 7);
      const key = route.id + ':' + cur + ':' + from;
      const strip = $('pmStrip');
      if (strip.dataset.key !== key) {
        strip.dataset.key = key;
        const pos = i => 7 + (win.length === 1 ? 43
          : (i / (win.length - 1)) * 86);
        const curPos = pos(cur - from);
        strip.innerHTML =
          '<div class="pm-track"></div>' +
          '<div class="pm-track-grey" style="width:' + curPos + '%"></div>' +
          '<div class="pm-arrow" style="left:' + curPos + '%"></div>' +
          win.map((st, wi) => {
            const i = from + wi;
            const ticks = (INTERCHANGE_LINES[st.code] || [])
              .filter(code => code !== route.line)
              .map(code => '<span class="pm-tick" style="background:' +
                LINE_COLORS[code] + '"></span>').join('');
            return '<span class="pm-stop' +
              (i < cur ? ' travelled' : '') +
              (i === cur ? ' current' : '') +
              '" style="left:' + pos(wi) + '%">' +
              '<span class="pm-ticks">' + ticks + '</span>' +
              '<span class="pm-dot"></span>' +
              '<span class="pm-zh">' + st.zh + '</span>' +
              '<span class="pm-en">' + st.en + '</span></span>';
          }).join('');
      }
    }
  }
  if (sessionMode === 'real' && real) {
    $('pidsDir').textContent = '往' + (L.DEST_NAMES[real.dest] || [real.dest])[0] +
      ' · ' + real.plat + ' 號月台';
  }

  stationEls.forEach(el => {
    const i = Number(el.dataset.index);
    const inSpan = sessionMode !== 'real' || !real ||
      (i >= real.boardIndex && i <= real.endIndex);
    el.classList.toggle('done', state !== 'idle' && inSpan && i < sign.mainIndex);
    el.classList.toggle('current', i === sign.mainIndex);
  });

  $('startBtn').hidden = sessionMode === 'real' ||
    !(state === 'idle' || state === 'breakDone');
  $('startBtn').textContent = state === 'breakDone' ? '再出發' : '出發';
  // Real trains do not wait: no pause in real mode.
  $('pauseBtn').hidden = sessionMode === 'real' ||
    !(state === 'running' || state === 'paused');
  $('pauseBtn').textContent = state === 'paused' ? '繼續行駛' : '臨時停車';
  const tsb = $('testSpeedBtn');
  if (tsb) {
    tsb.hidden = sessionMode === 'real' ||
      !(state === 'running' || state === 'paused');
    tsb.textContent = '測試倍速 ×' + testSpeed +
      (testSpeedUsed ? '（測試中，不發車票）' : '');
  }
  $('noPauseNote').hidden = !(sessionMode === 'real' &&
    (state === 'waiting' || state === 'running' || state === 'disrupted'));
  $('abandonBtn').hidden = !(state === 'running' || state === 'paused' ||
    state === 'waiting' || state === 'disrupted');
  $('abandonBtn').textContent = abandonArmed ? '確定放棄本趟行程？' : '放棄此程';
  $('backToSelectBtn').hidden = !(state === 'idle' || state === 'break' || state === 'breakDone');
  $('ticket').hidden = state !== 'arrived';
  $('taskInput').disabled = sessionActive();
  $('boardStation').disabled = sessionActive();
  applyModeChrome();

  // Square in-carriage screen: focus countdown remaining (not the
  // platform-wait countdown). Real mode counts down to destination;
  // while waiting it shows the booked ride length until boarding.
  let focusTimerText = L.formatClock(remaining);
  let focusTimerLabel = '專注倒數';
  if (state === 'break' || state === 'breakDone') {
    focusTimerLabel = '休息倒數';
  } else if (state === 'paused') {
    focusTimerLabel = '已暫停';
  } else if (sessionMode === 'real' && real) {
    if (state === 'waiting') {
      focusTimerText = L.formatClock(Math.max(0,
        (real.anchors[real.endIndex] - real.anchors[real.boardIndex]) / 1000));
    } else if (state === 'arrived') {
      focusTimerText = '00:00';
    } else {
      focusTimerText = timerText;
    }
  } else if (state === 'arrived') {
    focusTimerText = '00:00';
  }

  scene.setJourney({
    mode: state === 'break' || state === 'breakDone' ? 'arrived' : sceneMode,
    phase: motionPhase,
    velocityRatio,
    speedUnits,
    speedKmh,
    maxSpeedKmh: train.maxSpeedKmh || 0,
    speedPhase,
    waitSeconds,
    waitTotalSeconds,
    boardingProgress,
    progress: sceneProgress,
    segmentProgress: segProgress,
    segFromIndex, segToIndex, segFraction: segProgress,
    stationZh: shown.zh, stationEn: shown.en, color: route.color,
    signLabel: sign.mainLabel,
    nextStationZh: labelledNext ? labelledNext.zh : '',
    nextStationEn: labelledNext ? labelledNext.en : '',
    stations: route.stations.map(st => ({
      zh: st.zh, en: st.en,
      interchange: (INTERCHANGE_LINES[st.code] || [])
        .filter(code => code !== route.line)
        .map(code => ({ zh: LINE_NAMES[code][0], color: LINE_COLORS[code] }))
    })),
    currentIndex: signCurrentIndex,
    nextIndex: signNextIndex,
    platformSide: 'right',
    timerText: focusTimerText,
    timerLabel: focusTimerLabel
  });

  // Door chime/announcement timing at intermediate stops: opening
  // beeps as doors open on arrival; closing beeps plus stand-back
  // announcement fire at the START of 'departing' (doors begin the
  // 2.4s linear close, then hold closed 2s before moving), never
  // after the train is already running again.
  if (state === 'running' && motionPhase === 'dwell' && dwellStation) {
    const idx = route.stations.indexOf(dwellStation);
    if (dwellDoorStation !== idx) {
      dwellDoorStation = idx;
      audio.doorOpening();
announceArrivedAt(dwellStation, false);
    }
  } else if (state === 'running' && motionPhase === 'departing' &&
             dwellStation) {
    const idx = route.stations.indexOf(dwellStation);
    if (dwellClosingStation !== idx) {
      dwellClosingStation = idx;
      audio.doorClosing();
announceStandBack();
    }
  }
}

function hkClock(ms) {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Hong_Kong', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(ms));
}

function maybeAnnounceApproaching(nextIndex, segmentProgress) {
  if (segmentProgress < L.APPROACHING_FRACTION || approachingFor === nextIndex) return;
  if (sessionMode === 'real' && real && nextIndex > real.endIndex) return;
  if (sessionMode === 'real' && route.stations[nextIndex].future) return;
  approachingFor = nextIndex;
  announceNextStation(route.stations[nextIndex]);
}

function resetSession(nextState) {
  if (sessionActive() || state === 'arrived') clearActiveSession();
  clearInterval(tickTimer);
  stopRealPolling();
  real = null;
  state = nextState;
  duration = classicDurationSec();
  remaining = duration;
  sessionFocusMinutes = focusMinutes;
  testSpeed = 1; testSpeedUsed = false;
  abandonArmed = false;
  approachingFor = -1;
  dwellDoorStation = -1;
  dwellClosingStation = -1;
  departureAnnounced = false;
  boardingSeq = null;
  $('disruptBox').hidden = true;
  render();
}

function startTicking() {
  clearInterval(tickTimer);
  tickTimer = setInterval(tick, 250);
}
// ----- active session persistence: reload must not restart focus --
// Snapshot continuously; restore on load, wall-clock based so time
// spent reloading still counts.
let lastActiveSave = 0;
function saveActiveSession(force) {
  const now = Date.now();
  if (!force && now - lastActiveSave < 1000) return;
  lastActiveSave = now;
  if (!sessionActive()) return;
  try {
    localStorage.setItem(ACTIVE_KEY, JSON.stringify({
      v: 1, savedAt: now, sessionId, routeId: route.id, sessionMode,
      state, task: currentTask, duration, remaining,
      focusMinutes, sessionFocusMinutes,
      endAt, boardIndex, boardingSeq,
      real: real ? { ...real, pollTimer: 0, polling: false } : null
    }));
  } catch { /* storage full/blocked: session continues in memory */ }
}
function clearActiveSession() {
  try { localStorage.removeItem(ACTIVE_KEY); } catch { /* ignore */ }
}
function restoreActiveSession() {
  let snap = null;
  try { snap = JSON.parse(localStorage.getItem(ACTIVE_KEY) || 'null'); }
  catch { snap = null; }
  if (!snap || snap.v !== 1) return false;
  if (Date.now() - snap.savedAt > 6 * 3600 * 1000) {
    clearActiveSession();
    return false;
  }
  const savedRoute = L.ROUTES.find(r => r.id === snap.routeId);
  if (!savedRoute || !isUnlocked(savedRoute)) return false;
  if (!['running', 'paused', 'waiting', 'disrupted', 'break'].includes(snap.state)) {
    return false;
  }
  route = savedRoute;
  localStorage.setItem(ROUTE_KEY, route.id);
  sessionMode = snap.sessionMode === 'real' ? 'real' : 'classic';
  localStorage.setItem(MODE_KEY, sessionMode);
  sessionId = snap.sessionId || '';
  currentTask = snap.task || '';
  $('taskInput').value = currentTask;
  // Restore the chosen duration with the session; old snapshots
  // without it derive from the saved classic duration when safe.
  const derivedMinutes = snap.sessionMode === 'classic' && snap.duration &&
    !TEST_SECONDS && ['running', 'paused', 'waiting'].includes(snap.state)
    ? L.clampFocusMinutes(Math.round(snap.duration / 60)) : focusMinutes;
  focusMinutes = L.clampFocusMinutes(
    snap.focusMinutes == null ? derivedMinutes : snap.focusMinutes);
  sessionFocusMinutes = L.clampFocusMinutes(
    snap.sessionFocusMinutes == null ? focusMinutes
      : snap.sessionFocusMinutes);
  try { localStorage.setItem(DURATION_KEY, String(focusMinutes)); }
  catch { /* storage blocked */ }
  duration = snap.duration || classicDurationSec();
  remaining = snap.remaining ?? duration;
  endAt = snap.endAt || 0;
  boardIndex = snap.boardIndex || 0;
  boardingSeq = snap.boardingSeq || null;
  real = snap.real || null;
  state = snap.state;
  abandonArmed = false;
  approachingFor = -1;
  applyRouteChrome();
  applyModeChrome();
  buildRoutePicker();
  buildTrainPicker();
  buildStationLine();
  buildBoardStations();
  showScreen('focus');
  render();
  if (state !== 'paused') startTicking();
  if (real && ['waiting', 'running', 'disrupted'].includes(state)) {
    scheduleRealPoll(300);
  }
  setMsg('controlMsg', '已恢復專注進度：' + currentTask, 'ok');
  return true;
}

function tick() {
  const now = Date.now();
  saveActiveSession(false);
  if (boardingSeq) {
    if (boardingSeq.phase === 'waiting' && now >= boardingSeq.until) {
      boardingSeq = { phase: 'boarding', until: now + (TEST_SECONDS ? 900 : 3500), totalMs: TEST_SECONDS ? 900 : 3500 };
      state = 'waiting';
      audio.doorOpening();
announceTemplate(lang => [frag(lang, 'arrived'),
        frag(lang, 'please-board')],
        '列車已到站，請上車。 The train has arrived. Please board.', false);
      setMsg('controlMsg', '列車已到站，車門開啟，正在上車。', 'ok');
    } else if (boardingSeq.phase === 'boarding' && now >= boardingSeq.until) {
      boardingSeq = null;
      state = 'running';
      endAt = Date.now() + remaining * 1000;
      const beepMs = audio.doorClosing();
      // Defer the realtime panel refresh until after the seat
      // camera blend: network + DOM rebuild mid-transition janked.
      setTimeout(() => refreshRealtime(true), 2000);
      setTimeout(() => {
        if (state !== 'running') return;
        announce([
          { id: 'zh-stand-back', text: '請勿靠近車門。', lang: 'zh' },
          { text: '下一站：' + route.stations[1].zh + '。', lang: 'zh' },
          { id: 'en-stand-back', text: 'Please stand back from the doors.', lang: 'en' },
          { text: 'Next station, ' + route.stations[1].en + '.', lang: 'en' }
        ]);
      }, Math.min(beepMs, 1200));
      setMsg('controlMsg', '車門關閉，列車出發，專注計時開始。', 'ok');
    }
    render();
    return;
  }
  if (sessionMode === 'real' && real) {
    if (state === 'waiting' && now >= real.anchors[real.boardIndex]) {
      departRealTrain();
    } else if ((state === 'running' || state === 'disrupted') &&
        now >= real.anchors[real.endIndex] + 2000) {
      // Predicted arrival time reached (polls keep it updated for delays).
      arrive();
      return;
    }
    render();
    return;
  }
  remaining = Math.max(0, (endAt - now) / 1000);
  if (remaining <= 0) {
    clearInterval(tickTimer);
    if (state === 'running') arrive();
    else if (state === 'break') finishBreak();
    return;
  }
  render();
}


// ----- three-screen flow: start -> select -> focus (landscape) -----
let currentScreen = 'start';
async function requestLandscape() {
  try {
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    }
  } catch (err) { /* unsupported: focus layout still usable */ }
  try {
    if (screen.orientation && screen.orientation.lock) {
      await screen.orientation.lock('landscape');
    }
  } catch (err) { /* iOS Safari etc: no lock available */ }
}
function showScreen(name) {
  currentScreen = name;
  $('screenStart').hidden = name !== 'start';
  $('screenSelect').hidden = name !== 'select';
  $('screenFocus').hidden = name !== 'focus';
  document.body.dataset.screen = name;
  if (name === 'focus') {
    requestLandscape();
  } else if (screen.orientation && screen.orientation.unlock) {
    try { screen.orientation.unlock(); } catch (err) { /* ignore */ }
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
  if (name !== 'focus' && window.__flushPendingUpdate) {
    window.__flushPendingUpdate();
  }
  window.scrollTo(0, 0);
}
$('toSelectBtn').addEventListener('click', () => {
  audio.unlock(); audio.uiClick();
  showScreen('select');
  refreshRealtime(true);
  if (sessionMode === 'real') loadRealTrains();
});
$('backToStartBtn').addEventListener('click', () => showScreen('start'));
$('backToSelectBtn').addEventListener('click', () => showScreen('select'));

// ---------- classic session ----------
function requireTask() {
  const task = $('taskInput').value.trim();
  if (!task) {
    setMsg('taskMsg', '請先寫下本趟要專注的事項，再出發。', 'error');
    $('taskInput').focus();
    return '';
  }
  setMsg('taskMsg', '');
  return task;
}

function startJourney() {
  const task = requireTask();
  if (!task) return;
  // Every classic session starts first-person on the platform:
  // wait ~10 s while the train approaches and stops, doors open,
  // board and walk to the seat, doors close, then depart. The
  // focus timer starts only once aboard (endAt is set when the
  // boarding sequence finishes), so waiting never eats focus time.
  audio.unlock();
  currentTask = task;
  sessionId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  sessionFocusMinutes = focusMinutes;
  testSpeed = 1; testSpeedUsed = false;
  duration = classicDurationSec();
  remaining = duration;
  dwellDoorStation = -1;
  dwellClosingStation = -1;
  state = 'waiting';
  const waitMs = TEST_SECONDS ? 1600 : 10000;
  boardingSeq = { phase: 'waiting', until: Date.now() + waitMs, totalMs: waitMs };
  abandonArmed = false;
  approachingFor = -1;
  buildRoutePicker();
  buildTrainPicker();
  showScreen('focus');
  render();
  startTicking();
  saveActiveSession(true);
  setMsg('controlMsg', '月台等候：列車約 10 秒後到站，經典模式 ' + focusMinutes +
    ' 分鐘專注計時上車後開始。', 'ok');
announcePlatformArriving(1);
  // Warm shaders/textures/announcement clips during the ~10 s
  // platform wait so boarding animation does no first-use work.
  setTimeout(() => {
    if (scene.warmUpBoarding) scene.warmUpBoarding();
    if (audio.warmFragments) audio.warmFragments([
      'zh-arrived', 'zh-please-board', 'zh-stand-back',
      'en-arrived', 'en-please-board', 'en-stand-back']);
  }, 400);
}

function togglePause() {
  if (sessionMode === 'real') return; // real trains cannot pause
  if (state === 'running') {
    remaining = Math.max(0, (endAt - Date.now()) / 1000);
    clearInterval(tickTimer);
    state = 'paused';
    audio.setRunning(0);
    audio.softBeep();
    setMsg('controlMsg', '臨時停車中，計時已暫停。準備就緒後，請按下「繼續行駛」。', '');
  } else if (state === 'paused') {
    state = 'running';
    endAt = Date.now() + remaining * 1000;
    startTicking();
    audio.setRunning(currentVelocity);
    audio.softBeep();
    setMsg('controlMsg', '繼續行駛。', 'ok');
  }
  abandonArmed = false;
  saveActiveSession(true);
  render();
}

function abandon() {
  if (!abandonArmed) {
    abandonArmed = true;
    render();
    setMsg('controlMsg', sessionMode === 'real'
      ? '實際列車不會等候您：再按一次「確定放棄本趟行程」即會下車取消，不發放車票，紀錄將標示為已放棄。'
      : '再按一次「確定放棄本趟行程」即會取消本趟行程，且不會記錄。', 'error');
    return;
  }
  if (sessionMode === 'real' && real) {
    const sessions = loadSessions();
    sessions.push({
      task: currentTask, routeId: route.id, mode: 'real', abandoned: true,
      from: route.stations[real.boardIndex].zh,
      to: route.stations[real.endIndex].zh,
      minutes: Math.max(0, Math.round(realElapsedSeconds() / 60)),
      finishedAt: new Date().toISOString()
    });
    localStorage.setItem(STORE_KEY, JSON.stringify(sessions.slice(-200))); window.dispatchEvent(new Event('nf-state-changed')); window.dispatchEvent(new Event('nf-state-changed'));
    renderStats();
  }
  audio.stopAll();
  audio.cancelAnnouncements();
  resetSession('idle');
  buildRoutePicker();
  buildTrainPicker();
  buildBoardStations();
  if (sessionMode === 'real') loadRealTrains();
  setMsg('controlMsg', '本趟行程已取消。調整完成後再出發。', '');
  showScreen('select');
  refreshRealtime(true);
}

function creditTickets(reward) {
  if (sessionId && creditedSessionId !== sessionId && !tickets.credited.includes(sessionId)) {
    tickets.balance += reward;
    const bal = $('ticketBalanceBtn');
    if (bal) {
      bal.classList.remove('celebrate');
      void bal.offsetWidth;
      bal.classList.add('celebrate');
      setTimeout(() => bal.classList.remove('celebrate'), 700);
    }
    tickets.credited = tickets.credited.concat(sessionId).slice(-200);
    creditedSessionId = sessionId;
    saveTickets();
    return true;
  }
  return false;
}

function arrive() {
  const wasReal = sessionMode === 'real' && !!real;
  const reward = wasReal ? REAL_REWARD : CLASSIC_REWARD;
  const fromStation = wasReal ? route.stations[real.boardIndex] : route.stations[0];
  const toStation = wasReal ? route.stations[real.endIndex]
    : route.stations[route.stations.length - 1];
  const sessionMinutes = wasReal
    ? Math.max(1, Math.round(realElapsedSeconds() / 60))
    : sessionFocusMinutes;
  state = 'arrived';
  remaining = 0;
  clearActiveSession();
  if (window.__flushPendingUpdate) setTimeout(window.__flushPendingUpdate, 600);
  stopRealPolling();
  const sessions = loadSessions();
  if (!testSpeedUsed) sessions.push({
    task: currentTask, routeId: route.id, mode: wasReal ? 'real' : 'classic',
    from: fromStation.zh, to: toStation.zh, minutes: sessionMinutes,
    finishedAt: new Date().toISOString()
  });
  localStorage.setItem(STORE_KEY, JSON.stringify(sessions.slice(-200))); window.dispatchEvent(new Event('nf-state-changed')); window.dispatchEvent(new Event('nf-state-changed'));
  const earned = testSpeedUsed ? false : creditTickets(reward);
  renderBalance();
  buildRoutePicker();
  buildTrainPicker();
  buildBoardStations();
  $('ticketEarn').textContent = earned
    ? '+' + reward + ' 車票（餘額 ' + tickets.balance + ' 張）' +
      (wasReal ? ' · 即時班次完成獎勵' : '') +
      (TEST_SECONDS ? ' · 測試模式，不計入正式餘額' : '')
    : '';
  $('ticketRoute').textContent = fromStation.zh + ' → ' + toStation.zh;
  $('ticketTask').textContent = '專注事項：' + currentTask;
  $('ticketMeta').textContent = route.lineZh + ' · ' +
    (wasReal ? '即時班次 · 專注 ' + sessionMinutes + ' 分鐘'
      : '經典模式 ' + sessionMinutes + ' 分鐘') + ' · ' +
    new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Hong_Kong', month: 'numeric', day: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date()) + ' 到站';
  render();
  renderStats();
  audio.stopAll();
  const chimeMs = audio.arrivalChime();
  setTimeout(() => {
    audio.doorOpening();
announceArrivedAt(toStation, true);
  }, Math.max(chimeMs, 600));
  setMsg('controlMsg', testSpeedUsed
    ? '到站。測試倍速行程，不發車票、不計正式紀錄。'
    : '到站。完成一趟專注，+' + reward + ' 張車票已存入您的旅程紀錄。', 'ok');
  if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
}

function startBreak() {
  state = 'break';
  duration = BREAK_SECONDS;
  remaining = duration;
  endAt = Date.now() + remaining * 1000;
  buildRoutePicker();
  buildTrainPicker();
  render();
  startTicking();
  setMsg('controlMsg', '到站轉車：休息 5 分鐘，離開座位行一圈。', 'ok');
}

function finishBreak() {
  clearActiveSession();
  state = 'breakDone';
  remaining = 0;
  buildRoutePicker();
  buildTrainPicker();
  render();
  audio.arrivalChime();
  showScreen('select');
  setMsg('controlMsg', '休息完成。寫下下一趟要做的事，再出發。', 'ok');
  if (navigator.vibrate) navigator.vibrate(120);
}

$('startBtn').addEventListener('click', startJourney);
$('pauseBtn').addEventListener('click', togglePause);
$('testSpeedBtn').addEventListener('click', () => {
  if (sessionMode === 'real') return;
  const next = testSpeed >= 8 ? 1 : testSpeed * 2;
  if (state === 'running') {
    const rem = Math.max(0, (endAt - Date.now()) / 1000);
    endAt = Date.now() + rem * (testSpeed / next) * 1000;
  } else if (state === 'paused') {
    remaining = remaining * (testSpeed / next);
  }
  testSpeed = next;
  if (next > 1) testSpeedUsed = true;
  setMsg('controlMsg', '測試倍速 ×' + next +
    '：只供測試，今趟不發車票、不計正式紀錄。', '');
  render();
});
$('abandonBtn').addEventListener('click', abandon);
$('breakBtn').addEventListener('click', startBreak);
$('againBtn').addEventListener('click', () => {
  resetSession('idle');
  buildRoutePicker();
  buildTrainPicker();
  buildBoardStations();
  if (sessionMode === 'real') loadRealTrains();
  $('taskInput').value = '';
  showScreen('select');
  $('taskInput').focus();
  setMsg('controlMsg', '已回到出發站，寫下下一趟的專注事項。', '');
});
$('taskInput').addEventListener('keydown', e => {
  if (e.key === 'Enter' && state === 'idle' && sessionMode === 'classic') startJourney();
});

// ---------- sound controls ----------
$('soundToggle').addEventListener('click', () => {
  soundSettings.enabled = !soundSettings.enabled;
  audio.unlock();
  audio.setEnabled(soundSettings.enabled);
  saveSoundSettings();
  renderSoundControls();
  if (soundSettings.enabled) audio.uiClick();
  setMsg('soundMsg', soundSettings.enabled ? '聲音已開。' : '聲音已關，報站文字仍會顯示。', '');
});
$('announceToggle').addEventListener('click', () => {
  soundSettings.announcements = !soundSettings.announcements;
  audio.unlock();
  audio.setAnnouncements(soundSettings.announcements);
  saveSoundSettings();
  renderSoundControls();
  if (soundSettings.announcements) {
    const info = audio.voiceInfo();
    setMsg('soundMsg', info.available && info.cantonese
      ? '報站已開啟（粵語優先，其後為英文）。'
      : '報站已開啟，但此裝置尚無可用的粵語語音，將以文字顯示。', info.cantonese ? 'ok' : 'error');
  } else {
    setMsg('soundMsg', '報站已關，車廂聲不受影響。', '');
  }
});
$('trilingualToggle').addEventListener('click', () => {
  soundSettings.trilingual = !soundSettings.trilingual;
  saveSoundSettings();
  renderSoundControls();
  setMsg('soundMsg', soundSettings.trilingual
    ? '三語報站已開啟（粵語、普通話、英文；高鐵一向提供三語報站）。'
    : '三語報站已關（粵語、英文；高鐵仍三語）。', 'ok');
});
$('soundVolume').addEventListener('input', e => {
  soundSettings.volume = Number(e.target.value) / 100;
  audio.setVolume(soundSettings.volume);
  saveSoundSettings();
});
$('soundVolume').addEventListener('change', () => { audio.unlock(); audio.uiClick(); });

// ---------- real-train mode ----------
async function fetchPredictions(stationCode) {
  const url = 'https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=' +
    route.line + '&sta=' + stationCode + '&lang=TC';
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 10000) : 0;
  let res;
  try {
    res = await fetch(url, { cache: 'no-store',
      signal: controller ? controller.signal : undefined });
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('連線逾時');
    throw err;
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  const entry = data && data.data && data.data[route.line + '-' + stationCode];
  if (!entry) throw new Error('回傳格式不符');
  const trains = (entry[route.dir] || []).map(t => ({
    dest: t.dest, plat: t.plat, seq: t.seq, valid: t.valid,
    ttnt: Number(t.ttnt), timeMs: L.parseHkTime(t.time)
  })).filter(t => isFinite(t.timeMs));
  return { trains, currTime: entry.curr_time || data.curr_time || '',
    isdelay: data.isdelay === 'Y' };
}

let realListLoading = false;
async function loadRealTrains() {
  if (sessionMode !== 'real' || sessionActive() || realListLoading) return;
  realListLoading = true;
  const station = route.stations[boardIndex];
  $('realRetry').disabled = true;
  $('realRetry').textContent = '載入中…';
  try {
    const { trains, currTime, isdelay } = await fetchPredictions(station.code);
    const now = Date.now();
    const boardable = trains
      .filter(t => L.boardingAnchor(t.timeMs, now).ok)
      .map(t => ({ train: t, plan: L.planRealJourney(route, boardIndex, t.dest) }))
      .filter(x => x.plan);
    const wrap = $('realTrains');
    wrap.innerHTML = '';
    if (!boardable.length) {
      wrap.innerHTML = '<p class="rt-empty">目前沒有可乘搭的班次（可能已過尾班車，或列車在此站前終止）。</p>';
    }
    boardable.forEach(({ train, plan }) => {
      const destName = L.DEST_NAMES[train.dest] || [train.dest, train.dest];
      const endStation = route.stations[plan.endIndex];
      const mins = Math.max(0, Math.ceil((train.timeMs - now) / 60000));
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'train-row';
      btn.innerHTML =
        '<div><div class="train-dest">往' + destName[0] + '</div>' +
        '<div class="train-sub">' + train.plat + ' 號月台 · ' + hkClock(train.timeMs) +
        ' 到' + station.zh + ' · 專注至' + endStation.zh +
        (plan.endsEarly ? '（列車終點）' : '') + '</div></div>' +
        '<span class="train-eta">' + (mins <= 0 ? '即將到站' : mins + ' 分鐘') +
        '<small>完成可獲得 2 張車票</small></span>' +
        '<span class="train-board">上車</span>';
      btn.setAttribute('aria-label', '上車：往' + destName[0] + '，' + train.plat +
        ' 號月台，約 ' + mins + ' 分鐘到站，完成可獲得 2 張車票，無法暫停');
      btn.addEventListener('click', () => boardRealTrain(train, plan));
      wrap.appendChild(btn);
    });
    $('realUpdated').textContent = '班次更新：' + currTime + '（香港時間）' +
      (isdelay ? ' · 港鐵顯示服務延誤' : '');
    setMsg('realMsg', '', '');
  } catch (err) {
    $('realTrains').innerHTML = '';
    $('realUpdated').textContent = '班次載入失敗';
    setMsg('realMsg', '無法載入即時班次（' + String(err && err.message || err) +
      '）。請檢查網路後按下「重新載入班次」。', 'error');
  } finally {
    realListLoading = false;
    $('realRetry').disabled = false;
    $('realRetry').textContent = '重新載入班次';
  }
}
$('realRetry').addEventListener('click', () => { audio.unlock(); loadRealTrains(); });

function boardRealTrain(train, plan, transferElapsedSec) {
  const task = requireTask();
  if (!task) return;
  audio.unlock();
  currentTask = task;
  if (!transferElapsedSec) {
    sessionId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  const now = Date.now();
  // Stale-train guard: a prediction already well in the past means the
  // train has departed this station. Anchoring the journey to that
  // stale time makes the estimate skip stations, so refuse and reload
  // the list instead. Within the dwell grace, anchor to now.
  const boarding = L.boardingAnchor(train.timeMs, now);
  if (!boarding.ok) {
    setMsg('realMsg', '本班車已駛離' + route.stations[boardIndex].zh +
      '站，班次列表已更新，請選擇下一班。', 'error');
    loadRealTrains();
    return;
  }
  const anchors = {};
  anchors[boardIndex] = boarding.anchorMs;
  anchors[plan.endIndex] = L.expectedArrivalMs(route, boardIndex, plan.endIndex, boarding.anchorMs);
  real = {
    boardIndex, endIndex: plan.endIndex, dest: train.dest, plat: train.plat,
    anchors, originalEndMs: anchors[plan.endIndex], delayMin: 0,
    focusStartMs: 0, elapsedBaseSec: transferElapsedSec || 0,
    missedPolls: 0, pollErrors: 0, pollTimer: 0, departed: false,
    lastPollOkMs: Date.now(), stale: false, polling: false,
    lastAnchorUpdateMs: Date.now(), maxProgress: 0, maxNextIndex: boardIndex
  };
  abandonArmed = false;
  approachingFor = -1;
  dwellDoorStation = -1;
  dwellClosingStation = -1;
  departureAnnounced = false;
  boardingSeq = null;
  $('disruptBox').hidden = true;
  buildRoutePicker();
  buildTrainPicker();
  buildBoardStations();
  if (boarding.anchorMs <= now + 45000) {
    // Train already en route / imminent: straight to the interior.
    real.waitedPlatform = false;
    state = 'waiting';
    render();
    startTicking();
    departRealTrain();
  } else {
    real.waitedPlatform = true;
    state = 'waiting';
    render();
    startTicking();
    announce([
      { text: '月台等候。往' + (L.DEST_NAMES[train.dest] || [train.dest])[0] +
        '的列車將於 ' + hkClock(boarding.anchorMs) + ' 到達。', lang: 'zh' },
      { text: 'Please wait on the platform. Your train arrives at ' + hkClock(boarding.anchorMs) + '.', lang: 'en' }
    ]);
    setMsg('controlMsg', '已加入本班實際列車：正在月台等候，列車到站即開始專注。完成可獲得 2 張車票，無法暫停。', 'ok');
  }
  showScreen('focus');
  scheduleRealPoll(400);
  refreshRealtime(true);
  setTimeout(() => { if (scene.warmUpBoarding) scene.warmUpBoarding(); }, 400);
}

function departRealTrain() {
  if (!real || real.departed) return;
  real.departed = true;
  if (real.waitedPlatform) {
    // Train has stopped at the platform: brief boarding scene, door
    // chime, then the interior window view as the journey starts.
    boardingUntil = Date.now() + 2600;
    audio.doorOpening();
  }
  real.focusStartMs = Math.min(Date.now(), real.anchors[real.boardIndex]);
  if (real.focusStartMs < Date.now() - 120000) real.focusStartMs = Date.now();
  state = 'running';
  const nextStation = route.stations[Math.min(real.boardIndex + 1, real.endIndex)];
  const beepMs = audio.doorClosing();
  setTimeout(() => {
    if (state !== 'running' && state !== 'disrupted') return;
    announce([
      { text: '車門即將關閉。下一站：' + nextStation.zh + '。', lang: 'zh' },
      { text: 'Doors closing. Next station, ' + nextStation.en + '.', lang: 'en' }
    ]);
    audio.setRunning(currentVelocity);
  }, Math.min(beepMs, 1200));
  // Departure announcement already named the next station; the
  // approaching announcement (aligned with the sign transition) must
  // still fire later in the segment, so do not pre-mark it here.
  approachingFor = -1;
  buildRoutePicker();
  buildTrainPicker();
  render();
  setMsg('controlMsg', '實際列車已駛離，專注開始。實際列車行駛中，無法暫停；完成可獲得 2 張車票。', 'ok');
}

function scheduleRealPoll(delayMs) {
  if (!real) return;
  clearTimeout(real.pollTimer);
  real.pollTimer = setTimeout(pollReal,
    delayMs == null ? L.REAL_POLL_INTERVAL_MS : delayMs);
}
function stopRealPolling() {
  if (real) clearTimeout(real.pollTimer);
}

async function pollReal() {
  if (!real || sessionMode !== 'real' ||
      !['waiting', 'running', 'disrupted'].includes(state)) return;
  if (real.polling) {
    // Never overlap requests; retry after one interval so the poll
    // chain survives a slow response instead of silently dying.
    scheduleRealPoll(L.REAL_POLL_INTERVAL_MS);
    return;
  }
  real.polling = true;
  const thisReal = real;
  try {
    await pollRealInner();
  } finally {
    thisReal.polling = false;
  }
}

async function pollRealInner() {
  const now = Date.now();
  const est = realEstimate(now);
  const watchIndexes = [...new Set([
    state === 'waiting' ? real.boardIndex : Math.min(est.nextIndex, real.endIndex),
    real.endIndex
  ])];
  try {
    let endMatch = null;
    let anyMatch = false;
    const boardAnchorBefore = real.anchors[real.boardIndex];
    for (const idx of watchIndexes) {
      const { trains, isdelay } = await fetchPredictions(route.stations[idx].code);
      const expected = idx === real.boardIndex && state === 'waiting'
        ? real.anchors[real.boardIndex]
        : (est.times[idx] || L.expectedArrivalMs(route, real.boardIndex, idx,
            real.anchors[real.boardIndex]));
      // Corrected matching rule: destination alone is not enough. The
      // API lists only the next few trains at a station, so at a far
      // downstream station our train may be absent and the closest
      // same-destination prediction is an earlier train. Reject any
      // candidate implying a journey much faster than scheduled, and
      // use a tighter window downstream; no match keeps the expected
      // anchor instead of latching onto the wrong train.
      const plausible = idx === real.boardIndex ? null
        : L.plausibleArrivalWindow(route, real.boardIndex, idx,
            real.anchors[real.boardIndex]);
      const schedFromBoardMs = L.scheduledMinutes(route, real.boardIndex, idx) * 60000;
      const windowMs = idx === real.boardIndex ? 8 * 60000
        : Math.min(5 * 60000, Math.max(90000, schedFromBoardMs * 0.25));
      const match = L.matchTrain(trains, {
        dest: real.dest, expectedMs: expected,
        minTimeMs: plausible ? plausible.minTimeMs : null,
        maxTimeMs: plausible ? plausible.maxTimeMs : null
      }, windowMs);
      if (match) {
        anyMatch = true;
        // Smooth-correct riding anchors; boarding time stays exact.
        // Cap the shift by time since the last anchor update so
        // frequent polls cannot compress the journey faster than
        // real time.
        const capMs = L.anchorCorrectionCapMs(now - real.lastAnchorUpdateMs);
        real.anchors[idx] = (state === 'waiting' && idx === real.boardIndex)
          ? match.timeMs
          : L.smoothAnchorMs(real.anchors[idx], match.timeMs, 0.45, capMs);
        if (idx === real.boardIndex) real.plat = match.plat;
        if (idx === real.endIndex) endMatch = match;
      }
      if (isdelay && state === 'running') {
        setMsg('realMsg', '港鐵顯示服務延誤，行程依最新預測延長，專注時間繼續計算。', 'error');
      }
    }
    // If the boarding train is delayed, shift the end anchor by the
    // same amount so the journey duration is not compressed.
    if (state === 'waiting' && !endMatch) {
      const delta = real.anchors[real.boardIndex] - boardAnchorBefore;
      if (delta) real.anchors[real.endIndex] += delta;
    }
    real.lastAnchorUpdateMs = Date.now();
    real.pollErrors = 0; real.estimating = false;
    real.lastPollOkMs = Date.now();
    if (real.stale) {
      real.stale = false;
      setMsg('realMsg', '列車預測已重新同步。', 'ok');
    }
    real.delayMin = Math.max(0, Math.round((real.anchors[real.endIndex] - real.originalEndMs) / 60000));

    const endMs = real.anchors[real.endIndex];
    if (state !== 'waiting' && now >= endMs - 15000 && (!endMatch || endMatch.timeMs <= now + 30000)) {
      arrive();
      return;
    }
    if (!anyMatch && now < endMs - 60000) {
      real.missedPolls += 1;
      // 4 missed polls at the 15s cadence keeps the same ~60s
      // wall-clock grace as 2 missed polls did at 30s, so a train
      // briefly absent from downstream lists is not declared gone.
      if (real.missedPolls >= 4) {
        real.estimating = true;
        setMsg('realMsg', '官方預測暫未有此列車，暫以推算位置繼續行駛（推算中）。', 'error');
      }
    } else if (anyMatch) {
      real.missedPolls = 0;
      if (state === 'disrupted') {
        state = real.departed ? 'running' : 'waiting';
        $('disruptBox').hidden = true;
        setMsg('realMsg', '已重新同步列車預測，繼續行程。', 'ok');
      }
    }
    render();
    scheduleRealPoll(L.realPollDelayMs(0));
  } catch (err) {
    real.pollErrors += 1;
    real.stale = true;
    const backoff = L.realPollDelayMs(real.pollErrors);
    setMsg('realMsg', '更新列車預測失敗（' + String(err && err.message || err) +
      '），將於 ' + Math.round(backoff / 1000) + ' 秒後重試；行程依上次預測繼續，不會假裝到站。', 'error');
    // API failure / not sent: keep running on the estimated
    // position from the last anchors, clearly labelled 推算中.
    // Never stop the journey or fake an arrival.
    real.estimating = true;
    setMsg('realMsg', 'API 未更新，暫以推算位置繼續行駛（推算中），恢復後自動重新同步。', 'error');
    render();
    scheduleRealPoll(backoff);
  }
}

function enterDisruption(text) {
  state = 'disrupted';
  $('disruptText').textContent = text;
  $('disruptBox').hidden = false;
  audio.softBeep();
announceDisruption('cause-data');
  render();
}

$('transferBtn').addEventListener('click', async () => {
  if (!real) return;
  audio.unlock();
  const elapsed = realElapsedSeconds();
  const est = realEstimate(Date.now());
  const transferIndex = Math.min(Math.max(est.nextIndex, real.boardIndex), real.endIndex - 1);
  $('transferBtn').disabled = true;
  $('transferBtn').textContent = '尋找下一班…';
  try {
    const { trains } = await fetchPredictions(route.stations[transferIndex].code);
    const candidate = trains
      .map(t => ({ train: t, plan: L.planRealJourney(route, transferIndex, t.dest) }))
      .filter(x => x.plan && x.train.timeMs > Date.now() - 60000)
      .sort((a, b) => a.train.timeMs - b.train.timeMs)[0];
    if (!candidate) {
      setMsg('realMsg', '暫時沒有可轉乘的班次，請稍後再試，或轉經典計時。', 'error');
      return;
    }
    boardIndex = transferIndex;
    stopRealPolling();
    boardRealTrain(candidate.train, candidate.plan, elapsed);
    setMsg('controlMsg', '已轉乘下一班實際列車，已累積專注時間保留。完成可獲得 2 張車票，無法暫停。', 'ok');
  } catch (err) {
    setMsg('realMsg', '尋找轉乘班次失敗（' + String(err && err.message || err) + '），請再試。', 'error');
  } finally {
    $('transferBtn').disabled = false;
    $('transferBtn').textContent = '轉乘下一班實際列車';
  }
});

$('toClassicBtn').addEventListener('click', () => {
  if (!real) return;
  const elapsed = realElapsedSeconds();
  stopRealPolling();
  real = null;
  sessionMode = 'classic';
  localStorage.setItem(MODE_KEY, 'classic');
  sessionFocusMinutes = focusMinutes;
  testSpeed = 1; testSpeedUsed = false;
  const classicBaseSec = classicDurationSec();
  duration = Math.min(classicBaseSec,
    Math.max(Math.min(60, classicBaseSec), classicBaseSec - elapsed));
  remaining = duration;
  state = 'running';
  endAt = Date.now() + remaining * 1000;
  $('disruptBox').hidden = true;
  applyModeChrome();
  buildRoutePicker();
  buildTrainPicker();
  buildBoardStations();
  render();
  startTicking();
  audio.setRunning(currentVelocity);
  setMsg('controlMsg', '已轉經典計時，剩餘 ' + L.formatClock(remaining) +
    '。完成本趟行程可獲得 1 張車票，可臨時停車。', 'ok');
});

// ---------- history / stats ----------
function loadSessions() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function renderStats() {
  const sessions = loadSessions();
  const s = L.computeStats(sessions, new Date());
  $('statToday').textContent = String(s.todayCount);
  $('statMinutes').textContent = String(s.todayMinutes);
  $('statStreak').textContent = String(s.streak);
  $('statTotal').textContent = String(s.totalMinutes);
  const list = $('history');
  list.innerHTML = '';
  if (!sessions.length) {
    list.innerHTML = '<li class="h-empty">尚無完成紀錄。完成第一趟後，車票將顯示於此處。</li>';
    return;
  }
  sessions.slice(-5).reverse().forEach(ses => {
    const li = document.createElement('li');
    const when = new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Hong_Kong', month: 'numeric', day: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date(ses.finishedAt));
    li.innerHTML = '<span class="h-task"></span><span class="h-meta"></span>';
    li.querySelector('.h-task').textContent = ses.task + (ses.abandoned ? '（已放棄）' : '');
    li.querySelector('.h-meta').textContent = ses.from + ' → ' + ses.to + ' · ' + when;
    list.appendChild(li);
  });
}

// ---------- real-time MTR panel ----------
let rtStationCode = route.stations[0].code;
let rtLoading = false;

function currentRtStation() {
  if (sessionMode === 'real') {
    if (real && (state === 'running' || state === 'disrupted')) {
      return route.stations[Math.min(realEstimate(Date.now()).nextIndex, real.endIndex)];
    }
    if (real && (state === 'arrived' || state === 'break' || state === 'breakDone')) {
      return route.stations[real.endIndex];
    }
    return route.stations[boardIndex];
  }
  if (state === 'running' || state === 'paused') {
    const seg = L.segmentAt(progress(), route.stations.length, route.weights);
    return route.stations[seg.nextIndex];
  }
  if (state === 'arrived' || state === 'break' || state === 'breakDone') {
    return route.stations[route.stations.length - 1];
  }
  return route.stations[0];
}

async function refreshRealtime(force) {
  const station = currentRtStation();
  if (rtLoading && !force) return;
  rtLoading = true;
  rtStationCode = station.code;
  const to = route.stations[route.stations.length - 1];
  $('rtStation').textContent = station.zh + '站 · ' + route.lineZh + '往' + to.zh + '方向';
  $('rtRetry').disabled = true;
  $('rtRetry').textContent = '載入中…';
  try {
    const { trains, currTime } = await fetchPredictions(station.code);
    const body = $('rtBody');
    body.innerHTML = '';
    if (!trains.length) {
      body.innerHTML = '<p class="rt-empty">目前沒有此方向的班次預測（可能已過尾班車時間）。</p>';
    } else {
      trains.slice(0, 4).forEach(t => {
        const dest = L.DEST_NAMES[t.dest] || [t.dest, t.dest];
        const row = document.createElement('div');
        row.className = 'rt-row';
        const mins = Math.max(0, Math.ceil((t.timeMs - Date.now()) / 60000));
        row.innerHTML =
          '<div><div class="rt-dest">往' + dest[0] + '</div>' +
          '<div class="rt-dest-en">to ' + dest[1] + '</div></div>' +
          '<span class="rt-plat">' + t.plat + ' 號月台</span>' +
          '<span class="rt-min">' + (mins <= 0 ? '即將到站' : mins + ' <small>分鐘</small>') + '</span>';
        body.appendChild(row);
      });
    }
    $('liveDot').className = 'live-dot on';
    $('rtUpdated').textContent = '最後更新：' + currTime + '（香港時間）';
  } catch (err) {
    $('liveDot').className = 'live-dot err';
    $('rtBody').innerHTML = '<p class="rt-error">無法載入即時班次（' +
      String(err && err.message || err) + '）。請檢查網路後按下「重新載入」；專注計時不受影響。</p>';
    $('rtUpdated').textContent = '更新失敗，顯示的不是即時資料。';
  } finally {
    rtLoading = false;
    $('rtRetry').disabled = false;
    $('rtRetry').textContent = '重新載入';
  }
}

$('rtRetry').addEventListener('click', () => refreshRealtime(true));
setInterval(() => {
  if (document.hidden) return;
  if (currentRtStation().code !== rtStationCode) refreshRealtime(true);
  else refreshRealtime(false);
  if (sessionMode === 'real' && state === 'idle') loadRealTrains();
}, 30000);

// Backgrounding: real journeys continue by wall clock; catch up on return.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  render();
  refreshRealtime(true);
  if (real && ['waiting', 'running', 'disrupted'].includes(state)) scheduleRealPoll(300);
});

// ---------- PWA ----------
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPrompt = e;
  $('installBtn').hidden = false;
});
$('installBtn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  const choice = await installPrompt.userChoice;
  if (choice.outcome === 'accepted') $('installBtn').hidden = true;
  installPrompt = null;
});
if ('serviceWorker' in navigator) {
  // Update toast like the Endfield music map: when a new service
  // worker is waiting, show 新版本可用 with a reload button; only
  // activate + reload when the user taps it (never mid-journey
  // without consent). Check on launch, every 30 min, and when the
  // page becomes visible again.
  let reloading = false;
  let updateAccepted = false;
  let updateToast = null;
  let pendingUpdateWorker = null;
  function showUpdateToast(worker) {
    // Never interrupt a focus session: queue until it ends or the
    // user is back on start/select pages.
    const inFocus = currentScreen === 'focus' &&
      !['arrived', 'breakDone'].includes(state);
    if (inFocus) { pendingUpdateWorker = worker; return; }
    if (updateToast) return;
    updateToast = document.createElement('div');
    updateToast.className = 'update-toast';
    updateToast.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = '新版本可用';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '重新載入';
    btn.addEventListener('click', () => {
      updateAccepted = true;
      btn.disabled = true;
      btn.textContent = '更新中…';
      worker.postMessage({ type: 'SKIP_WAITING' });
      // Fallback if controllerchange does not fire.
      setTimeout(() => { if (!reloading) { reloading = true; location.reload(); } }, 2500);
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'update-toast-close';
    close.setAttribute('aria-label', '稍後再說');
    close.textContent = '稍後';
    close.addEventListener('click', () => {
      updateToast.remove();
      updateToast = null;
    });
    updateToast.append(text, btn, close);
    document.body.appendChild(updateToast);
  }
  window.__flushPendingUpdate = () => {
    if (!pendingUpdateWorker) return;
    const worker = pendingUpdateWorker;
    pendingUpdateWorker = null;
    showUpdateToast(worker);
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateAccepted || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js').then(reg => {
    const checkWaiting = () => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        showUpdateToast(reg.waiting);
      }
    };
    checkWaiting();
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdateToast(worker);
        }
      });
    });
    const check = () => reg.update().then(checkWaiting).catch(() => {});
    check();
    setInterval(check, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check();
    });
  }).catch(err => {
    console.warn('Service worker registration failed:', err);
  });
}

// Diagnostic mode (?diag=1): build, FPS, draw calls, quality and
// toggles to isolate rendering flicker on a real device.
if (new URLSearchParams(location.search).get('diag') === '1') {
  const box = $('diag');
  // Outside the rotated shell so it stays readable in portrait.
  document.body.appendChild(box);
  box.hidden = false;
  const toggles = [['interior', '內殼'], ['glass', '玻璃'], ['lcd', 'LCD'], ['bob', '浮動'], ['pacing', '30幀節流'], ['ui', '卡片']];
  box.innerHTML = '<div id="diagInfo"></div>' + toggles.map(([k, zh]) =>
    '<button type="button" data-diag="' + k + '" aria-pressed="' +
    (k === 'pacing' ? 'false' : 'true') + '">' + zh + '</button>').join('');
  box.addEventListener('click', e => {
    const btn = e.target.closest('[data-diag]');
    if (!btn) return;
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(on));
    if (btn.dataset.diag === 'ui') {
      document.querySelectorAll('.pids,.pids-mtr,.focus-bar,.announce-bar')
        .forEach(el => { el.style.visibility = on ? '' : 'hidden'; });
    } else if (btn.dataset.diag === 'pacing') {
      scene.setDiag({ pacing: on });
    } else {
      scene.setDiag({ [btn.dataset.diag]: on });
    }
  });
  let frames = 0, lastT = performance.now(), fps = 0;
  (function count() {
    frames += 1;
    const now = performance.now();
    if (now - lastT >= 1000) { fps = frames; frames = 0; lastT = now; }
    requestAnimationFrame(count);
  })();
  setInterval(() => {
    const p = scene.getPerfInfo();
    const vv = window.visualViewport;
    const r = $('appShell').getBoundingClientRect();
    $('diagInfo').textContent = BUILD + ' · FPS ' + fps +
      ' · draw ' + p.drawCalls + ' · tri ' + p.triangles +
      ' · ' + p.qualityTier + ' dpr ' + p.pixelRatio +
      ' | inner ' + window.innerWidth + 'x' + window.innerHeight +
      ' visual ' + (vv ? Math.round(vv.width) + 'x' + Math.round(vv.height) : '-') +
      ' screen ' + screen.width + 'x' + screen.height +
      ' shellRect ' + Math.round(r.x) + ',' + Math.round(r.y) + ' ' +
      Math.round(r.width) + 'x' + Math.round(r.height);
  }, 500);
}

// Hidden easter egg: tap the ticket balance 10 times within 6 seconds
// to receive 1000 tickets. A small count badge shows taps registering.
{
  let taps = [];
  let badgeTimer = 0;
  let toastTimer = 0;
  const balanceEl = $('ticketBalanceBtn');
  const badge = $('ticketTapCount');
  const showBadge = () => {
    if (!badge) return;
    badge.textContent = taps.length + '/10';
    badge.hidden = taps.length < 2;
    clearTimeout(badgeTimer);
    badgeTimer = setTimeout(() => { badge.hidden = true; taps = []; }, 6000);
  };
  if (balanceEl) {
    balanceEl.addEventListener('click', () => {
      const now = Date.now();
      taps = taps.filter(t => now - t < 6000);
      taps.push(now);
      if (taps.length >= 10) {
        taps = [];
        if (badge) badge.hidden = true;
        clearTimeout(badgeTimer);
        tickets.balance += 1000;
        saveTickets();
        renderBalance();
        buildRoutePicker();
        buildTrainPicker();
        const text = '彩蛋啟動：+1000 車票已存入（餘額 ' + tickets.balance + ' 張）。';
        setMsg('controlMsg', text, 'ok');
        const toast = $('eggToast');
        if (toast) {
          toast.textContent = text;
          toast.hidden = false;
          clearTimeout(toastTimer);
          toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
        }
        audio.unlock(); audio.arrivalChime();
      } else {
        showBadge();
      }
    });
  }
}

// ---------- init ----------
applyRouteChrome();
applyViewMode();
renderSoundControls();
buildRoutePicker();
buildTrainPicker();
buildSeatPicker();
applySeatChoice();
buildStationLine();
buildBoardStations();
resetSession('idle');
applyModeChrome();
restoreActiveSession();
renderBalance();
renderStats();
refreshRealtime(true);
if (sessionMode === 'real') loadRealTrains();
setTimeout(() => {
  if (soundSettings.enabled && soundSettings.announcements) {
    const info = audio.voiceInfo();
    if (!info.available || !info.cantonese) {
      setMsg('soundMsg', '此裝置尚無可用的粵語報站語音，報站將以文字顯示。', 'error');
    }
  }
}, 1200);

// Test hook for automated headless checks (no user-facing effect).
window.__nextFocus = {
  audio, pollReal, loadRealTrains, scene,
  debugAdvanceReal: TEST_SECONDS ? (ms => {
    if (!real) return false;
    Object.keys(real.anchors).forEach(k => { real.anchors[k] -= ms; });
    if (real.startedAt) real.startedAt -= ms;
    real.departed = true;
    tick();
    return true;
  }) : null,
  getState: () => ({ state, sessionMode, focusMinutes, sessionFocusMinutes, duration, remaining, viewMode, seat: { ...seatChoice }, screen: currentScreen, balance: tickets.balance,
    unlocked: tickets.unlocked.slice(), real: real ? {
      boardIndex: real.boardIndex, endIndex: real.endIndex,
      delayMin: real.delayMin, departed: real.departed,
      polling: real.polling, pollErrors: real.pollErrors,
      missedPolls: real.missedPolls } : null })
};
