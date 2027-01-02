// Next Focus - 3D train scene (Three.js).
// Train exterior models adapted from Minecraft Transit Railway
// (MIT License, Copyright (c) 2022 Jonathan Ho), converted to merged
// geometry by tools/build-train-models.py; logos painted out.
// Default view: inside the carriage looking out of the window.
// Exterior view remains available as a secondary toggle.
import * as THREE from './vendor/three.module.min.js';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// Diagnostic toggles (?diag=1 in app.js): isolate flicker sources.
const diag = { interior: true, lcd: true, bob: true, glass: true, pacing: false };

function hkHour() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hong_Kong', hour: 'numeric', minute: 'numeric', hour12: false
  }).formatToParts(new Date());
  const h = Number(parts.find(p => p.type === 'hour').value) % 24;
  const m = Number(parts.find(p => p.type === 'minute').value);
  return h + m / 60;
}

// Sky keyframes by Hong Kong hour: [hour, sky, fog, sunIntensity, hemiIntensity]
const SKY_KEYS = [
  [0, 0x14273f, 0x16293f, 0.38, 0.62],
  [5, 0x1a3049, 0x1e344c, 0.4, 0.65],
  [6.5, 0xf2b183, 0xeec39c, 0.9, 0.65],
  [8, 0x9fd3ee, 0xb7dcee, 1.72, 0.88],
  [16, 0x8fcbe8, 0xb9dcea, 1.66, 0.88],
  [18, 0xf0a56e, 0xecb98f, 0.85, 0.6],
  [19.5, 0x35496e, 0x384c6e, 0.45, 0.66],
  [21, 0x16283f, 0x182a40, 0.38, 0.62],
  [24, 0x14273f, 0x16293f, 0.38, 0.62]
];

function skyAt(hour) {
  for (let i = 0; i < SKY_KEYS.length - 1; i++) {
    const a = SKY_KEYS[i], b = SKY_KEYS[i + 1];
    if (hour >= a[0] && hour <= b[0]) {
      const t = (hour - a[0]) / (b[0] - a[0]);
      const mix = (x, y) => new THREE.Color(x).lerp(new THREE.Color(y), t);
      return {
        sky: mix(a[1], b[1]), fog: mix(a[2], b[2]),
        sun: a[3] + (b[3] - a[3]) * t, hemi: a[4] + (b[4] - a[4]) * t,
        night: hour < 6 || hour >= 19
      };
    }
  }
  const k = SKY_KEYS[0];
  return { sky: new THREE.Color(k[1]), fog: new THREE.Color(k[2]), sun: k[3], hemi: k[4], night: true };
}

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function trainSideTexture(stripe) {
  return canvasTexture(1024, 256, (g, w, h) => {
    g.fillStyle = '#d7dde2'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#aeb8bf'; g.fillRect(0, 0, w, 26);
    g.fillStyle = stripe; g.fillRect(0, 168, w, 34);
    g.fillStyle = '#39434b'; g.fillRect(0, 226, w, 30);
    // window band
    g.fillStyle = '#16222e'; g.fillRect(28, 52, w - 56, 74);
    g.fillStyle = 'rgba(150,200,230,0.35)';
    for (let x = 40; x < w - 70; x += 86) g.fillRect(x, 58, 62, 26);
    g.fillStyle = '#d7dde2';
    for (let x = 112; x < w - 40; x += 86) g.fillRect(x, 52, 10, 74);
    // doors
    [150, 470, 790].forEach(x => {
      g.fillStyle = '#c3ccd2'; g.fillRect(x, 44, 96, 182);
      g.fillStyle = '#16222e'; g.fillRect(x + 10, 58, 32, 66); g.fillRect(x + 54, 58, 32, 66);
      g.fillStyle = '#7d878f'; g.fillRect(x + 46, 44, 4, 182);
      g.fillStyle = stripe; g.fillRect(x, 168, 96, 34);
    });
    g.fillStyle = '#22303d';
    g.font = '700 30px Arial, sans-serif';
    g.fillText('NEXT FOCUS', 36, 152);
  });
}


// ----- metro-planner style flat rendering helpers -----
// Flat-shaded Lambert materials only: no PBR, no per-object material cost.
function flatMat(params) {
  const keep = {};
  ['color','emissive','emissiveIntensity','emissiveMap','map','transparent','opacity',
   'side','flatShading','vertexColors','depthWrite','alphaTest',
   'polygonOffset','polygonOffsetFactor','polygonOffsetUnits',
   'specular','shininess'].forEach(k => {
    if (params && params[k] !== undefined) keep[k] = params[k];
  });
  // Specular surfaces (train shell, gov facades) get Phong so sun
  // glints shape the form; everything else stays cheap Lambert.
  return (keep.specular !== undefined || keep.shininess !== undefined)
    ? new THREE.MeshPhongMaterial(keep)
    : new THREE.MeshLambertMaterial(keep);
}
// Merge many static boxes into ONE BufferGeometry with vertex colours.
// Face shading is baked into vertex colours (top lightest, sides darker),
// giving depth with no shadows and a single draw call per chunk/group.
const FACE_SHADE = [0.78, 0.57, 1.18, 0.36, 0.9, 0.67]; // wider face separation: sun side vs shade side // +x -x +y -y +z -z
function pushBox(list, w, h, d, x, y, z, color, rotY, rotX, rotZ) {
  list.push({ w, h, d, x, y, z, color, rotY: rotY || 0, rotX: rotX || 0, rotZ: rotZ || 0 });
}
function pushQuad(list, pts, color) { list.push({ quad: pts, color }); }
// Quad with an explicit normal (tunnel walls, ceilings, parapets), where
// the automatic up-facing normal would light the surface wrongly.
function pushQuadN(list, pts, color, normal) {
  list.push({ quad: pts, color, normal });
}
const _m4 = new THREE.Matrix4(), _e = new THREE.Euler(), _v = new THREE.Vector3();
function buildMerged(list) {
  const pos = [], nor = [], col = [], idx = [];
  const c = new THREE.Color();
  let base = 0;
  list.forEach(part => {
    c.set(part.color);
    if (part.quad) {
      const [a, b, cc, d] = part.quad;
      const ux = b[0]-a[0], uy = b[1]-a[1], uz = b[2]-a[2];
      const vx = d[0]-a[0], vy = d[1]-a[1], vz = d[2]-a[2];
      let nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
      const len = Math.hypot(nx, ny, nz) || 1; nx/=len; ny/=len; nz/=len;
      let flipWinding = false;
      if (part.normal) { [nx, ny, nz] = part.normal; }
      else if (ny < 0) { nx=-nx; ny=-ny; nz=-nz; flipWinding = true; }
      [a,b,cc,d].forEach(pt => { pos.push(pt[0],pt[1],pt[2]); nor.push(nx,ny,nz); col.push(c.r,c.g,c.b); });
      // Winding must match the (possibly flipped) normal: with
      // DoubleSide materials the shader negates the normal on
      // back faces, so a quad wound away from its normal renders
      // near-black from the intended side (black water polygons).
      if (flipWinding) idx.push(base, base+2, base+1, base, base+3, base+2);
      else idx.push(base, base+1, base+2, base, base+2, base+3);
      base += 4;
      return;
    }
    const geo = new THREE.BoxGeometry(part.w, part.h, part.d);
    _e.set(part.rotX, part.rotY, part.rotZ);
    _m4.makeRotationFromEuler(_e);
    _m4.setPosition(part.x, part.y, part.z);
    geo.applyMatrix4(_m4);
    const pa = geo.attributes.position, na = geo.attributes.normal, ia = geo.index;
    for (let i = 0; i < pa.count; i++) {
      pos.push(pa.getX(i), pa.getY(i), pa.getZ(i));
      nor.push(na.getX(i), na.getY(i), na.getZ(i));
      const shade = FACE_SHADE[Math.floor(i / 4)] || 1;
      col.push(Math.min(1, c.r*shade), Math.min(1, c.g*shade), Math.min(1, c.b*shade));
    }
    for (let i = 0; i < ia.count; i++) idx.push(base + ia.getX(i));
    base += pa.count;
    geo.dispose();
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}
function mergedMesh(list, material) {
  return new THREE.Mesh(buildMerged(list), material);
}

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !window.matchMedia('(pointer: coarse)').matches, stencil: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.14;

  // ----- quality tiers: auto scales down if frame time stays high -----
  const QUALITY_TIERS = {
    // Visible range audit: base fog far 200 scene units (~400 m at
    // WORLD_SCALE 0.5). In the gov3d pilot the fog/camera extend so
    // coarse LOD buildings beyond 1 km read as skyline; base OSM
    // chunks then stream to 900 m and bridges/platforms with them,
    // while detail/glow stay near-only. All tiers cover the base
    // fog far + margin so bridges never pop in inside the fog.
    high:   { dpr: 1.5,  fps: 60, osmAheadM: 520, osmBehindM: 480 },
    medium: { dpr: 1.0,  fps: 30, osmAheadM: 490, osmBehindM: 460 },
    low:    { dpr: 0.75, fps: 30, osmAheadM: 470, osmBehindM: 450 }
  };
  const TIER_ORDER = ['low', 'medium', 'high'];
  let qualitySetting = 'auto';
  let qualityTier = (window.matchMedia('(pointer: coarse)').matches ||
    Math.min(window.innerWidth, window.innerHeight) < 600) ? 'medium' : 'high';
  let autoCeiling = qualityTier;
  let frameMsEma = 16, qualityWindowMs = 0, qualityCooldownMs = 0, goodWindows = 0;

  const scene = new THREE.Scene();
  const vcMat = flatMat({ vertexColors: true, side: THREE.DoubleSide });
  // FrontSide only: solid exterior shells (HSR) must be culled from
  // inside the carriage instead of blocking the window view.
  const vcFrontMat = flatMat({ vertexColors: true, side: THREE.FrontSide });
  // Full-bright vertex-colour material for carriage interiors
  // (MTR mod interior batch is full bright; tunnel darkening must
  // not black out the cabin).
  const vcBrightMat = new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide }); // one material for all merged geometry; double-sided so ribbons/walls read from either side
  // Station interior textures from the MTR mod (MIT), packed by
  // tools/build-station-atlas.py; cell order must match that tool.
  const STATION_CELLS = {
    psdGlassBottom: 0, psdGlassTop: 1, psdDoorBottomL: 2,
    psdDoorBottomR: 3, psdDoorTopL: 4, psdDoorTopR: 5, psdTop: 6,
    platformHk: 7, tactile: 8, mosaic: 9, metal: 10, lightOn: 11,
    rubbish: 12, ticketProcessor: 13, ticketMachine: 14,
    stationPole: 15, escalator: 16, liftDoor: 17, signExit: 18,
    signTrain: 19, signTickets: 20, signStation: 21, clock: 22,
    apgGlass: 23
  };
  const stationMat = new THREE.MeshLambertMaterial({
    side: THREE.DoubleSide, alphaTest: 0.5, emissive: 0x2a2a2a,
    emissiveIntensity: 0.35 });
  // Blender-baked procedural facade atlas (tools/blender-facade-bake.py):
  // 4x4 window-bay variants, alpha = window mask. Not photographic.
  const govFacadeTex = new THREE.TextureLoader().load(
    'data/facade-atlas.png', tex => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
    });
  new THREE.TextureLoader().load('data/station-atlas.webp', tex => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter; // Nearest texels shimmer/flicker while moving on phone GPUs
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.min(16,
      renderer.capabilities.getMaxAnisotropy());
    stationMat.map = tex;
    stationMat.needsUpdate = true;
  });
  // Textured quad into a parts list {pos,uv} for one merged mesh.
  function texQuad(parts, pts, cell) {
    const col = cell % 6, row = Math.floor(cell / 6);
    const u0 = col / 6, u1 = (col + 1) / 6;
    const v1 = 1 - row / 4, v0 = 1 - (row + 1) / 4;
    const base = parts.pos.length / 3;
    pts.forEach(pt => parts.pos.push(pt[0], pt[1], pt[2]));
    parts.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    parts.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  // Tiled textured quad: pts are [aNear,bNear,bFar,aFar]; repeats the
  // atlas cell every tileM metres along both axes so floor textures
  // keep real-world scale instead of stretching over a whole segment.
  function texQuadRepeat(parts, pts, cell, alongM, acrossM, tileM) {
    const na = Math.max(1, Math.round(alongM / tileM));
    const nc = Math.max(1, Math.round(acrossM / tileM));
    const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t,
      p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    for (let i = 0; i < na; i++) for (let j = 0; j < nc; j++) {
      const a0 = lerp(pts[0], pts[1], i / na), a1 = lerp(pts[0], pts[1], (i + 1) / na);
      const b0 = lerp(pts[3], pts[2], i / na), b1 = lerp(pts[3], pts[2], (i + 1) / na);
      texQuad(parts, [lerp(a0, b0, j / nc), lerp(a1, b1, j / nc),
        lerp(a1, b1, (j + 1) / nc), lerp(a0, b0, (j + 1) / nc)], cell);
    }
  }
  function texMesh(parts) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',
      new THREE.Float32BufferAttribute(parts.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(parts.uv, 2));
    geo.setIndex(parts.idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, stationMat);
    mesh.frustumCulled = false;
    return mesh;
  }
  const newTexParts = () => ({ pos: [], uv: [], idx: [] });
  const camera = new THREE.PerspectiveCamera(46, 1, 0.2, 1600);

  const hemi = new THREE.HemisphereLight(0xbfdcff, 0x5c6656, 0.95); // cold sky fill: shadows read blue
  // Ambient floor so no model face renders pure black in daylight
  // (flipped/away-facing normals were reading as black patches).
  scene.add(new THREE.AmbientLight(0xcfe0f2, 0.13)); // low fill only; direction comes from sun+hemi
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2dd, 1.4);
  // Directional sun shadow, train-sized frustum (buildings use
  // baked facade AO instead of casting: perf budget). Low tier
  // disables the pass in applyQualityTier.
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -42; sun.shadow.camera.right = 42;
  sun.shadow.camera.top = 42; sun.shadow.camera.bottom = -42;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 240;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);
  // Rain streaks around the train (visible outside / through
  // windows; hidden in tunnels). Count scales with intensity.
  const RAIN_MAX = 900;
  const rainGeo = new THREE.BufferGeometry();
  const rainPos = new Float32Array(RAIN_MAX * 3);
  for (let i = 0; i < RAIN_MAX; i++) {
    rainPos[i * 3] = (Math.random() - 0.5) * 56;
    rainPos[i * 3 + 1] = Math.random() * 15;
    rainPos[i * 3 + 2] = (Math.random() - 0.5) * 90;
  }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rain = new THREE.Points(rainGeo, new THREE.PointsMaterial({
    color: 0xbcd6e8, size: 0.09, transparent: true, opacity: 0.55,
    depthWrite: false }));
  rain.visible = false;
  rain.frustumCulled = false;
  scene.add(rain);

  // Base sky state; the frame loop darkens it inside tunnel sections.
  const skyState = { sky: new THREE.Color(0x9fd3ee), fog: new THREE.Color(0xb7dcee),
    sun: 1.4, hemi: 0.8, night: false };
  // Real Hong Kong sun position (NOAA solar approximation,
  // lat 22.32 lon 114.17): elevation/azimuth drive sun light
  // direction, colour and sky state, not just the clock hour.
  function solarPosition(date) {
    const rad = Math.PI / 180;
    const start = Date.UTC(date.getUTCFullYear(), 0, 0);
    const doy = Math.floor((date - start) / 86400000);
    const utcH = date.getUTCHours() + date.getUTCMinutes() / 60 +
      date.getUTCSeconds() / 3600;
    const gamma = 2 * Math.PI / 365 * (doy - 1 + (utcH - 12) / 24);
    const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
    const decl = 0.006918 - 0.399912 * Math.cos(gamma) +
      0.070257 * Math.sin(gamma) - 0.006758 * Math.cos(2 * gamma) +
      0.000907 * Math.sin(2 * gamma) - 0.002697 * Math.cos(3 * gamma) +
      0.00148 * Math.sin(3 * gamma);
    const tst = (utcH * 60 + eqTime + 4 * 114.17) % 1440;
    const ha = (tst / 4 - 180) * rad;
    const lat = 22.32 * rad;
    const cosZen = Math.sin(lat) * Math.sin(decl) +
      Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
    const zen = Math.acos(Math.max(-1, Math.min(1, cosZen)));
    const elev = 90 - zen / rad;
    let az = Math.atan2(Math.sin(ha),
      Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) / rad + 180;
    az = ((az % 360) + 360) % 360;
    return { elevation: elev, azimuth: az };
  }
  // Live weather synced from Hong Kong Observatory open data
  // (set from app.js; null = sync off / offline fallback).
  const weather = { rain: 0, cloud: 0, fog: 0, label: '', source: '' };
  function applySky() {
    const hour = hkHour();
    const s = skyAt(hour);
    const sol = solarPosition(new Date());
    skyState.solar = sol;
    // Cloud cover greys the sky and dims direct sun.
    if (weather.cloud > 0) {
      const grey = new THREE.Color(0x8fa3ad);
      s.sky.lerp(grey, weather.cloud * 0.55);
      s.fog.lerp(grey, weather.cloud * 0.5);
      s.sun *= 1 - weather.cloud * 0.6;
      s.hemi *= 1 + weather.cloud * 0.12;
    }
    if (weather.rain > 0) {
      s.sky.lerp(new THREE.Color(0x6e7f8c), Math.min(0.6, weather.rain * 0.5));
      s.sun *= 1 - Math.min(0.5, weather.rain * 0.4);
    }
    s.night = sol.elevation < -2;
    skyState.sky.copy(s.sky);
    skyState.fog.copy(s.fog);
    skyState.sun = s.sun;
    skyState.hemi = s.hemi;
    skyState.night = s.night;
    scene.background = skyState.sky;
    if (!scene.fog) scene.fog = new THREE.Fog(skyState.fog, 50, 200);
    else scene.fog.color.copy(skyState.fog);
    hemi.intensity = s.hemi;
    sun.intensity = s.sun;
    const el = Math.max(2, sol.elevation) * Math.PI / 180;
    const az = sol.azimuth * Math.PI / 180;
    sun.position.set(Math.sin(az) * Math.cos(el) * 90,
      Math.sin(el) * 90, -Math.cos(az) * Math.cos(el) * 90);
    sun.color.set(sol.elevation < 12 ? 0xffb37a : 0xfff2dd);
    return s.night;
  }

  // ----- ground, straight fallback track (hidden once the real
  // alignment world is loaded; kept for the no-data fallback) -----
  const groundCanvas = document.createElement('canvas');
  groundCanvas.width = groundCanvas.height = 512;
  {
    // Pale urban ground: city-block tints separated by road bands,
    // so open ground reads as streets/blocks instead of a dark
    // green void and blends into the fog at the horizon.
    const g = groundCanvas.getContext('2d');
    g.fillStyle = '#979d95'; g.fillRect(0, 0, 512, 512); // road base
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const tones = ['#b0aca0', '#a8b09b', '#bab29f', '#a3ae97',
      '#b3aa9c', '#abb39e', '#9cab8d', '#b6b0a2'];
    const cell = 128, road = 22;
    for (let ix = 0; ix < 4; ix++) for (let iy = 0; iy < 4; iy++) {
      g.fillStyle = tones[Math.floor(rnd() * tones.length)];
      g.fillRect(ix * cell + road / 2, iy * cell + road / 2,
        cell - road, cell - road);
      // Inner plot subdivisions + speckle for surface detail.
      g.fillStyle = 'rgba(90,96,90,0.35)';
      if (rnd() > 0.4) g.fillRect(ix * cell + cell / 2, iy * cell + road / 2, 3, cell - road);
      if (rnd() > 0.4) g.fillRect(ix * cell + road / 2, iy * cell + cell / 2, cell - road, 3);
      for (let i = 0; i < 130; i++) {
        g.fillStyle = tones[Math.floor(rnd() * tones.length)];
        g.fillRect(ix * cell + road / 2 + rnd() * (cell - road - 6),
          iy * cell + road / 2 + rnd() * (cell - road - 6),
          2 + rnd() * 5, 2 + rnd() * 5);
      }
    }
    // Dashed centre lines along the road bands.
    g.fillStyle = 'rgba(238,240,238,0.16)';
    for (let i = 0; i < 4; i++) {
      for (let d = 6; d < 512; d += 34) {
        g.fillRect(i * cell - 2, d, 4, 16);
        g.fillRect(d, i * cell - 2, 16, 4);
      }
    }
  }
  const groundTex = new THREE.CanvasTexture(groundCanvas);
  groundTex.wrapS = groundTex.wrapT = THREE.RepeatWrapping;
  groundTex.repeat.set(45, 90);
  groundTex.anisotropy = 4;
  groundTex.colorSpace = THREE.SRGBColorSpace;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(3600, 7200),
    flatMat({ map: groundTex })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.55;
  ground.receiveShadow = true;
  scene.add(ground);
  const straightTrack = (() => {
    const parts = [];
    [-4.6, 0].forEach(x => {
      pushBox(parts, 4.4, 0.5, 440, x, -0.3, 0, 0x5b5f63);          // ballast crown
      [-2.45, 2.45].forEach(dx =>
        pushBox(parts, 0.7, 0.34, 440, x + dx, -0.42, 0, 0x494c4e)); // shoulders
      // Rail profile impression: foot / web / bright head.
      [-0.75, 0.75].forEach(dx => {
        pushBox(parts, 0.24, 0.05, 440, x + dx, -0.03, 0, 0x59636b);
        pushBox(parts, 0.07, 0.12, 440, x + dx, 0.05, 0, 0x7d878f);
        pushBox(parts, 0.13, 0.07, 440, x + dx, 0.14, 0, 0xd7dde2);
      });
      pushBox(parts, 0.035, 0.035, 440, x, 6.02, 0, 0x222a30);       // contact wire
      pushBox(parts, 0.03, 0.03, 440, x, 6.95, 0, 0x222a30);         // messenger
      pushBox(parts, 0.025, 0.025, 440, x + 2.6, 7.0, 0, 0x39434b);  // feeder
    });
    // Cess paths + drainage channels outside both tracks.
    [-7.6, 3.0].forEach(x => {
      pushBox(parts, 0.8, 0.06, 440, x, -0.5, 0, 0x6e7479);
      pushBox(parts, 0.35, 0.08, 440, x + (x < 0 ? -0.65 : 0.65), -0.52, 0, 0x2b2f33);
    });
    const mesh = mergedMesh(parts, vcMat);
    scene.add(mesh);
    return mesh;
  })();

  const SLEEPER_GAP = 1.15, SLEEPER_COUNT = 150;
  const sleepers = new THREE.InstancedMesh(
    new THREE.BoxGeometry(2.5, 0.12, 0.42),
    flatMat({ color: 0x4c4238, roughness: 1 }),
    SLEEPER_COUNT * 2
  );
  scene.add(sleepers);
  const dummy = new THREE.Object3D();
  function layoutSleepers(offset) {
    let i = 0;
    [-4.6, 0].forEach(cx => {
      for (let n = 0; n < SLEEPER_COUNT; n++) {
        const z = -86 + n * SLEEPER_GAP;
        dummy.position.set(cx, -0.08, z);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        sleepers.setMatrixAt(i++, dummy.matrix);
      }
    });
    sleepers.instanceMatrix.needsUpdate = true;
  }
  sleepers.frustumCulled = false;
  layoutSleepers();

  // ----- overhead line equipment: one merged portal geometry, instanced -----
  const POLE_COUNT = 11, POLE_GAP = 24;
  const poleZ = [];
  for (let n = 0; n < POLE_COUNT; n++) poleZ.push(-132 + n * POLE_GAP);
  const poleMesh = (() => {
    const parts = [];
    [-7.6, 3.4].forEach(x => {
      pushBox(parts, 0.24, 7.6, 0.24, x, 3.8, 0, 0x6b767e);
      pushBox(parts, 0.14, 7.6, 0.14, x, 3.8, 0.42, 0x59636b); // lattice leg
      for (let y = 0.9; y < 7.2; y += 1.05)
        pushBox(parts, 0.08, 0.08, 0.5, x, y, 0.21, 0x59636b);
      pushBox(parts, 0.85, 0.55, 0.85, x, -0.28, 0.1, 0x8d979e); // foundation
      pushBox(parts, 0.5, 0.09, 0.5, x, 0.03, 0, 0x39434b);     // base plate
    });
    pushBox(parts, 11.6, 0.22, 0.22, -2.1, 7.15, 0, 0x6b767e);
    pushBox(parts, 11.6, 0.13, 0.13, -2.1, 7.62, 0, 0x59636b);
    for (let i = 0; i < 8; i++) // truss diagonals between chords
      pushBox(parts, 1.55, 0.07, 0.07, -7.05 + i * 1.42, 7.38, 0,
        0x59636b, 0, 0, i % 2 ? -0.3 : 0.3);
    [-4.6, 0].forEach(x => {
      pushBox(parts, 0.07, 1.1, 0.07, x, 6.55, 0, 0x6b767e);   // drop tube
      [6.78, 6.9, 7.02].forEach(y =>
        pushBox(parts, 0.2, 0.07, 0.2, x, y, 0, 0x8a5a3b));    // insulator discs
      pushBox(parts, 1.15, 0.06, 0.06, x + 0.28, 6.18, 0, 0x59636b, 0, 0, 0.28);
    });
    const inst = new THREE.InstancedMesh(buildMerged(parts), vcMat, POLE_COUNT);
    inst.frustumCulled = false;
    poleZ.forEach((z, i) => {
      dummy.position.set(0, 0, z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    scene.add(inst);
    return inst;
  })();

  // ----- procedural fallback scenery (hidden while OSM is active) -----
  // One InstancedMesh for all buildings, one for hills: 2 draw calls total
  // instead of ~94 individual meshes.
  const buildingTones = [0x2b2f33, 0x353a3f, 0x23272b, 0x3d4349, 0x2e3438];
  let seed = 987654;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const buildingData = [];
  for (let n = 0; n < 84; n++) {
    const side = n % 2 === 0 ? 1 : -1;
    const hgt = 9 + rand() * 30, wid = 7 + rand() * 8;
    buildingData.push({ x: side * (17 + rand() * 30), y: hgt / 2 - 0.5,
      z: -220 + rand() * 440, w: wid, h: hgt, density: rand(), show: true,
      tone: buildingTones[n % buildingTones.length] });
  }
  const buildingMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    flatMat({ color: 0xffffff, emissive: 0x0b0e11, emissiveIntensity: 0.35 }),
    buildingData.length);
  buildingMesh.frustumCulled = false;
  { const c = new THREE.Color();
    buildingData.forEach((b, i) => buildingMesh.setColorAt(i, c.set(b.tone)));
    if (buildingMesh.instanceColor) buildingMesh.instanceColor.needsUpdate = true; }
  scene.add(buildingMesh);
  function layoutBuildings() {
    buildingData.forEach((b, i) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(b.x, b.y, b.z);
      if (b.show) dummy.scale.set(b.w, b.h, b.w); else dummy.scale.set(0, 0, 0);
      dummy.updateMatrix();
      buildingMesh.setMatrixAt(i, dummy.matrix);
    });
    dummy.scale.set(1, 1, 1);
    buildingMesh.instanceMatrix.needsUpdate = true;
  }
  layoutBuildings();

  const hillData = [];
  for (let n = 0; n < 10; n++) {
    const side = n % 2 === 0 ? 1 : -1;
    hillData.push({ x: side * (95 + rand() * 60), z: -260 + n * 58,
      r: 55 + rand() * 45, h: 34 + rand() * 30 });
  }
  const hillMesh = new THREE.InstancedMesh(
    new THREE.ConeGeometry(1, 1, 7),
    flatMat({ color: 0x3f6b46, flatShading: true }), hillData.length);
  hillMesh.frustumCulled = false;
  scene.add(hillMesh);
  function layoutHills() {
    hillData.forEach((hh, i) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(hh.x, 8, hh.z);
      dummy.scale.set(hh.r, hh.h, hh.r);
      dummy.updateMatrix();
      hillMesh.setMatrixAt(i, dummy.matrix);
    });
    dummy.scale.set(1, 1, 1);
    hillMesh.instanceMatrix.needsUpdate = true;
  }
  layoutHills();

  const trunkMat = flatMat({ color: 0x5a4632, roughness: 1 });
  const leafMat = flatMat({ color: 0x2f6b3c, roughness: 1, flatShading: true });
  const TREE_COUNT = 56;
  const treeData = [];
  for (let n = 0; n < TREE_COUNT; n++) {
    const side = n % 2 === 0 ? 1 : -1;
    treeData.push({ x: side * (9.5 + rand() * 7), z: -200 + rand() * 400,
      scale: 0.8 + rand() * 0.7 });
  }
  const treeTrunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.09, 0.13, 1.1, 6), trunkMat, TREE_COUNT);
  const treeCrowns = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1.15, 0), leafMat, TREE_COUNT);
  treeTrunks.frustumCulled = treeCrowns.frustumCulled = false;
  scene.add(treeTrunks, treeCrowns);
  function layoutTrees() {
    treeData.forEach((t, i) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(t.x, -0.65 + 0.55 * t.scale, t.z);
      dummy.scale.set(t.scale, t.scale, t.scale);
      dummy.updateMatrix();
      treeTrunks.setMatrixAt(i, dummy.matrix);
      dummy.position.y = -0.1 + 1.15 * t.scale;
      dummy.updateMatrix();
      treeCrowns.setMatrixAt(i, dummy.matrix);
    });
    dummy.scale.set(1, 1, 1);
    treeTrunks.instanceMatrix.needsUpdate = true;
    treeCrowns.instanceMatrix.needsUpdate = true;
  }
  layoutTrees();

// ----- environment character: coastal (Tung Chung) / urban / new territories -----
  // Phase-2 seam: government 3D tiles (Lands Department 3D Visualisation Map,
  // Cesium 3D Tiles via CSDI/Open3Dhk, API key required) can replace the
  // procedural buildings group below per route corridor. Until then every
  // mesh here is original procedural geometry.
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 440),
    flatMat({ color: 0x1d5f7a, roughness: 0.25, metalness: 0.35 })
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(95, -1.6, 0);
  scene.add(sea);

  // Suspension bridge evoking the Tsing Ma crossing (original geometry,
  // merged into one mesh plus two cable tubes).
  const bridge = new THREE.Group();
  {
    const parts = [];
    [-78, 78].forEach(tz => {
      [-6.4, 6.4].forEach(x => pushBox(parts, 1.7, 46, 2.4, x, 21, tz, 0x8b959c));
      [14, 30, 43].forEach(y => pushBox(parts, 14.5, 1.6, 1.8, 0, y, tz, 0x8b959c));
    });
    [-6.4, 6.4].forEach(x => {
      for (let z = -72; z <= 72; z += 12) {
        const t = (z + 78) / 156;
        const yTop = 44 - Math.sin(t * Math.PI) * 35;
        pushBox(parts, 0.1, Math.max(1, yTop - 4), 0.1, x, (yTop + 4) / 2, z, 0x39434b);
      }
      pushBox(parts, 0.5, 1.5, 390, x, 3.4, 0, 0x8b959c);
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x, 6, -190), new THREE.Vector3(x, 44, -78),
        new THREE.Vector3(x, 9, 0), new THREE.Vector3(x, 44, 78),
        new THREE.Vector3(x, 6, 190)]);
      bridge.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.16, 5),
        flatMat({ color: 0x39434b })));
    });
    bridge.add(mergedMesh(parts, vcMat));
    bridge.visible = false;
    scene.add(bridge);
  }

  // Container terminal: stacked boxes and gantry cranes.
  const containers = new THREE.Group();
  const containerMeshes = [];
  {
    const colors = [0xb84a39, 0x2e6f8e, 0x3f7a4a, 0xc47b28, 0x5b6b8c, 0x8c4a6b];
    const boxData = [];
    for (let n = 0; n < 72; n++) {
      const stack = 1 + Math.floor(rand() * 3);
      for (let lvl = 0; lvl < stack; lvl++) {
        boxData.push({ x: 13 + (n % 4) * 3.4, y: 0.2 + lvl * 1.4,
          z: -210 + Math.floor(n / 4) * 24 + rand() * 6,
          color: colors[(n + lvl) % colors.length] });
      }
    }
    const boxInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2.6, 1.35, 6.2),
      flatMat({ color: 0xffffff, roughness: 0.85 }),
      boxData.length);
    boxInst.frustumCulled = false;
    boxData.forEach((b, i) => boxInst.setColorAt(i, new THREE.Color(b.color)));
    if (boxInst.instanceColor) boxInst.instanceColor.needsUpdate = true;
    containers.add(boxInst);
    containerMeshes.push({ inst: boxInst, data: boxData });
    const craneParts = [];
    for (let n = 0; n < 4; n++) {
      const cz = -190 + n * 105;
      [-7, 7].forEach(x => pushBox(craneParts, 0.9, 17, 0.9, 20 + x, 8.5, cz, 0xd8dee3));
      pushBox(craneParts, 30, 1.1, 1.1, 22, 17.4, cz, 0xd8dee3);
      pushBox(craneParts, 2.2, 2, 2.2, 29, 15.6, cz, 0xd8dee3);
    }
    const cranes = mergedMesh(craneParts, vcMat);
    containers.add(cranes);
    containerMeshes.push(cranes);
    containers.visible = false;
    scene.add(containers);
  }

  // ----- station platform (passes as stations are reached) -----
  const signCanvas = document.createElement('canvas');
  signCanvas.width = 1024; signCanvas.height = 192;
  const signTex = new THREE.CanvasTexture(signCanvas);
  signTex.colorSpace = THREE.SRGBColorSpace;
  let signKey = '';
  function drawSign(zh, en, color) {
    const key = zh + en + color;
    if (key === signKey) return;
    signKey = key;
    const g = signCanvas.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1024, 192);
    g.fillStyle = color; g.fillRect(0, 0, 1024, 34);
    g.fillStyle = '#12222f';
    g.font = '700 84px "PingFang HK", "Microsoft JhengHei", sans-serif';
    g.textAlign = 'center';
    g.fillText(zh, 512, 118);
    g.font = '600 44px Arial, sans-serif';
    g.fillStyle = '#3c4c59';
    g.fillText(en, 512, 172);
    signTex.needsUpdate = true;
  }

  // Platform group is positioned on the real alignment at the relevant
  // station each frame. Two variants: open-air (canopy) and underground
  // station box (tiled wall, ceiling, columns), chosen by section type.
  const platform = new THREE.Group();
  const platformSignMat = new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide, toneMapped: false });
  // Generic original exit pictogram + advertisement artwork (no logos).
  function canvasTexture(w, h, draw) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    draw(cv.getContext('2d'), w, h);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const exitTex = canvasTexture(512, 128, (g, w, h) => {
    g.fillStyle = '#0a7a42'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    g.font = '700 64px "PingFang HK", sans-serif';
    g.textAlign = 'left'; g.fillText('出口 EXIT', 28, 84);
    g.beginPath(); // running figure pictogram, original shapes
    g.arc(420, 34, 13, 0, Math.PI * 2); g.fill();
    g.lineWidth = 13; g.strokeStyle = '#ffffff'; g.lineCap = 'round';
    g.beginPath(); g.moveTo(414, 50); g.lineTo(402, 78);
    g.lineTo(380, 104); g.moveTo(402, 78); g.lineTo(428, 96);
    g.lineTo(424, 118); g.moveTo(410, 60); g.lineTo(386, 74);
    g.moveTo(410, 60); g.lineTo(434, 52); g.stroke();
    g.beginPath(); g.moveTo(462, 64); g.lineTo(494, 64);
    g.lineTo(482, 48); g.moveTo(494, 64); g.lineTo(482, 80); g.stroke();
  });
  const exitSignMat = new THREE.MeshBasicMaterial({ map: exitTex, side: THREE.DoubleSide });
  const adTex = canvasTexture(512, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#123a5c'); grad.addColorStop(1, '#1d7a8c');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffd23e'; g.lineWidth = 10;
    g.beginPath(); g.moveTo(30, 190);
    g.bezierCurveTo(160, 90, 320, 230, 482, 110); g.stroke();
    g.fillStyle = '#ffffff';
    [30, 190, 330, 482].forEach((x, i) => {
      g.beginPath(); g.arc(x, [190, 140, 185, 110][i], 14, 0, Math.PI * 2); g.fill();
    });
    g.font = '700 52px "PingFang HK", sans-serif'; g.textAlign = 'left';
    g.fillText('下一站：專注', 30, 70);
    g.font = '600 34px Arial, sans-serif'; g.fillStyle = '#cfe8f2';
    g.fillText('NEXT FOCUS', 32, 116);
  });
  const adMat = new THREE.MeshBasicMaterial({ map: adTex, side: THREE.DoubleSide });
  const platformOpen = new THREE.Group();
  const platformUnder = new THREE.Group();
  platform.add(platformOpen, platformUnder);
  {
    const signMat = platformSignMat;
    const parts = [];
    pushBox(parts, 5.4, 1.15, 64, 4.9, 0.05, 0, 0xb9bfc4);       // slab
    pushBox(parts, 0.45, 0.04, 64, 2.75, 0.65, 0, 0xffc72c);     // yellow safety line
    pushBox(parts, 5.6, 0.18, 58, 5.1, 5.1, 0, 0x39505f);        // canopy
    pushBox(parts, 0.55, 0.07, 58, 4.6, 4.98, 0, 0xfff2cc);      // light trough diffuser
    for (let z = -27; z <= 27; z += 9)
      pushBox(parts, 0.28, 4.5, 0.28, 7.2, 2.85, z, 0x7d878f);   // pillars
    pushBox(parts, 0.18, 1.5, 8, 5.6, 3.9, -12, 0xffffff);       // sign box
    [-16, 0, 16].forEach(z =>
      pushBox(parts, 0.7, 0.12, 4.4, 6.6, 1.15, z, 0x2e6f8e));   // benches
    platformOpen.add(mergedMesh(parts, vcMat));
    const signFace = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 1.46), signMat);
    signFace.rotation.y = -Math.PI / 2;
    signFace.position.set(5.49, 3.9, -12);
    platformOpen.add(signFace);
    const signFace2 = signFace.clone();
    signFace2.position.z = 14;
    platformOpen.add(signFace2);

    const up = [];
    pushBox(up, 3.4, 1.15, 64, 3.9, 0.05, 0, 0xaeb6bc);          // slab
    pushBox(up, 0.45, 0.04, 64, 2.75, 0.65, 0, 0xffc72c);        // yellow safety line
    pushBox(up, 0.25, 6.4, 64, 5.72, 2.6, 0, 0xcfd8dc);          // tiled wall
    pushBox(up, 3.9, 0.2, 64, 3.85, 5.72, 0, 0x8d979e);          // ceiling
    pushBox(up, 0.5, 0.06, 60, 3.9, 5.6, 0, 0xfff2cc);           // light trough diffuser
    for (let z = -27; z <= 27; z += 9)
      pushBox(up, 0.34, 5.1, 0.34, 5.25, 3.15, z, 0x7d878f);     // columns
    [-16, 0, 16].forEach(z =>
      pushBox(up, 0.7, 0.12, 4.4, 4.9, 1.15, z, 0x2e6f8e));      // benches
    platformUnder.add(mergedMesh(up, vcMat));
    const signFaceU = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 1.46), signMat);
    signFaceU.rotation.y = -Math.PI / 2;
    signFaceU.position.set(5.57, 3.9, -12);
    platformUnder.add(signFaceU);
    const signFaceU2 = signFaceU.clone();
    signFaceU2.position.z = 14;
    platformUnder.add(signFaceU2);
    platformUnder.visible = false;
  }
  scene.add(platform);

  // ----- the train: adapted MTR mod model when loaded, original
  // procedural geometry as fallback until then / if loading fails -----
  const train = new THREE.Group();
  const fallbackTrain = new THREE.Group();
  train.add(fallbackTrain);
  const stripeMat = flatMat({ color: 0x53b7e8 });
  const glassMat = flatMat({ color: 0x14202c });
  let sideTex = trainSideTexture('#53B7E8');
  const sideMat = flatMat({ map: sideTex });
  const CAR_LEN = 11, CAR_GAP = 0.7, CARS = 4;
  const wheelData = [];
  {
    const parts = [];
    for (let c = 0; c < CARS; c++) {
      const zc = (c - (CARS - 1) / 2) * (CAR_LEN + CAR_GAP);
      pushBox(parts, 2.9, 2.9, CAR_LEN, 0, 2.35, zc, 0xd7dde2);          // body
      pushBox(parts, 2.55, 0.42, CAR_LEN - 0.5, 0, 4.0, zc, 0x9aa4ab);   // roof
      pushBox(parts, 2.6, 0.85, CAR_LEN - 0.4, 0, 0.62, zc, 0x2b333a);   // skirt
      [-3.9, 3.9].forEach(dz => {
        pushBox(parts, 2.1, 0.55, 2.6, 0, 0.42, zc + dz, 0x2b333a);      // bogie
        [-0.85, 0.85].forEach(dzz => [-0.75, 0.75].forEach(dx =>
          wheelData.push([dx, 0.42, zc + dz + dzz])));
      });
      if (c === 1 || c === 2) {
        [-0.8, 0.8].forEach(dx =>
          pushBox(parts, 0.09, 2.5, 0.09, dx, 5.05, zc, 0x39434b, 0, dx > 0 ? 0.62 : -0.62));
        pushBox(parts, 1.9, 0.09, 0.5, 0, 5.98, zc, 0x39434b);           // panto head
      }
      [1.46, -1.46].forEach(x => {
        const side = new THREE.Mesh(new THREE.PlaneGeometry(CAR_LEN - 0.15, 2.86), sideMat);
        side.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
        side.position.set(x, 2.35, zc);
        fallbackTrain.add(side);
      });
    }
    const frontZ = -((CARS - 1) / 2) * (CAR_LEN + CAR_GAP) - CAR_LEN / 2;
    pushBox(parts, 2.9, 2.9, 1.1, 0, 2.35, frontZ - 0.4, 0xd7dde2, 0, 0.1); // nose
    pushBox(parts, 2.45, 1.25, 0.06, 0, 3.05, frontZ - 0.98, 0x14202c);     // shield
    [-0.95, 0.95].forEach(x =>
      pushBox(parts, 0.38, 0.38, 0.06, x, 1.35, frontZ - 1.0, 0xfff3c4));   // lamps
    fallbackTrain.add(mergedMesh(parts, vcMat));
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.55, 0.06), stripeMat);
    stripe.position.set(0, 1.95, frontZ - 0.99);
    fallbackTrain.add(stripe);
  }
  // Per-car articulation: each car group is positioned/yawed by the
  // spline at its own centre chainage, so cars angle on curves.
  let carCentreZ = 14.8;
  let carTransforms = [
    { x: 0, y: 0, z: -14.8, rotY: 0 }, { x: 0, y: 0, z: 14.8, rotY: 0 }];
  const wheelMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.42, 0.42, 0.16, 12),
    flatMat({ color: 0x2b333a }), wheelData.length);
  wheelMesh.frustumCulled = false;
  train.add(wheelMesh);
  let wheelAngle = 0;
  let lastWheelKey = '';
  function layoutWheels() {
    // Skip the instanced-matrix rebuild + GPU upload when nothing
    // moved (stopped at platform / boarding walk): it ran every
    // frame unconditionally before.
    const wk = wheelAngle.toFixed(4) + '|' +
      carTransforms.map(t => t.x.toFixed(3) + ',' + t.z.toFixed(3) +
        ',' + t.rotY.toFixed(4)).join('|') + '|' + wheelData.length;
    if (wk === lastWheelKey) return;
    lastWheelKey = wk;
    for (let i = 0; i < wheelMesh.count; i++) {
      const w = wheelData[i];
      if (w) {
        const car = w[2] < 0 ? 0 : 1;
        const ct = carTransforms[car];
        const lz = w[2] - (car === 0 ? -carCentreZ : carCentreZ);
        const cos = Math.cos(ct.rotY), sin = Math.sin(ct.rotY);
        dummy.position.set(
          ct.x + w[0] * cos + lz * sin, w[1],
          ct.z - w[0] * sin + lz * cos);
        dummy.scale.set(1, 1, 1);
      } else {
        dummy.position.set(0, -10, 0);
        dummy.scale.set(0, 0, 0);
      }
      dummy.rotation.set(wheelAngle, w ? carTransforms[w[2] < 0 ? 0 : 1].rotY : 0, Math.PI / 2);
      dummy.updateMatrix();
      wheelMesh.setMatrixAt(i, dummy.matrix);
    }
    dummy.scale.set(1, 1, 1);
    wheelMesh.instanceMatrix.needsUpdate = true;
  }
  layoutWheels();
  scene.add(train);
  // Contact shadow: soft dark ellipse under the train so it sits
  // on the track bed even where the sun shadow falls sideways.
  const contactShadow = (() => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 128, 8, 64, 128, 126);
    grad.addColorStop(0, 'rgba(8,14,22,0.55)');
    grad.addColorStop(0.62, 'rgba(8,14,22,0.34)');
    grad.addColorStop(1, 'rgba(8,14,22,0)');
    g.fillStyle = grad;
    g.save(); g.translate(64, 128); g.scale(0.34, 1);
    g.translate(-64, -128); g.fillRect(-128, 0, 384, 256); g.restore();
    const tex = new THREE.CanvasTexture(c);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(9.5, 66),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true,
        depthWrite: false }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = -0.42;
    mesh.renderOrder = 1;
    scene.add(mesh);
    return mesh;
  })();
  // Tail-light red glow band + headlight glow (additive sprites,
  // stronger at night / in tunnel; subtle in daylight).
  const lampGlow = (color, z, w, h) => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 32, 2, 64, 32, 62);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.38)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 64);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(c), color, transparent: true,
      opacity: 0.3, depthWrite: false,
      blending: THREE.AdditiveBlending }));
    sp.scale.set(w, h, 1);
    sp.position.set(0, 1.12, z);
    train.add(sp);
    return sp;
  };
  const tailGlow = lampGlow(0xff2a2a, 30.1, 4.6, 1.7);
  const headGlow = lampGlow(0xfff0c8, -30.1, 4.2, 1.5);

  // ----- opposite-direction train on the far track (merged, 1 call) -----
  const oppTrain = new THREE.Group();
  const oppFallback = (() => {
    const parts = [];
    for (let c = 0; c < 3; c++) {
      const zc = (c - 1) * (CAR_LEN + CAR_GAP);
      pushBox(parts, 2.9, 2.9, CAR_LEN, 0, 2.35, zc, 0xc9d2d8);
      pushBox(parts, 2.94, 0.95, CAR_LEN - 0.6, 0, 2.95, zc, 0x14202c);
    }
    const mesh = mergedMesh(parts, vcMat);
    oppTrain.add(mesh);
    oppTrain.position.set(-4.6, 0, -420);
    scene.add(oppTrain);
    return mesh;
  })();
  let oppTimer = 14;
  let oppChainageM = null;


  // ----- Hyperloop: original tube train + tube (no third-party
  // design). Sleek capsule pod in a transparent tube with ring
  // frames and light strips rushing past; doors slide on the
  // platform side only, same door state machine as every train.
  const hyperloopGroup = new THREE.Group();
  const hyperloopDoors = [];
  {
    const podMat = flatMat({ color: 0xf2f4f8, emissive: 0x8f9bb3,
      emissiveIntensity: 0.25 });
    const darkMat = flatMat({ color: 0x141a2e });
    const accentMat = flatMat({ color: 0x7c5cff,
      emissive: 0x7c5cff, emissiveIntensity: 0.55 });
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(1.55, 1.55, 26, 24), podMat);
    body.rotation.x = Math.PI / 2; body.position.y = 2.15;
    hyperloopGroup.add(body);
    [-13, 13].forEach(z => {
      const nose = new THREE.Mesh(
        new THREE.SphereGeometry(1.55, 24, 16), podMat);
      nose.scale.set(1, 1, 2.6); nose.position.set(0, 2.15, z);
      hyperloopGroup.add(nose);
    });
    // window band + accent stripe + skirt + levitation bogies
    const parts = [];
    [1.52, -1.52].forEach(x => {
      pushBox(parts, 0.08, 0.72, 21, x, 2.62, 0, 0x141a2e);
      pushBox(parts, 0.09, 0.18, 24, x, 1.72, 0, 0x7c5cff);
    });
    pushBox(parts, 2.2, 0.5, 24, 0, 0.72, 0, 0x232a3d);
    [-9, 0, 9].forEach(z =>
      pushBox(parts, 1.7, 0.42, 3.2, 0, 0.38, z, 0x39415c));
    // nose light bar + tail bar
    pushBox(parts, 1.7, 0.16, 0.12, 0, 2.0, -16.9, 0xbfe9ff);
    pushBox(parts, 1.7, 0.16, 0.12, 0, 2.0, 16.9, 0xff5c7a);
    hyperloopGroup.add(mergedMesh(parts, vcMat));
    // sliding plug doors, platform side (+x) only
    [-6, 6].forEach(z => {
      [-0.62, 0.62].forEach(dz => {
        const door = new THREE.Mesh(
          new THREE.BoxGeometry(0.1, 2.15, 1.18),
          flatMat({ color: 0xdfe6f2, emissive: 0x7c5cff,
            emissiveIntensity: 0.18 }));
        door.position.set(1.54, 2.05, z + dz);
        door.userData.baseZ = z + dz;
        door.userData.slideDir = dz > 0 ? 1 : -1;
        hyperloopGroup.add(door);
        hyperloopDoors.push(door);
      });
    });
    hyperloopGroup.visible = false;
    train.add(hyperloopGroup);
  }
  const hyperloopTube = new THREE.Group();
  const hyperloopRings = [];
  {
    // Underground: no transparent tube shell (it clipped through the
    // platform). Complete lining rings only, sized to clear the pod
    // and sit wholly inside the tunnel box: radius 2.9 about y=3.1,
    // bottom at y=0.2 above the guideway, top y=6.0 under ceiling.
    const ringGeo = new THREE.TorusGeometry(2.9, 0.09, 8, 40);
    const ringMat = flatMat({ color: 0x39415c,
      emissive: 0x7c5cff, emissiveIntensity: 0.5 });
    for (let i = 0; i < 45; i++) {
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(0, 3.1, -264 + i * 12);
      ring.userData.baseZ = ring.position.z;
      hyperloopTube.add(ring);
      hyperloopRings.push(ring);
    }
    hyperloopTube.visible = false;
    scene.add(hyperloopTube);
  }
  // Dedicated underground Hyperloop station: platform sits OUTSIDE
  // the ring opening (edge x=2.15, pod door face x=1.59), portal
  // rings at both ends clear of the platform, ceiling carried by
  // the back wall + columns, no canopy slab over the guideway.
  const hyperloopStation = new THREE.Group();
  {
    const parts = [];
    pushBox(parts, 5.4, 1.25, 62, 4.85, 0.0, 0, 0xb9bfc4);      // slab, top y=0.625
    pushBox(parts, 0.45, 0.04, 62, 2.5, 0.65, 0, 0xffc72c);      // yellow line
    pushBox(parts, 0.3, 6.6, 62, 7.7, 3.0, 0, 0xcfd8dc);         // back wall
    pushBox(parts, 5.7, 0.25, 62, 4.95, 6.35, 0, 0x8d979e);      // ceiling on wall
    pushBox(parts, 0.5, 0.06, 60, 4.6, 6.2, 0, 0xfff2cc);        // flush light trough
    for (let z = -27; z <= 27; z += 9)
      pushBox(parts, 0.34, 5.6, 0.34, 7.35, 3.4, z, 0x7d878f);   // columns
    // half-height gates with gaps at the pod doors (z=-6, +6)
    [[-31,-8.2],[-3.8,3.8],[8.2,31]].forEach(([a,b]) => {
      pushBox(parts, 0.08, 1.25, b-a, 2.2, 1.28, (a+b)/2, 0x9fd8e8);
      pushBox(parts, 0.14, 0.1, b-a, 2.2, 1.95, (a+b)/2, 0x39434b);
    });
    hyperloopStation.add(mergedMesh(parts, new THREE.MeshBasicMaterial({ vertexColors: true })));
    const signFace = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.7), platformSignMat);
    signFace.rotation.y = -Math.PI / 2;
    signFace.position.set(7.53, 4.2, 0);
    hyperloopStation.add(signFace);
    [-34, 34].forEach(z => {
      const portal = new THREE.Mesh(
        new THREE.TorusGeometry(2.9, 0.14, 8, 40),
        flatMat({ color: 0x39415c, emissive: 0x7c5cff, emissiveIntensity: 0.6 }));
      portal.position.set(0, 3.1, z);
      hyperloopStation.add(portal);
    });
    hyperloopStation.visible = false;
    scene.add(hyperloopStation);
  }
  // Hyperloop runs entirely in an underground tunnel with
  // underground stations: repeating charcoal wall panels, cable
  // lines, light strips and guideway sleepers scroll with
  // worldOffset so the pod visibly moves (not just the rings).
  const hyperloopTunnel = new THREE.Group();
  const hyperloopSegments = [];
  {
    // One merged 540-unit tunnel scrolling by its 15-unit pattern
    // period: 1 draw call instead of 36 segment meshes + 45 rings.
    const parts = [];
    for (let i = 0; i < 36; i++) {
      const z0 = -262.5 + i * 15;
      [5.4, -5.4].forEach(x => {
        pushBox(parts, 0.35, 7.2, 14.6, x, 3.1, z0, i % 2 ? 0x3a4046 : 0x42484f);
        pushBox(parts, 0.1, 0.09, 14.6, x * 0.965, 3.9, z0, 0x7d878f);
        pushBox(parts, 0.1, 0.09, 14.6, x * 0.965, 2.4, z0, 0x59636b);
      });
      pushBox(parts, 11.2, 0.35, 14.6, 0, 6.85, z0, 0x30353a);
      pushBox(parts, 0.5, 0.06, 14.6, 0, 6.65, z0, 0xffe9bb);
      pushBox(parts, 11.2, 0.3, 14.6, 0, -0.5, z0, 0x59636b);
      pushBox(parts, 3.6, 0.42, 14.6, 0, -0.16, z0, 0x8d979e);
      for (let k = -3; k <= 3; k++)
        pushBox(parts, 3.0, 0.14, 0.6, 0, 0.1, z0 + k * 2, 0x2b333a);
      [1.05, -1.05].forEach(x =>
        pushBox(parts, 0.2, 0.16, 14.6, x, 0.22, z0, 0xe8eef2));
    }
    const tunnelMesh = mergedMesh(parts,
      new THREE.MeshBasicMaterial({ vertexColors: true }));
    tunnelMesh.frustumCulled = false;
    hyperloopTunnel.add(tunnelMesh);
    hyperloopSegments.push(tunnelMesh);
    hyperloopTunnel.visible = false;
    scene.add(hyperloopTunnel);
  }
  function isHyperloop() { return trainModelKey === 'hyperloop'; }
  // ----- adapted MTR mod train models (Minecraft Transit Railway, MIT) --
  // One merged textured mesh per train (2 cab cars, noses outward),
  // shared geometry between our train and the opposite train: 1 draw
  // call each. Loaded lazily per route; procedural fallback stays until
  // the model arrives, and remains if loading fails.
  const TRAIN_MODEL_BY_ROUTE = { eal: 'r', tcl: 'a' }; // others: 'm'
  const trainModelCache = {};
  let trainModelKey = '';
  let trainModelInfo = { loaded: false, key: '', label: '', triangles: 0 };
  const makeCarMeshes = (parent, withInterior) => {
    const group = new THREE.Group();
    parent.add(group);
    const mk = () => {
      const m = new THREE.Mesh(new THREE.BufferGeometry(),
        flatMat({ color: 0xffffff, side: THREE.DoubleSide }));
      m.visible = false; m.frustumCulled = false; group.add(m);
      return m;
    };
    const cm = { group, exterior: mk(),
      interior: withInterior ? mk() : null, glass: mk(),
      // Interior/exterior door faces are coplanar in the source
      // model; separate batches (like the mod) so the plain
      // exterior back-face cannot cover the interior door texture.
      doorPos: mk(), doorNeg: mk(),
      doorPosExt: mk(), doorNegExt: mk(),
      // Left-side (-x) door panels: platform is on the right, so
      // these never open (doors open on platform side only).
      doorPosL: mk(), doorNegL: mk(),
      doorPosExtL: mk(), doorNegExtL: mk(),
      doorPosGlass: mk(), doorNegGlass: mk(),
      doorPosGlassL: mk(), doorNegGlassL: mk(), front: mk() };
    // Black door flicker: int/ext door faces share the exact same
    // x planes in the source geometry (e.g. R both at |x|=1.367),
    // so when both batches draw (doors open) they z-fight, and on
    // 16-bit mobile depth buffers even the 14mm door/wall gap
    // shimmers. Pull interior doors 1.5% inboard and push exterior
    // doors 1.5% outboard (~20mm each side, reads as door pocket) so no two
    // door surfaces are ever coplanar.
    // Translation (not scale, which distorts frame thickness):
    // right-side (+x) interior doors shift inboard, left-side
    // mirror; exterior doors shift outboard. Shift magnitude is
    // set per train model at load (doorIntShift) because the
    // source face planes differ: R int 1.367 / wall 1.381,
    // M int 1.436 / wall 1.381, A int 1.450 / wall 1.450.
    cm.doorPos.position.x = cm.doorNeg.position.x = -0.07;
    cm.doorPosL.position.x = cm.doorNegL.position.x = 0.07;
    cm.doorPosExt.position.x = cm.doorNegExt.position.x = 0.035;
    cm.doorPosExtL.position.x = cm.doorNegExtL.position.x = -0.035;
    // Floor finish: the model floor texture tiles as a tiny
    // blue-grey checker (reads as platform tiles, Homan reported
    // twice). A thin speckled-vinyl finish plane sits 15 mm above
    // the model floor (y 0.68 on R/M/A) at the same level/width,
    // keeping model seats/doors/thresholds exactly as authored.
    cm.floor = (() => {
      const tex = canvasTexture(256, 256, (g, w, h) => {
        g.fillStyle = '#565d63'; g.fillRect(0, 0, w, h);
        for (let i = 0; i < 2600; i++) {
          const v = 70 + Math.floor(Math.random() * 70);
          g.fillStyle = 'rgb(' + v + ',' + (v + 4) + ',' + (v + 8) + ')';
          g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
        }
        g.strokeStyle = 'rgba(30,34,38,0.55)'; g.lineWidth = 2;
        g.strokeRect(0, 0, w, h);
      });
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(2, 18);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.72, 28.6),
        new THREE.MeshLambertMaterial({ map: tex,
          emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.32,
          polygonOffset: true, polygonOffsetFactor: -2,
          polygonOffsetUnits: -2 }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.695;
      m.visible = false; m.frustumCulled = false; m.renderOrder = 2;
      group.add(m);
      return m;
    })();
    // CR450BF carriage (original manufactured geometry).
    // Root cause of the v56 screenshot: the decimated model
    // interior bucket merges seats, walls and ceiling into one
    // UV-smeared mesh (grid clustering stretched seat faces into
    // stripes), and its window-band cut plus the hidden exterior
    // shell left a black void with stray fin/lettering faces.
    // The source pack is not in the repo, so that bucket cannot
    // be repaired in place; it is no longer drawn for HSR.
    // This cabin layer replaces it: real wall/window section,
    // ceiling, floor and 2+2 seats with manufactured edges,
    // while the CR450BF exterior and plug doors stay model-original.
    cm.refine = (() => {
      const parts = [], lights = [], glass = [];
      const WALL = 0xe8e2d6, WALL_LO = 0xb9b2a4, TRIM = 0x8f8a80;
      const FABRIC = 0x4a5d74, FABRIC_D = 0x35465a, SHELL = 0x9aa7b4;
      // Floor + aisle carpet (model floor level y ~1.0).
      pushBox(parts, 2.72, 0.06, 24.4, 0, 0.99, 0, 0x3d444c);
      pushBox(parts, 0.62, 0.025, 24.4, 0, 1.03, 0, 0x54483e);
      // Ceiling: centre panel, coves, light strips.
      pushBox(parts, 1.5, 0.07, 24.4, 0, 3.27, 0, 0xe9e6df);
      [1, -1].forEach(side => {
        pushBox(parts, 0.95, 0.06, 24.4, side * 1.04, 3.14, 0,
          0xddd8cf, 0, 0, side * -0.3);
        pushBox(lights, 0.2, 0.035, 24.0, side * 0.56, 3.22, 0, 0xfff3d8);
        // Luggage rack shelf + retaining lip, clear of seat backs
        // (top y 2.08) and of the seated eye (y 2.28).
        pushBox(parts, 0.6, 0.05, 23.6, side * 1.06, 2.82, 0, 0xcac4b8);
        pushBox(parts, 0.05, 0.13, 23.6, side * 0.78, 2.88, 0, 0xa9a294);
        // Side wall section: lower panel, header, window pillars.
        // Window band y 1.62..2.62 is a real opening with glass,
        // so the outside reads through a framed window, never void.
        pushBox(parts, 0.08, 0.62, 24.4, side * 1.36, 1.31, 0, WALL_LO);
        pushBox(parts, 0.09, 0.07, 24.4, side * 1.35, 1.64, 0, TRIM);
        pushBox(parts, 0.08, 0.62, 24.4, side * 1.36, 2.93, 0, WALL);
        pushBox(parts, 0.09, 0.07, 24.4, side * 1.35, 2.6, 0, TRIM);
        for (let z = -11.2; z <= 11.3; z += 1.6) {
          pushBox(parts, 0.09, 1.0, 0.3, side * 1.36, 2.12, z, WALL);
        }
        pushBox(glass, 0.02, 0.96, 24.4, side * 1.38, 2.12, 0, 0x9fc4d8);
      });
      // End bulkheads with gangway opening; LED strip mounts here.
      [12.05, -12.05].forEach(z => {
        [1, -1].forEach(side =>
          pushBox(parts, 0.85, 2.3, 0.09, side * 0.98, 2.14, z, WALL));
        pushBox(parts, 2.8, 0.42, 0.09, 0, 3.08, z, WALL);
        pushBox(parts, 0.08, 2.05, 0.1, 0.58, 2.04, z, TRIM);
        pushBox(parts, 0.08, 2.05, 0.1, -0.58, 2.04, z, TRIM);
      });
      // 2+2 seats facing -z. Row pitch 1.6; the seated camera
      // sits in the gap behind a row (see camera seatZ), above
      // the 2.08 back top, so no seat geometry contains the eye.
      for (let row = -6.4; row <= 11.21; row += 1.6) {
        [-1.02, -0.56, 0.56, 1.02].forEach(x => {
          pushBox(parts, 0.44, 0.13, 0.52, x, 1.42, row, FABRIC);
          pushBox(parts, 0.44, 0.72, 0.13, x, 1.78, row + 0.3,
            FABRIC, 0, 0.1);
          pushBox(parts, 0.46, 0.78, 0.05, x, 1.76, row + 0.39,
            SHELL, 0, 0.1);
          pushBox(parts, 0.3, 0.16, 0.1, x, 2.06, row + 0.36,
            FABRIC_D, 0, 0.1);
          pushBox(parts, 0.34, 0.3, 0.04, x, 1.72, row + 0.43,
            0xcac4b8, 0, 0.1); // tray table on the shell back
          pushBox(parts, 0.1, 0.42, 0.34, x, 1.2, row + 0.05, 0x6b6f74);
        });
        [-0.79, 0.79].forEach(x =>
          pushBox(parts, 0.07, 0.06, 0.44, x, 1.66, row + 0.02, TRIM));
      }
      const g = new THREE.Group();
      // Full-bright vertex colours: cabin lighting is baked, so a
      // tunnel cannot black out the carriage (v57 screenshot fix).
      const body = mergedMesh(parts, new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.DoubleSide }));
      const strip = mergedMesh(lights, new THREE.MeshBasicMaterial({
        vertexColors: true }));
      const glazing = mergedMesh(glass, flatMat({ vertexColors: true,
        transparent: true, opacity: 0.16, depthWrite: false,
        side: THREE.DoubleSide, emissive: 0x39505c,
        emissiveIntensity: 0.35 }));
      glazing.renderOrder = 4;
      body.frustumCulled = strip.frustumCulled = false;
      glazing.frustumCulled = false;
      g.add(body); g.add(strip); g.add(glazing); g.visible = false;
      group.add(g);
      return g;
    })();
    cm.interior && (cm.interior.renderOrder = 1);
    cm.exterior.renderOrder = 1;
    [cm.doorPos, cm.doorNeg, cm.doorPosL, cm.doorNegL,
     cm.doorPosExt, cm.doorNegExt, cm.doorPosExtL, cm.doorNegExtL]
      .forEach(m => { m.renderOrder = 2; });
    return cm;
  };
  const carMeshes = [makeCarMeshes(train, true), makeCarMeshes(train, true)];
  // HSR 8-car formation (head + 6 intermediate + tail). Head/tail
  // keep the CR450BF model; intermediates are original low-poly
  // cars sharing one merged geometry (FPS: ~600 tris each vs the
  // model's ~25k exterior per car). Pitch matches the model car.
  const hsrFormation = new THREE.Group();
  const hsrOppFormation = new THREE.Group();
  {
    const parts = [];
    pushBox(parts, 2.86, 2.5, 27.6, 0, 2.15, 0, 0xf2f4f6);       // body
    pushBox(parts, 2.5, 0.55, 27.6, 0, 3.62, 0, 0xd7dde2);       // roof
    [1.44, -1.44].forEach(x => {
      pushBox(parts, 0.06, 0.85, 24.5, x, 2.78, 0, 0x14202c);    // window band
      pushBox(parts, 0.06, 0.22, 27.6, x, 1.62, 0, 0xc8102e);    // red stripe
      [-11.5, 11.5].forEach(z =>
        pushBox(parts, 0.08, 2.05, 1.25, x, 2.0, z, 0xdfe6ec));  // plug doors
    });
    pushBox(parts, 2.3, 0.7, 27.6, 0, 0.62, 0, 0x2b333a);        // skirt
    [-9.5, 9.5].forEach(z => {
      pushBox(parts, 2.0, 0.55, 3.4, 0, 0.38, z, 0x232a3d);      // bogies
    });
    const geoMesh = mergedMesh(parts, vcBrightMat);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(geoMesh.geometry, vcBrightMat);
      m.frustumCulled = false;
      m.position.z = 14.525 + i * 29.05;
      hsrFormation.add(m);
      const o = new THREE.Mesh(geoMesh.geometry, vcBrightMat);
      o.frustumCulled = false;
      o.position.z = 14.525 + i * 29.05;
      hsrOppFormation.add(o);
    }
    // Pantographs on intermediate cars 2 and 5.
    [1, 4].forEach(i => {
      const pp = [];
      pushBox(pp, 1.7, 0.09, 0.5, 0, 4.55, 0, 0x39434b);
      [-0.7, 0.7].forEach(x =>
        pushBox(pp, 0.08, 0.75, 0.08, x, 4.2, 0, 0x39434b, 0, x > 0 ? 0.5 : -0.5));
      const pm = mergedMesh(pp, vcBrightMat);
      pm.position.z = 14.525 + i * 29.05;
      hsrFormation.add(pm);
    });
    hsrFormation.visible = false; hsrOppFormation.visible = false;
    train.add(hsrFormation); oppTrain.add(hsrOppFormation);
  }
  // Smooth rebuilt nose shell over the decimated CR450BF nose
  // (blue wrap was jagged/smeared): lofted elliptical rings
  // shrinking to the tip, vertex-coloured white body, dark blue
  // windshield band and red stripe with clean boundaries.
  const hsrNose = (() => {
    const rings = [];
    const N = 14, M = 24;
    for (let i = 0; i <= N; i++) {
      const t = i / N;                       // 0 at body, 1 at tip
      const z = -5.5 - t * 8.6;
      const shrink = Math.pow(1 - t, 0.62);
      const rx = 1.46 * (0.25 + 0.75 * shrink);
      const ry = 1.62 * (0.3 + 0.7 * shrink);
      const cy = 2.28 - t * 0.55;
      rings.push({ z, rx, ry, cy, t });
    }
    const pos = [], col = [], idx = [];
    const white = [0.95, 0.96, 0.97], blue = [0.05, 0.13, 0.32],
      glass = [0.08, 0.2, 0.38], red = [0.78, 0.06, 0.18];
    rings.forEach(r => {
      for (let j = 0; j <= M; j++) {
        const a = j / M * Math.PI * 2;
        const x = Math.cos(a) * r.rx, y = r.cy + Math.sin(a) * r.ry;
        pos.push(x, Math.max(0.55, y), r.z);
        let c = white;
        if (Math.sin(a) > 0.25 && r.t > 0.18 && r.t < 0.82) c = glass;
        else if (Math.sin(a) > 0.55) c = blue;
        else if (Math.abs(Math.sin(a) + 0.25) < 0.16) c = red;
        col.push(c[0], c[1], c[2]);
      }
    });
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
      const a = i * (M + 1) + j, b = a + M + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.DoubleSide }));
    m.frustumCulled = false; m.visible = false;
    return m;
  })();

  carMeshes[0].group.add(hsrNose);
  const oppCarMeshes = [makeCarMeshes(oppTrain, false),
    makeCarMeshes(oppTrain, false)];
  // Door animation state: 0 closed, 1 fully open.
  let doorAmount = 1, doorTarget = 1;
  // Departure hold (scene-level guard, independent of logic phase):
  // when doors finish closing, record the moment + chainage; the
  // train cannot move until 2.0 s after fully closed, and chainage
  // is frozen for the whole hold so it cannot jump/snap forward.
  let doorClosedAtMs = 0, departHoldUntilMs = 0; // wall clock
  let prevJourneyMode = ''; let resumeRamp = 1;
  let heldChainageM = null, prevDoorAmount = 1;
  let trainBaseY = 0, trainBobY = 0;
  // Authored MTR-mod door panels already sit in the CLOSED position:
  // doorPos panel occupies the +z half of each doorway, doorNeg the
  // -z half, meeting at the centre (verified from geometry bounds:
  // R car0 doorway z -11.078..-9.006, panels -10.043..-9.006 and
  // -11.078..-10.043). Closed offset must be 0; the previous 0.449
  // offset pulled the pair apart and left a 0.9-unit gap in every
  // doorway while running (the reported missing door).
  let doorClosedOffset = 0;
  let doorSlide = 1.05;
  // Animated HALF-HEIGHT platform gates (Homan: MTR mod half-height
  // type, applied generally at every station incl. underground,
  // replacing the old full-height PSD). Height 1.4 units above the
  // platform surface (0.63 -> top 2.03, ~1.3-1.5 m class), glazed
  // panels with MTR mod station-atlas textures (apgGlass /
  // psdDoorBottom cells), posts, top/bottom rails, warning stripe.
  // Sliding pairs sync with the train doors (doorEase below).
  // Own platform group sits at the platform edge (lateral 3.42 m =
  // x 1.71); opposite group is placed on the alignment each frame.
  const GATE_TOP_Y = 2.03, GATE_BOT_Y = 0.63;
  function makeHalfGateLeaf(sign) {
    const parts = [];
    const texParts = newTexParts();
    for (let z = -24; z <= 24; z += 6) {
      const cz = z + sign * 0.55;
      // Glazed leaf (atlas texture) + frame rails + stripe.
      texQuad(texParts, [
        [0, GATE_BOT_Y + 0.16, cz - 0.54], [0, GATE_BOT_Y + 0.16, cz + 0.54],
        [0, GATE_TOP_Y - 0.08, cz + 0.54], [0, GATE_TOP_Y - 0.08, cz - 0.54]],
        sign > 0 ? STATION_CELLS.psdDoorBottomL : STATION_CELLS.psdDoorBottomR);
      pushBox(parts, 0.07, 0.09, 1.12, 0, GATE_TOP_Y - 0.04, cz, 0x39434b);
      pushBox(parts, 0.07, 0.16, 1.12, 0, GATE_BOT_Y + 0.08, cz, 0x59636b);
      pushBox(parts, 0.08, 1.4, 0.09, 0, (GATE_TOP_Y + GATE_BOT_Y) / 2,
        cz + sign * 0.52, 0x39434b); // meeting stile / post edge
    }
    const group = new THREE.Group();
    const frame = mergedMesh(parts, vcMat);
    frame.frustumCulled = false;
    group.add(frame, texMesh(texParts));
    return group;
  }
  const psdGroup = new THREE.Group();
  const psdPos = makeHalfGateLeaf(1);
  const psdNeg = makeHalfGateLeaf(-1);
  psdGroup.add(psdPos, psdNeg);
  psdGroup.position.x = 1.71; // lateral 3.42 m at WORLD_SCALE 0.5
  psdGroup.visible = false;
  scene.add(psdGroup);
  const psdOppGroup = new THREE.Group();
  const psdOppPos = makeHalfGateLeaf(1);
  const psdOppNeg = makeHalfGateLeaf(-1);
  psdOppGroup.add(psdOppPos, psdOppNeg);
  psdOppGroup.visible = false;
  scene.add(psdOppGroup);
  let currentStationIndex = 0, currentStationChainageM = 0;
  let currentPlatformUnder = false, currentPlatformDist = 999;
  // Simple original pantographs for overhead-line stock (R / A-stock);
  // urban M-stock uses third rail, so none there.
  const pantoMesh = (() => {
    const parts = [];
    [-14.8, 14.8].forEach(zc => {
      [-0.8, 0.8].forEach(dx =>
        pushBox(parts, 0.09, 2.3, 0.09, dx, 4.75, zc, 0x39434b, 0, dx > 0 ? 0.6 : -0.6));
      pushBox(parts, 1.9, 0.09, 0.5, 0, 5.85, zc, 0x39434b);
    });
    const mesh = mergedMesh(parts, vcMat);
    mesh.visible = false;
    train.add(mesh);
    return mesh;
  })();
  const oppPantoMesh = new THREE.Mesh(pantoMesh.geometry, vcMat);
  oppPantoMesh.visible = false;
  oppTrain.add(oppPantoMesh);

  function decodeBase64(b64, Type) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Type(bytes.buffer);
  }
  // Split merged two-car geometry into per-car geometry with origin
  // at the car centre, by triangle centroid z sign.
  function splitGeoByCar(geo, centreZ) {
    const pos = geo.getAttribute('position');
    const uv = geo.getAttribute('uv');
    const nor = geo.getAttribute('normal');
    const col = geo.getAttribute('color');
    const index = geo.getIndex().array;
    return [0, 1].map(car => {
      const sign = car === 0 ? -1 : 1;
      const p = [], u = [], n = [], c = [], idx = [];
      const remap = new Map();
      const pushVert = vi => {
        if (remap.has(vi)) return remap.get(vi);
        const ni = p.length / 3;
        p.push(pos.getX(vi), pos.getY(vi), pos.getZ(vi) - sign * centreZ);
        u.push(uv.getX(vi), uv.getY(vi));
        n.push(nor.getX(vi), nor.getY(vi), nor.getZ(vi));
        if (col) c.push(col.getX(vi), col.getY(vi), col.getZ(vi));
        remap.set(vi, ni);
        return ni;
      };
      for (let i = 0; i < index.length; i += 3) {
        const cz = (pos.getZ(index[i]) + pos.getZ(index[i + 1]) +
          pos.getZ(index[i + 2])) / 3;
        if ((cz < 0) !== (car === 0)) continue;
        idx.push(pushVert(index[i]), pushVert(index[i + 1]),
          pushVert(index[i + 2]));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(
        new Float32Array(p), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(u), 2));
      g.setAttribute('normal', new THREE.BufferAttribute(
        new Float32Array(n), 3));
      if (col) g.setAttribute('color', new THREE.BufferAttribute(
        new Float32Array(c), 3));
      g.setIndex(idx);
      return g;
    });
  }
  // Split door geometry into right (+x, platform side) and left
  // (-x) halves so only platform-side doors animate open.
  function splitGeoBySide(geo) {
    const pos = geo.getAttribute('position');
    const uv = geo.getAttribute('uv');
    const nor = geo.getAttribute('normal');
    const col = geo.getAttribute('color');
    const index = geo.getIndex().array;
    return [1, -1].map(sign => {
      const p = [], u = [], n = [], c = [], idx = [];
      const remap = new Map();
      const pushVert = vi => {
        if (remap.has(vi)) return remap.get(vi);
        const ni = p.length / 3;
        p.push(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
        u.push(uv ? uv.getX(vi) : 0, uv ? uv.getY(vi) : 0);
        n.push(nor ? nor.getX(vi) : 0, nor ? nor.getY(vi) : 1,
          nor ? nor.getZ(vi) : 0);
        if (col) c.push(col.getX(vi), col.getY(vi), col.getZ(vi));
        remap.set(vi, ni);
        return ni;
      };
      for (let i = 0; i < index.length; i += 3) {
        const cx = (pos.getX(index[i]) + pos.getX(index[i + 1]) +
          pos.getX(index[i + 2])) / 3;
        if ((cx >= 0) !== (sign > 0)) continue;
        idx.push(pushVert(index[i]), pushVert(index[i + 1]),
          pushVert(index[i + 2]));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(
        new Float32Array(p), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(
        new Float32Array(u), 2));
      g.setAttribute('normal', new THREE.BufferAttribute(
        new Float32Array(n), 3));
      if (col) g.setAttribute('color', new THREE.BufferAttribute(
        new Float32Array(c), 3));
      g.setIndex(idx);
      return g;
    });
  }
  // The interior side walls are textured panels with windows
  // painted dark (the translucent batch is only the glass layer),
  // so the painted window band must be cut out or the carriage is
  // a solid box. The cutout uses LOCAL geometry coordinates: the
  // previous world-space version slid along the car as it yawed
  // on curves, opening/closing windows frame to frame (flicker).
  function addWindowCutout(mat) {
    mat.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>',
          '#include <common>\nvarying vec3 vCutLocal;\nvarying vec3 vCutNormal;')
        .replace('#include <begin_vertex>',
          '#include <begin_vertex>\nvCutLocal = position;\nvCutNormal = normal;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>',
          '#include <common>\nvarying vec3 vCutLocal;\nvarying vec3 vCutNormal;')
        .replace('#include <map_fragment>',
          '#include <map_fragment>\n' +
          'float cutLum = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));\n' +
          'if (abs(vCutLocal.x) > 1.15 && vCutLocal.y > 1.78 && ' +
          'vCutLocal.y < 2.62 && abs(vCutNormal.x) > 0.65 && ' +
          'cutLum < 0.10) discard;');
    };
    mat.customProgramCacheKey = () => 'window-cutout-local';
    return mat;
  }
  // Render batches follow the MTR mod itself: exterior / interior /
  // interior_translucent (glass) are separate batches, doors are
  // separate parts, immovable parts merged. Glass is the only
  // translucent batch; everything else is opaque with backface
  // culling, so from inside the carriage the exterior shell is
  // culled away instead of z-fighting the interior shell.
  // HSR train: CR450BF-0501 model by SanbrinaYao Work /
  // GPTAstra_Addon, CC BY-NC-SA 4.0 (non-commercial, attribution
  // in footer/THIRD_PARTY_NOTICES), decimated by
  // tools/build-cr450.py into data/train-hsr.json (not in the
  // MIT repo). Loaded through the generic model path below.
  // Original cab-front details (windscreen panel, destination box,
  // headlights, colour stripe) overlaid on the model nose, which
  // otherwise reads narrow and near-black from the front. Per type
  // stripe colour; no operator logo.
  function buildFrontDetails(car, noseZ, stripe) {
    const dir = car === 0 ? -1 : 1;
    const parts = [];
    const z = dir * noseZ;
    // windscreen: wide dark glass, slightly raked
    pushBox(parts, 2.35, 1.05, 0.08, 0, 2.62, z, 0x101c26, 0, dir * 0.1);
    pushBox(parts, 2.45, 0.1, 0.09, 0, 3.2, z, 0xd8dde1);
    // destination box above windscreen
    pushBox(parts, 1.15, 0.3, 0.09, 0, 3.42, z, 0x14181c);
    // colour stripe under windscreen
    pushBox(parts, 2.6, 0.34, 0.08, 0, 1.86, z + dir * 0.05, stripe);
    // headlights + tail lights
    [0.92, -0.92].forEach(x => {
      pushBox(parts, 0.42, 0.3, 0.1, x, 1.28, z + dir * 0.08, 0xfff3c4);
      pushBox(parts, 0.42, 0.16, 0.1, x, 0.98, z + dir * 0.08, 0xc8102e);
    });
    // lower skirt panel
    pushBox(parts, 2.5, 0.5, 0.08, 0, 0.62, z + dir * 0.04, 0x9aa4ab);
    return buildMerged(parts);
  }
  const FRONT_STRIPE = { r: 0xc8102e, m: 0xc8102e, a: 0xf7943e,
    hsr: 0xc8102e };
  async function loadTrainModel(trainId) {
    if (trainId === 'hyperloop' || String(trainId).startsWith('hyp')) {
      trainModelKey = 'hyperloop';
      trainModelInfo = { loaded: false, key: 'hyperloop',
        label: 'Hyperloop original tube train', triangles: 0,
        interior: true, doors: true };
      shellState = '';
      applyViewMode();
      return;
    }
    const key = ['r', 'a', 'm', 'hsr'].includes(trainId) ? trainId
      : String(trainId).startsWith('hsr') ? 'hsr'
      : (TRAIN_MODEL_BY_ROUTE[String(trainId).slice(0, 3)] || 'm');
    trainModelKey = key;
    doorClosedOffset = 0;
    doorSlide = key === 'a' ? 1.12 : key === 'hsr' ? 1.05 : 1.05;
    // Interior door face target |x| ~1.30, at least 65mm clear
    // of the interior wall plane on every model (see above).
    const intShift = key === 'm' ? 0.13 : key === 'a' ? 0.15 : key === 'hsr' ? 0.02 : 0.07;
    carMeshes.concat(oppCarMeshes).forEach(cm => {
      cm.doorPos.position.x = cm.doorNeg.position.x = -intShift;
      cm.doorPosL.position.x = cm.doorNegL.position.x = intShift;
    });
    try {
      if (!trainModelCache[key]) {
        const [data, tex] = await Promise.all([
          fetch('data/train-' + key + '.json').then(r => {
            if (!r.ok) throw new Error('train model HTTP ' + r.status);
            return r.json();
          }),
          new THREE.TextureLoader().loadAsync('data/train-' + key + '.webp')
        ]);
        tex.colorSpace = THREE.SRGBColorSpace;
        const decodeGeo = g => {
          const posQ = decodeBase64(g.position, Int16Array);
          const pos = new Float32Array(posQ.length);
          for (let i = 0; i < posQ.length; i++) pos[i] = posQ[i] / 1000;
          const uvQ = decodeBase64(g.uv, Uint16Array);
          const uv = new Float32Array(uvQ.length);
          for (let i = 0; i < uvQ.length; i++) uv[i] = uvQ[i] / 65535;
          const norQ = decodeBase64(g.normal, Int8Array);
          const nor = new Float32Array(norQ.length);
          for (let i = 0; i < norQ.length; i++) nor[i] = norQ[i] / 127;
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
          geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
          if (g.color) {
            const colQ = decodeBase64(g.color, Uint8Array);
            const col = new Float32Array(colQ.length);
            for (let i = 0; i < colQ.length; i++) col[i] = colQ[i] / 255;
            geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
          }
          geo.setIndex(new THREE.BufferAttribute(
            decodeBase64(g.index, g.indexType === 'uint32' ? Uint32Array : Uint16Array), 1));
          return geo;
        };
        const geos = {};
        const src = data.geometries || { exterior: data.geometry };
        Object.keys(src).forEach(name => { geos[name] = decodeGeo(src[name]); });
        // Windows are painted into the wall texture (no real
        // openings in the source model); the glass cutout shader
        // below discards those dark window pixels at render time.
        const centreZ = data.carLength / 2 + 0.275;
        const geosByCar = {};
        Object.keys(geos).forEach(name => {
          geosByCar[name] = splitGeoByCar(geos[name], centreZ);
        });
        trainModelCache[key] = { geo: geos.exterior, geos, geosByCar,
          centreZ, tex, data };
      }
      if (trainModelKey !== key) return;
      const { geos, geosByCar, centreZ, tex, data } = trainModelCache[key];
      carCentreZ = centreZ;
      // Pixel-art atlas at full source resolution: nearest
      // magnification keeps texels crisp like Minecraft, mipmaps +
      // max anisotropy stop shimmer at oblique angles.
      tex.anisotropy = Math.min(16,
        renderer.capabilities.getMaxAnisotropy());
      tex.magFilter = THREE.LinearFilter; // Nearest texels shimmer/flicker while moving on phone GPUs
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      // Modest emissive only: the previous 0.85-1.05 grey emissive
      // washed the texture detail out to flat grey.
      // polygonOffset: doors win depth ties against the shell,
      // interior doors win against exterior doors. Combined with
      // the x-scale separation this kills coplanar z-fighting
      // (black flicker) even on low-precision depth buffers.
      const extMat = flatMat({ map: tex, alphaTest: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.34, specular: 0x9db4c6, shininess: 70,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      const doorIntMat = flatMat({ map: tex, alphaTest: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.62, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      // emissiveMap: door texture self-lit so exterior panels can
      // never render black whatever the normal/lighting does.
      const doorExtMat = flatMat({ map: tex, alphaTest: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.34, specular: 0x9db4c6, shininess: 70, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      // Interior batch is always full-bright in the mod (carriage
      // lights); emissive approximates that.
      const intMatBase = flatMat({ map: tex, alphaTest: 0.5,
        emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.5,
        polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 });
      // CR450BF interior has real window openings; the painted-
      // window cutout used for MTR stock would eat dark seats.
      const intMat = key === 'hsr' ? intMatBase : addWindowCutout(intMatBase);
      if (key === 'hsr') {
        // CR450BF v53: UVs point into the paint/lettering/fin
        // atlas and decimation never merges across a colour or UV
        // boundary, so livery stripes, window band and signs stay
        // crisp instead of smearing into a white model. Atlas is
        // opaque, so no alpha cutout.
        [extMat, doorIntMat, doorExtMat, intMat].forEach(m => {
          m.alphaTest = 0;
          m.emissiveIntensity = 0.3; m.needsUpdate = true;
        });
        extMat.side = THREE.DoubleSide;
        intMat.side = THREE.DoubleSide;
        intMat.flatShading = true;
        intMat.emissiveIntensity = 0.34;
      }
      // Model glass batch with its own texture alpha, as in the mod.
      const glassMat = new THREE.MeshBasicMaterial({ map: tex,
        transparent: true, depthWrite: false, side: THREE.DoubleSide });
      carMeshes.forEach((cm, car) => {
        cm.exterior.geometry = geosByCar.exterior[car];
        cm.exterior.material = extMat;
        if (geosByCar.interior) {
          cm.interior.geometry = geosByCar.interior[car];
          cm.interior.material = intMat;
        }
        if (geosByCar.glass) {
          cm.glass.geometry = geosByCar.glass[car];
          cm.glass.material = glassMat;
          cm.glass.renderOrder = 5;
        }
        if (geosByCar.doorPosInterior && geosByCar.doorPosExterior) {
          [cm.doorPos.geometry, cm.doorPosL.geometry] =
            splitGeoBySide(geosByCar.doorPosInterior[car]);
          [cm.doorNeg.geometry, cm.doorNegL.geometry] =
            splitGeoBySide(geosByCar.doorNegInterior[car]);
          cm.doorPos.material = cm.doorPosL.material = doorIntMat;
          cm.doorNeg.material = cm.doorNegL.material = doorIntMat;
          [cm.doorPosExt.geometry, cm.doorPosExtL.geometry] =
            splitGeoBySide(geosByCar.doorPosExterior[car]);
          [cm.doorNegExt.geometry, cm.doorNegExtL.geometry] =
            splitGeoBySide(geosByCar.doorNegExterior[car]);
          cm.doorPosExt.material = cm.doorPosExtL.material = doorExtMat;
          cm.doorNegExt.material = cm.doorNegExtL.material = doorExtMat;
          cm.hasDoorSplit = true;
        }
        if (geosByCar.doorPosGlass && geosByCar.doorNegGlass) {
          [cm.doorPosGlass.geometry, cm.doorPosGlassL.geometry] =
            splitGeoBySide(geosByCar.doorPosGlass[car]);
          [cm.doorNegGlass.geometry, cm.doorNegGlassL.geometry] =
            splitGeoBySide(geosByCar.doorNegGlass[car]);
          [cm.doorPosGlass, cm.doorNegGlass, cm.doorPosGlassL,
           cm.doorNegGlassL].forEach(m => {
            m.material = glassMat; m.renderOrder = 5; });
        }
        cm.front.geometry = buildFrontDetails(car,
          data.carLength / 2 - 0.62, FRONT_STRIPE[key] || 0xc8102e);
        cm.front.material = vcBrightMat;
        [cm.exterior, cm.front, cm.doorPosExt, cm.doorNegExt,
         cm.doorPosExtL, cm.doorNegExtL].forEach(m => {
          if (m) m.castShadow = true;
        });
      });
      oppCarMeshes.forEach((cm, car) => {
        cm.exterior.geometry = geosByCar.exterior[car];
        cm.exterior.material = extMat;
        cm.exterior.visible = true;
        if (geosByCar.glass) {
          cm.glass.geometry = geosByCar.glass[car];
          cm.glass.material = glassMat;
          cm.glass.renderOrder = 5;
          cm.glass.visible = diag.glass;
        }
        if (geosByCar.doorPosExterior) {
          // Opposite train is only seen from outside.
          [cm.doorPosExt.geometry, cm.doorPosExtL.geometry] =
            splitGeoBySide(geosByCar.doorPosExterior[car]);
          [cm.doorNegExt.geometry, cm.doorNegExtL.geometry] =
            splitGeoBySide(geosByCar.doorNegExterior[car]);
          cm.doorPosExt.material = cm.doorPosExtL.material = doorExtMat;
          cm.doorNegExt.material = cm.doorNegExtL.material = doorExtMat;
          cm.doorPosExt.visible = cm.doorNegExt.visible = true;
          cm.doorPosExtL.visible = cm.doorNegExtL.visible = true;
          cm.doorPos.visible = cm.doorNeg.visible = false;
          cm.doorPosL.visible = cm.doorNegL.visible = false;
          cm.hasDoorSplit = true;
        }
        if (geosByCar.doorPosGlass && geosByCar.doorNegGlass) {
          [cm.doorPosGlass.geometry, cm.doorPosGlassL.geometry] =
            splitGeoBySide(geosByCar.doorPosGlass[car]);
          [cm.doorNegGlass.geometry, cm.doorNegGlassL.geometry] =
            splitGeoBySide(geosByCar.doorNegGlass[car]);
          [cm.doorPosGlass, cm.doorNegGlass, cm.doorPosGlassL,
           cm.doorNegGlassL].forEach(m => {
            m.material = glassMat; m.renderOrder = 5; });
        }
        cm.front.geometry = buildFrontDetails(car,
          data.carLength / 2 - 0.62, FRONT_STRIPE[key] || 0xc8102e);
        cm.front.material = vcBrightMat;
        cm.front.visible = false;
        cm.exterior.castShadow = true;
        cm.glass.visible = false;
        if (cm.refine) cm.refine.visible = false;
        if (cm.floor) cm.floor.visible = false;
      });
      oppFallback.visible = false;
      trainModelInfo = { loaded: true, key, label: data.label,
        triangles: data.triangleCount, trainLength: data.trainLength,
        interior: !!geos.interior, glass: !!geos.glass, cars: key === 'hsr' ? 8 : 2,
        doors: !!(geos.doorPosInterior && geos.doorPosExterior),
        bucketTriangles: data.bucketTriangles || null };
      applyViewMode();
      const hasPanto = key !== 'm' && key !== 'hsr'; // CR450BF pantograph is in the model
      oppPantoMesh.visible = hasPanto;
      // Bogie wheels under the two long cars.
      wheelData.length = 0;
      const off = data.carLength / 2 + 0.275;
      [-off, off].forEach(zc => {
        [-data.carLength * 0.32, data.carLength * 0.32].forEach(dz => {
          [-1.05, 1.05].forEach(dzz => [-0.75, 0.75].forEach(dx =>
            wheelData.push([dx, 0.42, zc + dz + dzz])));
        });
      });
      layoutWheels();
    } catch (err) {
      console.warn('Train model unavailable, keeping procedural train', err);
      trainModelInfo = { loaded: false, key, label: '', triangles: 0 };
    }
  }


  // ----- real alignment world from OpenStreetMap -----
  // The route follows its actual OSM alignment (route relation track
  // ways): curves where it curves, tunnel where underground, viaduct
  // where elevated. The train stays at the origin; the world group is
  // rotated/translated each frame so the spline point at the current
  // chainage sits under the train with heading aligned to -Z.
  // Buildings/roads/water sit in real relative coordinates around the
  // alignment. Data (c) OpenStreetMap contributors, ODbL, bundled by
  // tools/build-alignment.mjs. Metro-planner discipline kept: each
  // 300 m chunk is ONE merged vertex-coloured mesh, only chunks within
  // a few hundred metres of the train are drawn.
  const L = window.NextFocusLogic;
  const WORLD_SCALE = 0.5; // scene units per metre, horizontal
  const OPP_LATERAL_M = -9.2; // opposite track centre (matches oppTrain x)
  const osmGroup = new THREE.Group();
  osmGroup.visible = false;
  scene.add(osmGroup);
  const routeDataCache = {};
  let osmActive = false;
  let alignmentActive = false;
  let osmRouteId = '';
  let alignment = null; // L.alignmentIndex result
  let osmChunks = []; // { mesh, centreM, halfM, instances }
  // Gov3d LOD: fine tier within GOV_LOD_SWITCH_M of the train,
  // coarse tier beyond, alpha-hash cross-fade across a band
  // centred on the switch so there is no hard pop. Coarse chunks
  // stream to GOV_COARSE_RANGE_M as skyline.
  const GOV_LOD_SWITCH_M = 1000;
  const GOV_LOD_FADE_M = 100; // fade band half-width around switch
  const GOV_COARSE_RANGE_M = 1800;
  let govLodActive = false;
  let platformMeshes = []; // curved station platforms along the spline
  let osmRouteLengthM = 1;
  let chainageM = 0;
  let targetChainageM = 0;
  let snapChainage = true;
  let currentSample = null;

  const toWorld = (eastM, northM) => [eastM * WORLD_SCALE, -northM * WORLD_SCALE];
  // Sample in scene-unit coordinates with heading in scene axes.
  function sampleWorld(s) {
    const sm = alignment.sample(s);
    const [x, z] = toWorld(sm.x, sm.y);
    return {
      x, z, chainageM: sm.chainageM, type: sm.type, elevY: sm.elevY,
      hx: sm.headingX, hz: -sm.headingY
    };
  }
  // Sample with linear extrapolation beyond the termini, so terminal
  // platforms can extend past the end of the alignment data.
  function sampleWorldExt(s) {
    if (s >= 0 && s <= alignment.lengthM) return sampleWorld(s);
    const base = sampleWorld(s < 0 ? 0 : alignment.lengthM);
    const d = (s - base.chainageM) * WORLD_SCALE;
    return { ...base, chainageM: s,
      x: base.x + base.hx * d, z: base.z + base.hz * d };
  }
  // Point offset laterally (metres, + = right of travel) from a sample.
  function lateralPoint(sm, lateralM, y) {
    const rx = -sm.hz, rz = sm.hx; // right vector in scene axes
    return [sm.x + rx * lateralM * WORLD_SCALE, y,
      sm.z + rz * lateralM * WORLD_SCALE];
  }
  function ribbon(parts, a, b, latA, latB, y, color) {
    pushQuad(parts, [
      lateralPoint(a, latA, y), lateralPoint(a, latB, y),
      lateralPoint(b, latB, y), lateralPoint(b, latA, y)], color);
  }
  function wallQuad(parts, a, b, latA, latB, yBot, yTop, color, normalSign) {
    const rx = -a.hz, rz = a.hx;
    pushQuadN(parts, [
      lateralPoint(a, latA, yBot), lateralPoint(b, latB, yBot),
      lateralPoint(b, latB, yTop), lateralPoint(a, latA, yTop)],
      color, [rx * normalSign, 0, rz * normalSign]);
  }
  function nearestStationDistM(s) {
    let best = Infinity;
    alignment.stationChainageM.forEach(c => {
      best = Math.min(best, Math.abs(c - s));
    });
    return best;
  }

  function decodeB64(b64, Type) {
    const bin = atob(b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Type(bytes.buffer);
  }
  function govChunkMesh(chunk, tierName) {
    try {
      const tier = chunk.lod ? chunk.lod[tierName] : chunk;
      if (!tier) return null;
      const posQ = decodeB64(tier.positionsB64, Int16Array);
      const norQ = decodeB64(tier.normalsB64, Int8Array);
      const colQ = decodeB64(tier.colorsB64, Uint8Array);
      const idx = decodeB64(tier.indicesB64,
        tier.indexType === 'uint16' ? Uint16Array : Uint32Array);
      const n = tier.vertexCount;
      if (posQ.length !== n * 3 || norQ.length !== n * 3 || colQ.length !== n * 3) return null;
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
      const origin = chunk.origin || [0, 0, 0];
      for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { const j = i * 3 + a; pos[j] = origin[a] + posQ[j] / (chunk.posScale || 100); nor[j] = norQ[j] / 127; col[j] = colQ[j] / 255; }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      // Per-chunk material clone so the LOD cross-fade can drive
      // opacity per chunk. alphaHash gives a screen-door fade with
      // depth writing intact: no transparent sorting artefacts and
      // no see-through buildings mid-switch.
      const mat = new THREE.MeshPhongMaterial({
        vertexColors: true, side: THREE.DoubleSide,
        specular: 0x33465a, shininess: 22 });
      mat.alphaHash = true;
      // Procedural facade (not photographic texture): the official
      // textured sheets are ~2 GB each, too large for the PWA, so
      // the non-textured geometry gets a shader window grid in
      // scene coordinates (0.5 units/m: 3 m floors, 2.6 m window
      // pitch, 1.5 m wide windows), floor lines and wall-base AO.
      // Per-building wall/roof tint arrives as vertex colours from
      // tools/build-gov3d.py. Windows fade with distance so the
      // coarse skyline does not shimmer.
      mat.onBeforeCompile = shader => {
        shader.uniforms.govFacade = { value: govFacadeTex };
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>',
            '#include <common>\nvarying vec3 vGovPos;' +
            '\nvarying vec3 vGovNor;\nvarying float vGovDist;')
          .replace('#include <begin_vertex>',
            '#include <begin_vertex>\nvGovPos = position;' +
            '\nvGovNor = normal;')
          .replace('#include <project_vertex>',
            '#include <project_vertex>\nvGovDist = -mvPosition.z;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>',
            '#include <common>\nvarying vec3 vGovPos;' +
            '\nvarying vec3 vGovNor;\nvarying float vGovDist;' +
            '\nfloat govHash(vec2 c) { return fract(sin(dot(c,' +
            ' vec2(127.1, 311.7))) * 43758.5453); }' +
            '\nuniform sampler2D govFacade;')
          .replace('#include <color_fragment>', `#include <color_fragment>
          {
            vec3 gn = normalize(vGovNor);
            float wall = 1.0 - smoothstep(0.35, 0.6, abs(gn.y));
            if (wall > 0.001) {
              float u = abs(gn.x) > abs(gn.z) ? vGovPos.z : vGovPos.x;
              float fy = fract(vGovPos.y / 1.5);
              float fu = fract(u / 1.3);
              vec2 cell = vec2(floor(u / 1.3), floor(vGovPos.y / 1.5));
              vec2 variant = vec2(floor(govHash(cell) * 4.0),
                floor(govHash(cell + 19.19) * 4.0));
              vec4 atlas = texture2D(govFacade,
                (variant + vec2(fu, fy)) / 4.0);
              float winFade = 1.0 -
                smoothstep(110.0, 210.0, vGovDist) * 0.75;
              float floorLine = smoothstep(0.0, 0.05, fy) *
                smoothstep(0.15, 0.05, fy);
              diffuseColor.rgb *= 1.0 - wall * floorLine * 0.16;
              diffuseColor.rgb = mix(diffuseColor.rgb, atlas.rgb,
                wall * atlas.a * winFade);
              float ao = smoothstep(1.4, -0.8, vGovPos.y);
              diffuseColor.rgb *= 1.0 - wall * ao * 0.28;
            }
          }`);
      };
      mat.customProgramCacheKey = () => 'gov-facade-v65';
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.userData.govTier = tierName;
      mesh.userData.govTriangles = tier.triangleCount || 0;
      return mesh;
    } catch (err) { console.warn('gov3d chunk decode failed', err); return null; }
  }
  function buildWorld(alignData, osmData, govData) {
    alignment = L.alignmentIndex(alignData);
    osmRouteLengthM = alignment.lengthM;
    while (osmGroup.children.length) {
      const child = osmGroup.children.pop();
      if (child.geometry) child.geometry.dispose();
      osmGroup.remove(child);
    }
    osmChunks = [];
    const CHUNK_M = 300;
    const chunkOf = s => Math.floor(s / CHUNK_M);
    const chunkParts = new Map();
    const detailParts = new Map(); // medium/high quality only
    const glowParts = new Map();   // lit windows/signals, night only
    // Road-crossing bridges get their OWN merged layer per chunk so
    // their visibility window can cover fog far + margin on every
    // quality tier (detail layer is near-only / off on low, which
    // made bridge parapets/pillars pop in late).
    const bridgeParts = new Map();
    const pilotParts = new Map(); // OSM fallback inside gov pilot range
    const govRange = govData && Array.isArray(govData.chainageRange) ? govData.chainageRange : null;
    const inGovRange = c => !!govRange && c >= govRange[0] && c <= govRange[1];
    const chunkCounts = new Map();
    const partsFor = (key, map) => {
      const m = map || chunkParts;
      if (!m.has(key)) { m.set(key, []); if (!map) chunkCounts.set(key, 0); }
      return m.get(key);
    };
    const detailFor = key => partsFor(key, detailParts);
    const glowFor = key => partsFor(key, glowParts);
    const bridgeFor = key => partsFor(key, bridgeParts);
    const pilotFor = key => partsFor(key, pilotParts);
    // Deterministic hash for lineside placement (stable per chainage).
    const hash01 = n => {
      let x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    };
    const overhead = /^(eal|tcl|hsr)/.test(osmRouteId);
    const boxAt = (parts, sm, lat, y, w, h, d, color) => {
      const p = lateralPoint(sm, lat, y);
      pushBox(parts, w, h, d, p[0], y, p[2], color,
        Math.atan2(-sm.hx, -sm.hz));
    };
    const typeAt = s => alignment.sample(s).type;

    // --- track infrastructure along the spline, 15 m steps ---
    const STEP = 15;
    let prevType = null;
    for (let s = 0; s < alignment.lengthM; s += STEP) {
      const s2 = Math.min(alignment.lengthM, s + STEP);
      const a = sampleWorld(s), b = sampleWorld(s2);
      const mid = (s + s2) / 2;
      const type = typeAt(mid);
      const parts = partsFor(chunkOf(mid));
      const stationDist = nearestStationDistM(mid);
      const nearStation = stationDist < 85;
      if (prevType && prevType !== type &&
          (type === 'tunnel' || prevType === 'tunnel') &&
          stationDist > 120) {
        // Tunnel portal (entry + exit): dark headwall matching the
        // charcoal bore, arched ring segments over BOTH bores, wing
        // walls, name strip, portal lights, drainage channel.
        const detail = detailFor(chunkOf(mid));
        const glow = glowFor(chunkOf(mid));
        const rotYp = Math.atan2(-a.hx, -a.hz);
        const pc = lateralPoint(a, OPP_LATERAL_M / 2, 0);
        pushBox(parts, 11.5, 2.4, 0.7, pc[0], 6.9, pc[2], 0x3a4046, rotYp);
        pushBox(detail, 11.5, 0.22, 0.85, pc[0], 8.2, pc[2], 0x59636b, rotYp);
        [6.3, OPP_LATERAL_M - 6.3].forEach(lat => {
          const wp = lateralPoint(a, lat, 0);
          pushBox(parts, 1.4, 7.6, 0.8, wp[0], 3.5, wp[2], 0x2e343a, rotYp);
          // Angled wing wall stepping back from the face.
          const wg = lateralPoint(a, lat + (lat > 0 ? 2.2 : -2.2), 0);
          pushBox(detail, 2.6, 5.2, 0.6, wg[0], 2.3, wg[2], 0x3a4046,
            rotYp + (lat > 0 ? 0.5 : -0.5));
        });
        // Arch ring: voussoir blocks following each bore profile.
        [0, OPP_LATERAL_M].forEach(centre => {
          for (let i = 0; i <= 6; i++) {
            const ang = Math.PI * i / 6;
            const lat = centre + Math.cos(ang) * 5.7;
            const y = 3.1 + Math.sin(ang) * 3.1;
            const ap = lateralPoint(a, lat, 0);
            pushBox(detail, 1.15, 0.55, 0.9, ap[0], y, ap[2],
              i % 2 ? 0x454c53 : 0x59636b, rotYp, 0, ang - Math.PI / 2);
          }
          const lp = lateralPoint(a, centre, 0);
          pushBox(glow, 0.3, 0.3, 0.25, lp[0], 5.5, lp[2], 0xffc72c, rotYp);
        });
        pushBox(detail, 4.2, 0.65, 0.2, pc[0], 7.0, pc[2], 0x1d2b38, rotYp);
        pushBox(glow, 3.6, 0.16, 0.22, pc[0], 7.0, pc[2], 0xfff2cc, rotYp);
      }
      prevType = type;
      // Formation: ballast / viaduct deck / tunnel slab.
      if (type === 'elevated') {
        ribbon(parts, a, b, 5.6, OPP_LATERAL_M - 5.6, -0.18, 0x8d979e);
        // parapets
        wallQuad(parts, a, b, 5.6, 5.6, -0.18, 0.85, 0x9aa4ab, -1);
        wallQuad(parts, a, b, OPP_LATERAL_M - 5.6, OPP_LATERAL_M - 5.6,
          -0.18, 0.85, 0x9aa4ab, 1);
        if (Math.round(s / STEP) % 3 === 0 && !nearStation) {
          const pier = lateralPoint(a, OPP_LATERAL_M / 2, 0);
          pushBox(parts, 1.1, 4.6, 1.1, pier[0], -2.45, pier[2], 0x7d878f,
            Math.atan2(-a.hx, -a.hz));
        }
      } else if (type === 'tunnel') {
        ribbon(parts, a, b, 6.0, OPP_LATERAL_M - 6.0, -0.22, 0x4b5560);
      } else {
        ribbon(parts, a, b, 5.4, OPP_LATERAL_M - 5.4, -0.28, 0x494c4e);
      }
      // Rails, both tracks: foot / web / bright head profile so the
      // rail reads at window height and from exterior views.
      [0, OPP_LATERAL_M].forEach(centre => {
        [-2.1, 2.1].forEach(dx => {
          ribbon(parts, a, b, centre + dx - 0.17, centre + dx + 0.17,
            -0.01, 0x454c53);                                   // foot
          ribbon(parts, a, b, centre + dx - 0.05, centre + dx + 0.05,
            0.07, 0x7d878f);                                    // web
          ribbon(parts, a, b, centre + dx - 0.1, centre + dx + 0.1,
            0.15, 0xd7dde2);                                    // head
        });
        if (type === 'tunnel') {
          // Slab track: concrete plinths under each rail + centre
          // drainage channel between the rails.
          [-2.1, 2.1].forEach(dx =>
            ribbon(parts, a, b, centre + dx - 0.62, centre + dx + 0.62,
              -0.09, 0x3a4046));
          ribbon(parts, a, b, centre - 0.45, centre + 0.45, -0.16,
            0x22262b);
        }
      });
      // Pointwork / crossover near stations: diagonal turnout rails
      // linking the inner rails, check rails + long bearers (detail).
      if (stationDist < 130 && Math.round(s / STEP) % 6 === 3 &&
          type !== 'tunnel') {
        const diag = (latA, latB, y, col, wdt) => {
          const pA = lateralPoint(a, latA, y), pB = lateralPoint(b, latB, y);
          const rx = -a.hz * wdt, rz = a.hx * wdt;
          pushQuad(parts, [
            [pA[0] - rx, y, pA[2] - rz], [pA[0] + rx, y, pA[2] + rz],
            [pB[0] + rx, y, pB[2] + rz], [pB[0] - rx, y, pB[2] - rz]], col);
        };
        diag(-2.1, OPP_LATERAL_M + 2.1, 0.13, 0xc9d2d8, 0.09);
        diag(2.1, OPP_LATERAL_M - 2.1, 0.13, 0xc9d2d8, 0.09);
        diag(-2.75, OPP_LATERAL_M + 2.75, 0.1, 0x7d878f, 0.06); // check rail
        const detailP = detailFor(chunkOf(mid));
        for (let k = 0; k < 5; k++) {
          const smP = sampleWorld(s + k * 3);
          const pp = lateralPoint(smP, OPP_LATERAL_M / 2, 0);
          pushBox(detailP, 5.6, 0.07, 0.3, pp[0], -0.04, pp[2], 0x5d5648,
            Math.atan2(-smP.hx, -smP.hz));
        }
        // Point machine + rodding beside the turnout.
        boxAt(detailP, a, 4.3, 0.22, 0.55, 0.45, 1.3, 0x39434b);
        ribbon(detailP, a, b, 4.05, 4.18, 0.06, 0x8d979e);
      }
      // Sleepers every 2.5 m, alternating concrete tones, with
      // dark fastener pads under each rail (detail layer).
      if (type !== 'tunnel') {
        const detail = detailFor(chunkOf(mid));
        for (let k = 0; k < 6; k++) {
          const off = k * 2.5 * WORLD_SCALE;
          [0, OPP_LATERAL_M].forEach(centre => {
            const p1 = lateralPoint(a, centre - 2.9, -0.02);
            const p2 = lateralPoint(a, centre + 2.9, -0.02);
            const cx = a.hx * off, cz = a.hz * off;
            const fwd = [a.hx * 0.28, 0, a.hz * 0.28];
            pushQuad(parts, [
              [p1[0] + cx - fwd[0], -0.02, p1[2] + cz - fwd[2]],
              [p2[0] + cx - fwd[0], -0.02, p2[2] + cz - fwd[2]],
              [p2[0] + cx + fwd[0], -0.02, p2[2] + cz + fwd[2]],
              [p1[0] + cx + fwd[0], -0.02, p1[2] + cz + fwd[2]]],
              k % 2 ? 0x7c8287 : 0x6e7479); // concrete sleepers
            if (k % 2 === 0) {
              // Fastener baseplates + clips either side of rail foot.
              [-2.1, 2.1].forEach(dx => {
                const pp = lateralPoint(a, centre + dx, 0);
                pushBox(detail, 0.42, 0.05, 0.44,
                  pp[0] + cx, 0.0, pp[2] + cz, 0x2b2f33,
                  Math.atan2(-a.hx, -a.hz));
                [-0.3, 0.3].forEach(off => {
                  const cp = lateralPoint(a, centre + dx + off, 0);
                  pushBox(detail, 0.13, 0.09, 0.2,
                    cp[0] + cx, 0.05, cp[2] + cz, 0xc75b21,
                    Math.atan2(-a.hx, -a.hz));
                });
              });
              // Sleeper end faces so ends read from exterior views.
              [-2.92, 2.92].forEach(off => {
                const ep = lateralPoint(a, centre + off, 0);
                pushBox(detail, 0.1, 0.14, 0.5,
                  ep[0] + cx, -0.05, ep[2] + cz, 0x5d646a,
                  Math.atan2(-a.hx, -a.hz));
              });
            }
          });
        }
      }
      // --- Hmmsim-style lineside detail (merged into chunk layers) ---
      {
        const detail = detailFor(chunkOf(mid));
        const glow = glowFor(chunkOf(mid));
        const segIdx = Math.round(s / STEP);
        const h1 = hash01(segIdx * 3 + 1), h2 = hash01(segIdx * 7 + 2);
        if (type !== 'tunnel') {
          // Ballast shoulders + cess paths + cable troughs.
          ribbon(parts, a, b, 3.6, 5.4, -0.2, 0x3f4245);
          ribbon(parts, a, b, OPP_LATERAL_M - 5.4, OPP_LATERAL_M - 3.6,
            -0.2, 0x3f4245);
          // Ballast shoulder slopes down to the cess.
          wallQuad(parts, a, b, 5.4, 6.1, -0.55, -0.2, 0x43464a, 1);
          wallQuad(parts, a, b, OPP_LATERAL_M - 5.4,
            OPP_LATERAL_M - 6.1, -0.55, -0.2, 0x43464a, -1);
          ribbon(detail, a, b, 4.85, 5.45, -0.05, 0x8d979e);
          ribbon(detail, a, b, OPP_LATERAL_M - 5.45,
            OPP_LATERAL_M - 4.85, -0.05, 0x8d979e);
          ribbon(detail, a, b, 5.08, 5.22, -0.02, 0x5b6b75);
          if (!overhead) {
            // Third rail (urban lines): conductor rail side face,
            // yellow cover board, insulator pots, protection board
            // and end ramps where it gaps near stations.
            [0, OPP_LATERAL_M].forEach(centre => {
              ribbon(parts, a, b, centre + 2.95, centre + 3.25, 0.34,
                0xc9a227);                                     // cover board
              wallQuad(parts, a, b, centre + 2.98, centre + 2.98,
                0.12, 0.3, 0x8d979e, -1);                      // conductor
              ribbon(detail, a, b, centre + 3.32, centre + 3.42, 0.2,
                0x6e7479);                                     // guard board
              if (segIdx % 2 === 0) {
                boxAt(detail, a, centre + 3.1, 0.14, 0.16, 0.3, 0.16,
                  0x39434b);
                boxAt(detail, a, centre + 3.1, 0.3, 0.22, 0.07, 0.22,
                  0x8a5a3b);                                   // insulator pot
              }
              if (nearStation && segIdx % 4 === 0) {
                const rp = lateralPoint(a, centre + 3.1, 0);
                pushBox(detail, 0.3, 0.08, 1.6, rp[0], 0.22, rp[2],
                  0xc9a227, Math.atan2(-a.hx, -a.hz), 0.35);   // end ramp
              }
            });
          }
          if (!nearStation && type !== 'elevated') {
            // Lineside fencing: posts + two rails, both sides.
            [7.4, OPP_LATERAL_M - 7.4].forEach(lat => {
              ribbon(detail, a, b, lat - 0.04, lat + 0.04, 0.92, 0x6b767e);
              ribbon(detail, a, b, lat - 0.04, lat + 0.04, 0.5, 0x6b767e);
              boxAt(detail, a, lat, 0.5, 0.09, 1.05, 0.09, 0x59636b);
            });
          }
          // Vegetation: trees and bushes outside the fence line.
          if (!nearStation && type !== 'elevated') {
            [[1, h1], [-1, h2]].forEach(([side, hh]) => {
              const baseLat = side > 0 ? 9.5 : OPP_LATERAL_M - 9.5;
              if (hh > 0.45) {
                const lat = baseLat + side * hh * 7;
                const th = 1.6 + hh * 1.8;
                const groundY = -0.55 + a.elevY;
                const trunkTop = th + 0.55;
                boxAt(detail, a, lat, (groundY - 0.25 + trunkTop) / 2,
                  0.22, trunkTop - groundY + 0.25, 0.22, 0x4a3a2a);
                const greens = [0x2e5d33, 0x386b3a, 0x27502e, 0x41763f];
                // Clustered canopy: overlapping rotated masses at
                // varied offsets/heights, branches into the crown,
                // never a single floating cube.
                const tp = lateralPoint(a, lat, 0);
                [[0,0,0,1.35],[0.45,0.32,0.2,0.95],[-0.42,0.28,-0.18,0.9],
                 [0.12,0.62,-0.3,0.8],[-0.15,0.55,0.38,0.75]].forEach((o,oi) => {
                  pushBox(detail, o[3], o[3]*0.82, o[3],
                    tp[0]+o[0], th+0.75+o[1], tp[2]+o[2],
                    greens[(segIdx+oi)%4], oi*0.7, oi*0.35, oi*0.5);
                });
                [[0.4,0.3],[-0.38,-0.25]].forEach(o =>
                  pushBox(detail, 0.1, 0.9, 0.1, tp[0]+o[0]/2,
                    trunkTop+0.25, tp[2]+o[1]/2, 0x4a3a2a, 0, o[1], -o[0]));
              } else if (hh > 0.2) {
                boxAt(detail, a, baseLat + side * 1.2,
                  -0.55 + a.elevY + 0.28, 1.1, 0.65,
                  1.1, 0x33592f);
              }
            });
          }
          // Signals every ~240 m, speed signs, cabinets, mileposts.
          if (segIdx % 16 === 8 && !nearStation) {
            const lat = 4.4;
            boxAt(detail, a, lat, 1.5, 0.14, 3.0, 0.14, 0x39434b);
            boxAt(detail, a, lat, 3.25, 0.42, 1.0, 0.3, 0x14181c);
            boxAt(glow, a, lat - 0.22, 3.5, 0.08, 0.2, 0.2, 0x2eff7a);
            boxAt(glow, a, lat - 0.22, 3.05, 0.08, 0.2, 0.2, 0x551111);
            boxAt(detail, a, lat, 2.45, 0.5, 0.34, 0.06, 0xf2f4f6);
          }
          if (segIdx % 20 === 4 && !nearStation) {
            boxAt(detail, a, 4.6, 0.9, 0.1, 1.8, 0.1, 0x59636b);
            boxAt(detail, a, 4.6, 1.95, 0.72, 0.72, 0.07, 0xf2f4f6);
            boxAt(detail, a, 4.55, 1.95, 0.5, 0.5, 0.09, 0xc8102e);
          }
          if (segIdx % 12 === 6 && !nearStation) {
            boxAt(detail, a, 6.1, 0.55, 0.8, 1.1, 1.5, 0x7d878f);
            boxAt(detail, a, 6.1, 1.16, 0.9, 0.1, 1.6, 0x59636b);
          }
          if (segIdx % 7 === 3) {
            boxAt(detail, a, 4.15, 0.42, 0.16, 0.85, 0.16, 0xf2f4f6);
            boxAt(detail, a, 4.15, 0.78, 0.18, 0.2, 0.18, 0xc8102e);
          }
        }
        if (type === 'elevated' && segIdx % 3 === 0 && !nearStation) {
          // Viaduct crosshead + expansion joint line.
          const pier = lateralPoint(a, OPP_LATERAL_M / 2, 0);
          pushBox(detail, 6.4, 0.55, 1.3, pier[0], -0.55, pier[2],
            0x8d979e, Math.atan2(-a.hx, -a.hz));
          ribbon(detail, a, b, 5.6, OPP_LATERAL_M - 5.6, -0.1, 0x39434b);
        }
      }
      if (type === 'tunnel') {
        // Enclosed twin bore, charcoal panelled lining (Homan
        // reference): very dark grey wall panels with regular
        // vertical seams, two thin horizontal cable lines at
        // mid-height, sparse small cream light strips, arched
        // segmented lining rings, walkway + drainage. NOT bright
        // concrete. Near stations the own side widens into the
        // station box (platform geometry takes over).
        const detail = detailFor(chunkOf(mid));
        const glow = glowFor(chunkOf(mid));
        const segIdxT = Math.round(s / STEP);
        const widen = nearStation
          ? Math.max(0, Math.min(1, (85 - stationDist) / 30)) : 0;
        const rightLat = 5.6 + widen * 6.6;
        const CHAR = [0x2b2f33, 0x30353a, 0x262a2e, 0x33383d];
        const panelTone = CHAR[segIdxT % 4];
        // Arched lining per bore: profile from wall base over the
        // crown to the centre dividing wall / far wall. Segmented
        // tones alternate per 15 m ring; rib band at each ring joint.
        const boreArch = (latWall, latInner, flip) => {
          const prof = [];
          for (let i = 0; i <= 6; i++) {
            const t = i / 6;
            const lat = latWall + (latInner - latWall) * t;
            const y = 3.0 + Math.sin(t * Math.PI * 0.92) * 3.05;
            prof.push([lat, y]);
          }
          for (let i = 0; i < 6; i++) {
            const [la, ya] = prof[i], [lb, yb] = prof[i + 1];
            const tone = CHAR[(segIdxT + i) % 4];
            pushQuadN(parts, [
              lateralPoint(a, la, ya), lateralPoint(b, la, ya),
              lateralPoint(b, lb, yb), lateralPoint(a, lb, yb)],
              tone, [(-a.hz) * flip, -0.55, a.hx * flip]);
            // Ring rib at the segment joint (detail, near only):
            // short inset band following the same profile step.
            const a2 = sampleWorld(Math.min(alignment.lengthM, s + 0.55));
            pushQuadN(detail, [
              lateralPoint(a, la + (flip > 0 ? -0.07 : 0.07), ya - 0.05),
              lateralPoint(a2, la + (flip > 0 ? -0.07 : 0.07), ya - 0.05),
              lateralPoint(a2, lb + (flip > 0 ? -0.07 : 0.07), yb - 0.05),
              lateralPoint(a, lb + (flip > 0 ? -0.07 : 0.07), yb - 0.05)],
              0x1d2023, [(-a.hz) * flip, -0.55, a.hx * flip]);
          }
        };
        if (widen < 0.5) {
          boreArch(5.6, -4.6, -1);                    // own bore
          boreArch(OPP_LATERAL_M - 5.6, -4.6, 1);     // opposite bore
          // Centre dividing wall with cross-passage gaps ~every 90 m.
          if (segIdxT % 6 !== 3) {
            wallQuad(parts, a, b, -4.6, -4.6, -0.3, 4.6, 0x23272b, 1);
            wallQuad(detail, a, b, -4.53, -4.53, 1.9, 1.97, 0x111417, 1);
            wallQuad(detail, a, b, -4.53, -4.53, 2.12, 2.19, 0x111417, 1);
          } else {
            // Cross-passage: lintel + green exit sign over the gap.
            wallQuad(parts, a, b, -4.6, -4.6, 2.9, 4.6, 0x23272b, 1);
            boxAt(glow, a, -4.45, 3.25, 0.08, 0.42, 1.15, 0x2eff7a);
          }
        } else {
          // Station box: flat dark ceiling over the widened side.
          pushQuadN(parts, [
            lateralPoint(a, rightLat, 5.9), lateralPoint(b, rightLat, 5.9),
            lateralPoint(b, OPP_LATERAL_M - 5.6, 5.9),
            lateralPoint(a, OPP_LATERAL_M - 5.6, 5.9)], 0x23272b, [0, -1, 0]);
        }
        // Side walls: dark panels (main), vertical seams every
        // segment + mid panel seam (detail), skirting band.
        wallQuad(parts, a, b, rightLat, rightLat, -0.3, 3.05, panelTone, -1);
        wallQuad(parts, a, b, OPP_LATERAL_M - 5.6, OPP_LATERAL_M - 5.6,
          -0.3, 3.05, CHAR[(segIdxT + 2) % 4], 1);
        [rightLat - 0.04, OPP_LATERAL_M - 5.56].forEach((lat, side) => {
          const sign = side === 0 ? -1 : 1;
          // Two thin horizontal cable lines at mid-height (reference).
          wallQuad(parts, a, b, lat, lat, 1.88, 1.95, 0x111417, sign);
          wallQuad(parts, a, b, lat, lat, 2.1, 2.17, 0x111417, sign);
          // Reflected light band: pale glossy strip where tunnel
          // lighting bounces off the lining (bright core + soft
          // falloff band below it).
          wallQuad(parts, a, b, lat, lat, 2.42, 2.52, 0x9fc2d4, sign);
          wallQuad(parts, a, b, lat, lat, 2.18, 2.42, 0x4d6070, sign);
          // Cable tray + pipes low on the wall (detail).
          wallQuad(detail, a, b, lat, lat, 1.55, 1.63, 0x3d4349, sign);
          wallQuad(detail, a, b, lat, lat, 0.78, 0.92, 0x454c53, sign);
          wallQuad(detail, a, b, lat, lat, 0.55, 0.65, 0x33383d, sign);
          // Skirting / dark base band.
          wallQuad(parts, a, b, lat, lat, -0.05, 0.42, 0x1d2023, sign);
        });
        // Vertical panel seams: at segment start + centre (detail).
        [0, 7.5].forEach(off => {
          const smS = sampleWorld(Math.min(alignment.lengthM, s + off));
          [rightLat - 0.05, OPP_LATERAL_M - 5.55].forEach(lat => {
            const sp = lateralPoint(smS, lat, 0);
            pushBox(detail, 0.05, 3.3, 0.07, sp[0], 1.45, sp[2], 0x171a1d,
              Math.atan2(-smS.hx, -smS.hz));
          });
        });
        // Sparse small cream light strips on the own wall (reference:
        // occasional, not continuous) + emergency signs / phone.
        if (segIdxT % 3 === 1 && widen < 0.5) {
          const lp = lateralPoint(a, rightLat - 0.08, 0);
          pushBox(glow, 0.06, 0.12, 1.05, lp[0], 2.62, lp[2], 0xfff0d0,
            Math.atan2(-a.hx, -a.hz));
        }
        if (segIdxT % 6 === 4) {
          boxAt(glow, a, rightLat - 0.1, 2.45, 0.06, 0.28, 0.62, 0x1f9d55);
          boxAt(detail, a, rightLat - 0.16, 1.35, 0.14, 0.42, 0.3, 0xc8102e);
        }
        // Walkways both bores + yellow edge + drainage channel.
        ribbon(parts, a, b, 4.0, 5.55, 0.16, 0x3a4046);
        ribbon(parts, a, b, 3.88, 4.02, 0.18, 0xd9a441);
        ribbon(parts, a, b, OPP_LATERAL_M - 5.55, OPP_LATERAL_M - 4.0,
          0.16, 0x33383d);
        ribbon(parts, a, b, 3.5, 3.84, -0.14, 0x171a1d);
        if (segIdxT % 2 === 0)
          boxAt(detail, a, 3.67, -0.1, 0.3, 0.05, 0.7, 0x454c53); // grate
        // Rigid overhead conductor bar in tunnel (overhead lines).
        if (overhead) {
          [0, OPP_LATERAL_M].forEach(centre => {
            ribbon(detail, a, b, centre - 0.14, centre + 0.14, 5.42,
              0x59636b);
            boxAt(detail, a, centre, 5.62, 0.12, 0.4, 0.12, 0x39434b);
          });
        }
      } else if (type === 'cutting' && !nearStation) {
        // Concrete retaining walls at the toe + sloped rock above.
        wallQuad(parts, a, b, 6.25, 6.25, -0.3, 1.5, 0x9aa4ab, -1);
        wallQuad(parts, a, b, OPP_LATERAL_M - 6.25,
          OPP_LATERAL_M - 6.25, -0.3, 1.5, 0x8d979e, 1);
        ribbon(detailFor(chunkOf(mid)), a, b, 6.05, 6.45, 1.52, 0xb9c2c9);
        // Sloped rock walls both sides.
        pushQuadN(parts, [
          lateralPoint(a, 6.4, -0.3), lateralPoint(b, 6.4, -0.3),
          lateralPoint(b, 11, 3.6), lateralPoint(a, 11, 3.6)],
          0x5d5648, [-(-a.hz), 0.4, -a.hx]);
        pushQuadN(parts, [
          lateralPoint(a, OPP_LATERAL_M - 6.4, -0.3),
          lateralPoint(b, OPP_LATERAL_M - 6.4, -0.3),
          lateralPoint(b, OPP_LATERAL_M - 11, 3.6),
          lateralPoint(a, OPP_LATERAL_M - 11, 3.6)],
          0x554e40, [-a.hz, 0.4, a.hx]);
      } else if (type === 'embankment') {
        pushQuadN(parts, [
          lateralPoint(a, 5.4, -0.28), lateralPoint(b, 5.4, -0.28),
          lateralPoint(b, 10, -3.4), lateralPoint(a, 10, -3.4)],
          0x4a5d43, [-(-a.hz), 0.5, -a.hx]);
        pushQuadN(parts, [
          lateralPoint(a, OPP_LATERAL_M - 5.4, -0.28),
          lateralPoint(b, OPP_LATERAL_M - 5.4, -0.28),
          lateralPoint(b, OPP_LATERAL_M - 10, -3.4),
          lateralPoint(a, OPP_LATERAL_M - 10, -3.4)],
          0x43553d, [-a.hz, 0.5, a.hx]);
      }
      // Overhead line portals + contact/messenger wires (overhead
      // lines only; urban lines use the third rail above).
      if (type !== 'tunnel' && overhead) {
        const midPt = lateralPoint(a, 0, 0);
        const rotY = Math.atan2(-a.hx, -a.hz);
        const detail = detailFor(chunkOf(mid));
        [0, OPP_LATERAL_M].forEach(centre => {
          const wp = lateralPoint(a, centre, 0);
          // Continuous contact + messenger wires (segment boxes butt
          // end to end, no gaps at chunk boundaries).
          pushBox(parts, 0.035, 0.035, STEP * WORLD_SCALE + 0.12,
            wp[0], 6.02, wp[2], 0x222a30, rotY);
          pushBox(parts, 0.03, 0.03, STEP * WORLD_SCALE + 0.12,
            wp[0], 6.95, wp[2], 0x222a30, rotY);
          // Droppers messenger->contact, staggered along the span.
          const dropOff = (Math.round(s / STEP) % 3 - 1) * 1.6;
          const dp = lateralPoint(a, centre, 0);
          pushBox(detail, 0.04, 0.9, 0.04,
            dp[0] + a.hx * dropOff, 6.48, dp[2] + a.hz * dropOff,
            0x39434b, rotY);
        });
        // Feeder + earth wires along the pole tops, continuous.
        [5.2, OPP_LATERAL_M - 5.2].forEach(lat => {
          const fp = lateralPoint(a, lat, 0);
          pushBox(detail, 0.028, 0.028, STEP * WORLD_SCALE + 0.12,
            fp[0], 7.85, fp[2], 0x39434b, rotY);
        });
        if (Math.round(s / 48) !== Math.round(s2 / 48)) {
          [5.2, OPP_LATERAL_M - 5.2].forEach(lat => {
            const pp = lateralPoint(a, lat, 0);
            // Pole tops reach the upper chord (7.62) so the
            // portal frame reads as one connected structure.
            pushBox(parts, 0.24, 8.0, 0.24, pp[0], 4.0, pp[2], 0x6b767e, rotY);
            // Lattice second leg + cross ties, concrete foundation,
            // base plate and holding-down bolts (detail).
            const lp = lateralPoint(a, lat, 0);
            pushBox(detail, 0.14, 8.0, 0.14,
              lp[0] + a.hx * 0.85, 4.0, lp[2] + a.hz * 0.85, 0x59636b, rotY);
            for (let y = 1.0; y < 7.6; y += 1.1)
              pushBox(detail, 0.08, 0.08, 0.9,
                pp[0] + a.hx * 0.42, y, pp[2] + a.hz * 0.42, 0x59636b, rotY);
            pushBox(parts, 0.9, 0.6, 0.9, pp[0], -0.3, pp[2], 0x8d979e, rotY);
            pushBox(detail, 0.52, 0.09, 0.52, pp[0], 0.04, pp[2], 0x39434b, rotY);
            [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]
              .forEach(([ox, oz]) => pushBox(detail, 0.07, 0.12, 0.07,
                pp[0] + ox, 0.12, pp[2] + oz, 0x222a30, rotY));
          });
          // Tensioning weights + pulley every ~8 portals (~384 m).
          if (Math.round(s / 48) % 8 === 4) {
            const tp = lateralPoint(a, 6.15, 0);
            for (let wgt = 0; wgt < 5; wgt++)
              pushBox(detail, 0.42, 0.22, 0.42, tp[0], 1.1 + wgt * 0.26,
                tp[2], 0x454c53, rotY);
            pushBox(detail, 0.1, 2.6, 0.1, tp[0], 3.4, tp[2], 0x39434b, rotY);
            const gp = lateralPoint(a, 7.6, 0);
            pushBox(detail, 0.07, 5.4, 0.07, gp[0], 2.6, gp[2], 0x59636b,
              rotY, 0, 0.42); // anchor guy
          }
          const beamC = lateralPoint(a, OPP_LATERAL_M / 2, 0);
          // Beam must span pole to pole: poles sit at lateral
          // 5.2 and OPP-5.2, i.e. |OPP|+10.4 metres apart. The
          // old length stopped ~0.8 units short of each pole,
          // leaving the beam floating disconnected.
          const beamLen = (Math.abs(OPP_LATERAL_M) + 10.4) * WORLD_SCALE + 0.6;
          pushBox(parts, beamLen,
            0.22, 0.22, beamC[0], 7.15, beamC[2], 0x6b767e, rotY);
          pushBox(detail, beamLen,
            0.12, 0.12, beamC[0], 7.62, beamC[2], 0x59636b, rotY);
          // Verticals tying the two chords at poles and centres.
          [5.2, 0, OPP_LATERAL_M, OPP_LATERAL_M - 5.2].forEach(lat => {
            const vp = lateralPoint(a, lat, 0);
            pushBox(detail, 0.09, 0.55, 0.09, vp[0], 7.38, vp[2],
              0x59636b, rotY);
          });
          // Lattice truss diagonals between lower/upper chords.
          for (let i = 0; i < 10; i++) {
            const lat = 5.2 - i * ((Math.abs(OPP_LATERAL_M) + 10.4) / 10)
              - (Math.abs(OPP_LATERAL_M) + 10.4) / 20;
            const dp = lateralPoint(a, lat, 0);
            pushBox(detail, beamLen / 10 + 0.15, 0.07, 0.07,
              dp[0], 7.38, dp[2], 0x59636b, rotY, 0, i % 2 ? -0.24 : 0.24);
          }
          [0, OPP_LATERAL_M].forEach((centre, ci) => {
            const rp = lateralPoint(a, centre, 0);
            pushBox(detail, 0.07, 1.15, 0.07, rp[0], 6.6, rp[2],
              0x59636b, rotY);
            // Insulator stack + registration/steady arm holding the
            // contact wire with alternating stagger.
            [6.8, 6.92, 7.04].forEach(y =>
              pushBox(detail, 0.2, 0.07, 0.2, rp[0], y, rp[2], 0x8a5a3b, rotY));
            const stagger = ((Math.round(s / 48) + ci) % 2 ? 0.55 : -0.55);
            const sp = lateralPoint(a, centre + stagger / 2, 0);
            pushBox(detail, 1.5, 0.06, 0.06, sp[0], 6.2, sp[2], 0x59636b,
              rotY, 0, stagger > 0 ? 0.22 : -0.22);
            const cp = lateralPoint(a, centre + stagger, 0);
            pushBox(detail, 0.09, 0.22, 0.09, cp[0], 6.08, cp[2], 0x39434b, rotY);
          });
        }
        void midPt;
      }
    }

    // --- track corridor clearance ---
    // Root cause of buildings on the track: the old filter compared
    // scene-unit building coords against alignment.sample() which
    // returns metres {x, y} with no z, so Math.hypot(..., z -
    // undefined) was NaN and NaN < 20 never filtered anything.
    // OSM station podiums / blocks over the tracks therefore
    // rendered as solid boxes the train clipped through.
    // Proper check: distance from the building centre to BOTH
    // track centrelines (own + opposite, offset -9.2 m) in scene
    // units, minus the footprint half-diagonal, must clear the
    // train envelope. Spatial grid over alignment segments.
    const corridorSegs = [];
    {
      const pts = (alignData.points || []).map(p => toWorld(p[0], p[1]));
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
        const dx = bx - ax, dz = bz - az;
        const len = Math.hypot(dx, dz) || 1;
        const rx = -dz / len, rz = dx / len; // right vector
        const off = OPP_LATERAL_M * WORLD_SCALE;
        corridorSegs.push([ax, az, bx, bz]);
        corridorSegs.push([ax + rx * off, az + rz * off,
          bx + rx * off, bz + rz * off]);
      }
    }
    const CORRIDOR_CELL = 40;
    const corridorGrid = new Map();
    corridorSegs.forEach((sg, idx) => {
      const minX = Math.floor((Math.min(sg[0], sg[2]) - 16) / CORRIDOR_CELL);
      const maxX = Math.floor((Math.max(sg[0], sg[2]) + 16) / CORRIDOR_CELL);
      const minZ = Math.floor((Math.min(sg[1], sg[3]) - 16) / CORRIDOR_CELL);
      const maxZ = Math.floor((Math.max(sg[1], sg[3]) + 16) / CORRIDOR_CELL);
      for (let ix = minX; ix <= maxX; ix++) {
        for (let iz = minZ; iz <= maxZ; iz++) {
          const k = ix + ',' + iz;
          if (!corridorGrid.has(k)) corridorGrid.set(k, []);
          corridorGrid.get(k).push(idx);
        }
      }
    });
    function distToCorridor(x, z) {
      const list = corridorGrid.get(
        Math.floor(x / CORRIDOR_CELL) + ',' +
        Math.floor(z / CORRIDOR_CELL));
      if (!list) return Infinity;
      let best = Infinity;
      for (const idx of list) {
        const [ax, az, bx, bz] = corridorSegs[idx];
        const dx = bx - ax, dz = bz - az;
        const len2 = dx * dx + dz * dz;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1,
          ((x - ax) * dx + (z - az) * dz) / len2));
        const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
        if (d < best) best = d;
      }
      return best;
    }

    // --- buildings in real coordinates (suppressed in tunnel sections:
    // they sit on the surface above the bore) ---
    const grey = new THREE.Color();
    (osmData.buildings || []).forEach(bd => {
      const [eastM, northM, wM, dM, hM, angle, chainage] = bd;
      if (typeAt(Math.max(0, Math.min(alignment.lengthM, chainage))) === 'tunnel') return;
      const key = chunkOf(chainage);
      const hs = Math.min(24, Math.max(2.4, hM * 0.4));
      const tone = 0.36 + hash01(chainage * 0.73 + eastM) * 0.2;
      const kind = hash01(chainage * 1.91 + northM);
      if (kind < 0.42) grey.setRGB(tone * 1.12, tone * 1.02, tone * 0.88);
      else if (kind < 0.62) grey.setRGB(tone * 1.10, tone * 0.94, tone * 0.82);
      else if (kind < 0.82) grey.setRGB(tone * 0.72, tone * 0.92, tone * 1.12);
      else grey.setRGB(tone * 1.16, tone * 1.14, tone * 1.08);
      const [x, z] = toWorld(eastM, northM);
      const bw = Math.max(1.2, Math.min(8, wM * WORLD_SCALE));
      const bd2 = Math.max(1.2, Math.min(8, dM * WORLD_SCALE));
      // Enforce the corridor: footprint edge (centre distance minus
      // half-diagonal, conservative for any rotation) must clear
      // both trains; near stations it must also clear the platform.
      const edgeDist = distToCorridor(x, z) - Math.hypot(bw / 2, bd2 / 2);
      const nearStationB = nearestStationDistM(chainage) < 110;
      if (edgeDist < (nearStationB ? 7.2 : 2.6)) return;
      const elevOff = alignment.sample(
        Math.max(0, Math.min(alignment.lengthM, chainage))).elevY;
      pushBox(inGovRange(chainage) ? pilotFor(key) : partsFor(key), bw, hs, bd2,
        x, hs / 2 - 1.3 + elevOff, z, grey.getHex(), angle);
      // Recognisable building detail (detail layer, near only):
      // roof parapet slab, rooftop plant/water tank, ground-floor
      // shopfront band so a block reads as a building at a glance.
      if (!inGovRange(chainage)) {
        const detailB = detailFor(key);
        const roofY = hs - 1.3 + elevOff;
        pushBox(detailB, bw + 0.24, 0.22, bd2 + 0.24, x, roofY + 0.1, z,
          0x22282e, angle);
        if (hash01(chainage * 0.91) > 0.45) {
          const cosA = Math.cos(angle), sinA = Math.sin(angle);
          const ox = (hash01(chainage * 1.3) - 0.5) * bw * 0.4;
          const oz = (hash01(chainage * 1.7) - 0.5) * bd2 * 0.4;
          pushBox(detailB, 0.9, 0.55, 0.9,
            x + ox * cosA + oz * sinA, roofY + 0.45,
            z - ox * sinA + oz * cosA, 0x59636b, angle);
        }
        if (hs > 5) {
          pushBox(glowFor(key), bw * 0.92, 0.7, bd2 * 0.92, x,
            elevOff - 0.55, z, 0xffd98a, angle);
        }
      }
      // Facade windows on both long faces: dark by day, a lit
      // subset in the night glow layer.
      if (!inGovRange(chainage) && hs > 3 && bw > 1.4) {
        const detail = detailFor(key);
        const glow = glowFor(key);
        const cosA = Math.cos(angle), sinA = Math.sin(angle);
        const cols = Math.min(6, Math.max(2, Math.floor(bw / 0.9)));
        const rows = Math.min(9, Math.max(2, Math.floor((hs - 1.5) / 1.35)));
        // Only the facade facing the track gets windows.
        const smB = sampleWorld(chainage);
        const cross = smB.hx * (z - smB.z) - smB.hz * (x - smB.x);
        const faceSign = cross > 0 ? -1 : 1;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const lx = (c - (cols - 1) / 2) * 1.1;
            const wy = 0.2 + r * 1.35 + elevOff;
            [faceSign, -faceSign].forEach(sideSign => {
              const lz = sideSign * (bd2 / 2 + 0.03);
              const wx = x + lx * cosA + lz * sinA;
              const wz = z - lx * sinA + lz * cosA;
              const lit = hash01(chainage + r * 13.7 + c * 7.1 +
                sideSign) > 0.62;
              pushBox(lit ? glow : detail, 0.55, 0.75, 0.05,
                wx, wy, wz, lit ? 0xffd98a : 0x22303d, angle);
            });
          }
        }
      }
      chunkCounts.set(key, chunkCounts.get(key) + 1);
    });
    // Roads as ribbons in real coordinates.
    (osmData.roads || []).forEach(line => {
      for (let i = 0; i < line.length - 1; i++) {
        const [e1, n1, c1] = line[i];
        const [e2, n2, c2] = line[i + 1];
        const midC = (c1 + c2) / 2;
        if (typeAt(Math.max(0, Math.min(alignment.lengthM, midC))) === 'tunnel') continue;
        const [x1, z1] = toWorld(e1, n1);
        const [x2, z2] = toWorld(e2, n2);
        const dx = x2 - x1, dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.01 || len > 90) continue;
        const hw = 1.6, px = -dz / len * hw, pz = dx / len * hw;
        let roadY = -0.34 + alignment.sample(
          Math.max(0, Math.min(alignment.lengthM, midC))).elevY;
        // Roads crossing the railway are bridges in reality: keep
        // them, but lift the deck clear of the train (bottom ~7.0,
        // train roof ~4) with parapets and end pillars outside the
        // envelope, instead of a flat ribbon across the tracks.
        let roadCrossing = false;
        {
          const steps = Math.max(2, Math.ceil(len / 3));
          for (let k = 0; k <= steps; k++) {
            if (distToCorridor(x1 + dx * k / steps,
                z1 + dz * k / steps) < 6.5) { roadCrossing = true; break; }
          }
        }
        if (roadCrossing) roadY = 7.3;
        // Crossing deck goes to the bridge layer (wide visibility
        // window every tier); plain roads stay in the chunk layer.
        pushQuad(roadCrossing ? bridgeFor(chunkOf(midC))
          : partsFor(chunkOf(midC)), [
          [x1 - px, roadY, z1 - pz], [x1 + px, roadY, z1 + pz],
          [x2 + px, roadY, z2 + pz], [x2 - px, roadY, z2 - pz]], 0x39434b);
        const detail = roadCrossing ? bridgeFor(chunkOf(midC))
          : detailFor(chunkOf(midC));
        const glow = roadCrossing ? bridgeFor(chunkOf(midC))
          : glowFor(chunkOf(midC));
        if (roadCrossing) {
          const rotYb = Math.atan2(dx, dz);
          const mxb = (x1 + x2) / 2, mzb = (z1 + z2) / 2;
          // Deck edge beams + parapets with handrail, both sides.
          [1.72, -1.72].forEach(off => {
            const ox = -dz / len * off, oz = dx / len * off;
            pushBox(detail, 0.22, 0.55, len, mxb + ox, roadY - 0.28,
              mzb + oz, 0x6b767e, rotYb);
            pushBox(detail, 0.1, 0.85, len, mxb + ox, roadY + 0.45,
              mzb + oz, 0x9fc4d4, rotYb);
            pushBox(detail, 0.16, 0.09, len, mxb + ox, roadY + 0.92,
              mzb + oz, 0xd7dde2, rotYb);
          });
          // Piers + approach ramps at BOTH ends: the deck must
          // connect to ground, never end mid-air (broken bridge).
          [[x1, z1, -1], [x2, z2, 1]].forEach(([ex, ez, dirS]) => {
            if (distToCorridor(ex, ez) > 6) {
              pushBox(detail, 1.0, roadY + 0.6, 1.0, ex, roadY / 2 - 0.3, ez,
                0x8d979e, rotYb);
              pushBox(detail, 1.6, 0.4, 1.6, ex, -0.45, ez, 0x6b767e, rotYb);
            }
            const rampLen = 16;
            const rx = ex + dx / len * rampLen * dirS;
            const rz = ez + dz / len * rampLen * dirS;
            const rampAng = Math.atan2(roadY + 0.34, rampLen);
            pushBox(detail, 3.4, 0.3, rampLen,
              (ex + rx) / 2, roadY / 2 - 0.17, (ez + rz) / 2,
              0x39434b, rotYb, dirS > 0 ? rampAng : -rampAng);
            [1.72, -1.72].forEach(off => {
              const ox = -dz / len * off, oz = dx / len * off;
              pushBox(detail, 0.1, 0.8, rampLen,
                (ex + rx) / 2 + ox, roadY / 2 + 0.3, (ez + rz) / 2 + oz,
                0x9fc4d4, rotYb, dirS > 0 ? rampAng : -rampAng);
            });
            pushBox(detail, 1.0, roadY * 0.55, 1.0,
              ex + dx / len * 6 * dirS, roadY * 0.27 - 0.3,
              ez + dz / len * 6 * dirS, 0x8d979e, rotYb);
          });
          // Deck lighting strip.
          pushBox(glow, 0.14, 0.06, len, mxb, roadY + 0.98, mzb,
            0xffe9bb, rotYb);
        }
        // Pavements + dashed centre line.
        [1.85, -1.85].forEach(off => {
          const ox = -dz / len * off, oz = dx / len * off;
          const qx = -dz / len * 0.32, qz = dx / len * 0.32;
          pushQuad(detail, [
            [x1 + ox - qx, roadY + 0.03, z1 + oz - qz],
            [x1 + ox + qx, roadY + 0.03, z1 + oz + qz],
            [x2 + ox + qx, roadY + 0.03, z2 + oz + qz],
            [x2 + ox - qx, roadY + 0.03, z2 + oz - qz]], 0x9aa4ab);
        });
        if (hash01(midC * 1.7) > 0.4) {
          const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
          const qx = -dz / len * 0.07, qz = dx / len * 0.07;
          const hx = dx / len * Math.min(1.1, len / 4);
          const hz = dz / len * Math.min(1.1, len / 4);
          pushQuad(detail, [
            [mx - hx - qx, roadY + 0.04, mz - hz - qz],
            [mx - hx + qx, roadY + 0.04, mz - hz + qz],
            [mx + hx + qx, roadY + 0.04, mz + hz + qz],
            [mx + hx - qx, roadY + 0.04, mz + hz - qz]], 0xf2f4f6);
        }
        // Static vehicles + street lights, sparse and deterministic.
        const vh = hash01(midC * 3.1 + 5);
        if (len > 6 && vh > 0.82) {
          const mx = (x1 + x2) / 2 - dz / len * 0.75;
          const mz = (z1 + z2) / 2 + dx / len * 0.75;
          const rotYv = Math.atan2(dx, dz);
          const carCols = [0xc8102e, 0x2e6f8e, 0xf2f4f6, 0x39434b,
            0xf7943e, 0x8d979e];
          const col = carCols[Math.floor(vh * 97) % carCols.length];
          pushBox(detail, 0.88, 0.42, 1.95, mx, roadY + 0.36, mz, col,
            rotYv);
          pushBox(detail, 0.78, 0.38, 1.05, mx, roadY + 0.74, mz,
            0x16222e, rotYv);
          [[-0.42, -0.62], [0.42, -0.62], [-0.42, 0.62], [0.42, 0.62]]
            .forEach(([ox, oz]) => {
              const wx = mx + ox * Math.cos(rotYv) + oz * Math.sin(rotYv);
              const wz = mz - ox * Math.sin(rotYv) + oz * Math.cos(rotYv);
              pushBox(detail, 0.16, 0.3, 0.3, wx, roadY + 0.15, wz,
                0x14181c, rotYv);
            });
          pushBox(glow, 0.6, 0.12, 0.08,
            mx + dx / len * 1.0, roadY + 0.38, mz + dz / len * 1.0,
            0xfff3c4, rotYv);
        }
        if (len > 10 && hash01(midC * 5.3) > 0.72) {
          const lx = x1 - dz / len * 2.1, lz = z1 + dx / len * 2.1;
          pushBox(detail, 0.09, 2.6, 0.09, lx, roadY + 1.3, lz, 0x59636b);
          pushBox(glow, 0.34, 0.1, 0.18, lx, roadY + 2.62, lz, 0xffe9bb);
        }
      }
    });
    // Official HyD footbridge polygons (CSDI/DATA.GOV.HK) near the
    // line, rendered in the bridge layer (visible +-480 m, all
    // tiers). Deck underside stays above the train envelope and
    // pillars only land outside the corridor. Road bridges /
    // viaducts / tunnels come from OSM bridge/tunnel tags above,
    // explicitly not official data.
    (osmData.structures || []).forEach(st => {
      const [eastM, northM, lenM, widM, ang, chainage] = st;
      if (typeAt(Math.max(0, Math.min(alignment.lengthM, chainage))) === 'tunnel') return;
      const [x, z] = toWorld(eastM, northM);
      const deckY = 7.4;
      const parts = bridgeFor(chunkOf(chainage));
      const rotY = -ang;
      pushBox(parts, lenM * WORLD_SCALE, 0.32, widM * WORLD_SCALE,
        x, deckY, z, 0x9aa4ab, rotY);
      [-1, 1].forEach(side => {
        const ox = Math.sin(rotY) * side * widM * WORLD_SCALE / 2;
        const oz = Math.cos(rotY) * side * widM * WORLD_SCALE / 2;
        pushBox(parts, lenM * WORLD_SCALE, 0.85, 0.08,
          x + ox, deckY + 0.55, z + oz, 0x9fc4d4, rotY);
        pushBox(parts, lenM * WORLD_SCALE, 0.09, 0.14,
          x + ox, deckY + 1.0, z + oz, 0xd7dde2, rotY);
      });
      [-0.42, 0.42].forEach(f => {
        const px = x + Math.cos(rotY) * lenM * WORLD_SCALE * f;
        const pz = z - Math.sin(rotY) * lenM * WORLD_SCALE * f;
        if (distToCorridor(px, pz) > 6) {
          pushBox(parts, 0.8, deckY + 0.6, 0.8, px, deckY / 2 - 0.3, pz,
            0x8d979e, rotY);
          pushBox(parts, 1.5, 0.4, 1.5, px, -0.45, pz, 0x6b767e, rotY);
        }
      });
      // End access ramps down to ground at both ends.
      [-1, 1].forEach(dirS => {
        const ex = x + Math.cos(rotY) * lenM * WORLD_SCALE / 2 * dirS;
        const ez = z - Math.sin(rotY) * lenM * WORLD_SCALE / 2 * dirS;
        const rampLen = 13, rampAng = Math.atan2(deckY + 0.55, rampLen);
        const rx = ex + Math.cos(rotY) * rampLen * dirS;
        const rz = ez - Math.sin(rotY) * rampLen * dirS;
        pushBox(parts, rampLen, 0.28, widM * WORLD_SCALE * 0.8,
          (ex + rx) / 2, deckY / 2 - 0.28, (ez + rz) / 2,
          0x9aa4ab, rotY, 0, dirS > 0 ? rampAng : -rampAng);
        pushBox(parts, 0.8, deckY * 0.55, 0.8,
          ex + Math.cos(rotY) * 5 * dirS, deckY * 0.27 - 0.3,
          ez - Math.sin(rotY) * 5 * dirS, 0x8d979e, rotY);
      });
    });
    // Water polygons in real coordinates, chunked by centroid chainage.
    (osmData.water || []).forEach(poly => {
      if (!poly.pts || poly.pts.length < 3) return;
      if (typeAt(Math.max(0, Math.min(alignment.lengthM, poly.c))) === 'tunnel') return;
      const waterY = -0.52 + alignment.sample(
        Math.max(0, Math.min(alignment.lengthM, poly.c))).elevY;
      const mapped = poly.pts.map(([e, n]) => {
        const [x, z] = toWorld(e, n);
        return [x, waterY, z];
      });
      const parts = partsFor(chunkOf(poly.c));
      // Proper earcut triangulation: fan-from-first-point spills
      // outside concave coastline polygons as black shards on land.
      const contour = mapped.map(p => new THREE.Vector2(p[0], p[2]));
      let tris = [];
      try { tris = THREE.ShapeUtils.triangulateShape(contour, []); }
      catch (err) { tris = []; }
      tris.forEach(([ia, ib, ic]) => {
        pushQuad(parts, [mapped[ia], mapped[ib], mapped[ic], mapped[ic]],
          0x1d5f7a);
      });
    });

    const glowMat = new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.DoubleSide });
    const govByKey = new Map();
    if (govData && Array.isArray(govData.chunks)) govData.chunks.forEach(c => govByKey.set(c.key, c));
    govLodActive = govByKey.size > 0;
    const allKeys = new Set([...chunkParts.keys(), ...detailParts.keys(),
      ...glowParts.keys(), ...bridgeParts.keys(), ...pilotParts.keys(), ...govByKey.keys()]);
    allKeys.forEach(key => {
      const mesh = mergedMesh(chunkParts.get(key) || [], vcMat);
      mesh.frustumCulled = false; // visibility governed by chunk streaming
      mesh.receiveShadow = true;
      osmGroup.add(mesh);
      let detailMesh = null, glowMesh = null, bridgeMesh = null, pilotMesh = null;
      let govFineMesh = null, govCoarseMesh = null;
      if (pilotParts.has(key)) { pilotMesh = mergedMesh(pilotParts.get(key), vcMat); pilotMesh.frustumCulled = false; osmGroup.add(pilotMesh); }
      if (govByKey.has(key)) {
        govFineMesh = govChunkMesh(govByKey.get(key), 'fine');
        govCoarseMesh = govChunkMesh(govByKey.get(key), 'coarse');
        if (govFineMesh) osmGroup.add(govFineMesh);
        if (govCoarseMesh) osmGroup.add(govCoarseMesh);
      }
      if (bridgeParts.has(key)) {
        bridgeMesh = mergedMesh(bridgeParts.get(key), vcMat);
        bridgeMesh.frustumCulled = false;
        osmGroup.add(bridgeMesh);
      }
      if (detailParts.has(key)) {
        detailMesh = mergedMesh(detailParts.get(key), vcMat);
        detailMesh.frustumCulled = false;
        osmGroup.add(detailMesh);
      }
      if (glowParts.has(key)) {
        glowMesh = mergedMesh(glowParts.get(key), glowMat);
        glowMesh.frustumCulled = false;
        osmGroup.add(glowMesh);
      }
      osmChunks.push({ mesh, detailMesh, glowMesh, bridgeMesh, pilotMesh,
        govFineMesh, govCoarseMesh,
        centreM: (key + 0.5) * CHUNK_M,
        halfM: CHUNK_M / 2, instances: chunkCounts.get(key) || 0 });
    });
    // Curved station platforms: geometry built along the spline through
    // each station, so platform edge, station box, signs and stopping
    // position follow the real curvature instead of a straight slab.
    platformMeshes = [];
    alignment.stationChainageM.forEach((stationChainage, stationIndex) => {
      const stationKind = alignment.sample(
        Math.max(0, Math.min(alignment.lengthM, stationChainage))).type;
      const under = stationKind === 'tunnel';
      // Platform layout profile (original modelling from OSM station
      // type + known HK layouts, NOT copied map imagery; labelled
      // approximation): underground = side platforms in a station
      // box, elevated = island platform between the tracks serving
      // the opposite direction + side platform for our direction
      // (door side fixed), surface/cutting = wide side platforms.
      // Width, footbridge/concourse offset and stair/exit positions
      // follow the profile.
      const layout = under ? 'side-underground'
        : stationKind === 'elevated' ? 'island' : 'side-surface';
      const slabFarM = under ? 11.2 : layout === 'island' ? 13.2 : 15.2;
      const fbOffM = under ? 0 : layout === 'island' ? 0
        : (stationIndex % 2 ? -32 : 32);       // footbridge position
      const deckOffM = under ? 0 : -fbOffM / 2; // concourse position
      const stairOffsM = layout === 'island' ? [-36, 36]
        : under ? [-40, 40] : [-44, 28];        // stairs/exits
      const parts = [];
      const texParts = newTexParts();
      const HALF_LEN = 64, STEP_P = 8;
      // Half-height gate run along one platform edge (1.4 high,
      // top y 2.03): fixed glazed panels (MTR mod apgGlass atlas),
      // posts, rails; door zones every 12 m are left open on the
      // animated own platform (sliding leaves fill them, synced to
      // train doors) and closed glazed leaves elsewhere.
      const gateRun = (a, b, segS, lat, animated, platDir) => {
        // Minimal half-height gates (Homan v48: platform too
        // complex, simplify): plain glazed panels, top rail,
        // kick plate and posts only. No sheen, frosted band,
        // warning stripe, mullions, lamps or queue markings.
        const rel = ((segS - stationChainage) % 12 + 12) % 12;
        const doorZone = rel <= 2.2;
        const nSign = lat > OPP_LATERAL_M / 2 ? -1 : 1;
        wallQuad(parts, a, b, lat, lat, 1.95, 2.03, 0x39434b, nSign); // top rail
        wallQuad(parts, a, b, lat, lat, 0.63, 0.79, 0x59636b, nSign); // kick plate
        if (!doorZone) {
          texQuad(texParts, [
            lateralPoint(a, lat, 0.79), lateralPoint(b, lat, 0.79),
            lateralPoint(b, lat, 1.95), lateralPoint(a, lat, 1.95)],
            STATION_CELLS.apgGlass);
        } else if (!animated) {
          const midS = sampleWorldExt(segS + STEP_P / 2);
          texQuad(texParts, [
            lateralPoint(a, lat, 0.79), lateralPoint(midS, lat, 0.79),
            lateralPoint(midS, lat, 1.95), lateralPoint(a, lat, 1.95)],
            STATION_CELLS.psdDoorBottomL);
          texQuad(texParts, [
            lateralPoint(midS, lat, 0.79), lateralPoint(b, lat, 0.79),
            lateralPoint(b, lat, 1.95), lateralPoint(midS, lat, 1.95)],
            STATION_CELLS.psdDoorBottomR);
        }
        [a, sampleWorldExt(segS + STEP_P / 2)].forEach(smG => {
          const pp = lateralPoint(smG, lat, 0);
          pushBox(parts, 0.09, 1.42, 0.13, pp[0], 1.33, pp[2], 0x39434b,
            Math.atan2(-smG.hx, -smG.hz));                      // posts
        });
      };

      // Platform floor markings: yellow safety line only
      // (Homan v48). No tactile strip, white line, coping,
      // drainage, joints or directional bars.
      const edgeDetail = () => {};
      // Ceiling light: one plain diffuser strip only.
      const lightTrough = (a, b, segS, latA, latB, y) => {
        ribbon(parts, a, b, latA, latB, y, 0xfff2cc);
      };
      for (let s = stationChainage - HALF_LEN; s < stationChainage + HALF_LEN; s += STEP_P) {
        const a = sampleWorldExt(s), b = sampleWorldExt(s + STEP_P);
        const slabFar = slabFarM;
        // Clean platform slab; yellow line is the only marking.
        ribbon(parts, a, b, 3.2, slabFar, 0.63,
          under ? 0x40464c : 0xb2b8bd);
        wallQuad(parts, a, b, 3.2, 3.2, -0.5, 0.63, 0x8d979e, -1);
        ribbon(parts, a, b, 3.32, 3.86, 0.655, 0xffc72c); // yellow line only
        // Half-height platform gates at EVERY station type
        // (underground full-height PSD replaced, per Homan).
        gateRun(a, b, s, 3.42, true, 1);
        if (under) {
          // Plain charcoal station-box wall.
          wallQuad(parts, a, b, 11.44, 11.44, -0.6, 5.8, 0x2b2f33, -1);
          pushQuadN(parts, [
            lateralPoint(a, 3.2, 5.72), lateralPoint(b, 3.2, 5.72),
            lateralPoint(b, 11.44, 5.72), lateralPoint(a, 11.44, 5.72)],
            0x23272b, [0, -1, 0]);
          lightTrough(a, b, s, 7.3, 8.3, 5.64);
        } else {
          ribbon(parts, a, b, 3.6, slabFar + 0.2, 5.1, 0x39505f); // canopy
          lightTrough(a, b, s, 7.6, 8.6, 5.02);
        }
      }
      for (let s = stationChainage - 54; s <= stationChainage + 54; s += 18) {
        const sm = sampleWorldExt(s);
        const rotY = Math.atan2(-sm.hx, -sm.hz);
        const colLat = under ? 10.5 : 14.4;
        const cp = lateralPoint(sm, colLat, 0);
        pushBox(parts, 0.3, under ? 5.1 : 4.5, 0.3,
          cp[0], under ? 3.15 : 2.85, cp[2], 0x7d878f, rotY);
        const cf = lateralPoint(sm, colLat - 0.17, 0);
        texQuad(texParts, [
          [cf[0] - sm.hx * 0.16, 0.63, cf[2] - sm.hz * 0.16],
          [cf[0] + sm.hx * 0.16, 0.63, cf[2] + sm.hz * 0.16],
          [cf[0] + sm.hx * 0.16, under ? 5.7 : 5.1,
            cf[2] + sm.hz * 0.16],
          [cf[0] - sm.hx * 0.16, under ? 5.7 : 5.1,
            cf[2] - sm.hz * 0.16]], STATION_CELLS.stationPole);
        if (Math.round((s - stationChainage) / 18) % 2 === 0) {
          const bp = lateralPoint(sm, under ? 9.8 : 13.2, 0);
          pushBox(parts, 0.7, 0.12, 4.4, bp[0], 1.15, bp[2], 0x2e6f8e, rotY);
        }
      }
      // v57 platform simplification: only platform, yellow line and
      // half-height gates. No furniture/building/stairs/gates/exits.
      for (let s = stationChainage + 9999; s <= stationChainage + 48; s += 24) {
        const sm = sampleWorldExt(s);
        const rotY = Math.atan2(-sm.hx, -sm.hz);
        const seatLat = under ? 9.8 : 12.6;
        const bp = lateralPoint(sm, seatLat, 0);
        // Bench with backrest and legs.
        pushBox(parts, 0.62, 0.1, 3.6, bp[0], 1.12, bp[2], 0x2e6f8e, rotY);
        const bk = lateralPoint(sm, seatLat + 0.42, 0);
        pushBox(parts, 0.09, 0.62, 3.6, bk[0], 1.5, bk[2], 0x2e6f8e, rotY);
        [-1.5, 1.5].forEach(dz => {
          const lp = lateralPoint(sm, seatLat, 0);
          pushBox(parts, 0.5, 0.5, 0.12,
            lp[0] + sm.hx * dz * WORLD_SCALE, 0.88,
            lp[2] + sm.hz * dz * WORLD_SCALE, 0x39434b, rotY);
        });
        // Litter bin + timetable board + lamp post.
        const binP = lateralPoint(sm, under ? 8.6 : 11.4, 0);
        pushBox(parts, 0.42, 0.72, 0.42, binP[0], 1.0, binP[2],
          0x2e9e5b, rotY);
        const bf = lateralPoint(sm, (under ? 8.6 : 11.4) - 0.23, 0);
        texQuad(texParts, [
          [bf[0] - sm.hx * 0.21, 0.64, bf[2] - sm.hz * 0.21],
          [bf[0] + sm.hx * 0.21, 0.64, bf[2] + sm.hz * 0.21],
          [bf[0] + sm.hx * 0.21, 1.36, bf[2] + sm.hz * 0.21],
          [bf[0] - sm.hx * 0.21, 1.36, bf[2] - sm.hz * 0.21]],
          STATION_CELLS.rubbish);
        const ttP = lateralPoint(sm, under ? 10.9 : 14.0, 0);
        pushBox(parts, 0.1, 1.7, 0.1, ttP[0], 1.48, ttP[2], 0x59636b, rotY);
        pushBox(parts, 0.08, 1.05, 1.25, ttP[0], 2.15, ttP[2],
          0xf2f4f6, rotY);
        const lampP = lateralPoint(sm, 6.2, 0);
        pushBox(parts, 0.1, 3.4, 0.1, lampP[0], 2.3, lampP[2],
          0x59636b, rotY);
        pushBox(parts, 0.55, 0.12, 0.24, lampP[0], 4.05, lampP[2],
          0xfff2cc, rotY);
      }
      if (false) {
        // Station building behind the platform + footbridge over
        // both tracks at the station centre + lift shaft.
        const sm0 = sampleWorldExt(stationChainage);
        const rotY0 = Math.atan2(-sm0.hx, -sm0.hz);
        const bld = lateralPoint(sm0, 17.5, 0);
        pushBox(parts, 3.6, 3.4, 26, bld[0], 2.3, bld[2], 0xd8dde1, rotY0);
        pushBox(parts, 4.1, 0.35, 27, bld[0], 4.15, bld[2], 0x39505f, rotY0);
        for (let dz = -11; dz <= 11; dz += 2.75) {
          const wp = lateralPoint(sm0, 15.65, 0);
          pushBox(parts, 0.08, 1.15, 1.7,
            wp[0] + sm0.hx * dz * WORLD_SCALE, 2.65,
            wp[2] + sm0.hz * dz * WORLD_SCALE, 0x22303d, rotY0);
        }
        const smF = sampleWorldExt(stationChainage + fbOffM);
        // Footbridge kept and detailed (Homan): deck well clear of
        // the train (bottom ~7.4), glass parapets + handrails both
        // sides, edge beams, canopy, lighting, stair towers with
        // visible steps down to each platform, pillars/towers all
        // outside the train envelope.
        const fb = lateralPoint(smF, OPP_LATERAL_M / 2, 0);
        pushBox(parts, 17.5, 0.35, 2.6, fb[0], 7.6, fb[2], 0x8d979e, rotY0);
        [-1.32, 1.32].forEach(dzOff => {
          const ex = fb[0] + smF.hx * dzOff, ez = fb[2] + smF.hz * dzOff;
          pushBox(parts, 17.5, 0.5, 0.18, ex, 7.35, ez, 0x6b767e, rotY0);
          pushBox(parts, 17.5, 0.95, 0.08, ex, 8.25, ez, 0x9fc4d4, rotY0);
          pushBox(parts, 17.5, 0.1, 0.16, ex, 8.78, ez, 0xd7dde2, rotY0);
        });
        // Canopy on slim posts + under-deck / canopy lighting.
        [-8, -4, 0, 4, 8].forEach(latOff => {
          const pp = lateralPoint(smF, OPP_LATERAL_M / 2 + latOff * 2, 0);
          [-1.2, 1.2].forEach(dzOff => {
            pushBox(parts, 0.09, 1.5, 0.09,
              pp[0] + smF.hx * dzOff, 8.55, pp[2] + smF.hz * dzOff,
              0x59636b, rotY0);
          });
        });
        pushBox(parts, 17.5, 0.12, 3.0, fb[0], 9.35, fb[2], 0x39505f, rotY0);
        pushBox(parts, 16.5, 0.06, 0.18, fb[0], 9.26,
          fb[2], 0xffe9bb, rotY0);
        pushBox(parts, 16.5, 0.06, 0.14, fb[0], 7.4,
          fb[2], 0xffe9bb, rotY0);
        [13.5, OPP_LATERAL_M - 13.5].forEach(lat => {
          const tp = lateralPoint(smF, lat, 0);
          pushBox(parts, 2.4, 7.6, 3.2, tp[0], 3.8, tp[2], 0xb9c2c9, rotY0);
          pushBox(parts, 2.7, 0.3, 3.5, tp[0], 7.75, tp[2], 0x39505f, rotY0);
          // Stair flight down toward the platform: visible steps.
          const dirToPlatform = lat > 0 ? -1 : 1;
          for (let step = 0; step < 10; step++) {
            const sp = lateralPoint(smF,
              lat + dirToPlatform * (1.6 + step * 0.55), 0);
            pushBox(parts, 0.55, 0.16, 2.2, sp[0],
              7.0 - step * 0.62, sp[2], 0x9aa4ab, rotY0);
          }
          // Stair handrail following the flight.
          const rp = lateralPoint(smF, lat + dirToPlatform * 4.1, 0);
          pushBox(parts, 6.4, 0.08, 0.08, rp[0], 5.6, rp[2],
            0xd7dde2, rotY0, 0, dirToPlatform * 0.85);
        });
        const lift = lateralPoint(sm0, 13.8, 0);
        pushBox(parts, 1.9, 6.4, 1.9, lift[0], 3.2, lift[2], 0x9fc4d4, rotY0);
      }
      if (false) {
        const smC = sampleWorldExt(stationChainage + 40);
        const rotYC = Math.atan2(-smC.hx, -smC.hz);
        const gateLat = under ? 10.2 : 13.8;
        for (let g = -2; g <= 2; g++) {
          const gp = lateralPoint(smC, gateLat, 0);
          const gx = gp[0] + smC.hx * g * 1.1;
          const gz = gp[2] + smC.hz * g * 1.1;
          pushBox(parts, 1.5, 0.95, 0.32, gx, 1.1, gz, 0xb9c2c9, rotYC);
          pushBox(parts, 0.55, 0.7, 0.05,
            gx - smC.hz * 0.2, 1.25, gz + smC.hx * 0.2, 0xf7943e, rotYC);
          const gf = lateralPoint(smC, gateLat - 0.78, 0);
          const fx = gf[0] + smC.hx * g * 1.1;
          const fz = gf[2] + smC.hz * g * 1.1;
          texQuad(texParts, [
            [fx - smC.hx * 0.16, 0.63, fz - smC.hz * 0.16],
            [fx + smC.hx * 0.16, 0.63, fz + smC.hz * 0.16],
            [fx + smC.hx * 0.16, 1.58, fz + smC.hz * 0.16],
            [fx - smC.hx * 0.16, 1.58, fz - smC.hz * 0.16]],
            STATION_CELLS.ticketProcessor);
        }
        const tm = lateralPoint(smC, under ? 10.9 : 14.6, 0);
        pushBox(parts, 0.6, 1.9, 1.1,
          tm[0] + smC.hx * 4.4, 1.58, tm[2] + smC.hz * 4.4, 0x39505f, rotYC);
        const tmf = lateralPoint(smC, (under ? 10.9 : 14.6) - 0.32, 0);
        texQuad(texParts, [
          [tmf[0] + smC.hx * 3.85, 0.63, tmf[2] + smC.hz * 3.85],
          [tmf[0] + smC.hx * 4.95, 0.63, tmf[2] + smC.hz * 4.95],
          [tmf[0] + smC.hx * 4.95, 2.53, tmf[2] + smC.hz * 4.95],
          [tmf[0] + smC.hx * 3.85, 2.53, tmf[2] + smC.hz * 3.85]],
          STATION_CELLS.ticketMachine);
        const esc = lateralPoint(smC, under ? 11.3 : 14.9, 0);
        texQuad(texParts, [
          [esc[0] - smC.hx * 6.5, 0.63, esc[2] - smC.hz * 6.5],
          [esc[0] - smC.hx * 3.5, 0.63, esc[2] - smC.hz * 3.5],
          [esc[0] - smC.hx * 3.5, 3.1, esc[2] - smC.hz * 3.5],
          [esc[0] - smC.hx * 6.5, 3.1, esc[2] - smC.hz * 6.5]],
          STATION_CELLS.escalator);
        // Hanging pictogram signs + clock.
        [[-18, STATION_CELLS.signExit], [0, STATION_CELLS.signTrain],
         [18, STATION_CELLS.signTickets],
         [-36, STATION_CELLS.clock]].forEach(([off, cell]) => {
          const sm = sampleWorldExt(stationChainage + off);
          const p = lateralPoint(sm, 8.4, 0);
          texQuad(texParts, [
            [p[0] - sm.hx * 0.55, 3.35, p[2] - sm.hz * 0.55],
            [p[0] + sm.hx * 0.55, 3.35, p[2] + sm.hz * 0.55],
            [p[0] + sm.hx * 0.55, 4.45, p[2] + sm.hz * 0.55],
            [p[0] - sm.hx * 0.55, 4.45, p[2] - sm.hz * 0.55]], cell);
        });
        if (!under) {
          const lf = lateralPoint(sampleWorldExt(stationChainage), 12.82, 0);
          const sm0 = sampleWorldExt(stationChainage);
          texQuad(texParts, [
            [lf[0] - sm0.hx * 0.8, 0.63, lf[2] - sm0.hz * 0.8],
            [lf[0] + sm0.hx * 0.8, 0.63, lf[2] + sm0.hz * 0.8],
            [lf[0] + sm0.hx * 0.8, 3.2, lf[2] + sm0.hz * 0.8],
            [lf[0] - sm0.hx * 0.8, 3.2, lf[2] - sm0.hz * 0.8]],
            STATION_CELLS.liftDoor);
        }
      }

      // ----- complete station: opposite platform, concourse bridge,
      // stairs/escalators, exits, name walls (all station types) -----
      {
        const slabFar2 = slabFarM;
        for (let s2 = stationChainage - HALF_LEN; s2 < stationChainage + HALF_LEN; s2 += STEP_P) {
          const a = sampleWorldExt(s2), b = sampleWorldExt(s2 + STEP_P);
          const oLat = OPP_LATERAL_M; // opposite track centre
          if (layout === 'island') {
            // Island platform between the tracks: slab from the
            // opposite edge (oLat+3.2) to our left edge (-3.2),
            // yellow edges + half gates on BOTH faces, canopy over.
            ribbon(parts, a, b, oLat + 3.2, -3.2, 0.63, 0xb2b8bd);
            ribbon(parts, a, b, oLat + 3.34, oLat + 3.88, 0.655, 0xffc72c);
            ribbon(parts, a, b, -3.88, -3.34, 0.655, 0xffc72c);
            wallQuad(parts, a, b, oLat + 3.2, oLat + 3.2, -0.5, 0.63,
              0x8d979e, 1);
            wallQuad(parts, a, b, -3.2, -3.2, -0.5, 0.63, 0x8d979e, -1);
            edgeDetail(a, b, s2, oLat + 3.2, 1);
            edgeDetail(a, b, s2, -3.2, -1);
            gateRun(a, b, s2, oLat + 3.42, false, 1);
            gateRun(a, b, s2, -3.42, false, -1);
            ribbon(parts, a, b, oLat + 3.0, -3.0, 5.1, 0x39505f);
            lightTrough(a, b, s2, -5.1, -4.1, 5.02);
            wallQuad(parts, a, b, -3.05, -3.05, 2.9, 3.35, 0x53b7e8, -1);
          } else {
            // Opposite side platform (mirrored) + half gates.
            ribbon(parts, a, b, oLat - slabFar2, oLat - 3.2, 0.63,
              under ? 0x40464c : 0xaeb6bc);
            ribbon(parts, a, b, oLat - 3.86, oLat - 3.32, 0.655, 0xffc72c);
            wallQuad(parts, a, b, oLat - 3.2, oLat - 3.2, -0.5, 0.63,
              0x8d979e, 1);
            edgeDetail(a, b, s2, oLat - 3.2, -1);
            gateRun(a, b, s2, oLat - 3.42, false, -1);
            if (under) {
              wallQuad(parts, a, b, oLat - 11.44, oLat - 11.44, -0.6, 5.8,
                0x2b2f33, 1);
              pushQuadN(parts, [
                lateralPoint(a, oLat - 11.44, 5.72),
                lateralPoint(b, oLat - 11.44, 5.72),
                lateralPoint(b, oLat - 3.2, 5.72),
                lateralPoint(a, oLat - 3.2, 5.72)], 0x23272b, [0, -1, 0]);
              lightTrough(a, b, s2, oLat - 8.3, oLat - 7.3, 5.64);
            } else {
              ribbon(parts, a, b, oLat - slabFar2 - 0.2, oLat - 3.6, 5.1,
                0x39505f);
              lightTrough(a, b, s2, oLat - 8.6, oLat - 7.6, 5.02);
            }
            wallQuad(parts, a, b, oLat - (under ? 11.3 : slabFar2 - 0.1),
              oLat - (under ? 11.3 : slabFar2 - 0.1), 2.9, 3.35,
              0x53b7e8, 1);
          }
          wallQuad(parts, a, b, under ? 11.3 : slabFar2 - 0.1,
            under ? 11.3 : slabFar2 - 0.1, 2.9, 3.35, 0x53b7e8, -1);
        }
        // Concourse bridge deck over both tracks at centre + parapets,
        // ceiling beams, gate line and ticket machines on the deck.
        const sm0 = sampleWorldExt(stationChainage + deckOffM);
        if (false) {
        const rot0 = Math.atan2(-sm0.hx, -sm0.hz);
        // Deck spans platform edge to platform edge only:
        // lat slabFar2 .. OPP-slabFar2 (metres) x WORLD_SCALE.
        const deckW = (slabFar2 * 2 + Math.abs(OPP_LATERAL_M)) * WORLD_SCALE;
        const deckC = lateralPoint(sm0, OPP_LATERAL_M / 2, 0);
        pushBox(parts, deckW, 0.4, 7, deckC[0], under ? 6.4 : 7.4, deckC[2],
          0xb9c2c9, rot0);
        [-3.4, 3.4].forEach(dz => {
          pushBox(parts, deckW, 1.0, 0.15,
            deckC[0] + sm0.hx * dz * WORLD_SCALE, (under ? 6.4 : 7.4) + 0.7,
            deckC[2] + sm0.hz * dz * WORLD_SCALE, 0x9fc4d4, rot0);
        });
        for (let g = -4; g <= 4; g++) {
          const gp = lateralPoint(sm0, 10.5, 0);
          pushBox(parts, 1.5, 0.95, 0.32,
            gp[0] + sm0.hx * g * 1.1, (under ? 6.4 : 7.4) + 0.68,
            gp[2] + sm0.hz * g * 1.1, 0xb9c2c9, rot0);
        }
        }
        if (false) stairOffsM.forEach(() => {});
        if (false) { // Stair + escalator towers removed v57
        // stepped flights rising to concourse level with side walls.
        stairOffsM.forEach(off => {
          [8.8, layout === 'island' ? OPP_LATERAL_M / 2
            : OPP_LATERAL_M - 8.8].forEach(lat => {
            for (let st = 0; st < 12; st++) {
              const sm = sampleWorldExt(stationChainage + off + st * 0.9);
              const pp = lateralPoint(sm, lat, 0);
              pushBox(parts, 2.2, 0.28, 0.95, pp[0],
                0.8 + st * 0.42, pp[2], 0x9aa4ac,
                Math.atan2(-sm.hx, -sm.hz));
            }
            const smT = sampleWorldExt(stationChainage + off + 12);
            const tp = lateralPoint(smT, lat, 0);
            pushBox(parts, 2.6, 5.6, 3.4, tp[0], 3.4, tp[2], 0xc3ccd2,
              Math.atan2(-smT.hx, -smT.hz));
            pushBox(parts, 2.9, 0.3, 3.7, tp[0], 6.35, tp[2], 0x39505f,
              Math.atan2(-smT.hx, -smT.hz));
            // Exit sign panel on tower.
            const ep = lateralPoint(smT, lat + (lat > 0 ? -1.36 : 1.36), 0);
            texQuad(texParts, [
              [ep[0] - smT.hx * 0.8, 4.6, ep[2] - smT.hz * 0.8],
              [ep[0] + smT.hx * 0.8, 4.6, ep[2] + smT.hz * 0.8],
              [ep[0] + smT.hx * 0.8, 5.9, ep[2] + smT.hz * 0.8],
              [ep[0] - smT.hx * 0.8, 5.9, ep[2] - smT.hz * 0.8]],
              STATION_CELLS.signExit);
          });
        });
        }
        // Platform end walls (Homan: must NOT protrude into the
        // track). Each wall spans ONLY its platform width:
        // own lat 3.2..slabFar2, opposite mirrored, island
        // oLat+3.2..-3.2 — centre/width in metres x WORLD_SCALE,
        // so no part enters either track/train envelope
        // (|lat| < 3.2 own, |lat-OPP| < 3.2 opposite). Both ends,
        // both platforms, all station types. Low parapet + ramp
        // slope instead of a full-height slab across the tracks.
        [-HALF_LEN, HALF_LEN].forEach(off => {
          const sm = sampleWorldExt(stationChainage + off);
          const rotE = Math.atan2(-sm.hx, -sm.hz);
          const endWall = (latA, latB) => {
            const midLat = (latA + latB) / 2;
            const widthU = Math.abs(latB - latA) * WORLD_SCALE;
            const pp = lateralPoint(sm, midLat, 0);
            pushBox(parts, widthU, under ? 5.1 : 1.15, 0.35,
              pp[0], under ? 3.18 : 1.2, pp[2],
              under ? 0x2b2f33 : 0xb9c2c9, rotE);
            // Sloped ramp toe on the platform side of the wall.
            const rp = lateralPoint(sm, midLat, 0);
            pushBox(parts, widthU, 0.14, 1.7,
              rp[0] - sm.hx * Math.sign(off) * 0.85, 0.72,
              rp[2] - sm.hz * Math.sign(off) * 0.85,
              under ? 0x40464c : 0x9aa4ab, rotE,
              Math.sign(off) * 0.32);
          };
          endWall(3.2, slabFar2);
          if (layout === 'island') endWall(OPP_LATERAL_M + 3.2, -3.2);
          else endWall(OPP_LATERAL_M - slabFar2, OPP_LATERAL_M - 3.2);
        });
      }
      const mesh = mergedMesh(parts, vcMat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      osmGroup.add(mesh);
      const signs = [-24, 28].map(offset => {
        const sm = sampleWorldExt(stationChainage + offset);
        const sign = new THREE.Mesh(
          new THREE.PlaneGeometry(7.8, 1.46), platformSignMat);
        const p = lateralPoint(sm, under ? 11.14 : 11.0, 3.9);
        sign.position.set(p[0], p[1], p[2]);
        sign.rotation.y = Math.atan2(sm.hz, -sm.hx);
        sign.visible = false;
        osmGroup.add(sign);
        return sign;
      });
      // Hanging station sign, next-train indicator, exit sign, ad box.
      const hangAt = (offset, lat, y, w, h, mat) => {
        const sm = sampleWorldExt(stationChainage + offset);
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
        const p = lateralPoint(sm, lat, y);
        plane.position.set(p[0], p[1], p[2]);
        plane.rotation.y = Math.atan2(sm.hz, -sm.hx);
        plane.visible = false;
        osmGroup.add(plane);
        signs.push(plane);
      };
      hangAt(-6, 8.4, 3.75, 5.2, 0.98, platformSignMat);
      hangAt(14, 8.4, 3.75, 4.6, 0.8,
        new THREE.MeshBasicMaterial({ map: pidsTex, side: THREE.DoubleSide }));
      const stationTexMesh = texMesh(texParts);
      stationTexMesh.visible = false;
      osmGroup.add(stationTexMesh);
      signs.push(stationTexMesh);
      platformMeshes.push({ mesh, signs, stationIndex,
        chainageM: stationChainage, under, layout });
    });
    snapChainage = true;
    updateOsmCulling(true);
  }
  let lastCullChainage = -1e9;
  let lastCullKey = '';
  function updateOsmCulling(force) {
    const cullKey = qualityTier + '|' + skyState.night;
    if (!force && cullKey === lastCullKey &&
        Math.abs(chainageM - lastCullChainage) < 25) return;
    lastCullChainage = chainageM;
    lastCullKey = cullKey;
    const tier = QUALITY_TIERS[qualityTier];
    // In the gov pilot the extended fog reveals further, so base
    // chunks (track, roads, OSM buildings) and bridges stream to
    // 900 m; elsewhere the quality-tier window applies.
    const baseAhead = govLodActive && qualityTier !== 'low'
      ? Math.max(tier.osmAheadM, 900) : tier.osmAheadM;
    const baseBehind = govLodActive && qualityTier !== 'low'
      ? Math.max(tier.osmBehindM, 900) : tier.osmBehindM;
    osmChunks.forEach(c => {
      const inWindow =
        c.centreM + c.halfM > chainageM - baseBehind &&
        c.centreM - c.halfM < chainageM + baseAhead;
      c.mesh.visible = inWindow;
      // Gov LOD by nearest-edge distance from the train: fine
      // within 1 km, coarse beyond, alpha-hash cross-fade across
      // 950-1050 m. Coarse streams to 1.8 km as skyline. Low
      // quality keeps the OSM fallback layer instead.
      const govOn = !!(c.govFineMesh || c.govCoarseMesh) &&
        qualityTier !== 'low';
      const edgeDistM = Math.max(0,
        Math.abs(c.centreM - chainageM) - c.halfM);
      const govInRange = govOn && edgeDistM <= GOV_COARSE_RANGE_M;
      const fineW = govInRange
        ? THREE.MathUtils.clamp(
            (GOV_LOD_SWITCH_M + GOV_LOD_FADE_M / 2 - edgeDistM) /
              GOV_LOD_FADE_M, 0, 1)
        : 0;
      if (c.govFineMesh) {
        c.govFineMesh.visible = govInRange && fineW > 0;
        c.govFineMesh.material.opacity = fineW;
      }
      if (c.govCoarseMesh) {
        c.govCoarseMesh.visible = govInRange && fineW < 1;
        c.govCoarseMesh.material.opacity = 1 - fineW;
      }
      if (c.pilotMesh) c.pilotMesh.visible = inWindow && !govOn;
      // Detail/glow layers only near the train (perf): off on low
      // tier, lit windows/signals at night.
      const nearWindow =
        c.centreM + c.halfM > chainageM - 480 &&
        c.centreM - c.halfM < chainageM + 480;
      if (c.detailMesh) c.detailMesh.visible = nearWindow;
      if (c.glowMesh) c.glowMesh.visible = nearWindow && skyState.night;
      // Bridges: cover the visible window on every tier incl. low
      // so a bridge never pops in late. One merged mesh/chunk.
      if (c.bridgeMesh) c.bridgeMesh.visible =
        c.centreM + c.halfM > chainageM - baseBehind &&
        c.centreM - c.halfM < chainageM + baseAhead;
    });
  }
  async function loadOsmScenery(routeId) {
    osmRouteId = routeId;
    if (String(routeId).startsWith('hyp')) {
      // Concept tube line: no OSM dataset, original tube world.
      osmActive = false; alignmentActive = false;
      osmGroup.visible = false;
      applyAlignmentVisibility();
      return;
    }
    if (routeDataCache[routeId]) {
      const cached = routeDataCache[routeId];
      buildWorld(cached.align, cached.osm, cached.gov);
      osmActive = true;
      alignmentActive = true;
      osmGroup.visible = true;
      applyAlignmentVisibility();
      return;
    }
    try {
      const govPromise = routeId === 'eal-huh-tap'
        ? fetch('data/gov3d-eal-huh-kot.json').then(r => r.ok ? r.json() : null).catch(() => null)
        : Promise.resolve(null);
      const [alignRes, osmRes, gov] = await Promise.all([
        fetch('data/align-' + routeId + '.json'),
        fetch('data/osm-' + routeId + '.json'),
        govPromise
      ]);
      if (!alignRes.ok) throw new Error('align HTTP ' + alignRes.status);
      if (!osmRes.ok) throw new Error('osm HTTP ' + osmRes.status);
      const align = await alignRes.json();
      const osm = await osmRes.json();
      routeDataCache[routeId] = { align, osm, gov };
      if (osmRouteId !== routeId) return;
      buildWorld(align, osm, gov);
      osmActive = true;
      alignmentActive = true;
      osmGroup.visible = true;
      applyAlignmentVisibility();
    } catch (err) {
      // No bundled dataset for this line: keep procedural scenery, honestly.
      osmActive = false;
      alignmentActive = false;
      osmGroup.visible = false;
      applyAlignmentVisibility();
      console.warn('OSM alignment unavailable for', routeId, err);
    }
  }
  // Straight fallback infrastructure and procedural scenery hide while
  // the real alignment world is active.
  function applyAlignmentVisibility() {
    const hyp = isHyperloop();
    straightTrack.visible = !alignmentActive && !hyp;
    sleepers.visible = !alignmentActive && !hyp;
    poleMesh.visible = !alignmentActive && !hyp;
    hyperloopTube.visible = hyp || journey.env === 'hyperloop';
    hyperloopTunnel.visible = hyperloopTube.visible;
    if (hyp) {
      sea.visible = false; bridge.visible = false;
      containers.visible = false; buildingMesh.visible = false;
      treeTrunks.visible = treeCrowns.visible = false;
      hillMesh.visible = false;
    }
    if (alignmentActive) {
      sea.visible = false;
      bridge.visible = false;
      containers.visible = false;
      buildingMesh.visible = false;
      treeTrunks.visible = treeCrowns.visible = false;
      hillMesh.visible = false;
    }
  }
  // Transform for an object sitting on the alignment at chainage s
  // (station platform, arriving train, opposite train), expressed in
  // scene space relative to the train at the origin.
  function alignmentTransform(s, lateralM) {
    const cur = currentSample || sampleWorld(chainageM);
    const target = sampleWorld(Math.max(0, Math.min(alignment.lengthM, s)));
    const p = lateralPoint(target, lateralM || 0, 0);
    const dx = p[0] - cur.x, dz = p[2] - cur.z;
    const phi = Math.atan2(cur.hx, -cur.hz);
    const cos = Math.cos(phi), sin = Math.sin(phi);
    return {
      x: dx * cos + dz * sin,
      y: target.elevY - cur.elevY,
      z: -dx * sin + dz * cos,
      rotY: Math.atan2(-target.hx, -target.hz) - Math.atan2(-cur.hx, -cur.hz),
      type: target.type
    };
  }

  // ----- carriage interior (default view: close to the window) -----
  // All static interior geometry merged into one vertex-coloured mesh;
  // straps are one InstancedMesh. DOM overlay already carries the main
  // PIDS/timer, so 3D interior cues stay minimal and cheap.
  const interior = new THREE.Group();
  const interiorAccentMat = flatMat({ color: 0x53b7e8 });
  const wallMat = flatMat({ color: 0xe8e4da, side: THREE.DoubleSide,
    emissive: 0x3a352c, emissiveIntensity: 0.55 });
  // Warm cabin fill via emissive instead of a point light (zero light cost).
  const interiorMat = flatMat({ vertexColors: true,
    emissive: 0x35302a, emissiveIntensity: 0.5 });
  const ceilingLightMat = flatMat({
    color: 0xfff6e0, emissive: 0xffe9bb, emissiveIntensity: 0.55 });
  const doorLightMat = flatMat({
    color: 0x332200, emissive: 0xffaa00, emissiveIntensity: 0.05 });

  function roundedRectPath(path, x, y, w, h, r) {
    path.moveTo(x + r, y);
    path.lineTo(x + w - r, y); path.quadraticCurveTo(x + w, y, x + w, y + r);
    path.lineTo(x + w, y + h - r); path.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    path.lineTo(x + r, y + h); path.quadraticCurveTo(x, y + h, x, y + h - r);
    path.lineTo(x, y + r); path.quadraticCurveTo(x, y, x + r, y);
    return path;
  }
  function sideWall() {
    const shape = new THREE.Shape();
    shape.moveTo(-8.6, 0.9); shape.lineTo(8.6, 0.9);
    shape.lineTo(8.6, 3.62); shape.lineTo(-8.6, 3.62); shape.closePath();
    [-4.7, 0, 4.7].forEach(cz => {
      shape.holes.push(roundedRectPath(new THREE.Path(), cz - 1.75, 1.98, 3.5, 1.3, 0.3));
    });
    // curveSegments low: window corners need few segments at this size.
    const geo = new THREE.ExtrudeGeometry(shape,
      { depth: 0.09, bevelEnabled: false, curveSegments: 4 });
    const mesh = new THREE.Mesh(geo, wallMat);
    mesh.rotation.y = Math.PI / 2;
    return mesh;
  }
  const windowWall = sideWall();
  windowWall.position.x = 1.36;
  interior.add(windowWall);
  const farWall = sideWall();
  farWall.position.x = -1.45;
  interior.add(farWall);
  // Procedural interior parts hidden when the model interior loads;
  // straps, PIDS and posters stay as supplements.
  const proceduralInterior = [windowWall, farWall];

  {
    const parts = [];
    // window frames (no transparent glass layer: saves full-screen blending)
    [1.4, -1.4].forEach(wx => [-4.7, 0, 4.7].forEach(cz => {
      pushBox(parts, 0.1, 0.09, 3.66, wx, 3.34, cz, 0x3a454e);
      pushBox(parts, 0.1, 0.09, 3.66, wx, 1.92, cz, 0x3a454e);
      [-1.79, 1.79].forEach(dz =>
        pushBox(parts, 0.1, 1.42, 0.09, wx, 2.63, cz + dz, 0x3a454e));
    }));
    pushBox(parts, 2.9, 0.08, 17.2, 0, 0.92, 0, 0x4b5560);   // floor
    pushBox(parts, 2.9, 0.08, 17.2, 0, 3.64, 0, 0xf0ece2);   // ceiling
    // bench seats both sides
    [[1.08, 1], [-1.08, -1]].forEach(([sideX, facing]) => {
      pushBox(parts, 0.52, 0.13, 14.4, sideX, 1.34, 0, 0x1f6f7a);
      pushBox(parts, 0.11, 0.62, 14.4, sideX + facing * 0.27, 1.68, 0, 0x1f6f7a, 0, 0, facing * 0.1);
      [-6.4, 6.4].forEach(z =>
        pushBox(parts, 0.54, 0.15, 1.46, sideX, 1.35, z, 0xd96c2c));
      pushBox(parts, 0.46, 0.42, 14.6, sideX, 1.08, 0, 0xd8d2c6);
    });
    // poles and handrails
    [-2.35, 2.35].forEach(z => [0.92, -0.92].forEach(x =>
      pushBox(parts, 0.07, 2.66, 0.07, x, 2.27, z, 0xb8bfc4)));
    [0.02, -0.78].forEach(x =>
      pushBox(parts, 0.064, 0.064, 15.6, x, 3.16, 0, 0xb8bfc4));
    // sliding doors both ends of both side walls (360-degree view)
    [1.38, -1.38].forEach(wx => [-7.35, 7.35].forEach(z => {
      [-0.34, 0.34].forEach(dz => {
        pushBox(parts, 0.07, 2.42, 0.66, wx, 2.15, z + dz, 0xd9d5ca);
        pushBox(parts, 0.04, 0.85, 0.4, wx * 0.964, 2.62, z + dz, 0x14202c);
      });
    }));
    // end walls with gangway doors
    [-8.6, 8.6].forEach(z => {
      pushBox(parts, 2.9, 2.72, 0.1, 0, 2.27, z, 0xe8e4da);
      pushBox(parts, 1.05, 2.15, 0.06, 0, 2.0, z + (z > 0 ? -0.07 : 0.07), 0xcac4b6);
      pushBox(parts, 0.62, 0.95, 0.04, 0, 2.55, z + (z > 0 ? -0.11 : 0.11), 0x14202c);
    });
    pushBox(parts, 0.09, 0.52, 3.1, 1.3, 3.32, 0, 0x1c262e); // PIDS housing
    pushBox(parts, 0.09, 0.52, 3.1, -1.3, 3.32, 0, 0x1c262e);
    const procMesh = mergedMesh(parts, interiorMat);
    proceduralInterior.push(procMesh);
    interior.add(procMesh);
  }
  // route-colour accent strip + door stripes (colour changes per route)
  {
    const accentParts = [];
    [1.34, -1.34].forEach(wx => {
      pushBox(accentParts, 0.05, 0.14, 17.2, wx, 3.44, 0, 0xffffff);
      [-7.35, 7.35].forEach(z =>
        pushBox(accentParts, 0.05, 0.16, 1.4, wx, 1.52, z, 0xffffff));
    });
    const accentMesh = mergedMesh(accentParts,
      flatMat({ color: 0x53b7e8, vertexColors: true }));
    proceduralInterior.push(accentMesh);
    interior.add(accentMesh);
    // keep a handle for route colour updates
    interior.userData.accentMat = interior.children[interior.children.length - 1].material;
  }
  // ceiling light strips + door indicator lamps (emissive, merged)
  {
    const lightParts = [];
    [-0.55, 0.55].forEach(x =>
      pushBox(lightParts, 0.34, 0.04, 16.4, x, 3.58, 0, 0xffffff));
    const lightMesh = mergedMesh(lightParts,
      flatMat({ color: 0xfff6e0, emissive: 0xffe9bb, emissiveIntensity: 0.55, vertexColors: true }));
    proceduralInterior.push(lightMesh);
    interior.add(lightMesh);
    interior.userData.ceilingLightMat =
      interior.children[interior.children.length - 1].material;
    const lampParts = [];
    [1.33, -1.33].forEach(wx => [-7.35, 7.35].forEach(z =>
      pushBox(lampParts, 0.06, 0.09, 0.5, wx, 3.44, z, 0xffffff)));
    const lampMesh = mergedMesh(lampParts, doorLightMat);
    proceduralInterior.push(lampMesh);
    interior.add(lampMesh);
  }
  // hanging straps: one merged geometry, instanced, sway via matrices
  const strapData = [];
  for (let n = 0; n < 12; n++) {
    const z = -6.6 + n * 1.2;
    [0.02, -0.78].forEach(x =>
      strapData.push({ x, z, phase: n * 0.7 + (x > 0 ? 0 : 2.1) }));
  }
  const strapMesh = (() => {
    const parts = [];
    pushBox(parts, 0.035, 0.34, 0.07, 0, -0.17, 0, 0x8a939b);
    pushBox(parts, 0.04, 0.2, 0.04, 0, -0.44, -0.07, 0xf2f0ea);
    pushBox(parts, 0.04, 0.2, 0.04, 0, -0.44, 0.07, 0xf2f0ea);
    pushBox(parts, 0.04, 0.04, 0.18, 0, -0.55, 0, 0xf2f0ea);
    const inst = new THREE.InstancedMesh(buildMerged(parts), vcMat, strapData.length);
    inst.frustumCulled = false;
    interior.add(inst);
    return inst;
  })();
  function layoutStraps(amp) {
    // Model carriage is longer/lower than the procedural one: spread
    // straps along the car and hang them below its ceiling (~3.03),
    // otherwise they poke through the roof as dark floating blocks.
    const loaded = trainModelInfo.loaded;
    strapData.forEach((st, i) => {
      dummy.position.set(
        loaded ? (st.x > 0 ? 0.45 : -0.45) : st.x,
        loaded ? 2.98 : 3.16,
        loaded ? st.z * 1.85 : st.z);
      dummy.rotation.set(
        Math.sin(elapsed * 1.9 + st.phase) * amp, 0,
        Math.cos(elapsed * 1.55 + st.phase) * amp * 0.55);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      strapMesh.setMatrixAt(i, dummy.matrix);
    });
    strapMesh.instanceMatrix.needsUpdate = true;
  }

  const posterTex = canvasTexture(256, 340, (g, w, h) => {
    g.fillStyle = '#0c2440'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#53b7e8'; g.fillRect(0, 0, w, 14);
    g.fillStyle = '#ffffff';
    g.font = '800 40px Arial, sans-serif';
    g.fillText('NEXT', 28, 92);
    g.fillText('FOCUS', 28, 140);
    g.font = '700 34px "PingFang HK", "Microsoft JhengHei", sans-serif';
    g.fillText('下一站', 28, 216);
    g.fillText('專注', 28, 264);
    g.font = '600 20px Arial, sans-serif';
    g.fillStyle = '#b9d6ea';
    g.fillText('5-60 MINUTES', 28, 308);
  });
  [1.33, -1.33].forEach(wx => [-2.35, 2.35].forEach(z => {
    const poster = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 1.22),
      new THREE.MeshBasicMaterial({ map: posterTex }));
    poster.rotation.y = wx > 0 ? -Math.PI / 2 : Math.PI / 2;
    poster.position.set(wx, 2.62, z);
    proceduralInterior.push(poster);
    interior.add(poster);
  }));

  const pidsCanvas = document.createElement('canvas');
  pidsCanvas.width = 1024; pidsCanvas.height = 176;
  const pidsTex = new THREE.CanvasTexture(pidsCanvas);
  pidsTex.colorSpace = THREE.SRGBColorSpace;
  let pidsKey = '';
  function drawPids(label, zh, en, color, nextZh, nextEn) {
    const key = label + zh + en + color + (nextZh || '') + (nextEn || '');
    if (key === pidsKey) return;
    pidsKey = key;
    const g = pidsCanvas.getContext('2d');
    g.fillStyle = '#0a1622'; g.fillRect(0, 0, 1024, 176);
    g.fillStyle = color; g.fillRect(0, 0, 1024, 18);
    g.fillStyle = '#8fb8d8';
    g.font = '700 40px "PingFang HK", "Microsoft JhengHei", sans-serif';
    g.fillText(label, 36, 78);
    if (nextZh) {
      // Next station always shown separately, explicitly labelled, so
      // the main sign can stay on the current/departure station.
      g.textAlign = 'right';
      g.fillStyle = '#ffd75e';
      g.font = '700 42px "PingFang HK", "Microsoft JhengHei", sans-serif';
      g.fillText('下一站 ' + nextZh, 988, 78);
      g.textAlign = 'left';
    }
    g.fillStyle = '#ffffff';
    g.font = '800 76px "PingFang HK", "Microsoft JhengHei", sans-serif';
    g.fillText(zh, 36, 158);
    const zhW = g.measureText(zh).width;
    g.font = '600 44px Arial, sans-serif';
    g.fillStyle = '#c8dcea';
    g.fillText(en, 64 + zhW, 158);
    pidsTex.needsUpdate = true;
  }
  const pidsFace = new THREE.Mesh(new THREE.PlaneGeometry(2.96, 0.5),
    new THREE.MeshBasicMaterial({ map: pidsTex }));
  pidsFace.rotation.y = -Math.PI / 2;
  pidsFace.position.set(1.245, 3.32, 0);
  interior.add(pidsFace);
  const pidsFaceFar = pidsFace.clone();
  pidsFaceFar.rotation.y = Math.PI / 2;
  pidsFaceFar.position.x = -1.245;
  interior.add(pidsFaceFar);
  // ----- in-carriage LCD screens above the doors -----
  // Wide dynamic displays like Q-train/R-train: dedicated route
  // map with station dots, interchange markers and exit-side
  // indication. It stays on the route map at all times; door
  // safety wording is a slim banner along the bottom edge while
  // dwelling/closing, never a full-screen takeover. The square
  // displays between doorways carry the focus countdown instead.
  // Two canvas textures (platform side / other side), one merged
  // mesh per car per side. Original layout, no operator logo or
  // copied artwork.
  const lcdCanvases = [document.createElement('canvas'),
    document.createElement('canvas')];
  lcdCanvases.forEach(c => { c.width = 1024; c.height = 256; });
  const lcdTex = lcdCanvases.map(c => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  });
  let lcdKey = '';
  let lcdPending = [];
  let lcdMode = 'route';
  function drawLcd(sideIndex) {
    const g = lcdCanvases[sideIndex].getContext('2d');
    const stations = journey.stations || [];
    const color = journey.color || '#53B7E8';
    const exitThisSide = (journey.platformSide || 'right') ===
      (sideIndex === 0 ? 'right' : 'left');
    const exitZh = exitThisSide ? '請在此側下車' : '請在另一側下車';
    const exitEn = exitThisSide ? 'Please exit this side'
      : 'Please exit on the other side';
    g.fillStyle = '#f4f7f9'; g.fillRect(0, 0, 1024, 256);
    g.fillStyle = color; g.fillRect(0, 0, 1024, 10);
    const n = stations.length;
    if (n >= 2) {
      const x0 = 70, x1 = 954, y = 126;
      const cur = Math.max(0, Math.min(n - 1, journey.currentIndex || 0));
      const nxt = Math.max(0, Math.min(n - 1,
        journey.nextIndex != null ? journey.nextIndex : cur));
      const sx = i => x0 + (x1 - x0) * (i / (n - 1));
      g.lineWidth = 12; g.lineCap = 'round';
      g.strokeStyle = '#c3ccd2';
      g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
      g.strokeStyle = color;
      g.beginPath(); g.moveTo(x0, y); g.lineTo(sx(Math.max(cur, nxt)), y);
      g.stroke();
      stations.forEach((st, i) => {
        const x = sx(i);
        const done = i < cur || (i === cur && journey.phase === 'dwell');
        const emphasised = i === cur || i === nxt;
        (st.interchange || []).slice(0, 2).forEach((ic, k) => {
          g.fillStyle = ic.color;
          const w = Math.max(54, ic.zh.length * 24 + 14);
          g.beginPath();
          g.roundRect(x - w / 2, 30 + k * 32, w, 27, 8);
          g.fill();
          g.fillStyle = '#ffffff';
          g.font = '700 19px "PingFang HK", "Microsoft JhengHei", sans-serif';
          g.textAlign = 'center';
          g.fillText(ic.zh, x, 50 + k * 32);
        });
        g.beginPath();
        g.arc(x, y, emphasised ? 17 : 11, 0, Math.PI * 2);
        g.fillStyle = done || emphasised ? '#ffd75e' : '#ffffff';
        g.fill();
        g.lineWidth = emphasised ? 6 : 4;
        g.strokeStyle = emphasised ? '#12222f' : color;
        g.stroke();
        g.textAlign = 'center';
        g.fillStyle = emphasised ? '#12222f' : '#5b6b78';
        g.font = (emphasised ? '800 30px' : '700 24px') +
          ' "PingFang HK", "Microsoft JhengHei", sans-serif';
        g.fillText(st.zh, x, y + 50);
        g.font = '600 17px Arial, sans-serif';
        g.fillText(st.en, x, y + 74);
      });
    }
    g.textAlign = 'right';
    g.fillStyle = '#12222f';
    g.font = '800 27px "PingFang HK", "Microsoft JhengHei", sans-serif';
    g.fillText(exitZh, 996, 40);
    g.font = '600 19px Arial, sans-serif';
    g.fillStyle = '#5b6b78';
    g.fillText(exitEn, 996, 66);
    // Slim door-safety banner; the route map above stays visible.
    const closing = doorTarget === 0 && doorAmount > 0.01;
    const dwelling = journey.phase === 'dwell' ||
      journey.mode === 'boarding' || journey.mode === 'arrived';
    if (closing || dwelling) {
      g.fillStyle = closing ? '#f2b705' : '#8bc34a';
      g.fillRect(0, 212, 1024, 44);
      g.fillStyle = '#12222f';
      g.textAlign = 'center';
      g.font = '700 28px "PingFang HK", "Microsoft JhengHei", sans-serif';
      g.fillText(closing
        ? '請勿靠近車門  Please stand back from the doors'
        : '請小心月台空隙  Please mind the gap', 512, 243);
    }
    g.textAlign = 'left';
    lcdTex[sideIndex].needsUpdate = true;
  }
  function updateLcd(force) {
    // Wide screen is route-map only (Homan: 長屏放路線圖).
    lcdMode = 'route';
    const closing = doorTarget === 0 && doorAmount > 0.01;
    const dwelling = journey.phase === 'dwell' ||
      journey.mode === 'boarding' || journey.mode === 'arrived';
    const key = [closing, dwelling, journey.currentIndex, journey.nextIndex,
      journey.stationZh, journey.color, journey.phase,
      (journey.stations || []).length].join('|');
    if (!force && key === lcdKey) return;
    lcdKey = key;
    // Spread the two 1024px canvas redraws + texture uploads over
    // two frames: doing both in the boarding-transition frame was
    // a visible hitch on phone GPUs.
    lcdPending = [0, 1];
  }
  // Screen quads above each doorway, both sides, merged per car.
  const lcdMeshes = [];
  carMeshes.forEach((cm, carIndex) => {
    [1, -1].forEach(sideSign => {
      const pos = [], uv = [], idx = [];
      // Actual doorway centres in car-local z (exterior shell gaps);
      // rear car is mirrored. Old guessed positions sat ~0.66 units
      // off the doorways.
      const doorLocalZ = carIndex === 0
        ? [-10.04, -4.52, 1.0, 6.53, 12.05]
        : [-12.05, -6.53, -1.0, 4.52, 10.04];
      doorLocalZ.forEach(dz => {
        const xBot = sideSign * 1.32, xTop = sideSign * 1.28;
        const y0 = 2.84, y1 = 3.14, hw = 1.05;
        const base = pos.length / 3;
        // Near-flush vertical quad against the wall above the doorway.
        // The old strongly slanted quad (top edge 0.5 units inside
        // the carriage) cut across the window-seat camera as a
        // giant plane; keep protrusion under 0.1 units.
        const corners = sideSign > 0
          ? [[xTop, y1, dz - hw], [xTop, y1, dz + hw],
             [xBot, y0, dz + hw], [xBot, y0, dz - hw]]
          : [[xTop, y1, dz + hw], [xTop, y1, dz - hw],
             [xBot, y0, dz - hw], [xBot, y0, dz + hw]];
        corners.forEach(c => pos.push(c[0], c[1], c[2]));
        uv.push(0, 1, 1, 1, 1, 0, 0, 0);
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(
        new Float32Array(pos), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(
        new Float32Array(uv), 2));
      geo.setIndex(idx);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        map: lcdTex[sideSign > 0 ? 0 : 1], side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -6,
        polygonOffsetUnits: -6 }));
      mesh.renderOrder = 6;
      mesh.frustumCulled = false;
      cm.group.add(mesh);
      lcdMeshes.push(mesh);
    });
  });

  // ----- square focus-countdown screens between the doorways -----
  // Homan: 方屏放時間 — the square display shows the focus
  // countdown (e.g. 24:59 remaining), large. One shared canvas
  // texture for every square screen; redrawn only when the
  // displayed second (or label/colour) changes, so the 250ms app
  // tick costs nothing between seconds. Merged quads per car per
  // side, in the window bays between doorways, both cars/sides.
  const timerCanvas = document.createElement('canvas');
  timerCanvas.width = 512; timerCanvas.height = 512;
  const timerTex = new THREE.CanvasTexture(timerCanvas);
  timerTex.colorSpace = THREE.SRGBColorSpace;
  timerTex.anisotropy = 4;
  let timerScreenKey = '';
  function drawTimerScreen() {
    const text = journey.timerText || '--:--';
    const label = journey.timerLabel || '專注倒數';
    const color = journey.color || '#53B7E8';
    const key = text + '|' + label + '|' + color;
    if (key === timerScreenKey) return;
    timerScreenKey = key;
    const g = timerCanvas.getContext('2d');
    // Bezel + dark glass.
    g.fillStyle = '#10161c'; g.fillRect(0, 0, 512, 512);
    g.fillStyle = '#0a1a29'; g.fillRect(18, 18, 476, 476);
    g.fillStyle = color; g.fillRect(18, 18, 476, 14);
    g.textAlign = 'center';
    g.fillStyle = '#9fd0ea';
    g.font = '700 44px "PingFang HK", "Microsoft JhengHei", sans-serif';
    g.fillText(label, 256, 104);
    g.fillStyle = '#5f87a3';
    g.font = '600 27px Arial, sans-serif';
    g.fillText('FOCUS  ·  REMAINING', 256, 146);
    // Countdown, sized to fill the square (tabular figures keep
    // the width steady second to second).
    g.fillStyle = '#ffffff';
    let size = 190;
    g.font = '800 ' + size + 'px Arial, sans-serif';
    const w = g.measureText(text).width;
    if (w > 440) {
      size = Math.floor(size * 440 / w);
      g.font = '800 ' + size + 'px Arial, sans-serif';
    }
    g.fillText(text, 256, 256 + size * 0.36);
    g.fillStyle = color;
    g.fillRect(156, 428, 200, 8);
    g.textAlign = 'left';
    timerTex.needsUpdate = true;
  }
  const timerMeshes = [];
  carMeshes.forEach((cm, carIndex) => {
    [1, -1].forEach(sideSign => {
      const pos = [], uv = [], idx = [];
      const doorLocalZ = carIndex === 0
        ? [-10.04, -4.52, 1.0, 6.53, 12.05]
        : [-12.05, -6.53, -1.0, 4.52, 10.04];
      // Bay centres between adjacent doorways.
      const bayZ = [];
      for (let i = 0; i < doorLocalZ.length - 1; i++) {
        bayZ.push((doorLocalZ[i] + doorLocalZ[i + 1]) / 2);
      }
      bayZ.forEach(dz => {
        const xBot = sideSign * 1.30, xTop = sideSign * 1.27;
        const y0 = 2.46, y1 = 3.0, hw = 0.28;
        const base = pos.length / 3;
        const corners = sideSign > 0
          ? [[xTop, y1, dz - hw], [xTop, y1, dz + hw],
             [xBot, y0, dz + hw], [xBot, y0, dz - hw]]
          : [[xTop, y1, dz + hw], [xTop, y1, dz - hw],
             [xBot, y0, dz - hw], [xBot, y0, dz + hw]];
        corners.forEach(c => pos.push(c[0], c[1], c[2]));
        uv.push(0, 1, 1, 1, 1, 0, 0, 0);
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(
        new Float32Array(pos), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(
        new Float32Array(uv), 2));
      geo.setIndex(idx);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        map: timerTex, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -6,
        polygonOffsetUnits: -6 }));
      mesh.renderOrder = 6;
      mesh.frustumCulled = false;
      cm.group.add(mesh);
      timerMeshes.push(mesh);
    });
  });
  // HSR carriage-end LED info strip (not MTR door LCD): car number,
  // welcome/next station, time, temperatures, no-smoking mark.
  const hsrLedCanvas = document.createElement('canvas');
  hsrLedCanvas.width = 1024; hsrLedCanvas.height = 128;
  const hsrLedTex = new THREE.CanvasTexture(hsrLedCanvas);
  hsrLedTex.colorSpace = THREE.SRGBColorSpace;
  let hsrLedKey = '';
  function drawHsrLed() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const spd = Math.round(journey.speedKmh || 0);
    const key = hh + mm + journey.nextStationZh + journey.stationZh + spd;
    if (key === hsrLedKey) return;
    hsrLedKey = key;
    const g = hsrLedCanvas.getContext('2d');
    g.fillStyle = '#05080a'; g.fillRect(0, 0, 1024, 128);
    g.fillStyle = '#19d3e6';
    g.font = '800 84px Arial, sans-serif';
    g.fillText('3', 28, 96);
    g.font = '700 34px "PingFang HK", "Microsoft JhengHei", sans-serif';
    g.fillStyle = '#e8f6f8';
    g.fillText('歡迎乘車  下一站 ' + (journey.nextStationZh || ''), 110, 52);
    g.font = '600 30px Arial, sans-serif';
    g.fillStyle = '#9fd8e8';
    g.fillText(hh + ':' + mm + '  ' + spd + ' km/h  車內 22°C', 110, 100);
    // no-smoking mark: red circle + slash
    g.strokeStyle = '#e23b3b'; g.lineWidth = 7;
    g.beginPath(); g.arc(950, 64, 38, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(924, 90); g.lineTo(976, 38); g.stroke();
    g.fillStyle = '#ffffff'; g.fillRect(928, 58, 40, 9);
    hsrLedTex.needsUpdate = true;
  }
  const hsrLedMeshes = [];
  carMeshes.forEach(cm => {
    [11.88, -11.88].forEach(z => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.29),
        new THREE.MeshBasicMaterial({ map: hsrLedTex, toneMapped: false,
          side: THREE.FrontSide }));
      mesh.position.set(0, 3.18, z);
      mesh.rotation.y = z > 0 ? Math.PI : 0;
      mesh.frustumCulled = false;
      mesh.visible = false;
      cm.group.add(mesh);
      hsrLedMeshes.push(mesh);
    });
  });
  interior.visible = true;
  scene.add(interior);

  // ----- state + camera control -----
  const journey = { mode: 'idle', phase: 'idle', velocityRatio: 0, waitSeconds: 0, progress: 0, segmentProgress: 0, segFromIndex: 0, segToIndex: 1, segFraction: 0, stationZh: '紅磡', stationEn: 'Hung Hom', signLabel: '出發站', nextStationZh: '旺角東', nextStationEn: 'Mong Kok East', color: '#53B7E8', env: 'newterritories', stations: [], currentIndex: 0, nextIndex: 1, platformSide: 'right', timerText: '--:--', timerLabel: '專注倒數', speedKmh: 0, maxSpeedKmh: 0, speedPhase: 'stopped' };
  let speed = 0, worldOffset = 0, elapsed = 0;
  let stationTravel = 0, stationPz = 400;
  let tiltCurrent = 0;
  let viewMode = 'window'; // follow | rear | cab | window | top
  // Free 360-degree camera: yaw is unbounded in every view (interior,
  // exterior orbit, platform); pitch is clamped only to avoid flipping
  // upside down. Dragging has inertia; resetView() returns to the
  // default framing by the shortest rotation.
  const CAM_DEFAULTS = {
    interior: { yaw: -0.3, pitch: -0.01 },
    follow: { yaw: -0.52, pitch: 0.32 },
    rear: { yaw: 0.55, pitch: 0.12 },
    cab: { yaw: -Math.PI / 2, pitch: -0.03 },
    top: { yaw: 0.3, pitch: 1.2 },
    platform: { yaw: Math.atan2(70, -8.7), pitch: -0.011 }
  };
  const cam = {};
  Object.keys(CAM_DEFAULTS).forEach(k => {
    cam[k] = { ...CAM_DEFAULTS[k], tYaw: CAM_DEFAULTS[k].yaw,
      tPitch: CAM_DEFAULTS[k].pitch, vYaw: 0, vPitch: 0 };
  });
  let tunnelFactor = 0;
  // Chosen seat: car position along the train, side, window/door.
  // Determines interior camera position/default facing and a chainage
  // offset (front car reaches stations and curves earlier).
  const seat = { car: 'middle', side: 'right', type: 'window' };
  const SEAT_OFFSET_M = { front: 18, middle: 0, rear: -18 };
  function seatYaw() {
    if (seat.type === 'door') return seat.side === 'left' ? Math.PI - 0.35 : 0.35;
    return seat.side === 'left' ? -Math.PI + 1.05 : -1.05;
  }
  function applySeat() {
    CAM_DEFAULTS.interior.yaw = seatYaw();
    const c = cam.interior;
    c.yaw = c.tYaw = CAM_DEFAULTS.interior.yaw;
    c.pitch = c.tPitch = CAM_DEFAULTS.interior.pitch;
    c.vYaw = 0; c.vPitch = 0;
  }
  let dragging = false, lastX = 0, lastY = 0, lastDragT = 0;
  canvas.style.touchAction = 'none';

  canvas.addEventListener('pointerdown', e => {
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    lastDragT = performance.now();
    const c = cam[effectiveView()];
    c.vYaw = 0; c.vPitch = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* headless */ }
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    const view = effectiveView();
    const c = cam[view];
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    const now = performance.now();
    const dtDrag = Math.max(8, now - lastDragT) / 1000;
    lastDragT = now;
    const dYaw = -dx * 0.005;
    // Exterior orbit: drag up raises the camera. Interior/platform:
    // drag up looks up (grab-the-world feel inverted for look views).
    const dPitch = (['follow', 'rear', 'top'].includes(view) ? dy : -dy) * 0.004;
    c.tYaw += dYaw;
    const pitchLimit = ['follow', 'rear', 'top'].includes(view) ? [0.03, 1.42] : [-1.45, 1.45];
    c.tPitch = THREE.MathUtils.clamp(c.tPitch + dPitch,
      pitchLimit[0], pitchLimit[1]);
    // Inertia velocity, smoothed and capped.
    c.vYaw = THREE.MathUtils.clamp(
      c.vYaw * 0.6 + (dYaw / dtDrag) * 0.4, -6, 6);
    c.vPitch = THREE.MathUtils.clamp(
      c.vPitch * 0.6 + (dPitch / dtDrag) * 0.4, -4, 4);
    lastX = e.clientX; lastY = e.clientY;
  });
  ['pointerup', 'pointercancel'].forEach(ev =>
    canvas.addEventListener(ev, () => { dragging = false; }));
  function resetView() {
    const view = effectiveView();
    const c = cam[view];
    const d = CAM_DEFAULTS[view];
    // Nearest equivalent default angle: spin back the short way.
    const turns = Math.round((c.tYaw - d.yaw) / (Math.PI * 2));
    c.tYaw = d.yaw + turns * Math.PI * 2;
    c.tPitch = d.pitch;
    c.vYaw = 0; c.vPitch = 0;
    return view;
  }
  function stepCamera(c, view, dt) {
    if (!dragging && (Math.abs(c.vYaw) > 0.001 || Math.abs(c.vPitch) > 0.001)) {
      c.tYaw += c.vYaw * dt;
      const pitchLimit = ['follow', 'rear', 'top'].includes(view) ? [0.03, 1.42] : [-1.45, 1.45];
      c.tPitch = THREE.MathUtils.clamp(c.tPitch + c.vPitch * dt,
        pitchLimit[0], pitchLimit[1]);
      const decay = Math.exp(-dt * 3.2);
      c.vYaw *= decay; c.vPitch *= decay;
    }
    const k = Math.min(1, dt * 9);
    c.yaw += (c.tYaw - c.yaw) * k;
    c.pitch += (c.tPitch - c.pitch) * k;
  }

  let lastCanvasW = 0, lastCanvasH = 0;
  function resize() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    // Only realloc the drawing buffer on a real size change:
    // repeated setSize calls can flash the canvas on some GPUs.
    if (w !== lastCanvasW || h !== lastCanvasH) {
      lastCanvasW = w; lastCanvasH = h;
      renderer.setSize(w, h, false);
    }
    camera.aspect = w / h;
    camera.fov = effectiveView() === 'interior'
      ? (camera.aspect < 0.8 ? 68 : 60)
      : effectiveView() === 'platform' ? 55
      : effectiveView() === 'cab' ? 62
      : (camera.aspect < 0.8 ? 58 : 46);
    camera.updateProjectionMatrix();
  }
  // Platform side follows the camera: outside the window in interior view,
  // far side of the train in exterior view so it never hides the train.
  // Platform waiting/boarding overrides the chosen view: you are standing
  // on the platform until the train arrives and you board.
  function effectiveView() {
    if (journey.mode === 'waiting' || journey.mode === 'boarding') {
      return 'platform';
    }
    return viewMode === 'window' ? 'interior' : viewMode;
  }
  let appliedView = '';
  // Smooth camera transition between views (platform -> boarding ->
  // seat, interior <-> exterior): capture the outgoing camera pose
  // and blend to the new one over ~0.9 s with smoothstep easing.
  const camTrans = { t: 1, fromPos: new THREE.Vector3(),
    fromQuat: new THREE.Quaternion(), fromFov: 60 };
  function startCamTransition() {
    if (reducedMotion) { camTrans.t = 1; return; }
    camTrans.fromPos.copy(camera.position);
    camTrans.fromQuat.copy(camera.quaternion);
    camTrans.fromFov = camera.fov;
    camTrans.t = 0;
  }
  // Flicker isolation (real-device report: model only, UI stable):
  // render only the shell the camera needs. Interior view draws
  // interior + doors; exterior views draw exterior + doors. The
  // other shell joins only while doors are open, so doorways do
  // not become see-through holes. Overlapping coplanar shells
  // z-fighting each other was the prime flicker suspect.
  let shellState = '';
  let doorsOpenLatch = false;
  function updateShellVisibility() {
    const view = effectiveView();
    // Hysteresis: shell/door batch visibility must never toggle
    // frame-to-frame around a threshold (visible flicker).
    if (doorAmount > 0.06) doorsOpenLatch = true;
    else if (doorAmount < 0.01) doorsOpenLatch = false;
    const doorsOpen = doorsOpenLatch;
    const key = view + '|' + doorsOpen + '|' + (camTrans.t < 1) + '|' + diag.interior + '|' +
      diag.glass + '|' + trainModelInfo.loaded + '|' + trainModelKey;
    if (key === shellState) return;
    shellState = key;
    const loaded = trainModelInfo.loaded;
    const inside = view === 'interior' || view === 'cab';
    // Near plane 0.05 with far 230 starves mobile depth buffers
    // and makes near-coplanar door/wall surfaces z-fight black.
    // Interior camera never gets closer than ~0.3 to a surface;
    // exterior views are metres away. Tighten per view.
    const near = inside ? 0.3 : 0.5;
    if (camera.near !== near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    carMeshes.forEach(cm => {
      cm.group.visible = true;
      cm.exterior.visible = loaded && !inside;
      if (cm.interior) {
        // Model interior drawn whenever it can be seen. On the
        // platform with doors still closed it sits behind the
        // opaque painted-window shell, so skip it until the doors
        // open (boarding) to cut overdraw during the walk-in.
        cm.interior.visible = loaded && diag.interior &&
          trainModelKey !== 'hsr' &&
          (view !== 'platform' || doorsOpen);
      }
      // Translucent glass batch only from outside; from inside the
      // window cutout already gives real openings, and transparent
      // sorting against the interior shell flickers.
      // Glass batch hidden: it rendered as a black noisy rectangle
      // over the painted windows (transparent sorting + dark
      // texture). Painted windows + interior cutout read better.
      cm.glass.visible = loaded && diag.glass;
      [cm.doorPosGlass, cm.doorNegGlass, cm.doorPosGlassL,
       cm.doorNegGlassL].forEach(m => { m.visible = loaded && diag.glass; });
      if (cm.hasDoorSplit) {
        // Interior batch inside, exterior batch outside; the other
        // joins only while doors are open (seen through doorway).
        cm.doorPos.visible = cm.doorNeg.visible = loaded && inside;
        cm.doorPosExt.visible = cm.doorNegExt.visible = loaded && !inside;
        cm.doorPosL.visible = cm.doorNegL.visible = loaded && inside;
        cm.doorPosExtL.visible = cm.doorNegExtL.visible = loaded && !inside;
      } else {
        cm.doorPos.visible = cm.doorNeg.visible = loaded;
        cm.doorPosL.visible = cm.doorNegL.visible = loaded;
        cm.doorPosExt.visible = cm.doorNegExt.visible = false;
        cm.doorPosExtL.visible = cm.doorNegExtL.visible = false;
      }
      cm.front.visible = false; // model noses are real geometry now
      if (cm === carMeshes[0]) hsrNose.visible = loaded &&
        trainModelKey === 'hsr' && !inside;
      if (cm.floor) cm.floor.visible = loaded && trainModelKey !== 'hsr' &&
        (inside || view === 'platform');
      if (cm.refine) cm.refine.visible = loaded &&
        trainModelKey === 'hsr' && view === 'interior';
    });
    // LCD route map stays visible throughout the interior view
    // (including the boarding camera blend): hiding it during the
    // transition read as the screen having disappeared.
    const lcdInside = view === 'interior';
    lcdMeshes.forEach(m => {
      m.visible = diag.lcd && trainModelKey !== 'hsr' && lcdInside;
    });
    timerMeshes.forEach(m => {
      m.visible = diag.lcd && trainModelKey !== 'hsr' && lcdInside;
    });
    hsrFormation.visible = loaded && trainModelKey === 'hsr' && !inside;
    hsrOppFormation.visible = loaded && trainModelKey === 'hsr';
    hsrLedMeshes.forEach(m => {
      m.visible = trainModelKey === 'hsr' && lcdInside;
    });
  }
  function applyViewMode() {
    const view = effectiveView();
    if (appliedView && appliedView !== view) startCamTransition();
    appliedView = view;
    interior.visible = view === 'interior';
    // Train group stays visible in interior view so the model door
    // panels show beside the seat; exterior shell hides instead.
    train.visible = true;
    const loaded = trainModelInfo.loaded;
    shellState = '';
    updateShellVisibility();
    lcdMeshes.forEach(m => { m.visible = diag.lcd && trainModelKey !== 'hsr' && view === 'interior'; });
    timerMeshes.forEach(m => { m.visible = diag.lcd && trainModelKey !== 'hsr' && view === 'interior'; });
    hsrFormation.visible = loaded && trainModelKey === 'hsr' && !inside;
    hsrOppFormation.visible = loaded && trainModelKey === 'hsr';
    hsrLedMeshes.forEach(m => { m.visible = trainModelKey === 'hsr' && view === 'interior'; });
    // Wheels poke through the carriage floor (radius 0.42 at y 0.42,
    // floor at 0.68): hide them from the interior camera.
    wheelMesh.visible = !isHyperloop() && view !== 'interior' && view !== 'cab';
    fallbackTrain.visible = !loaded && !isHyperloop() &&
      view !== 'interior' && view !== 'cab';
    hyperloopGroup.visible = isHyperloop() &&
      view !== 'interior' && view !== 'cab';
    hyperloopTube.visible = isHyperloop() || journey.env === 'hyperloop';
    hyperloopTunnel.visible = hyperloopTube.visible;
    const tubeWorld = isHyperloop() || journey.env === 'hyperloop';
    straightTrack.visible = !alignmentActive && !tubeWorld;
    sleepers.visible = !alignmentActive && !tubeWorld;
    poleMesh.visible = !alignmentActive && !tubeWorld;
    pantoMesh.visible = loaded && trainModelKey !== 'm' && trainModelKey !== 'hsr' && !isHyperloop() && view !== 'interior' && view !== 'cab';
    proceduralInterior.forEach(m => { m.visible = !loaded; });
    // Procedural straps only for the fallback carriage; the model
    // carriage uses its own poles/straps exactly as authored.
    strapMesh.visible = !loaded;
    // The door LCDs supersede the procedural PIDS faces on the model;
    // leaving both put coplanar panels inside the carriage wall.
    pidsFace.visible = pidsFaceFar.visible = !loaded;
    resize();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  applySky();
  applyViewMode();
  applyQualityTier(qualityTier);
  setInterval(applySky, 60000);
  drawSign(journey.stationZh, journey.stationEn, journey.color);
  drawPids(journey.signLabel, journey.stationZh, journey.stationEn, journey.color,
    journey.nextStationZh, journey.nextStationEn);

  const clock = new THREE.Clock();
  let raf = 0;
  const MAX_SPEED = reducedMotion ? 6 : 11;
  const tmpDir = new THREE.Vector3();
  const tmpTarget = new THREE.Vector3();
  const DOORWAY_TARGET = new THREE.Vector3(1.35, 1.85, -4.5);
  const tunnelDark = new THREE.Color(0x0a1016);
  const bgColor = new THREE.Color(0x9fd3ee);
  let lastSleeperOffset = -1, lastDensityBucket = -1;
  let lastEnvProgress = -1;

  function applyQualityTier(tier) {
    qualityTier = tier;
    sun.castShadow = tier !== 'low';
    const q = QUALITY_TIERS[tier];
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dpr));
    resize();
    updateOsmCulling(true);
  }
  // Auto quality reacts to measured frame WORK time (not rAF delta, which
  // 30fps pacing intentionally stretches): downgrade if work cannot fit a
  // 30fps budget, upgrade only after sustained headroom.
  function autoQuality(workMs, dtMs) {
    frameMsEma += (workMs - frameMsEma) * 0.08;
    if (qualitySetting !== 'auto') return;
    qualityCooldownMs -= dtMs;
    qualityWindowMs += dtMs;
    if (qualityWindowMs < 2500 || qualityCooldownMs > 0) return;
    qualityWindowMs = 0;
    const idx = TIER_ORDER.indexOf(qualityTier);
    if (frameMsEma > 24 && idx > 0) {
      applyQualityTier(TIER_ORDER[idx - 1]);
      qualityCooldownMs = 4000; goodWindows = 0;
    } else if (frameMsEma < 8 && qualityTier !== autoCeiling) {
      goodWindows += 1;
      if (goodWindows >= 2) {
        applyQualityTier(TIER_ORDER[idx + 1]);
        qualityCooldownMs = 6000; goodWindows = 0;
      }
    } else {
      goodWindows = 0;
    }
  }

  let lastRenderAt = 0;
  function frame() {
    raf = requestAnimationFrame(frame);
    if (document.hidden) { clock.getDelta(); return; }
    // Flicker-safe: render every rAF at the display refresh rate.
    // A 30fps pacing cap against a 90/120Hz panel produces uneven
    // frame intervals that read as constant flicker/judder.
    // Diag pacing toggle re-enables the cap for A/B isolation.
    const nowMs = performance.now();
    if (diag.pacing) {
      const minInterval = 1000 / QUALITY_TIERS[qualityTier].fps;
      if (nowMs - lastRenderAt < minInterval - 1) return;
    }
    lastRenderAt = nowMs;
    // Boarding guard: the platform walk-in is the most fill-heavy
    // shot (full station + train close-up). Cap pixel ratio for
    // waiting/boarding only, restore once seated and the camera
    // blend finished, so no buffer realloc lands mid-animation.
    {
      const boardingShot = journey.mode === 'waiting' ||
        journey.mode === 'boarding';
      const tierDpr = Math.min(window.devicePixelRatio || 1,
        QUALITY_TIERS[qualityTier].dpr);
      const wantDpr = boardingShot ? Math.min(tierDpr, 0.85) : tierDpr;
      if ((boardingShot || camTrans.t >= 1) &&
          Math.abs(renderer.getPixelRatio() - wantDpr) > 0.01) {
        renderer.setPixelRatio(wantDpr);
        lastCanvasW = 0; // force buffer realloc at new ratio
        resize();
      }
    }
    const workStart = performance.now();
    const rawDt = clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    elapsed += dt;

    // Single velocity source: the journey motion profile. Running phase
    // eases with velocityRatio; dwell/pause/waiting/arrived is exactly
    // zero, so track, platform, buildings and ground cannot scroll
    // while the train is stopped at a station.
    // Hard rule: after departure doors must be closed. The train
    // cannot move until the closing animation fully completes, and
    // doors stay locked closed while moving (door target below).
    const doorsClosed = doorAmount <= 0.001;
    // Departure hold guard: no movement until 2.0 s after the doors
    // reached fully closed (recorded in the door update below),
    // regardless of what the logic phase says. 'departing' (2.4 s
    // close + 2 s hold, velocity 0) is therefore doubly stopped.
    const departHoldActive = performance.now() < departHoldUntilMs;
    const moving = journey.mode === 'running' &&
      journey.phase === 'running' && doorsClosed && !departHoldActive;
    if (prevJourneyMode === 'paused' && journey.mode === 'running') {
      resumeRamp = 0;
    }
    prevJourneyMode = journey.mode;
    if (resumeRamp < 1) resumeRamp = Math.min(1, resumeRamp + dt / 4);
    if (moving) {
      const speedLine = journey.maxSpeedKmh > 0;
      const cap = journey.maxSpeedKmh >= 1000 ? 42
        : journey.maxSpeedKmh > 0 ? 24 : 12;
      const targetSpeed = Math.max(0, Math.min(cap,
        journey.speedUnits > 0
          ? journey.speedUnits
          : MAX_SPEED * Math.max(0, Math.min(1, journey.velocityRatio || 0))));
      if (speedLine && resumeRamp >= 1) {
        speed = targetSpeed;
      } else if (speedLine) {
        // Resume after temporary stop: linear acceleration back.
        const want = targetSpeed * resumeRamp;
        const maxDelta = (cap / 4) * dt;
        speed += Math.max(-maxDelta, Math.min(maxDelta, want - speed));
      } else {
        const maxDelta = (targetSpeed > speed ? 5 : 8) * dt;
        speed += Math.max(-maxDelta,
          Math.min(maxDelta, targetSpeed - speed));
      }
      if (targetSpeed === 0 && speed < 0.04) speed = 0;
    } else if (journey.mode === 'paused' && speed > 0) {
      // Temporary stop: linear deceleration to a stand, never a
      // sudden brake. Chainage keeps integrating below.
      speed = Math.max(0, speed - (12 / 4) * dt);
    } else {
      speed = 0;
    }
    const move = speed * dt;
    const speedRatio = Math.min(1, speed / MAX_SPEED);

    // Real alignment: chainage is the single position source. Target
    // chainage comes from the journey segment (station indices +
    // eased fraction); while running we integrate the calibrated
    // speed and correct toward the target, while stopped we snap to
    // the target so the world is exactly still at stations.
    if (alignmentActive && alignment) {
      targetChainageM = (journey.segFromIndex != null && journey.segToIndex != null)
        ? L.chainageForSegment(alignment.stationChainageM,
            journey.segFromIndex, journey.segToIndex,
            journey.segFraction != null ? journey.segFraction : journey.segmentProgress)
        : (journey.progress || 0) * alignment.lengthM;
      targetChainageM = Math.max(0, Math.min(alignment.lengthM,
        targetChainageM + (SEAT_OFFSET_M[seat.car] || 0)));
      if (snapChainage) {
        chainageM = targetChainageM;
        snapChainage = false;
      } else if (departHoldActive && heldChainageM != null) {
        chainageM = heldChainageM; // frozen: no jump during hold
      } else if (!moving && journey.mode === 'running' &&
          journey.phase === 'running') {
        // Doors still closing / hold active while logic already
        // says running: freeze chainage instead of snapping to the
        // advancing target (train must not move with doors open).
      } else if (journey.mode === 'paused' && speed > 0) {
        chainageM = Math.min(alignment.lengthM,
          chainageM + speed * (alignment.lengthM / 9000) * dt);
      } else if (moving) {
        const metresPerUnit = alignment.lengthM / 9000;
        chainageM += speed * metresPerUnit * dt;
        if (trainModelKey === 'hsr' && journey.segFromIndex != null &&
            journey.segToIndex != null) {
          // Visual lead: scenery runs ahead of the timing target
          // mid-segment (peak visual speed well above metro pace)
          // and settles exactly onto the platform at arrival, so
          // focus duration and station timing never change.
          const sc = alignment.stationChainageM;
          const segLen = Math.abs((sc[journey.segToIndex] || 0) -
            (sc[journey.segFromIndex] || 0));
          const frac = Math.max(0, Math.min(1,
            journey.segFraction != null ? journey.segFraction
              : journey.segmentProgress || 0));
          const lead = Math.sin(Math.PI * frac) * segLen * 0.16;
          chainageM = Math.max(chainageM,
            Math.min(targetChainageM + lead,
              (sc[journey.segToIndex] || alignment.lengthM) - 30));
        }
        if (targetChainageM > chainageM) {
          const corr = (targetChainageM - chainageM) * Math.min(1, dt * 1.2);
          chainageM += Math.min(corr, 10 * dt); // max 10 m/s catch-up
        }
        chainageM = Math.min(alignment.lengthM, chainageM);
      } else {
        chainageM = targetChainageM;
      }
      worldOffset = chainageM * WORLD_SCALE;
      currentSample = sampleWorld(chainageM);
      const phi = Math.atan2(currentSample.hx, -currentSample.hz);
      const cos = Math.cos(phi), sin = Math.sin(phi);
      osmGroup.rotation.y = phi;
      // Track infrastructure (deck, parapets, piers, rails, platforms)
      // stays at train level; only ground/buildings/roads drop below on
      // elevated sections (baked per element in buildWorld). Shifting
      // the whole group put the viaduct deck 4.2 units under the train.
      osmGroup.position.set(
        -(currentSample.x * cos + currentSample.z * sin),
        0,
        -(-currentSample.x * sin + currentSample.z * cos));
      ground.position.y = -0.55 + currentSample.elevY;
      contactShadow.position.y = -0.42 + currentSample.elevY;
      updateOsmCulling(false);
    } else {
      worldOffset += move;
      if (move !== 0) {
        sleepers.position.z = worldOffset % SLEEPER_GAP;
        poleMesh.position.z = worldOffset % POLE_GAP;
        lastSleeperOffset = worldOffset;
        buildingData.forEach(b => { b.z += move * 0.96; if (b.z > 240) b.z -= 480; });
        layoutBuildings();
        treeData.forEach(t => { t.z += move; if (t.z > 220) t.z -= 440; });
        layoutTrees();
        hillData.forEach(hh => { hh.z += move * 0.12; if (hh.z > 300) hh.z -= 580; });
        layoutHills();
      } else if (lastSleeperOffset !== worldOffset) {
        sleepers.position.z = worldOffset % SLEEPER_GAP;
        lastSleeperOffset = worldOffset;
      }
      // Procedural environment character (fallback only).
      const p = journey.progress || 0;
      if (p !== lastEnvProgress) {
        lastEnvProgress = p;
        const coastal = journey.env === 'coastal';
        const urban = journey.env === 'urban';
        sea.position.x = coastal ? (p > 0.2 && p < 0.55 ? 62 : 82) : urban ? 120 : 150;
        sea.visible = sea.position.x < 145;
        if (coastal && journey.mode !== 'idle') {
          const bp = (p - 0.2) / 0.34;
          bridge.visible = bp > -0.05 && bp < 1.05;
          if (bridge.visible) bridge.position.z = -230 + Math.min(1, Math.max(0, bp)) * 460;
        } else {
          bridge.visible = false;
        }
        containers.visible = coastal && p > 0.48 && p < 0.82 && journey.mode !== 'idle';
        const density = urban ? 1 : coastal ? 0.18 + p * 0.82 : 0.45 + p * 0.4;
        const bucket = Math.round(density * 20);
        if (bucket !== lastDensityBucket) {
          lastDensityBucket = bucket;
          buildingMesh.visible = true;
          buildingData.forEach(b => { b.show = b.density < density; });
          layoutBuildings();
          treeTrunks.visible = treeCrowns.visible = true;
          hillMesh.visible = !urban || p < 0.25;
        }
      }
      if (containers.visible && move !== 0) {
        containerMeshes.forEach(entry => {
          if (entry.inst) {
            entry.data.forEach((b, i) => {
              b.z += move;
              if (b.z > 230) b.z -= 460;
              dummy.position.set(b.x, b.y, b.z);
              dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              entry.inst.setMatrixAt(i, dummy.matrix);
            });
            entry.inst.instanceMatrix.needsUpdate = true;
          }
        });
      }
    }

    if (isHyperloop() || journey.env === 'hyperloop') {
      sea.visible = false; bridge.visible = false;
      containers.visible = false; buildingMesh.visible = false;
      treeTrunks.visible = treeCrowns.visible = false;
      hillMesh.visible = false;
      hyperloopRings.forEach(ring => {
        ring.position.z = ((ring.userData.baseZ + worldOffset + 264) % 528 + 528) % 528 - 264;
        ring.visible = Math.abs(ring.position.z - stationPz) > 36;
      });
      hyperloopSegments.forEach(seg => { seg.position.z = worldOffset % 15; });
      hyperloopDoors.forEach(door => {
        door.position.z = door.userData.baseZ +
          door.userData.slideDir * doorAmount * 1.15;
      });
      oppTrain.visible = false;
    }
    // Platform sits on the alignment at the relevant station: the
    // boarding/dwell station, receding after departure, approaching
    // before arrival. Underground stations get the station-box variant.
    {
      let stationIndex = journey.segFromIndex || 0;
      if (journey.mode === 'running' || journey.mode === 'paused') {
        stationIndex = (journey.segmentProgress > 0.5)
          ? (journey.segToIndex != null ? journey.segToIndex : stationIndex)
          : stationIndex;
      }
      if (alignmentActive && alignment) {
        // Curved platform geometry lives in the world group along the
        // spline; only the relevant station's platform is shown.
        platform.visible = false;
        const stationChainage = alignment.stationChainageM[stationIndex] || 0;
        const dist = Math.abs(stationChainage - chainageM);
        currentPlatformDist = dist;
        currentStationIndex = stationIndex;
        currentStationChainageM = stationChainage;
        const pm0 = platformMeshes.find(pm => pm.stationIndex === stationIndex);
        currentPlatformUnder = !!(pm0 && pm0.under);
        // Every station (platform + footbridge + concourse bridge,
        // one merged mesh each) within fog far (~400 m) + margin in
        // BOTH directions is shown — not just the nearest within
        // 280 m — so footbridges never pop in late. Signs/textures
        // only for the relevant station (draw-call discipline:
        // typically 1 platform mesh, rarely 2).
        platformMeshes.forEach(pm => {
          const pmDist = Math.abs(pm.chainageM - chainageM);
          pm.mesh.visible = pmDist < (govLodActive ? 900 : 480);
          const showSigns = pm.stationIndex === stationIndex && dist < 340;
          pm.signs.forEach(sign => { sign.visible = showSigns; });
        });
      } else {
        platformMeshes.forEach(pm => {
          pm.mesh.visible = false;
          pm.signs.forEach(sign => { sign.visible = false; });
        });
        currentPlatformDist = 999;
        // Station recedes by ACTUAL travelled distance, not segment
        // fraction: on a 60-min session the fraction tied the
        // platform beside the pod for minutes into cruise.
        if (journey.mode === 'waiting' || journey.mode === 'boarding' ||
            journey.phase === 'dwell' || journey.phase === 'departing' ||
            journey.mode === 'arrived' || journey.mode === 'idle') {
          stationTravel = 0;
        } else if (moving) {
          stationTravel += move;
        }
        let pz = 400;
        if (journey.mode === 'waiting' || journey.mode === 'boarding' ||
            journey.phase === 'dwell' || journey.phase === 'departing' ||
            journey.mode === 'arrived' || journey.mode === 'idle') {
          pz = 0;
        } else if (journey.mode === 'running' || journey.mode === 'paused') {
          const sp = journey.segmentProgress;
          if (sp > 0.84) pz = -160 * (1 - (sp - 0.84) / 0.16) ** 2;
          else pz = stationTravel;
        }
        stationPz = pz;
        const hypWorld = isHyperloop() || journey.env === 'hyperloop';
        platform.position.set(0, 0, pz);
        platform.rotation.y = 0;
        platform.visible = !hypWorld && Math.abs(pz) < 260;
        platformOpen.visible = true;
        platformUnder.visible = false;
        hyperloopStation.position.set(0, 0, pz);
        hyperloopStation.visible = hypWorld && Math.abs(pz) < 260;
      }
    }

    // Arriving train during platform waiting: approaches along the
    // alignment as the real arrival nears, stopping at the platform.
    if (journey.mode === 'waiting') {
      const w = Math.max(0, journey.waitSeconds || 0);
      const f = journey.waitTotalSeconds > 0
        ? Math.min(1, w / journey.waitTotalSeconds)
        : Math.min(1, w / 50);
      if (alignmentActive && alignment) {
        const stationChainage =
          alignment.stationChainageM[journey.segFromIndex || 0] || 0;
        const approachM = 300 * Math.pow(f, 1.5);
        const tr = alignmentTransform(
          Math.max(0, stationChainage - approachM), 0);
        train.position.set(tr.x, tr.y, tr.z);
        trainBaseY = tr.y;
        train.rotation.y = tr.rotY;
      } else {
        train.position.set(0, 0, -170 * Math.pow(f, 1.5));
        trainBaseY = 0;
        train.rotation.y = 0;
      }
      train.visible = true;
    } else if (journey.mode === 'boarding') {
      train.position.set(0, 0, 0);
      trainBaseY = 0;
      train.rotation.y = 0;
      train.visible = true;
    } else {
      train.position.set(0, 0, 0);
      trainBaseY = 0;
      train.rotation.y = 0;
    }

    // Train life, all scaled by the same speed (zero while stopped).
    // NOTE: position.y must be SET from the base each frame, never
    // accumulated with += : the integral of the sine made the whole
    // carriage drift and oscillate ~9 cm around the fixed interior
    // camera, which read as flickering/tearing walls on device.
    trainBobY = (reducedMotion || !diag.bob) ? 0
      : Math.sin(elapsed * 5) * 0.006 * speedRatio;
    train.position.y = trainBaseY + trainBobY;
    // Sway plus gentle tilt into curves (heading rate x speed),
    // smoothed so it eases in/out of bends.
    let curveTilt = 0;
    if (alignmentActive && currentSample && speedRatio > 0) {
      const ahead = sampleWorld(Math.min(alignment.lengthM, chainageM + 60));
      const behind = sampleWorld(Math.max(0, chainageM - 60));
      const dHeading = Math.atan2(ahead.hx, -ahead.hz) -
        Math.atan2(behind.hx, -behind.hz);
      curveTilt = Math.max(-0.008, Math.min(0.008,
        dHeading * 0.12 * speedRatio));
    }
    tiltCurrent += (curveTilt - tiltCurrent) * Math.min(1, dt * 1.2);
    train.rotation.z = (reducedMotion || !diag.bob) ? 0
      : Math.sin(elapsed * 1.6) * 0.003 * speedRatio + tiltCurrent;
    if (move !== 0 && train.visible) { wheelAngle += move / 0.42; layoutWheels(); }

    // Per-car articulation along the spline.
    {
      const offM = carCentreZ / WORLD_SCALE;
      const centreChainage = chainageM - (SEAT_OFFSET_M[seat.car] || 0);
      carMeshes.forEach((cm, car) => {
        let t;
        if (alignmentActive && alignment && journey.mode !== 'waiting') {
          const carChainage = centreChainage + (car === 0 ? offM : -offM - (trainModelKey === 'hsr' ? 348 : 0));
          const cur = sampleWorld(chainageM);
          // Extrapolate past termini: clamping compressed the
          // front car into the rear car at terminal stations
          // (stacked cars / deformed front).
          const tgt = sampleWorldExt(carChainage);
          const phi = Math.atan2(cur.hx, -cur.hz);
          const cos = Math.cos(phi), sin = Math.sin(phi);
          const dx = tgt.x - cur.x, dz = tgt.z - cur.z;
          t = { x: dx * cos + dz * sin, y: tgt.elevY - cur.elevY,
            z: -dx * sin + dz * cos,
            rotY: Math.atan2(-tgt.hx, -tgt.hz) -
              Math.atan2(-cur.hx, -cur.hz) };
        } else {
          t = { x: 0, y: 0, z: car === 0 ? -carCentreZ : carCentreZ + (trainModelKey === 'hsr' ? 174.3 : 0), rotY: 0 };
        }
        carTransforms[car] = t;
        cm.group.position.set(t.x, t.y, t.z);
        cm.group.rotation.y = t.rotY;
      });
      layoutWheels();
      // Opposite train cars articulate around its own centre chainage.
      oppCarMeshes.forEach((cm, car) => {
        let t = { x: 0, z: car === 0 ? -carCentreZ : carCentreZ, rotY: 0 };
        if (alignmentActive && alignment && oppChainageM != null) {
          const carChainage = oppChainageM + (car === 0 ? -offM : offM + (trainModelKey === 'hsr' ? 348 : 0));
          const cur = sampleWorld(oppChainageM);
          // Extrapolate past termini: clamping compressed the
          // front car into the rear car at terminal stations
          // (stacked cars / deformed front).
          const tgt = sampleWorldExt(carChainage);
          const phi = Math.atan2(cur.hx, -cur.hz);
          const cos = Math.cos(phi), sin = Math.sin(phi);
          const cp = lateralPoint(cur, OPP_LATERAL_M, 0);
          const tp = lateralPoint(tgt, OPP_LATERAL_M, 0);
          const dx = tp[0] - cp[0], dz = tp[2] - cp[2];
          // Opp group is rotated 180 degrees: negate local x/z.
          t = { x: -(dx * cos + dz * sin), z: -(-dx * sin + dz * cos),
            rotY: Math.atan2(-tgt.hx, -tgt.hz) -
              Math.atan2(-cur.hx, -cur.hz) };
        }
        cm.group.position.set(t.x, 0, t.z);
        cm.group.rotation.y = t.rotY;
      });
      // Interior supplements ride in the front car.
      if (trainModelInfo.loaded) {
        const ct = carTransforms[0];
        const cos = Math.cos(ct.rotY), sin = Math.sin(ct.rotY);
        const lz = 2.8;
        interior.position.set(ct.x + lz * sin, ct.y + trainBobY,
          ct.z + lz * cos);
        interior.rotation.y = ct.rotY;
        interior.rotation.z = train.rotation.z;
      } else {
        interior.position.set(0, trainBobY, 0);
        interior.rotation.y = 0;
        interior.rotation.z = train.rotation.z;
      }
    }

    if (lcdPending.length) drawLcd(lcdPending.shift());
    if (effectiveView() === 'interior') {
      updateLcd(false);
      drawTimerScreen();
      if (trainModelKey === 'hsr') drawHsrLed();
    }
    // Doors: open while dwelling/boarding/arrived/idle at origin,
    // closed while running or while the train approaches the platform.
    // Velocity is already zero in every open state.
    if (journey.phase === 'departing') {
      doorTarget = 0; // closing for departure, then 2 s hold
    } else if (journey.phase === 'dwell' || journey.mode === 'boarding' ||
        journey.mode === 'arrived' || journey.mode === 'idle') {
      doorTarget = 1;
    } else if (journey.mode === 'running' || journey.mode === 'waiting') {
      doorTarget = 0;
    }
    if (doorAmount !== doorTarget) {
      // Linear motion at realistic speed (Homan: closing was too
      // fast): full close 2.4 s, full open 2.0 s, constant rate,
      // wall-clock based so low frame rates cannot stretch it.
      const duration = doorTarget > doorAmount ? 2.0 : 2.4;
      const step = Math.min(rawDt, 0.25) / duration;
      doorAmount += Math.max(-step, Math.min(step, doorTarget - doorAmount));
      doorAmount = Math.max(0, Math.min(1, doorAmount));
    }
    // Record the fully-closed moment after a closing run and arm
    // the 2.0 s departure hold with chainage frozen where it is.
    if (doorTarget === 0 && prevDoorAmount > 0.001 && doorAmount <= 0.001) {
      doorClosedAtMs = performance.now();
      departHoldUntilMs = doorClosedAtMs + 2000;
      heldChainageM = chainageM;
    }
    if (doorAmount > 0.001) { departHoldUntilMs = 0; heldChainageM = null; }
    prevDoorAmount = doorAmount;
    const doorEase = doorAmount; // linear, no easing curve
    const doorOff = doorClosedOffset + doorEase * doorSlide;
    carMeshes.forEach(cm => {
      // Platform side only (right, +x): left doors stay closed.
      cm.doorPos.position.z = doorOff;
      cm.doorNeg.position.z = -doorOff;
      cm.doorPosExt.position.z = doorOff;
      cm.doorNegExt.position.z = -doorOff;
      cm.doorPosL.position.z = doorClosedOffset;
      cm.doorNegL.position.z = -doorClosedOffset;
      cm.doorPosExtL.position.z = doorClosedOffset;
      cm.doorNegExtL.position.z = -doorClosedOffset;
      cm.doorPosGlass.position.z = doorOff;
      cm.doorNegGlass.position.z = -doorOff;
      cm.doorPosGlassL.position.z = doorClosedOffset;
      cm.doorNegGlassL.position.z = -doorClosedOffset;
    });
    oppCarMeshes.forEach(cm => {
      cm.doorPos.position.z = doorClosedOffset;
      cm.doorNeg.position.z = -doorClosedOffset;
      cm.doorPosExt.position.z = doorClosedOffset;
      cm.doorNegExt.position.z = -doorClosedOffset;
      cm.doorPosL.position.z = doorClosedOffset;
      cm.doorNegL.position.z = -doorClosedOffset;
      cm.doorPosExtL.position.z = doorClosedOffset;
      cm.doorNegExtL.position.z = -doorClosedOffset;
    });
    // Half-height gates slide in sync with the train doors, both
    // platforms, every station type (not just underground).
    psdPos.position.z = doorEase * 1.02;
    psdNeg.position.z = -doorEase * 1.02;
    psdOppPos.position.z = doorEase * 1.02;
    psdOppNeg.position.z = -doorEase * 1.02;
    psdGroup.visible = (isHyperloop() || journey.env === 'hyperloop') ? false
      : alignmentActive ? currentPlatformDist < 340 : platform.visible;
    if (alignmentActive && alignment && currentPlatformDist < 340) {
      const pmCur = platformMeshes.find(
        pm => pm.stationIndex === currentStationIndex);
      const oppLat = pmCur && pmCur.layout === 'island'
        ? OPP_LATERAL_M + 3.42 : OPP_LATERAL_M - 3.42;
      const tr = alignmentTransform(currentStationChainageM, oppLat);
      psdOppGroup.position.set(tr.x, tr.y, tr.z);
      psdOppGroup.rotation.y = tr.rotY;
      psdOppGroup.visible = true;
    } else {
      psdOppGroup.visible = false;
    }

    updateShellVisibility();
    // Tunnel darkening follows the real section type at the current
    // chainage (underground where the line is underground).
    {
      let target = 0;
      if (isHyperloop() || journey.env === 'hyperloop') target = 1;
      else if (alignmentActive && currentSample) {
        target = currentSample.type === 'tunnel' ? 1 : 0;
        // Look ahead: pre-brighten before the exit portal so the
        // outside is already visible through it, and pre-darken
        // gently before entry. No black hold after leaving.
        const ahead = alignment.sample(Math.max(0, Math.min(
          alignment.lengthM, chainageM + 110))).type;
        if (target === 1 && ahead !== 'tunnel') target = 0.22;
        if (target === 0 && ahead === 'tunnel') target = 0.45;
      } else if (journey.env === 'urban' && moving) {
        const cycle = worldOffset % 920;
        if (cycle > 540 && cycle < 780) {
          target = Math.min(1, (cycle - 540) / 45, (780 - cycle) / 45);
        }
      }
      const rate = target < tunnelFactor ? 7.5 : 2.6;
      tunnelFactor += (Math.max(0, target) - tunnelFactor) *
        Math.min(1, dt * rate);
      renderer.toneMappingExposure = 1.14 +
        (target < 0.5 ? tunnelFactor * 0.18 : 0);
      bgColor.copy(skyState.sky).lerp(tunnelDark, tunnelFactor * 0.92);
      scene.background = bgColor;
      if (scene.fog) {
        scene.fog.color.copy(skyState.fog).lerp(tunnelDark, tunnelFactor * 0.92);
        const fogMul = 1 - Math.min(0.75, weather.fog * 0.75 +
          weather.rain * 0.18);
        // Gov pilot: fog extends so coarse LOD skyline beyond
        // 1 km is visible but atmospherically softened; tunnel
        // darkening still pulls it in.
        const fogFarBase = govLodActive && alignmentActive ? 1150 : 210;
        const fogNearBase = govLodActive && alignmentActive ? 170 : 70;
        scene.fog.near = (fogNearBase - tunnelFactor * 92) * fogMul;
        scene.fog.far = (fogFarBase -
          tunnelFactor * (fogFarBase - 85)) * fogMul;
      }
      sun.intensity = skyState.sun * (1 - tunnelFactor * 0.88);
      const lampK = skyState.night || tunnelFactor > 0.4 ? 1 : 0.42;
      tailGlow.material.opacity = 0.62 * lampK;
      headGlow.material.opacity = 0.45 * lampK;
      hemi.intensity = skyState.hemi * (1 - tunnelFactor * 0.28);
    }

    // Carriage interior life: straps settle when stopped.
    if (effectiveView() === 'interior') {
      const amp = reducedMotion ? 0 : 0.003 + speedRatio * 0.025;
      if (strapMesh.visible) layoutStraps(amp);
      interior.userData.ceilingLightMat.emissiveIntensity = skyState.night || tunnelFactor > 0.4 ? 1.15 : 0.55;
      const nearStation = journey.mode === 'arrived' || journey.phase === 'dwell' ||
        (moving && journey.segmentProgress > 0.85);
      doorLightMat.emissiveIntensity +=
        ((nearStation ? 1.6 : 0.05) - doorLightMat.emissiveIntensity) * Math.min(1, dt * 5);
    }

    // Opposite train runs on the far track along the alignment,
    // including while we dwell at a station.
    if (alignmentActive && alignment) {
      if (journey.mode === 'running') {
        oppTimer -= dt;
        if (oppTimer <= 0 && oppChainageM == null) {
          oppChainageM = Math.min(alignment.lengthM, chainageM + 460);
          oppTimer = 34 + Math.random() * 26;
        }
      }
      if (oppChainageM != null &&
          journey.mode !== 'waiting' && journey.mode !== 'boarding') {
        oppChainageM -= (speed * (alignment.lengthM / 9000) + 24) * dt;
        if (oppChainageM < chainageM - 320 || oppChainageM < 0) {
          oppChainageM = null;
          oppTrain.visible = false;
        } else {
          const tr = alignmentTransform(oppChainageM, OPP_LATERAL_M);
          oppTrain.position.set(tr.x, tr.y, tr.z);
          oppTrain.rotation.y = tr.rotY + Math.PI;
          oppTrain.visible = true;
        }
      } else if (oppChainageM == null) {
        oppTrain.visible = false;
      }
    } else {
      if (journey.mode === 'running') {
        oppTimer -= dt;
        if (oppTimer <= 0 && oppTrain.position.z < -400) {
          oppTrain.position.z = -380;
          oppTimer = 34 + Math.random() * 26;
        }
      }
      if (oppTrain.position.z > -420 && journey.mode !== 'waiting' && journey.mode !== 'boarding') {
        oppTrain.position.z += (speed + 30) * dt;
        if (oppTrain.position.z > 320) oppTrain.position.z = -460;
      }
      oppTrain.visible = true;
    }

    // Camera: free 360-degree yaw in every view, inertia on release.
    const view = effectiveView();
    const c = cam[view];
    stepCamera(c, view, dt);
    if (view === 'platform') {
      // First person on the platform: safety line, sign, track,
      // train arriving. During boarding, walk toward the open
      // door (boardingProgress 0..1), then the view transition
      // blends into the seat.
      const bp = journey.mode === 'boarding'
        ? Math.min(1, Math.max(0, journey.boardingProgress || 0)) : 0;
      const be = bp * bp * (3 - 2 * bp);
      camera.position.set(
        4.8 + (2.15 - 4.8) * be,
        2.9 + (2.55 - 2.9) * be,
        -30 + (-4.5 + 30) * be);
      tmpDir.set(
        Math.cos(c.pitch) * Math.cos(c.yaw),
        Math.sin(c.pitch),
        Math.cos(c.pitch) * Math.sin(c.yaw));
      tmpTarget.copy(camera.position).addScaledVector(tmpDir, 40);
      if (be > 0) {
        // Face the doorway while walking in, free look resumes
        // once seated.
        tmpTarget.lerp(DOORWAY_TARGET, Math.min(1, be * 1.6));
      }
      camera.lookAt(tmpTarget);
    } else if (view === 'interior') {
      // Ride with the carriage: same bob value as the train group,
      // so walls never move relative to the camera.
      const bob = trainBobY;
      const swayX = reducedMotion ? 0 : Math.sin(elapsed * 1.6) * 0.005 * speedRatio;
      // Clearance-verified against model geometry for all three
      // train types (nearest surface >= 0.35 units; the old
      // x=0.35/y=2.58 sat 0.16-0.33 from centre poles and rails,
      // inside the near plane's slicing range as the car moved).
      const seatX = (trainModelKey === 'hsr' && seat.type !== 'door'
        ? 0.98 : seat.type === 'door' ? 0.45 : 0.55) *
        (seat.side === 'left' ? -1 : 1);
      // Seat position in car-local coordinates. Doorways sit near
      // local z -10.0/-4.5/1.0/6.5/12.1 (car 0, mirrored on car 1),
      // so window seats centre on
      // a bay between doors and door seats stand beside a doorway.
      // (Absolute seatZ values drifted off the bays once the seat
      // chainage offset shifted the car transforms, putting the
      // camera inside a pillar.)
      const seatCar = seat.car === 'rear' ? 1 : 0;
      const ct = trainModelInfo.loaded ? carTransforms[seatCar]
        : { x: 0, y: 0, z: 0, rotY: 0 };
      const localZ = trainModelInfo.loaded
        ? (seat.type === 'door'
          ? (seat.car === 'rear' ? -1.0 : 1.0)
          : trainModelKey === 'hsr'
            ? 4.85
            : (seat.car === 'rear' ? -3.8 : 3.8))
        : (seat.car === 'front' ? -3.4 : seat.car === 'rear' ? 3.6 : 0.15);
      const cCos = Math.cos(ct.rotY), cSin = Math.sin(ct.rotY);
      camera.position.set(
        ct.x + (seatX + swayX) * cCos + localZ * cSin,
        ct.y + (seat.type === 'door' ? 2.5 : trainModelKey === 'hsr' ? 2.28 : 2.42) + bob,
        ct.z - (seatX + swayX) * cSin + localZ * cCos);
      const yawWithCar = c.yaw - ct.rotY;
      tmpDir.set(
        Math.cos(c.pitch) * Math.cos(yawWithCar),
        Math.sin(c.pitch),
        Math.cos(c.pitch) * Math.sin(yawWithCar));
      tmpTarget.copy(camera.position).addScaledVector(tmpDir, 12);
      camera.lookAt(tmpTarget);
      camera.rotateZ(train.rotation.z * 0.3); // stabilised camera
    } else if (view === 'cab') {
      // Forward track view from the cab end. Plain track, no
      // outline/highlight overlay.
      // Just behind the nose inside the cab; exterior shell and
      // windscreen are hidden in cab view (see shell visibility),
      // otherwise the opaque cab front fills the whole frame.
      camera.position.set(0, 2.95, -carCentreZ - 12.8);
      tmpDir.set(
        Math.cos(c.pitch) * Math.cos(c.yaw),
        Math.sin(c.pitch),
        Math.cos(c.pitch) * Math.sin(c.yaw));
      tmpTarget.copy(camera.position).addScaledVector(tmpDir, 40);
      camera.lookAt(tmpTarget);
    } else if (view === 'rear') {
      // Inside a tunnel bore the exterior cameras pull in close,
      // otherwise the bore wall hides the train entirely.
      const R = tunnelFactor > 0.5 ? 9 : 38;
      camera.position.set(
        Math.sin(c.yaw) * R,
        tunnelFactor > 0.5 ? 3.6 : Math.max(7.5, 5.5 + c.pitch * 16),
        Math.cos(c.yaw) * R);
      camera.lookAt(0, 2.2, 12);
    } else if (view === 'top') {
      const R = tunnelFactor > 0.5 ? 10 : 34;
      camera.position.set(
        Math.sin(c.yaw) * R * 0.5,
        tunnelFactor > 0.5 ? 8.5 : 46,
        Math.cos(c.yaw) * R * 0.5 + 6);
      camera.lookAt(0, 0, -2);
    } else {
      const R = tunnelFactor > 0.5 ? 8.5
        : camera.aspect < 0.8 ? 24 : 20;
      camera.position.set(
        Math.cos(c.yaw) * Math.cos(c.pitch) * R,
        tunnelFactor > 0.5 ? 3.9 : Math.max(7, Math.sin(c.pitch) * R + 2.5),
        Math.sin(c.yaw) * Math.cos(c.pitch) * R
      );
      if (tunnelFactor > 0.5) {
        camera.position.x = Math.max(-4.1, Math.min(4.1, camera.position.x));
        camera.position.y = Math.min(5.6, camera.position.y);
      }
      camera.lookAt(0, 2.2, -2);
    }

    if (camTrans.t < 1) {
      camTrans.t = Math.min(1, camTrans.t + dt / 0.9);
      const e = camTrans.t * camTrans.t * (3 - 2 * camTrans.t);
      camera.position.lerpVectors(camTrans.fromPos, camera.position, e);
      camera.quaternion.slerpQuaternions(
        camTrans.fromQuat, camera.quaternion, e);
      const targetFov = view === 'interior'
        ? (camera.aspect < 0.8 ? 68 : 60)
        : view === 'platform' ? 55
        : view === 'cab' ? 62
        : (camera.aspect < 0.8 ? 58 : 46);
      camera.fov = camTrans.fromFov + (targetFov - camTrans.fromFov) * e;
      camera.updateProjectionMatrix();
      if (camTrans.t >= 1) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      }
    }
    if (weather.rain > 0.02 && tunnelFactor < 0.5) {
      rain.visible = true;
      const count = Math.floor(RAIN_MAX * Math.min(1, weather.rain));
      rainGeo.setDrawRange(0, count);
      const fall = dt * (13 + weather.rain * 9);
      for (let i = 0; i < count; i++) {
        rainPos[i * 3 + 1] -= fall;
        rainPos[i * 3] += dt * 1.6;
        if (rainPos[i * 3 + 1] < 0) {
          rainPos[i * 3 + 1] = 14 + Math.random() * 2;
          rainPos[i * 3] = (Math.random() - 0.5) * 56;
          rainPos[i * 3 + 2] = (Math.random() - 0.5) * 90;
        }
      }
      rainGeo.attributes.position.needsUpdate = true;
    } else {
      rain.visible = false;
    }
    renderer.render(scene, camera);
    autoQuality(performance.now() - workStart, Math.min(rawDt * 1000, 250));
  }
  frame();

  return {
    setJourney(next) {
      Object.assign(journey, next);
      if (effectiveView() !== appliedView) applyViewMode();
      drawSign(journey.stationZh, journey.stationEn, journey.color);
      drawPids(journey.signLabel || '本站', journey.stationZh, journey.stationEn,
        journey.color, journey.nextStationZh, journey.nextStationEn);
      if (effectiveView() === 'interior') {
        updateLcd(false);
        drawTimerScreen();
      }
    },
    // Pre-warm everything the boarding transition needs while the
    // user is still waiting on the platform: compile shaders for
    // the interior screens (temporarily visible, no frame rendered
    // in between so nothing flashes) and upload their textures,
    // so the walk-in/seat blend does no first-use GPU work.
    warmUpBoarding() {
      try {
        updateLcd(true);
        timerScreenKey = '';
        drawTimerScreen();
        if (trainModelKey === 'hsr') { hsrLedKey = ''; drawHsrLed(); }
        [lcdTex[0], lcdTex[1], timerTex, hsrLedTex, signTex,
         pidsTex, posterTex].forEach(t => {
          if (t && renderer.initTexture) renderer.initTexture(t);
        });
        const restore = [];
        lcdMeshes.concat(timerMeshes, hsrLedMeshes).forEach(m => {
          restore.push([m, m.visible]); m.visible = true;
        });
        renderer.compile(scene, camera);
        restore.forEach(([m, v]) => { m.visible = v; });
      } catch (err) { /* warm-up is best-effort only */ }
    },
    setQuality(setting) {
      qualitySetting = ['auto', 'high', 'medium', 'low'].includes(setting) ? setting : 'auto';
      if (qualitySetting === 'auto') {
        autoCeiling = (window.matchMedia('(pointer: coarse)').matches ||
          Math.min(window.innerWidth, window.innerHeight) < 600) ? 'medium' : 'high';
        if (TIER_ORDER.indexOf(qualityTier) > TIER_ORDER.indexOf(autoCeiling)) {
          applyQualityTier(autoCeiling);
        }
      } else {
        applyQualityTier(qualitySetting);
      }
      return qualityTier;
    },
    setDiag(next) {
      Object.assign(diag, next || {});
      applyViewMode();
      return { ...diag };
    },
    getDiag() { return { ...diag }; },
    getPerfInfo() {
      return {
        qualitySetting, qualityTier,
        pixelRatio: renderer.getPixelRatio(),
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        osmChunksVisible: osmChunks.filter(c => c.mesh.visible).length,
        osmChunksTotal: osmChunks.length,
        osmVisibleInstances: osmChunks.reduce((a, c) =>
          a + (c.mesh.visible ? (c.instances || 0) : 0), 0),
        osmWindowM: QUALITY_TIERS[qualityTier].osmAheadM +
          QUALITY_TIERS[qualityTier].osmBehindM,
        bridgeChunksVisible: osmChunks.filter(
          c => c.bridgeMesh && c.bridgeMesh.visible).length,
        platformsVisible: platformMeshes.filter(pm => pm.mesh.visible).length,
        frameMsAvg: Math.round(frameMsEma * 100) / 100,
        targetFps: QUALITY_TIERS[qualityTier].fps
      };
    },
    getMotionInfo() {
      return { mode: journey.mode, phase: journey.phase,
        velocityRatio: journey.velocityRatio, speed, worldOffset, stationPz, stationTravel,
        speedKmh: journey.speedKmh || 0,
        maxSpeedKmh: journey.maxSpeedKmh || 0,
        speedPhase: journey.speedPhase || 'stopped',
        chainageM: Math.round(chainageM),
        sectionType: currentSample ? currentSample.type : null,
        headingDeg: currentSample
          ? Math.round(Math.atan2(currentSample.hx, -currentSample.hz) * 180 / Math.PI)
          : null,
        platformZ: platform.position.z, trainZ: train.position.z,
        trainY: Math.round(train.position.y * 1000) / 1000,
        osmZ: osmGroup.position.z, view: effectiveView() };
    },
    getAlignmentInfo() {
      if (!alignment) return { active: false };
      return {
        active: alignmentActive, routeId: osmRouteId,
        lengthM: Math.round(alignment.lengthM),
        pointCount: alignment.pointCount,
        stationChainageM: alignment.stationChainageM.slice(),
        sectionLengthsM: Object.fromEntries(Object.entries(
          alignment.sectionLengths()).map(([k, v]) => [k, Math.round(v)])),
        curvedPlatforms: platformMeshes.length,
        stationLayouts: platformMeshes.map(pm => pm.layout),
        stationTypes: alignment.stationChainageM.map((_, i) =>
          alignment.stationType(i))
      };
    },
    sampleAlignment(chainage) {
      if (!alignment) return null;
      const sm = alignment.sample(chainage);
      return { type: sm.type, headingX: sm.headingX, headingY: sm.headingY,
        elevY: Math.round(sm.elevY * 100) / 100 };
    },
    setWeather(next) {
      weather.rain = next ? Math.min(1, Math.max(0, next.rain || 0)) : 0;
      weather.cloud = next ? Math.min(1, Math.max(0, next.cloud || 0)) : 0;
      weather.fog = next ? Math.min(1, Math.max(0, next.fog || 0)) : 0;
      weather.label = next ? (next.label || '') : '';
      weather.source = next ? (next.source || '') : '';
      applySky();
      return { ...weather, solar: skyState.solar || null };
    },
    getWeather() { return { ...weather, solar: skyState.solar || null }; },
    setSkyHour(hour) {
      // Test/screenshot hook: preview day or night lighting on demand.
      const s = skyAt(hour);
      skyState.sky.copy(s.sky); skyState.fog.copy(s.fog);
      skyState.sun = s.sun; skyState.hemi = s.hemi; skyState.night = s.night;
    },
    setEnvironment(env, routeId, trainId) {
      journey.env = env || 'urban';
      if (routeId) loadOsmScenery(routeId);
      if (trainId) loadTrainModel(trainId);
      else if (routeId) loadTrainModel(routeId);
    },
    getTrainInfo() { return { ...trainModelInfo }; },
    getScreenInfo() {
      return { mode: lcdMode, stations: (journey.stations || []).length,
        currentIndex: journey.currentIndex, nextIndex: journey.nextIndex,
        meshes: lcdMeshes.length,
        timerText: journey.timerText || '', timerLabel: journey.timerLabel || '',
        timerMeshes: timerMeshes.length, timerScreensPerCarSide: 4,
        lcdVisible: lcdMeshes.filter(m => m.visible).length,
        timerVisible: timerMeshes.filter(m => m.visible).length,
        camTransition: Math.round(camTrans.t * 100) / 100,
        diagLcd: diag.lcd, view: effectiveView(),
        banner: doorTarget === 0 && doorAmount > 0.01
          ? 'stand-back' : 'mind-gap' };
    },
    getCarInfo() {
      return carTransforms.map((t, i) => ({ car: i,
        x: Math.round(t.x * 100) / 100, z: Math.round(t.z * 100) / 100,
        rotYDeg: Math.round(t.rotY * 180 / Math.PI * 100) / 100 }));
    },
    getDoorInfo() {
      return { amount: Math.round(doorAmount * 1000) / 1000, speed,
        target: doorTarget,
        state: doorAmount >= 0.99 ? 'open' : doorAmount <= 0.01 ? 'closed'
          : doorTarget > doorAmount ? 'opening' : 'closing',
        psdVisible: psdGroup.visible,
        psdOppVisible: psdOppGroup.visible,
        gateType: 'half-height', gateTopY: GATE_TOP_Y,
        departHoldRemainingS: Math.max(0,
          Math.round((departHoldUntilMs - performance.now()) / 10) / 100),
        rightDoorZ: Math.round(carMeshes[0].doorPos.position.z * 1000) / 1000,
        leftDoorZ: Math.round(carMeshes[0].doorPosL.position.z * 1000) / 1000,
        interiorLoaded: trainModelInfo.loaded && !!trainModelInfo.interior };
    },
    setSeat(next) {
      if (!next) return { ...seat };
      if (['front', 'middle', 'rear'].includes(next.car)) seat.car = next.car;
      if (['left', 'right'].includes(next.side)) seat.side = next.side;
      if (['window', 'door'].includes(next.type)) seat.type = next.type;
      applySeat();
      return { ...seat };
    },
    getSeat() { return { ...seat, offsetM: SEAT_OFFSET_M[seat.car] || 0 }; },
    setViewMode(mode) {
      const map = { interior: 'window', exterior: 'follow' };
      const next = map[mode] || mode;
      viewMode = ['follow', 'rear', 'cab', 'window', 'top'].includes(next)
        ? next : 'window';
      applyViewMode();
      return viewMode;
    },
    resetView() { return resetView(); },
    setCameraAngles(yawDeg, pitchDeg) {
      const c = cam[effectiveView()];
      c.yaw = c.tYaw = yawDeg * Math.PI / 180;
      c.pitch = c.tPitch = pitchDeg * Math.PI / 180;
      c.vYaw = 0; c.vPitch = 0;
      return this.getCameraInfo();
    },
    getCameraInfo() {
      const base = { seat: { ...seat },
        cameraPos: camera.position.toArray().map(v => Math.round(v * 100) / 100) };
      const view = effectiveView();
      const c = cam[view];
      const deg = r => Math.round(r * 180 / Math.PI * 10) / 10;
      return { ...base, view, yawDeg: deg(c.yaw), pitchDeg: deg(c.pitch),
        targetYawDeg: deg(c.tYaw), targetPitchDeg: deg(c.tPitch) };
    },
    getViewMode() { return viewMode; },
    getAnimInfo() {
      return { camTransition: Math.round(camTrans.t * 100) / 100,
        tilt: Math.round(tiltCurrent * 1000) / 1000,
        reducedMotion };
    },
    getOsmInfo() {
      const govFine = osmChunks.filter(c => c.govFineMesh && c.govFineMesh.visible);
      const govCoarse = osmChunks.filter(c => c.govCoarseMesh && c.govCoarseMesh.visible);
      return { active: osmActive, routeId: osmRouteId,
        govChunks: osmChunks.filter(c => c.govFineMesh).length,
        govVisible: govFine.length + govCoarse.length,
        govFineVisible: govFine.length,
        govCoarseVisible: govCoarse.length,
        govTrianglesVisible:
          govFine.reduce((n, c) => n + c.govFineMesh.userData.govTriangles, 0) +
          govCoarse.reduce((n, c) => n + c.govCoarseMesh.userData.govTriangles, 0),
        govLodSwitchM: GOV_LOD_SWITCH_M,
        children: osmGroup.children.length, groupZ: osmGroup.position.z };
    },
    setRouteColor(color) {
      stripeMat.color.set(color);
      interiorAccentMat.color.set(color);
      if (interior.userData.accentMat) interior.userData.accentMat.color.set(color);
      const old = sideTex;
      sideTex = trainSideTexture(color);
      sideMat.map = sideTex;
      sideMat.needsUpdate = true;
      old.dispose();
      journey.color = color;
      signKey = '';
      pidsKey = '';
      drawSign(journey.stationZh, journey.stationEn, color);
      drawPids(journey.signLabel || '本站', journey.stationZh, journey.stationEn,
        color, journey.nextStationZh, journey.nextStationEn);
    },
    dispose() { cancelAnimationFrame(raf); renderer.dispose(); }
  };
}
