// Builds the modular announcement fragment list + generation script.
// Fish Audio (or any TTS) clips drop into audio/fragments/<id>.mp3;
// rerun with --scan to mark existing files ready in the manifest.
// Until files arrive, the player falls back to speechSynthesis.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const L = require('../logic.js');

const EXTRA_STATIONS = {
  TWO: ['太和', 'Tai Wo'], FAN: ['粉嶺', 'Fanling'], SHS: ['上水', 'Sheung Shui'],
  LOW: ['羅湖', 'Lo Wu'], LMC: ['落馬洲', 'Lok Ma Chau'],
  TST: ['尖沙咀', 'Tsim Sha Tsui'], CEN: ['中環', 'Central'],
  SHW: ['上環', 'Sheung Wan'], SYP: ['西營盤', 'Sai Ying Pun'],
  HKU: ['香港大學', 'HKU'], KET: ['堅尼地城', 'Kennedy Town'],
  WHA: ['黃埔', 'Whampoa']
};
const LINES = [
  ['EAL', '東鐵綫', 'the East Rail Line'], ['TCL', '東涌綫', 'the Tung Chung Line'],
  ['TWL', '荃灣綫', 'the Tsuen Wan Line'], ['KTL', '觀塘綫', 'the Kwun Tong Line'],
  ['ISL', '港島綫', 'the Island Line'], ['TML', '屯馬綫', 'the Tuen Ma Line'],
  ['TKL', '將軍澳綫', 'the Tseung Kwan O Line'],
  ['SIL', '南港島綫', 'the South Island Line'],
  ['AEL', '機場快綫', 'the Airport Express'],
  ['DRL', '迪士尼綫', 'the Disneyland Resort Line'],
  ['HSR', '高鐵', 'the High Speed Rail']
];
const PHRASES = [
  ['next-station', '下一站', 'Next station'],
  ['interchange', '乘客可以轉乘', 'Interchange for'],
  ['stand-back', '請勿靠近車門', 'Please stand back from the doors'],
  ['doors-closing', '車門即將關閉', 'Doors closing'],
  ['arrived', '已到達', 'We have arrived at'],
  ['terminus', '終點站', 'This is the terminus'],
  ['mind-gap', '請小心月台空隙', 'Please mind the gap']
];

const stations = new Map();
L.ROUTES.forEach(r => {
  r.stations.forEach(s => stations.set(s.code, [s.zh, s.en]));
  (r.beyond || []).forEach(code => {
    if (L.DEST_NAMES[code]) stations.set(code, L.DEST_NAMES[code]);
    else if (EXTRA_STATIONS[code]) stations.set(code, EXTRA_STATIONS[code]);
  });
});

const scan = process.argv.includes('--scan');
const fragments = [];
const add = (id, lang, text) => {
  const file = 'audio/fragments/' + id + '.mp3';
  fragments.push({ id, lang, text, file,
    status: scan && existsSync(file) ? 'ready' : 'missing' });
};
PHRASES.forEach(([key, zh, en]) => { add('zh-' + key, 'zh', zh); add('en-' + key, 'en', en); });
[...stations.entries()].sort().forEach(([code, [zh, en]]) => {
  add('zh-station-' + code, 'zh', zh);
  add('en-station-' + code, 'en', en);
});
LINES.forEach(([code, zh, en]) => { add('zh-line-' + code, 'zh', zh); add('en-line-' + code, 'en', en); });

mkdirSync('data', { recursive: true });
writeFileSync('data/fragments.json', JSON.stringify({
  note: 'Modular announcement fragments. Drop generated clips at file paths, ' +
    'rerun node tools/build-fragment-list.mjs --scan, redeploy. ' +
    'Missing fragments fall back to speechSynthesis.',
  gapMs: 120, fragments
}, null, 1));

const lines = ['# Next Focus 報站片段生成清單', '',
  '每段獨立生成一個 clip，檔名跟 manifest。Fish Audio 下載需要 Plus ' +
  '或 API 按量付費，Homan 未決定前唔好聲稱已內置 Fish 音檔。', '',
  '| 檔案 | 語言 | 讀稿 |', '|---|---|---|'];
fragments.forEach(f => lines.push('| ' + f.file + ' | ' + f.lang + ' | ' + f.text + ' |'));
lines.push('', '組裝例子：下一站 + 站名 + 乘客可以轉乘 + 綫名 + 請勿靠近車門；' +
  '英文：Next station + station + Interchange for + line + Please stand back from the doors。');
mkdirSync('docs', { recursive: true });
writeFileSync('docs/announcement-fragments.md', lines.join('\n') + '\n');
console.log('fragments:', fragments.length,
  'ready:', fragments.filter(f => f.status === 'ready').length);
