// Build real route alignment + real-coordinate scenery from OpenStreetMap.
// Source: Geofabrik Hong Kong extract (tools/hong-kong-latest.osm.pbf).
// Alignment comes from each line's OSM route relation (ordered track ways
// with tunnel/bridge/layer tags), trimmed to the served station span.
// Scenery (buildings/roads/water) is stored in real relative coordinates
// (metres east/north of the first station) plus route chainage, so the
// scene can place it around the actual curved alignment.
// Data (c) OpenStreetMap contributors, ODbL.
// Usage: node tools/build-alignment.mjs [routeId ...]
import { writeFileSync, mkdirSync, createReadStream, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const L = require('../logic.js');
const parseOSM = require('osm-pbf-parser');

// OSM route relation per line, in the direction the app travels.
const RELATIONS = {
  'eal-huh-tap': 6587828, // Admiralty -> Sheung Shui (subset from Hung Hom)
  'tcl-tuc-hok': 5317704, // Tung Chung -> Hong Kong
  'twl-tsw-jor': 269669,  // Tsuen Wan -> Central (subset to Jordan)
  'ktl-tik-skm': 272125,  // Tiu Keng Leng -> Whampoa (subset to Shek Kip Mei)
  'isl-chw-adm': 4432665  // Chai Wan -> Kennedy Town (subset to Admiralty)
};

const wanted = process.argv.slice(2);
const routes = L.ROUTES.filter(r => !wanted.length || wanted.includes(r.id));
const stationCoords = JSON.parse(
  readFileSync(new URL('./station-coords.json', import.meta.url), 'utf8'));

console.log('parsing Geofabrik Hong Kong extract...');
const nodes = new Map();
const railWays = new Map();
const sceneryWays = [];
const relations = new Map();
const wantedRels = new Set(routes.map(r => RELATIONS[r.id]));
await new Promise((resolve, reject) => {
  createReadStream(new URL('./hong-kong-latest.osm.pbf', import.meta.url))
    .pipe(parseOSM())
    .on('data', items => {
      for (const item of items) {
        if (item.type === 'node') nodes.set(item.id, [item.lat, item.lon]);
        else if (item.type === 'way' && item.tags) {
          const t = item.tags;
          if (/^(subway|rail)$/.test(t.railway || '')) railWays.set(item.id, item);
          if (t.building || t.highway ||
              t.natural === 'water' || t.natural === 'coastline') sceneryWays.push(item);
        } else if (item.type === 'relation' && wantedRels.has(item.id)) {
          relations.set(item.id, item);
        }
      }
    })
    .on('end', resolve).on('error', reject);
});
console.log('nodes', nodes.size, 'rail ways', railWays.size,
  'scenery ways', sceneryWays.length, 'relations', relations.size);

const round = (v, n = 0) => Math.round(v * 10 ** n) / 10 ** n;
function projectFactory(lat0, lon0) {
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  const ky = 110540;
  return ([lat, lon]) => [(lon - lon0) * kx, (lat - lat0) * ky];
}

// Section classification from OSM way tags. Approximations are labelled:
// layer <= -2 without a tunnel tag is treated as underground, layer >= 2
// without a bridge tag as elevated; short layer -1/1 crossings stay
// at-grade. This is indicative, not survey data.
function classify(tags) {
  const layer = parseInt(tags.layer || '0', 10) || 0;
  if (tags.tunnel && tags.tunnel !== 'no') return 'tunnel';
  if (layer <= -2) return 'tunnel';
  if (tags.bridge && tags.bridge !== 'no') return 'elevated';
  if (layer >= 2) return 'elevated';
  if (tags.cutting === 'yes') return 'cutting';
  if (tags.embankment === 'yes') return 'embankment';
  return 'atgrade';
}
const TYPE_CODE = { atgrade: 0, elevated: 1, tunnel: 2, cutting: 3, embankment: 4 };

function stitchAlignment(rel, proj) {
  const trackWays = rel.members
    .filter(m => m.type === 'way' && (!m.role || m.role === ''))
    .map(m => railWays.get(m.id))
    .filter(Boolean);
  const pts = []; // {x, y, type}
  let gaps = 0, maxGap = 0;
  for (const way of trackWays) {
    let coords = (way.refs || []).map(ref => nodes.get(ref)).filter(Boolean)
      .map(proj);
    if (coords.length < 2) continue;
    const type = classify(way.tags || {});
    if (pts.length) {
      const last = pts[pts.length - 1];
      const dStart = Math.hypot(coords[0][0] - last.x, coords[0][1] - last.y);
      const dEnd = Math.hypot(coords[coords.length - 1][0] - last.x,
        coords[coords.length - 1][1] - last.y);
      if (dEnd < dStart) coords = coords.reverse();
      const gap = Math.min(dStart, dEnd);
      if (gap > 25) { gaps++; maxGap = Math.max(maxGap, gap); }
      if (gap < 2) coords = coords.slice(1);
    }
    for (const [x, y] of coords) pts.push({ x, y, type });
  }
  return { pts, gaps, maxGap, wayCount: trackWays.length };
}

function cumulative(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  return cum;
}
function projectToPolyline(pt, line, cum) {
  let best = { d2: Infinity, s: 0, d: 0 };
  for (let i = 0; i < line.length - 1; i++) {
    const ax = line[i].x, ay = line[i].y;
    const dx = line[i + 1].x - ax, dy = line[i + 1].y - ay;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t, py = ay + dy * t;
    const d2 = (pt[0] - px) ** 2 + (pt[1] - py) ** 2;
    if (d2 < best.d2) {
      const cross = dx * (pt[1] - ay) - dy * (pt[0] - ax);
      best = { d2, s: cum[i] + Math.sqrt(len2) * t,
        d: (cross >= 0 ? -1 : 1) * Math.sqrt(d2) };
    }
  }
  return best;
}
function pointAt(pts, cum, s) {
  s = Math.max(0, Math.min(cum[cum.length - 1], s));
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
  const segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
  const t = (s - cum[lo]) / segLen;
  return {
    x: pts[lo].x + (pts[lo + 1].x - pts[lo].x) * t,
    y: pts[lo].y + (pts[lo + 1].y - pts[lo].y) * t,
    type: pts[lo].type
  };
}
// Douglas-Peucker simplification, always keeping section-type boundaries
// and points near stations so tunnels/portals stay where they belong.
function simplify(pts, cum, stationS, tol) {
  const keep = new Set([0, pts.length - 1]);
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].type !== pts[i - 1].type) { keep.add(i - 1); keep.add(i); }
  }
  stationS.forEach(s => {
    let best = 0, bd = Infinity;
    cum.forEach((c, i) => { const d = Math.abs(c - s); if (d < bd) { bd = d; best = i; } });
    keep.add(best);
  });
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b <= a + 1) continue;
    const ax = pts[a].x, ay = pts[a].y;
    const dx = pts[b].x - ax, dy = pts[b].y - ay;
    const len = Math.hypot(dx, dy) || 1;
    let worst = -1, worstD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i].x - ax) * dy - (pts[i].y - ay) * dx) / len;
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worst >= 0) { keep.add(worst); stack.push([a, worst], [worst, b]); }
  }
  return [...keep].sort((a, b) => a - b).map(i => pts[i]);
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}
function obb(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  pts.forEach(([x, y]) => { sxx += (x - cx) ** 2; syy += (y - cy) ** 2; sxy += (x - cx) * (y - cy); });
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const cos = Math.cos(-angle), sin = Math.sin(-angle);
  let minU = 1e9, maxU = -1e9, minV = 1e9, maxV = -1e9;
  pts.forEach(([x, y]) => {
    const u = (x - cx) * cos - (y - cy) * sin;
    const v = (x - cx) * sin + (y - cy) * cos;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u);
    minV = Math.min(minV, v); maxV = Math.max(maxV, v);
  });
  return { cx, cy, angle, w: Math.max(4, maxU - minU), d: Math.max(4, maxV - minV) };
}
function buildingHeight(tags, area, id) {
  const h = parseFloat(tags.height);
  if (isFinite(h) && h > 2) return Math.min(220, h);
  const levels = parseFloat(tags['building:levels']);
  if (isFinite(levels) && levels > 0) return Math.min(220, levels * 3.1 + 2);
  const base = area > 1600 ? 48 : area > 800 ? 32 : area > 350 ? 19 : 11;
  return base * (0.8 + ((id * 2654435761) % 100) / 250);
}

mkdirSync(new URL('../data', import.meta.url), { recursive: true });

for (const route of routes) {
  const rel = relations.get(RELATIONS[route.id]);
  if (!rel) { console.log('MISSING relation for', route.id); continue; }
  const coords = route.stations.map(s => stationCoords[s.en]);
  if (coords.some(c => !c)) { console.log('skip', route.id, 'missing station coords'); continue; }
  const proj = projectFactory(coords[0][0], coords[0][1]);
  const { pts: rawPts, gaps, maxGap, wayCount } = stitchAlignment(rel, proj);
  const rawCum = cumulative(rawPts);
  const stationHits = coords.map(c => projectToPolyline(proj(c), rawPts, rawCum));
  const s0 = stationHits[0].s, s1 = stationHits[stationHits.length - 1].s;
  console.log(route.id, 'relation ways', wayCount, 'raw pts', rawPts.length,
    'raw length', Math.round(rawCum[rawCum.length - 1]), 'm gaps>25m', gaps,
    'maxGap', Math.round(maxGap));
  console.log('  station chainage (raw):',
    stationHits.map((h, i) => route.stations[i].en + '=' + Math.round(h.s) +
      '(off ' + Math.round(Math.abs(h.d)) + 'm)').join(' '));
  if (!(s1 > s0)) { console.log('  ERROR station span not increasing'); continue; }
  // Trim to served span, rebase chainage and coordinates at first station.
  const origin = pointAt(rawPts, rawCum, s0);
  const trimmed = [pointAt(rawPts, rawCum, s0)];
  rawPts.forEach((p, i) => {
    if (rawCum[i] > s0 && rawCum[i] < s1) trimmed.push(p);
  });
  trimmed.push(pointAt(rawPts, rawCum, s1));
  trimmed.forEach(p => { p.x -= origin.x; p.y -= origin.y; });
  const cum = cumulative(trimmed);
  const stationChainage = stationHits.map(h => h.s - s0);
  // Known line characteristics where OSM tags under-report elevation
  // (approximated section ranges, labelled as such in the output):
  // Sha Tin viaduct, Nam Cheong/Olympic viaduct, Tsuen Wan west viaduct
  // and Island Line east viaduct are elevated in reality.
  const OVERRIDES = {
    'eal-huh-tap': [[3, 4, 'elevated', 1], [4, 5, 'elevated', 1]],
    'tcl-tuc-hok': [[4, 5, 'elevated', 1], [5, 6, 'elevated', 0.6]],
    'twl-tsw-jor': [[0, 1, 'elevated', 1], [1, 2, 'elevated', 1]],
    'isl-chw-adm': [[0, 1, 'elevated', 1], [1, 2, 'elevated', 1]]
  };
  for (const [fromIdx, toIdx, type, frac] of OVERRIDES[route.id] || []) {
    const a = stationChainage[fromIdx];
    const b = a + (stationChainage[toIdx] - a) * frac;
    trimmed.forEach((p, i) => { if (cum[i] >= a && cum[i] <= b) p.type = type; });
  }
  const simple = simplify(trimmed, cum, stationChainage, 3.5);
  const simpleCum = cumulative(simple);
  const lengthM = simpleCum[simpleCum.length - 1];
  // Re-project stations onto simplified line for honest chainage.
  const stationChainageM = coords.map(c => {
    const p = proj(c);
    return round(projectToPolyline([p[0] - origin.x, p[1] - origin.y], simple, simpleCum).s);
  });
  // Section length summary by type.
  const byType = {};
  for (let i = 0; i < simple.length - 1; i++) {
    const len = simpleCum[i + 1] - simpleCum[i];
    byType[simple[i].type] = (byType[simple[i].type] || 0) + len;
  }
  console.log('  trimmed length', Math.round(lengthM), 'm simplified pts', simple.length,
    'sections', Object.entries(byType)
      .map(([k, v]) => k + ' ' + Math.round(v) + 'm (' + Math.round(v / lengthM * 100) + '%)').join(', '));
  console.log('  stationChainageM', stationChainageM.join(','));

  const alignOut = {
    source: 'OpenStreetMap contributors (ODbL), Geofabrik Hong Kong extract; ' +
      'route relation ' + RELATIONS[route.id],
    generated: new Date().toISOString(),
    routeId: route.id,
    lengthM: round(lengthM),
    stationChainageM,
    // [eastM, northM, typeCode] relative to first station.
    // typeCode: 0 atgrade, 1 elevated, 2 tunnel, 3 cutting, 4 embankment.
    // Classification from OSM tunnel/bridge/layer/cutting/embankment tags;
    // indicative, not survey-accurate.
    points: simple.map(p => [round(p.x, 1), round(p.y, 1), TYPE_CODE[p.type]])
  };
  writeFileSync(new URL('../data/align-' + route.id + '.json', import.meta.url),
    JSON.stringify(alignOut));

  // --- scenery in real relative coordinates around the alignment ---
  let buildings = [];
  const roads = [];
  const water = [];
  for (const way of sceneryWays) {
    const t = way.tags;
    const geometry = (way.refs || []).map(ref => nodes.get(ref)).filter(Boolean);
    if (geometry.length < 2) continue;
    const pts = geometry.map(c => {
      const p = proj(c);
      return [p[0] - origin.x, p[1] - origin.y];
    });
    if (t.building) {
      if (pts.length < 4) continue;
      const area = polygonArea(pts);
      if (area < 45) continue;
      const box = obb(pts);
      const hit = projectToPolyline([box.cx, box.cy], simple, simpleCum);
      if (Math.abs(hit.d) > 380 || hit.s < -250 || hit.s > lengthM + 250) continue;
      // [eastM, northM, widthM, depthM, heightM, angleRad, chainageM]
      buildings.push([round(box.cx), round(box.cy), round(box.w), round(box.d),
        round(buildingHeight(t, area, way.id)), round(box.angle, 2), round(hit.s)]);
    } else if (t.highway && /^(motorway|trunk|primary|secondary|tertiary)$/.test(t.highway)) {
      let last = null, line = [];
      for (const pt of pts) {
        if (last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 28) continue;
        const hit = projectToPolyline(pt, simple, simpleCum);
        if (Math.abs(hit.d) <= 420 && hit.s > -250 && hit.s < lengthM + 250) {
          line.push([round(pt[0]), round(pt[1]), round(hit.s)]);
        } else if (line.length > 1) { roads.push(line); line = []; }
        else line = [];
        last = pt;
      }
      if (line.length > 1) roads.push(line);
    } else if (t.natural === 'water' || t.natural === 'coastline') {
      const mapped = [];
      let chainageSum = 0;
      for (const pt of pts) {
        const hit = projectToPolyline(pt, simple, simpleCum);
        if (Math.abs(hit.d) <= 900) {
          mapped.push([round(pt[0]), round(pt[1])]);
          chainageSum += hit.s;
        }
      }
      if (mapped.length >= 3) {
        water.push({ c: round(chainageSum / mapped.length), pts: mapped.slice(0, 80) });
      }
    }
  }
  if (buildings.length > 2400) {
    const buckets = new Map();
    for (const b of buildings) {
      const key = Math.floor(b[6] / 60);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(b);
    }
    buildings = [...buckets.values()].flatMap(list =>
      list.sort((a, b) => {
        const da = projectToPolyline([a[0], a[1]], simple, simpleCum).d;
        const db = projectToPolyline([b[0], b[1]], simple, simpleCum).d;
        return Math.abs(da) - Math.abs(db);
      }).slice(0, 11));
  }
  buildings.sort((a, b) => a[6] - b[6]);
  const osmOut = {
    source: 'OpenStreetMap contributors (ODbL), Geofabrik Hong Kong extract',
    generated: new Date().toISOString(),
    routeId: route.id, routeLengthM: round(lengthM),
    stationChainageM,
    buildings,
    roads: roads.slice(0, 2500),
    water: water.sort((a, b) => a.c - b.c).slice(0, 80)
  };
  const osmJson = JSON.stringify(osmOut);
  writeFileSync(new URL('../data/osm-' + route.id + '.json', import.meta.url), osmJson);
  console.log('  buildings', buildings.length, 'roads', osmOut.roads.length,
    'water', osmOut.water.length, 'osm bytes', osmJson.length,
    'align bytes', JSON.stringify(alignOut).length);
}
console.log('done');
