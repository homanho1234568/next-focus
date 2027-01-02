# Third-party notices

Next Focus's own code is MIT-licensed (see LICENSE). The components and data
below are **not** covered by that licence and remain under their own terms.

## Minecraft Transit Railway (train models + station textures)

Train exterior/interior models (`data/train-r.*`, `data/train-m.*`,
`data/train-a.*`), door geometry, and station block textures
(`data/station-atlas.webp`) are adapted from
[Minecraft Transit Railway](https://github.com/Minecraft-Transit-Railway/Minecraft-Transit-Railway)
(MTR mod): geometry converted/merged, textures resized to WebP, and MTR
Corporation trademark logos removed/painted out. No code from that repo is
executed or included; only model/texture assets were read and converted
(`tools/build-train-models.py`, `tools/build-station-atlas.py`).

MIT License

Copyright (c) 2022 Jonathan Ho

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Note: the MIT licence covers the mod's own assets. It does not grant rights
in MTR Corporation trademarks, liveries, or station/line names; those appear
in this project for identification only. This project is independent and is
not affiliated with or endorsed by MTR Corporation Limited.

## three.js

`vendor/three.module.min.js` is three.js r160, MIT License,
Copyright (c) 2010-2023 three.js authors. Full text:
`vendor/THREE-LICENSE.txt` (kept alongside the vendored file).

## OpenStreetMap data (ODbL)

`data/osm-*.json` (buildings, roads, water) and `data/align-*.json`
(track alignment) are derived from OpenStreetMap data
(© OpenStreetMap contributors), via the Geofabrik Hong Kong extract,
processed by `tools/build-osm.mjs` / `tools/build-alignment.mjs`.

OpenStreetMap data is available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Attribution ("© OpenStreetMap contributors") is shown in the app UI and must
be kept in any redistribution. The derived databases in `data/` are offered
under ODbL 1.0 (share-alike applies to the database, not to this project's
code). The raw extract `tools/hong-kong-latest.osm.pbf` (~37 MB) is not
committed; download it from Geofabrik to rebuild.

## Announcement audio fragments (Fish Audio) — rights caveat

`audio/fragments/*.mp3` (336 clips: zh / pu / en) were generated with
Fish Audio voice models (Cantonese / Mandarin / English announcement-style
voices; model IDs listed in `docs/announcement-templates.md`) via the
Fish Audio API on a free model tier. The announcement scripts are original.

Caveat: the voice models imitate real MTR announcement voices. Rights in a
cloned/imitated voice, and Fish Audio's terms for generated output and for
redistribution of that output, are **not** cleared by this project's MIT
licence. Before redistributing these clips (including in a public repo),
confirm: (1) Fish Audio's current terms allow redistribution of generated
audio, and (2) you accept the voice-imitation risk. If in doubt, exclude
`audio/fragments/` from the repo — the app falls back to
`speechSynthesis` / on-screen text when clips are missing
(`audio.js` announceFragments fallback), so the project still runs.
Do not relicense these clips under MIT.

## Other assets

- `og-preview.png` (1200x630): screenshot of this app plus original title
  text, no MTR logo. Covered by the project licence, except that the
  screenshot necessarily depicts the third-party-derived models/data above.
- `icons/*.png`: original app icons, covered by the project licence.
- Real-time train data is fetched at runtime from the MTR Next Train open
  data API (rt.data.gov.hk); no API key is required or bundled.
- `tools/package.json` declares ISC for the tools folder; its only
  dependency (`osm-pbf-parser`) is installed via npm and not vendored
  (`node_modules/` is gitignored).

## Hong Kong Government 3D Visualisation Map (Hung Hom-Kowloon Tong pilot)

Building models for the East Rail Hung Hom to Kowloon Tong pilot section are
derived from "3D Visualisation Map", Lands Department, Government of the
Hong Kong SAR, obtained from 3d.map.gov.hk and the Common Spatial Data
Infrastructure Portal (portal.csdi.gov.hk), and changed by us. The
Government owns the intellectual property rights in the data. The derived
file `data/gov3d-eal-huh-kot.json` is not covered by this project's
MIT licence.

## Lucian UX/UI Prompt (account sheet elements #402-#408)

The local profile sheet UI elements (`account.css`, `account.js`, and the
matching markup in `index.html`) are adapted from
[Lucian UX/UI Prompt](https://lucianlabs.dev/uxui-prompt/) elements
#402-#408, MIT License (c) 2026 Seokwoooo. Each element retains its MIT
comment in source. Copy and outcomes were adapted to Next Focus's
local-only profile preview (no account system).

## CR450BF-0501 high-speed train model

The HSR train (`data/train-hsr.json`, `data/train-hsr.webp`, converted
and decimated by `tools/build-cr450.py`) is adapted from the
CR450BF-0501 add-on pack by **SanbrinaYao Work / GPTAstra_Addon**,
licensed **CC BY-NC-SA 4.0**
(https://creativecommons.org/licenses/by-nc-sa/4.0/). The Blender
source is published under CC BY-NC 4.0. Use is **non-commercial
only**, with attribution; adaptations must be shared under the same
licence. These model files are **not** covered by this project's MIT
licence and are excluded from the public GitHub repo. Next Focus is
free and non-commercial. Vehicle and railway marks belong to their
respective owners; this is an unofficial community model.


## Structures data (v57)

Footbridge polygons near each line: Highways Department, via CSDI / DATA.GOV.HK (official open data). Road-crossing bridges, rail viaducts and tunnels: OpenStreetMap bridge/tunnel tags (ODbL), explicitly not official data. Announcements are TTS-only from v57; pre-generated Fish fragments are temporarily removed from the deployment.

