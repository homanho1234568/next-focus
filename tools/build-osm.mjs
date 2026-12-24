// Build real-scenery datasets from OpenStreetMap (ODbL).
// Source extract: Geofabrik Hong Kong .osm.pbf (tools/hong-kong-latest.osm.pbf),
// station coordinates via Nominatim. Overpass was at capacity during build.
// Usage: node tools/build-osm.mjs [routeId ...]   (default: all routes)
// Output: data/osm-<routeId>.json  (buildings OBB + roads + water, mapped
// to route chainage/lateral offset for the 3D scene)
import { writeFileSync, mkdirSync, createReadStream } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const L = require('../logic.js');

const UA = 'NextFocus/1.0 (https://nextfocus.homanho.top; OSM scenery build)';
const parseOSM = require('osm-pbf-parser');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let extractCache = null;
async function loadExtract() {
  if (extractCache) return extractCache;
  console.log('parsing Geofabrik Hong Kong extract...');
  const nodes = new Map();
  const ways = [];
  await new Promise((resolve, reject) => {
    createReadStream(new URL('./hong-kong-latest.osm.pbf', import.meta.url))
      .pipe(parseOSM())
      .on('data', items => {
        for (const item of items) {
          if (item.type === 'node') {
            nodes.set(item.id, [item.lat, item.lon]);
          } else if (item.type === 'way' && item.tags &&
              (item.tags.building || item.tags.highway ||
               item.tags.natural === 'water' || item.tags.natural === 'coastline')) {
            ways.push(item);
          }
        }
      })
      .on('end', resolve)
      .on('error', reject);
  });
  console.log('extract nodes', nodes.size, 'relevant ways', ways.length);
  extractCache = { nodes, ways };
  return extractCache;
}
function wayGeometry(way, nodes) {
  const geometry = [];
  for (const ref of way.refs || []) {
    const c = nodes.get(ref);
    if (!c) return null;
    geometry.push({ lat: c[0], lon: c[1] });
  }
  return geometry;
}

const wanted = process.argv.slice(2);
const routes = L.ROUTES.filter(r => !wanted.length || wanted.includes(r.id));

// 1. station coordinates from OSM
const names = [...new Set(routes.flatMap(r => r.stations.map(s => s.en)))];
console.log('locating', names.length, 'stations via Nominatim (OSM)');
const cacheFile = new URL('./station-coords.json', import.meta.url);
let stationCoords = {};
try { stationCoords = JSON.parse((await import('node:fs')).readFileSync(cacheFile, 'utf8')); } catch {}
for (const name of names) {
  if (stationCoords[name]) continue;
  const q = encodeURIComponent(name + ' station, Hong Kong');
  const res = await fetch('https://nominatim.openstreetmap.org/search?q=' + q +
    '&format=json&limit=3',
    { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
  if (!res.ok) throw new Error('Nominatim HTTP ' + res.status + ' for ' + name);
  const results = await res.json();
  const hit = results.find(r => {
    const lat = Number(r.lat), lon = Number(r.lon);
    return lat > 22.1 && lat < 22.6 && lon > 113.8 && lon < 114.5;
  });
  if (!hit) { console.log('MISSING station coord:', name); continue; }
  stationCoords[name] = [Number(hit.lat), Number(hit.lon)];
  console.log('station', name, stationCoords[name].join(','));
  await sleep(1100);
}
writeFileSync(cacheFile, JSON.stringify(stationCoords, null, 1));

function projectFactory(lat0, lon0) {
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  const ky = 110540;
  return ([lat, lon]) => [(lon - lon0) * kx, (lat - lat0) * ky];
}
function projectToPolyline(pt, line, cum) {
  let best = { d2: Infinity, s: 0, d: 0, seg: 0 };
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t, py = ay + dy * t;
    const d2 = (pt[0] - px) ** 2 + (pt[1] - py) ** 2;
    if (d2 < best.d2) {
      const segLen = Math.sqrt(len2);
      // signed lateral: positive = right of travel direction
      const cross = dx * (pt[1] - ay) - dy * (pt[0] - ax);
      best = { d2, s: cum[i] + segLen * t,
        d: (cross >= 0 ? -1 : 1) * Math.sqrt(d2), seg: i,
        segAngle: Math.atan2(dy, dx) };
    }
  }
  return best;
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
const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

mkdirSync(new URL('../data', import.meta.url), { recursive: true });

for (const route of routes) {
  const coords = route.stations.map(s => stationCoords[s.en]);
  if (coords.some(c => !c)) { console.log('skip', route.id, 'missing coords'); continue; }
  const lat0 = coords[0][0], lon0 = coords[0][1];
  const proj = projectFactory(lat0, lon0);
  const line = coords.map(proj);
  const cum = [0];
  for (let i = 1; i < line.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  }
  const routeLen = cum[cum.length - 1];
  const around = coords.map(c => c[0].toFixed(6) + ',' + c[1].toFixed(6)).join(',');
  console.log(route.id, 'routeLen', Math.round(routeLen), 'm; extracting buildings...');
  const { nodes, ways } = await loadExtract();
  const bData = { elements: [] };
  for (const way of ways) {
    if (!way.tags.building) continue;
    const geometry = wayGeometry(way, nodes);
    if (geometry) bData.elements.push({ id: way.id, tags: way.tags, geometry });
  }
  console.log(route.id, 'raw buildings (whole HK)', bData.elements.length);
  let buildings = [];
  for (const el of bData.elements) {
    if (!el.geometry || el.geometry.length < 4) continue;
    const pts = el.geometry.map(g => proj([g.lat, g.lon]));
    const area = polygonArea(pts);
    if (area < 45) continue;
    const box = obb(pts);
    const hit = projectToPolyline([box.cx, box.cy], line, cum);
    if (Math.abs(hit.d) > 380 || hit.s < -250 || hit.s > routeLen + 250) continue;
    buildings.push([
      round(hit.s, 0), round(hit.d, 0),
      round(box.w, 0), round(box.d, 0),
      round(buildingHeight(el.tags || {}, area, el.id), 0),
      round(box.angle - hit.segAngle, 2)
    ]);
  }
  // Cap for phone performance: keep nearest buildings per 60 m chainage bucket.
  if (buildings.length > 2400) {
    const buckets = new Map();
    for (const b of buildings) {
      const key = Math.floor(b[0] / 60);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(b);
    }
    buildings = [...buckets.values()].flatMap(list =>
      list.sort((a, b) => Math.abs(a[1]) - Math.abs(b[1])).slice(0, 11));
  }
  buildings.sort((a, b) => a[0] - b[0]);

  const rData = { elements: [] };
  for (const way of ways) {
    const t = way.tags;
    const isRoad = t.highway && /^(motorway|trunk|primary|secondary|tertiary)$/.test(t.highway);
    const isWater = t.natural === 'water' || t.natural === 'coastline';
    if (!isRoad && !isWater) continue;
    const geometry = wayGeometry(way, nodes);
    if (geometry) rData.elements.push({ id: way.id, tags: t, geometry });
  }
  const roads = [];
  const water = [];
  for (const el of rData.elements) {
    if (!el.geometry || el.geometry.length < 2) continue;
    const pts = el.geometry.map(g => proj([g.lat, g.lon]));
    if (el.tags && el.tags.highway) {
      let last = null;
      for (const pt of pts) {
        if (last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 28) continue;
        const hit = projectToPolyline(pt, line, cum);
        if (Math.abs(hit.d) <= 420 && hit.s > -250 && hit.s < routeLen + 250) {
          roads.push([round(hit.s, 0), round(hit.d, 0)]);
        } else roads.push(null);
        last = pt;
      }
      roads.push(null);
    } else {
      const mapped = [];
      for (const pt of pts) {
        const hit = projectToPolyline(pt, line, cum);
        if (Math.abs(hit.d) <= 900) mapped.push([round(hit.s, 0), round(hit.d, 0)]);
      }
      if (mapped.length >= 3) water.push(mapped.slice(0, 80));
    }
  }
  const out = {
    source: 'OpenStreetMap contributors (ODbL), Geofabrik Hong Kong extract',
    generated: new Date().toISOString(),
    routeId: route.id, routeLengthM: Math.round(routeLen),
    stationChainageM: cum.map(v => Math.round(v)),
    buildings,
    roads: roads.filter((pt, i) => pt || (roads[i - 1] && roads[i + 1])).slice(0, 9000),
    water: water.sort((a, b) => Math.min(...a.map(p => p[0])) - Math.min(...b.map(p => p[0]))).slice(0, 80)
  };
  const file = new URL('../data/osm-' + route.id + '.json', import.meta.url);
  writeFileSync(file, JSON.stringify(out));
  console.log(route.id, 'buildings', buildings.length, 'roadPts', out.roads.length,
    'water', out.water.length, 'bytes', JSON.stringify(out).length);
  await sleep(3000);
}
console.log('done');
