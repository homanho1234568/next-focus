# Next Focus — Modelling Engineering Handover (for GPT)

> Handover date: 2026-12-24. Live version: **v45** at https://nextfocus.homanho.top
> (service worker cache `next-focus-v45`). Public repo:
> https://github.com/homanho1234568/next-focus
> Owner: Homan （何梓睿）, Hong Kong secondary-school student. Reply to him in
> **zh-HK （香港繁體中文／廣東話）**; technical terms may stay in English.
> He gives short, fragmented instructions and screenshots; infer from context,
> act when direction is clear, and never claim a visual fix works until a
> screenshot you inspected actually shows it fixed. He has repeatedly caught
> "fixed" screenshots that still showed the defect.

## 1. What the product is

**Next Focus** is a public, free, no-account train-focus PWA: ride a Hong Kong
railway line in 3D while a focus timer runs. Classic mode (choose 5–60 min)
and real-train mode (join an actual train via the official MTR Next Train API,
position estimated, **pausing forbidden**, earns 2 tickets vs classic 1).
Completing sessions earns 車票 (tickets) spent unlocking lines at escalating
prices 1/3/5/7/9 by purchase order. East Rail is the free default line.

Lines (all modelled): 東鐵綫 East Rail 紅磡→上水 (11 stations, default),
東涌綫 Tung Chung 東涌西→香港 (incl. 東涌西/東涌東 labelled 興建中·2029,
excluded from real-time boarding), 荃灣綫， 觀塘綫， 港島綫， and 高鐵 HSR
香港西九龍→福田→深圳北 (classic only, no real-time API, never fake it).

Flow: 開始頁 (start) → 選擇頁 (route/mode/task/seat/duration) → 專注頁
(focus). Session starts **first-person on the platform**, train arrives in
~10 s, doors open, boarding transition to chosen seat, doors close, wait 2 s,
depart. Focus timer starts after boarding. Focus page forces landscape via
fullscreen + `orientation.lock('landscape')`; start/select pages are normal
portrait full-screen (CSS rotation was tried and abandoned — half-screen bug
on real Chrome). Update toast (music-map style) must **never pop up during a
focus session**; queue it. Reload mid-session must resume the same session
wall-clock based, never restart.

## 2. Architecture / file map

Plain HTML/CSS/JS + Three.js (vendored `vendor/three.module.min.js`, MIT).
No build step, no framework. Cloudflare Pages project `next-focus`;
`focus.homanho.top` 301-redirects to `nextfocus.homanho.top`.

| File | Role |
|---|---|
| `index.html` (~450 lines) | Three pages, PIDS cards, camera buttons, account panel |
| `styles.css`, `account.css` | UI styles (account = lucian-uxui 402–408 local-profile panel) |
| `app.js` (~2,340 lines) | App state, pages, timer, tickets, real-train polling, PIDS, update toast, session persistence. `BUILD = 'v45'` |
| `scene.js` (~4,760 lines) | **All 3D modelling/rendering** — trains, stations, scenery, tunnel, catenary, cameras. `createScene(canvas)` |
| `logic.js` (~670 lines) | Pure journey/motion/door logic, unit-tested |
| `audio.js` (~570 lines) | Synthesized sounds + announcement fragment sequencing |
| `account.js` | Local-profile preview panel (no real accounts, no password storage) |
| `sw.js` | Service worker; bump cache name every release |
| `data/align-*.json` | Per-line alignment splines (chainage, heading, section type) |
| `data/osm-*.json` | Per-line OSM scenery (buildings/roads/water in corridor) |
| `data/train-{r,m,a}.json` + `.webp` | Converted MTR mod train geometry + texture |
| `data/station-atlas.json/.webp` | MTR mod station block-texture atlas |
| `data/fragments.json` | Announcement fragment manifest (336 clips, 3 languages) |
| `tools/build-osm.mjs` | Geofabrik HK extract → per-line scenery JSON |
| `tools/build-alignment.mjs` | OSM route relations → alignment JSON |
| `tools/build-train-models.py` | MTR mod model → train JSON buckets |
| `tools/fix-train-alignment.py` | One-off bucket-shift correction (marker `alignmentFix: bucket-shift-v1`) |
| `tools/build-station-atlas.py` | Station textures → atlas |
| `tools/build-fragment-list.mjs` | Fragment manifest builder |
| `tests/logic.test.js` | Logic tests (24 items + HSR) |
| `tests/headless.mjs` + `tests/*-shot.mjs` | Headless screenshot/flow tests |
| `tests/door-geometry.test.py` | Door geometry regression |
| `docs/announcement-templates.md` | Trilingual announcement template library |
| `deploy.py` | Maintainer-only Cloudflare Pages deploy (not in public repo) |

**Binary assets are NOT in the GitHub repo** (connector pushes UTF-8 text
only): icons, `og-preview.png`, train/station WebP textures, 336 Fish Audio
MP3 fragments. A fresh clone will not render textured trains or play
announcements until those are supplied. Live site has them via deploy.

## 3. Modelling pipeline

### 3.1 Coordinate system and world building

- Everything is built along the **alignment spline**: chainage (metres along
  line) + lateral offset. Train, platforms, scenery, catenary all sample the
  spline; heading follows curves. Curved stations are real: platform geometry
  sampled every 8 m over ±64 m, signs rotated by local heading.
- `WORLD_SCALE = 0.5` historically halved lateral distances; infrastructure
  was re-widened to match the train: track ±2.1 m, platform edge 3.2 m
  (0.15 m gap to train), screen doors 3.42 m, tunnel wall 5.6 m, viaduct
  deck 5.6 m, poles 5.2 m. **Do not reintroduce scale mismatches** — train/
  environment clipping was a recurring bug class.
- Geometry is merged into 300 m chunks, layered main/detail/night-glow;
  detail layer only within ~340 m, off at low quality. ~14 draw calls.
  Flat-shaded Lambert materials, hemisphere + directional light only, baked
  face shading. Mobile: antialiasing off, DPR capped, shadows off at
  medium/low. Quality tiers auto/high/medium/low.
- Real Hong Kong sun position (lat/lon + date/time) drives light direction,
  sky colour, night判定； HKO open data drives rain/cloud/fog with a
  settings toggle, source labelled, offline fallback keeps real sun only —
  never fake weather.
- Footbridges and station structures must generate across the **whole
  visible range** (fog far ≈ 400 m; station/platform/footbridge layers shown
  480 m both directions). Late pop-in is a known complaint.

### 3.2 Trains (MTR mod conversion)

- Source: Minecraft Transit Railway mod, **MIT licensed**
  (github.com/Minecraft-Transit-Railway/Minecraft-Transit-Railway,
  © 2022 Jonathan Ho). Only model/texture assets converted; **no repo code
  executed**. MIT attribution in footer/README/THIRD_PARTY_NOTICES.
  MTR Corporation logos stripped (M-train logo painted out).
- Mapping: 東鐵 = R-train, 東涌 = A-stock (TCL livery),
  荃灣/觀塘/港島 = M-train (no Q-train in repo; approximation). HSR is
  original Fuxing-style procedural geometry, **no door-top LCD** (carriage-end
  LED strip instead, per Homan's reference photo).
- Converter buckets: exterior / interior / doorPos / doorNeg / glass, later
  split door interior/exterior faces. **Critical converter lesson:** buckets
  must share the exterior midpoint when centring; centring each bucket on its
  own z-range misaligned interior/doors/glass by 0.6–1.8 units.
- Carriage interior must **fully follow the MTR mod model** （車廂完全跟足
  mtr mod): seats, poles, floor, ceiling, doors, windows from the model, no
  procedural substitutes where the model has parts. Known exception: a thin
  grey speckled anti-slip floor overlay sits 15 mm above the model floor
  because the model floor texture reads as platform tiles (Homan complained
  twice: 車廂地面有問題）. Keep overlay aligned to door thresholds.
- Two cars articulate independently: each car positioned/yawed by spline at
  its own centre chainage; bogies follow car; opposing train same. At
  termini, chainage must **extrapolate linearly beyond the alignment end**
  (`sampleWorldExt`) or cars stack/compress into each other （車堆疊版 bug).
- Pantographs: R/A yes, M no (third rail). Procedural front detail boxes do
  NOT fit sloped MTR cabs (orange protrusion bug) — MTR types use the model's
  own front; procedural front only for HSR.
- Textures: full resolution WebP q92 (R/A 1344 px, M 1280 px), anisotropy 16.
  **Alpha cutout:** transparent texture pixels rendered as black blocks
  （黑色一塊塊是未摳圖） — materials need `alphaTest 0.5`; glass uses texture
  alpha blending. Door/shell materials use `emissiveMap` so texture shows
  regardless of lighting/normals (black door panels fix).

### 3.3 Doors and screens

- Model-original door panels slide. **Hard rule: 列車開車後必須為關門** —
  train cannot move until doors fully closed; doors locked while moving;
  headless invariant test asserts door closed whenever velocity > 0, all
  lines incl. HSR. Sequence: arrive → doors open (**platform side only**,
  currently always right; per-station island/side variation not yet done) →
  dwell → beeps + 請勿靠近車門 → **linear** closing 2.4 s (opening 2.0 s,
  no easing, Homan: 關門太快，線性動畫） → wait 2 s → depart. Underground
  half-height screen doors （幕門用 MTR mod 半高， ~1.4 m, atlas texture)
  slide in sync.
- Door geometry facts: MTR model panels already meet at doorway centre when
  closed (centre gap = 0). Do NOT add a closed offset — that left a 0.9-unit
  gap （門閂唔到，少咗一道門）. Slide distance must be ≥ panel width
  (A-stock 1.12). HSR/PSD panels were once built mirrored; check slide
  direction per side. Regression: `tests/door-geometry.test.py`.
- Interior door flicker: interior/exterior door faces are coplanar in the
  model → z-fighting black flicker on phone GPUs. Fixes in place: interior
  door translated inward (R 70 mm / M 130 mm / A 150 mm, ≥65 mm from inner
  wall), polygonOffset layering, renderOrder separation, shell-visibility
  hysteresis (no per-frame toggling), narrowed window-cutout shader, Linear
  texture filtering, near plane 0.3 interior. **Still reported flickering
  on real device at v32; v34+ fixes unverified on phone.** Verify with
  consecutive-frame diff (target changed pixels 0.00%) AND ask Homan.
- Split-shell rendering: interior view draws interior shell + doors only;
  exterior draws exterior shell + doors only; other shell joins only while
  doors open. Transparent glass batch not drawn in interior view.
- Screens: **長屏放路線圖，方屏放倒數** — wide door-top LCD always shows
  route map (line colour, travelled section grey, station dots, bilingual
  names, interchange markers, 請在此邊落車； dwell/closing adds bottom
  banner 請小心月台空隙 / 請勿靠近車門 bilingual, route map stays visible).
  Square screens between doors show focus countdown large (e.g. 24:59),
  shared canvas texture redrawn only when second/label/colour changes.
  LCD must hug the wall (protrusion < 0.1 unit, y ≈ 2.84–3.14) or it becomes
  a giant slanted plane cutting the camera at window seats （個 Mon 卡咗入去
  bug) and must not hide during boarding transition （路線圖屏幕不知去向）.
  HSR has no LCD/square screens; end LED strip only.

### 3.4 Stations, platforms, tunnel, footbridges

- Complete station restoration （完整車站還原）: both platforms full length
  (edge, yellow line, tactile paving with raised dots, half-height screen
  doors, mosaic walls), cross-track concourse bridge with ticket gates and
  railings, end stairs/escalator towers with exit signs, station-name wall
  band, end walls. **Platform end walls must not protrude into the track**
  （月台尾端的牆不要凸出路軌）. Layout by station type: underground side /
  elevated island / surface wide side, modelled originally with Google Maps
  imagery as layout reference only — never copy Google imagery assets.
- Station assets: 24 MIT MTR mod block textures in atlas (PSD glass/leaves,
  platform floor, tactile, mosaic, columns, bins, gates, ticket machines,
  escalator, lift doors, signs, clock, ceiling lights; MTR logo excluded).
  Platform floor: mosaic tiles tiled every 2 m + concrete edge band; do not
  stretch edge/tactile textures across the whole platform (checkerboard bug).
- Tunnel (Homan's reference: dark, "真的好好看"): deep charcoal wall panels
  with vertical seams, two horizontal cable runs, sparse beige light strips,
  twin-bore arched lining, centre dividing wall, walkway with yellow edge,
  drainage channel, emergency signs, slab track in tunnel. Tunnel sections
  suppress surface scenery.
- Catenary (East Rail/Tung Chung/HSR): portal frames must be **connected**
  （杆要連着） — beam spans pole to pole, pole tops reach upper chord,
  droppers between messenger and contact wire, lattice, insulators,
  registration arms, tension weights, wires continuous in main layer.
  Urban lines: third rail. Track: three-layer rail profile, fasteners,
  concrete sleepers 2.5 m spacing, ballast shoulder/cess, cable trough,
  near-station crossovers.
- Footbridges/elevated crossings: **keep and detail** （保留，但要細緻化） —
  glass parapets + handrails, edge beams, canopy + columns, under-bridge
  lighting, stair treads + handrails, towers outside train envelope.
  Road-over-rail crossings are elevated bridges (deck ≈ 7.3, parapets,
  piers outside envelope, vehicles on deck), never flat across tracks.
- General rule from Homan: **全部建模細緻化，讓我看下去就知是什麼** —
  every modelled thing recognisable at a glance (building parapets/rooftop
  plant/shopfront light bands, road markings/vehicles/street lights,
  signals with night glow, speed signs, mileposts, equipment boxes, fences,
  trees). Keep merged/chunked; do not add draw calls casually.

### 3.5 OSM alignment and scenery

- Alignment from OSM route relations (East Rail `6587828` current for
  紅磡→上水 29,377 m; earlier segment relation `6587849`; Tung Chung
  `5317704`, Tsuen Wan `269669`, Kwun Tong `272125`, Island `4432665`),
  Douglas–Peucker 3.5 m. Section type (tunnel/elevated/at-grade/embankment/
  cutting) from OSM tags + known-characteristic overrides. Route realism
  rule: **跟返實際路線，有曲就曲／地下就地下，曲車站也是**.
- Scenery: Geofabrik Hong Kong extract preprocessed locally (Overpass too
  congested); buildings within ~380 m corridor extruded from footprints
  (`height`/`building:levels`, estimated where missing), plain grey-black
  masses with track-facing window grids + night lit layer. Attribution
  “實景數據 © OpenStreetMap contributors” persistent on focus page; ODbL.
- **Buildings-on-track root cause (fixed v43):** the clearance filter compared
  scene coordinates against `alignment.sample()` which returns metres `{x,y}`
  with no `z`; `Math.hypot(..., z - undefined)` = NaN, `NaN < 20` always
  false, so nothing was ever filtered. Fix: spatial grid distance from
  building centre to both track centrelines minus footprint half-diagonal;
  edge must clear train envelope (near stations also platform). Removed:
  East Rail 71, Island 244, Kwun Tong 90, Tung Chung 54, Tsuen Wan 217
  intruding buildings. **Any new scenery filter must be unit-checked for
  NaN/coordinate-space mismatches.**
- Approximations (documented, not survey-grade): station chainage offsets
  （大圍 ~113 m, 大學 ~93 m, 銅鑼灣 area centre), building heights estimated,
  Tung Chung West (~1.25 km tunnel extension from published coordinates
  22.2805, 113.9342) and East (22.2968, 113.9581) chainage approximated,
  HSR cross-border alignment/scenery realism unverified.
- Government 3D map (Lands Department CSDI/Open3Dhk Cesium tiles) is **not**
  integrated; streaming key requires emailing 3dmap@landsd.gov.hk. Never
  claim government 3D is used. Homan chose OSM.

### 3.6 Cameras and motion feel

- Camera modes (circular buttons, Homan's reference layout): 跟拍 / 車後 /
  視野 (cab) / 窗邊 (window, default interior) / 俯瞰 + 重置. Drag yaw
  unlimited 360°, pitch clamped only against flipping, inertia, touch +
  mouse. Interior default: close to window, seat backs not in frame.
  Cab view must hide exterior shell/windscreen/interior wall or camera sits
  inside opaque front （車頭視野見唔到嘢 bug).
- **Carriage balance: 禁止大幅度擺動.** Bob 0.006, curve tilt cap 0.008,
  sway 0.003, camera follows only 30% of tilt, straps gentle. Train bob must
  be base + absolute offset, never accumulated per frame (tearing bug).
- Single velocity source from motion curve: accelerate, cruise, smoothstep
  decelerate, exact zero during dwell/pause; all scrolling elements audited.
  Scene speed = segment distance ÷ running time.
- Boarding animation lag: preload/warm up during 10 s platform wait (compile
  screen shaders, upload LCD textures, preload announcement audio), cap
  pixel ratio 0.85 during boarding, no canvas realloc mid-transition, split
  LCD redraws across frames, no per-frame allocations in transition.

## 4. Hard rules (do not break)

1. **No emoji in any code** — UI text, notifications, comments, strings.
   Text labels or original SVG/pictograms only.
2. **Doors closed while moving**, always, all lines; depart 2 s after full
   close; doors open platform side only.
3. **Two PIDS layouts, never mixed:** MTR lines = route-strip card top-left
   (exit-side pill, line name, grey travelled / line-colour ahead, yellow
   dots, interchange ticks) — **layout must not change**; HSR only =
   next-station card （各站停車 chip, destination, large bilingual next
   station, station code, transfer box). **No orange track outline** anywhere.
4. No MTR Corporation logos/trademarks; no recorded MTR announcements/chimes;
   sounds synthesized; announcements are Fish Audio TTS fragments (see §6).
5. Never present placeholder/sample/estimated content as real. Label
   estimated train position 推算跟車； HSR classic-only; Tung Chung West/East
   興建中； weather source labelled; account panel is local-only preview.
6. Forms/buttons: immediate visible feedback, errors state reason + next
   step, no silent failures.
7. Update prompt never during focus; reload resumes session.
8. Real-train mode: no pause, +2 tickets; disappearance/disruption shows
   clear state with transfer/switch options, never silently ends or fakes
   arrival. Poll every 15 s, next station + destination only, no overlap,
   backoff 30→60→120 s, reject trains predicted >90 s ago, downstream match
   must fit scheduled window (earlier than 82% = another train), anchor
   correction capped 6 s/poll, monotonic progress.
9. Third-party assets: only clearly licensed. Investigated and **rejected
   pending written permission**: BVECS/HSRoutes packages 239 (East Rail) and
   121 (HSR) — platform terms require author authorisation, HKRSC layer
   stricter; SketchUp 3D Warehouse （郭真） — public PWA redistribution is
   impermissible aggregation; 3dmodels.org CRH380A and CadNav 52237 — licence
   does not cover web redistribution. Nothing downloaded/converted from any
   of them. Do not use without written approval.
10. Easter egg (Homan's own testing tool, keep hidden, do not publicise in
    UI): tap ticket balance 10× within 6 s → +1000 tickets.

## 5. Known bugs / unverified (as of v45)

Real-device verified good: v41 "好好多" (much better), v43/v44/v45 shipped.
**Not yet verified on Homan's phone:** interior door flicker fully gone,
boarding-animation smoothness after preload fix, carriage floor look,
route-map screen visibility, half-height screen doors, new tunnel look,
Sheung Shui extension scenery, 5–60 min picker feel, footbridge detail,
FPS/stutter (detail + wider visible window raised triangle count),
announcement voice quality/timing (incl. English/Putonghua models),
WebAuthn branch + touch feel of account panel, complete real-train journey
feel, curved-platform fit, 360° touch inertia, OG preview when sharing.
Headless passes repeatedly failed to predict real-device half-screen, black
doors and flicker — treat headless visual claims cautiously; inspect every
screenshot before presenting it as fixed. Diagnostic mode `?diag=1` shows
version/FPS/draw calls/quality and layer toggles.

## 6. Announcements and audio (context for modelling-adjacent work)

Template + variables system （骨架句式＋變數詞組）, trilingual order
粵語 → 普通話 → 英語； spec in `docs/announcement-templates.md`. 336
fragments (112 per language) generated with Fish Audio models chosen by
Homan: Cantonese `319149382a234142afb4c6277c76b661`, Putonghua
`48cac7190d014c219e779353f3d38629`, English `2c8bfdaad0ef43748e7b27fd1366304e`
(public model IDs, not secrets). Corresponding-language voices only — never
one voice reading another language. Sequence: chime → 下一站 X → interchange
→ door side → 請勿靠近車門 → Putonghua → English; platform arriving/not-in-
service and disruption templates included. Missing fragment falls back
per-fragment to speechSynthesis. Rights caveat: community voice models likely
imitate real announcers; MP3s excluded from public repo for this reason.

## 7. Build, test, deploy, GitHub sync

- No build step. Serve the folder statically for local dev; `?test=` uses
  separate localStorage; `?diag=1` diagnostics.
- Tests: `tests/logic.test.js` (logic + HSR), `tests/door-geometry.test.py`,
  headless screenshot suites `tests/headless.mjs`, `tests/*-shot.mjs`
  (reference local paths; may not run as-is elsewhere). Emoji-scan code
  before release. Verify live after deploy: page/manifest/SW/scene/app/audio/
  OSM/icons 200 with correct types, `focus.homanho.top` 301, SW cache name
  matches new version, start page shows new version label.
- Release ritual: bump `BUILD` in `app.js`, SW cache in `sw.js`, asset query
  strings; deploy to Cloudflare Pages project `next-focus`; **every
  deployment also pushes to GitHub** `homanho1234568/next-focus` (public),
  commit message carries version (e.g. `v45: ...`). Push is text-only via
  connector; binary assets stay out (see §2). Secret-scan before every push
  (zero keys so far; Fish API key lives in a secure vault, never in repo).
- Monitoring already set: UptimeRobot 5-min + 15-min auto-check (10 sites
  incl. Next Focus); do not add Next Focus to the public status page.

## 8. Next tasks, in priority order

1. Real-device verification pass with Homan: door flicker, boarding lag,
   floor, route-map screen, tunnel, Sheung Shui segment, FPS. Fix what he
   screenshots; one isolated change at a time on the proven path.
2. Per-station platform side (island/side) so door opening side varies
   correctly; LCD exit-side follows.
3. Performance: if phone still stutters, fix ribbon winding to remove
   DoubleSide merged material; audit detail-layer radius vs triangle count.
4. Station-by-station layout refinement against map references (East Rail
   first), keeping end walls clear of track and footbridges in visible range.
5. More Hong Kong lines (unlock ladder continues 9, 11, …) reusing alignment/
   scenery pipeline; Q-train model if a suitably licensed source appears.
6. Optional, only if Homan chooses: permission letters for BVECS 239/121 and
   SketchUp author; government 3D API-key application (3dmap@landsd.gov.hk)
   and Cesium 3D Tiles integration.

## 9. Working style with Homan

- Confirm what will change before modifying a project; aim clearly better
  than last version, no filler. When he says 開工/ALL/毋須確認， proceed
  without re-asking. When he says collect suggestions first, only record.
- Reference images: borrow layout/standards only within the scope he marks
  （可直抄 but no orange outline; PIDS layout HSR-only vs MTR). Do not
  generalise a scoped instruction to other modes.
- "簡潔" means clear hierarchy, not deleting deliberate modules.
- He tests on a real phone and screenshots defects immediately; respond to
  the screenshot, find root cause first （先查點解有）, then fix.
- Late night / travelling: do not nag for real-device tests.
