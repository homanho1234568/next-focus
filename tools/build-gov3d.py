#!/usr/bin/env python3
"""Build a government 3D pilot dataset for Next Focus.

The segment is parameterised (chainage range, station landmarks,
output path, clearances); the defaults reproduce the original pilot:
East Rail Tai Wai (chainage 8475 m) to Sha Tin (chainage 9816 m),
plus/minus 400 m of chainage for visibility, i.e. chainage
8075..10216 m, within a 380 m corridor of the alignment in
data/align-eal-huh-tap.json. The Hung Hom to Kowloon Tong segment
(chainage 0..4355 m, covering Hung Hom 0, Mong Kok East 2196 and
Kowloon Tong 3955 plus 400 m beyond Kowloon Tong) is built with:

  python3 tools/build-gov3d.py --chainage-min 0 --chainage-max 4355 \
      --station "Hung Hom:0:22.3050328:114.1819828" \
      --station "Mong Kok East:2196:22.3222575:114.172115" \
      --station "Kowloon Tong:3955:22.3372538:114.1759568" \
      --clearance-m 6.8 --station-clearance-m 16.6 \
      --corridor-m 560 \
      --target-triangles 190000 --coarse-target-triangles 60000 \
      --lod-switch-m 1000 --cell-m 0.9 --coarse-cell-m 3.5 \
      --zip-dir .gov3d-cache \
      --no-download --sheets <18 sheets from the v63 payload> \
      --out data/gov3d-eal-huh-kot.json

(The disk-backed --zip-dir matters for large segments: 18 sheets
total about 890 MB, more than the /tmp tmpfs holds, so the default
cache deletes processed zips and a rerun re-downloads them. The
.gov3d-cache directory is gitignored; never commit the zips.
v65 quality pass: the v64 settings (380 m corridor, 1.2 m cell,
112k/28k targets, 18-triangle floor) read as sparse melted blocks
in the top view, so the corridor widens to 560 m for skyline
context, clustering tightens to 0.9 m, budgets rise to 190k/60k
and per-model floors rise so small buildings keep their shape.
The 1 km fine/coarse LOD switch is unchanged.)

Sheets: --sheets takes an explicit comma-separated list. When it is
omitted and the chainage range/corridor are the defaults, the
original pilot sheet list is used; otherwise sheets are discovered
from the FeatureServer by intersecting the sheet polygons with the
alignment polyline buffered by the corridor width (this reproduces
the original 13-sheet list exactly for the default segment).

Source: Lands Department "3D Visualisation Map (Non-textured models)"
via the CSDI Portal, dataset landsd_rcd_1742809441342_98380,
FeatureServer layer 0 (Nontextured_models). The per-sheet glTF zip
URL is read from the official Format_glTF field at run time. That URL
carries a key: it is never printed, logged or written to any file.
Zips are cached in /tmp/gov3d (override with --zip-dir); only the
BUILDING and INFRASTRUCTURE model folders are read from each zip,
TERRAIN is skipped. Models are deduplicated by model ID across
sheets.

Coordinates: each glTF node matrix translation is Hong Kong 1980 Grid
(EPSG:2326): easting = glTF X, height (HKPD) = glTF Y,
northing = -glTF Z; local positions are x east, y north, z up.
EPSG:2326 is converted to WGS84 with the inverse Transverse Mercator
projection on the International 1924 ellipsoid followed by the EPSG
7-parameter Helmert transformation (towgs84 -162.619, -276.959,
-161.764, 0.067753, -2.243648, -1.158828, -1.094246). The false
origin (836694.05, 819069.8) converts to approx
(22.310602, 114.181009), which the script validates on every run.
Scene-local metres are relative to Hung Hom (22.3050328,
114.1819828) with the existing project factors
kx = 111320*cos(lat0), ky = 110540, matching tools/build-osm.mjs.

Scene mapping (same conventions as scene.js WORLD_SCALE and the OSM
building layer): x = eastM*0.5, z = -northM*0.5,
y = -1.3 + elevY + (heightM - modelMinHeightM)*0.5, where elevY is
the smoothed alignment elevation offset from logic.js at the model
centroid chainage. Per-model minimum height is used as the base so
hillside/podium models sit on the flat scene ground exactly like the
existing OSM boxes instead of floating at their absolute HKPD height;
relative roof height above the model base is preserved. The
vertical scale matches the horizontal 0.5 units/m (v64 used 0.4,
which squashed every building 20% against its own footprint).
Clearance is enforced twice: footprint bbox before loading, and
per-vertex after decimation (QEM points can move outside the
bbox); a model with any vertex inside the clearance of either
track centreline is dropped whole. Vertex colours carry a
per-model procedural facade tint (seeded by model ID, roof faces
darker); the renderer adds window grids in a shader. This is a
procedural facade, not photographic texture: the official
individualised (textured) sheets are ~2 GB each vs ~40 MB
non-textured, too large to ship in the PWA.

Filtering: a model is kept when its footprint bounding box comes
within the corridor (default 380 m) of the alignment and its
footprint chainage interval overlaps the chainage range. Clearance:
a model is excluded when its footprint bounding box comes within
the train/platform envelope of either track centreline (own track
plus the opposite track offset -9.2 m, as in scene.js): by default
5.2 m generally and 14.4 m when the footprint chainage interval
overlaps within 110 m of a station chainage. These defaults are
the scene.js OSM building thresholds (2.6 / 7.2 scene units at 0.5
units per metre) applied conservatively to the whole bounding box.
The Hung Hom-Kowloon Tong build raises them to 6.8 m / 16.6 m: the
scene platform slab/canopy reaches 15.2/15.4 m from the track
centreline at surface stations (Kowloon Tong; tunnel stations
Hung Hom / Mong Kok East have an 11.44 m station-box wall) and the
formation/parapet edge sits at 5.6 m, so the raised thresholds
clear both with margin for decimation vertex movement. The
minimum bounding-box clearance of kept models (overall and near
stations) is recorded in stats.

Simplification: vertex clustering on a ~0.9 m grid (medoid
representative, so wall planes stay put), then quadric-error
edge-collapse decimation to a distance-based triangle budget
(near-track models keep the most detail; corridor-edge models sit
in fog), then sharp-edge normal splitting at 80 degrees so boxy
silhouettes keep flat shading. Degenerate, duplicate and very
small triangles are dropped. Clustering alone cannot meet the
pilot budget (1523 models, 357k raw triangles; normal-split
clustering at 0.9 m yields about 227k triangles / 9.4 MB), hence
the decimation stage; targets are <=120k triangles and <=4 MB.
--target-triangles solves the global decimation scale after all
sheets are read so the whole segment lands on budget in one pass
(the encoded size is about 39 bytes per triangle, so 95000
triangles is about 3.7 MB); without it --decimate-scale is used
directly, as in the original pilot.

Station landmarks (--station NAME:CHAINAGE[:LAT:LON], repeatable)
drive both the station clearance and a coordinate sanity check:
each landmark's WGS84 position in scene metres is compared with
the alignment point at its chainage and the residual recorded in
coordinateValidation.landmarks (station coordinates are centroids,
so residuals of a few tens of metres are expected; a datum blunder
would show up as roughly 300 m).

LOD tiers: with --coarse-target-triangles the payload is
formatVersion 2. Every chunk carries lod.fine (higher-fidelity
decimation of the clustered source, --target-triangles) and
lod.coarse (vertex clustering on a coarse --coarse-cell-m grid
plus strong QEM decimation, --coarse-target-triangles; QEM alone
cannot reach massing-box counts on complex models because most
collapses are rejected by the link/flip checks, so the coarse
grid does the heavy reduction first). The renderer shows
fine within --lod-switch-m of the train and coarse beyond it,
cross-fading across a band centred on the switch distance.
Both tiers share the chunk origin so the switch does not shift
geometry. Indices are Uint16 when the tier chunk fits, else
Uint32 (indexType field per tier).

Output: --out (default data/gov3d-eal-shatin-taiwai.json), chunked
by 300 m of
chainage (key = floor(chainage/300), centreM = key*300+150,
halfM = 150). Per chunk, base64 little-endian arrays:
  positionsB64  Int16,  (sceneUnits - chunk.origin) * 100
                (chunk.origin is [x, 0, z] in scene units; absolute
                scene z reaches about -4750 units here, which cannot
                fit Int16 at x100, so positions are stored relative
                to the chunk origin and the renderer must add it)
  normalsB64    Int8,   normal * 127
  colorsB64     Uint8,  RGB
  indicesB64    Uint32
JS decode example:
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const pos = new Int16Array(b64(chunk.positionsB64).buffer);
  // scene position of vertex i:
  //   x = chunk.origin[0] + pos[3*i]/100
  //   y = chunk.origin[1] + pos[3*i+1]/100
  //   z = chunk.origin[2] + pos[3*i+2]/100
  const nor = new Int8Array(b64(chunk.normalsB64).buffer); // /127
  const col = b64(chunk.colorsB64);                        // RGB
  const idx = new Uint32Array(b64(chunk.indicesB64).buffer);

Requires numpy. Usage:
  python3 tools/build-gov3d.py [--zip-dir /tmp/gov3d]
      [--out data/gov3d-eal-shatin-taiwai.json] [--cell-m 0.9]
      [--chainage-min M] [--chainage-max M] [--corridor-m M]
      [--station NAME:CHAINAGE[:LAT:LON]]... [--sheets A,B,...]
      [--clearance-m M] [--station-clearance-m M]
      [--station-clearance-range-m M] [--target-triangles N]
      [--no-download]
"""

import argparse
import base64
import hashlib
import json
import math
import os
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATASET_ID = "landsd_rcd_1742809441342_98380"
FEATURESERVER = (
    "https://portal.csdi.gov.hk/server/rest/services/common/"
    + DATASET_ID
    + "/FeatureServer/0/query"
)
DEFAULT_SHEETS = [
    "7-SE-6C", "7-SE-11A", "7-SE-11C", "7-SW-10D", "7-SW-15B",
    "7-SW-15C", "7-SW-15D", "7-SW-19B", "7-SW-19D", "7-SW-20A",
    "7-SW-20B", "7-SW-20C", "7-SW-20D",
]
DEFAULT_CHAINAGE_MIN = 8075.0
DEFAULT_CHAINAGE_MAX = 10216.0
DEFAULT_CORRIDOR_M = 380.0
# (name, chainageM, lat, lon); coordinates from tools/station-coords.json.
DEFAULT_STATIONS = [
    ("Tai Wai", 8475.0, 22.3730304, 114.1801344),
    ("Sha Tin", 9816.0, 22.3829944, 114.1878927),
]
OPP_LATERAL_M = -9.2                  # opposite track, scene.js
DEFAULT_CLEARANCE_M = 5.2             # 2.6 scene units
DEFAULT_CLEARANCE_STATION_M = 14.4    # 7.2 scene units
DEFAULT_STATION_CLEARANCE_RANGE_M = 110.0
CHUNK_M = 300.0
POS_SCALE = 85  # Int16 quantization per scene unit (560 m corridor
# chunks exceed Int16 at x100; 1/85 unit = 2.4 cm precision)
LAT0, LON0 = 22.3050328, 114.1819828  # Hung Hom
KX = 111320.0 * math.cos(math.radians(LAT0))
KY = 110540.0
USER_AGENT = "NextFocus/1.0 (https://nextfocus.homanho.top; gov3d build)"

ATTRIBUTION = (
    'Building models: "3D Visualisation Map", Lands Department, '
    "Government of the Hong Kong SAR, from 3d.map.gov.hk and the "
    "CSDI Portal (portal.csdi.gov.hk). Changed by us. The Government "
    "owns the intellectual property rights in the data."
)
SOURCE = (
    "3D Visualisation Map (Non-textured models), Lands Department, "
    "via CSDI Portal dataset " + DATASET_ID + " FeatureServer layer 0 "
    "(Nontextured_models), Format_glTF tiles; BUILDING and "
    "INFRASTRUCTURE models only, terrain excluded. Alignment: "
    "OpenStreetMap contributors (ODbL) via data/align-eal-huh-tap.json."
)

# ---------------------------------------------------------------- EPSG:2326
# Hong Kong 1980 Grid: Transverse Mercator, International 1924 ellipsoid.
_HK_A = 6378388.0
_HK_F = 1.0 / 297.0
_HK_LAT0 = math.radians(22 + 18 / 60 + 43.68 / 3600)
_HK_LON0 = math.radians(114 + 10 / 60 + 42.80 / 3600)
_HK_FE = 836694.05
_HK_FN = 819069.8
_TOWGS84 = (-162.619, -276.959, -161.764,
            0.067753, -2.243648, -1.158828, -1.094246)


def _meridional_arc(phi, a, e2):
    e4, e6 = e2 * e2, e2 ** 3
    return a * (
        (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
        - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * math.sin(2 * phi)
        + (15 * e4 / 256 + 45 * e6 / 1024) * math.sin(4 * phi)
        - (35 * e6 / 3072) * math.sin(6 * phi)
    )


def _hk1980_geodetic(easting, northing):
    """Inverse Transverse Mercator: HK1980 grid -> HK1980 lat/lon (rad)."""
    a, f = _HK_A, _HK_F
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    m = _meridional_arc(_HK_LAT0, a, e2) + (northing - _HK_FN)
    mu = m / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256))
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    fp = (mu
          + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * mu)
          + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * mu)
          + (151 * e1 ** 3 / 96) * math.sin(6 * mu)
          + (1097 * e1 ** 4 / 512) * math.sin(8 * mu))
    sinf, cosf, tanf = math.sin(fp), math.cos(fp), math.tan(fp)
    c1 = ep2 * cosf ** 2
    t1 = tanf ** 2
    n1 = a / math.sqrt(1 - e2 * sinf ** 2)
    r1 = a * (1 - e2) / (1 - e2 * sinf ** 2) ** 1.5
    d = (easting - _HK_FE) / n1
    lat = fp - (n1 * tanf / r1) * (
        d ** 2 / 2
        - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * ep2) * d ** 4 / 24
        + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * ep2
           - 3 * c1 ** 2) * d ** 6 / 720)
    lon = _HK_LON0 + (
        d - (1 + 2 * t1 + c1) * d ** 3 / 6
        + (5 - 2 * c1 + 28 * t1 - 8 * c1 ** 2 + 8 * ep2
           + 24 * t1 ** 2) * d ** 5 / 120) / cosf
    return lat, lon


def _geodetic_to_ecef(lat, lon, h, a, f):
    e2 = f * (2 - f)
    n = a / math.sqrt(1 - e2 * math.sin(lat) ** 2)
    return ((n + h) * math.cos(lat) * math.cos(lon),
            (n + h) * math.cos(lat) * math.sin(lon),
            (n * (1 - e2) + h) * math.sin(lat))


def _ecef_to_geodetic(x, y, z, a, f):
    e2 = f * (2 - f)
    lon = math.atan2(y, x)
    p = math.hypot(x, y)
    lat = math.atan2(z, p * (1 - e2))
    for _ in range(20):
        n = a / math.sqrt(1 - e2 * math.sin(lat) ** 2)
        h = p / math.cos(lat) - n
        lat = math.atan2(z, p * (1 - e2 * n / (n + h)))
    n = a / math.sqrt(1 - e2 * math.sin(lat) ** 2)
    return lat, lon, p / math.cos(lat) - n


def hk1980_to_wgs84(easting, northing):
    """EPSG:2326 grid -> WGS84 (lat, lon) degrees, Helmert towgs84."""
    lat, lon = _hk1980_geodetic(easting, northing)
    x, y, z = _geodetic_to_ecef(lat, lon, 0.0, _HK_A, _HK_F)
    dx, dy, dz, rx, ry, rz, scale = _TOWGS84
    rx, ry, rz = (math.radians(v / 3600.0) for v in (rx, ry, rz))
    m = 1.0 + scale * 1e-6
    x, y, z = (dx + m * (x - rz * y + ry * z),
               dy + m * (rz * x + y - rx * z),
               dz + m * (-ry * x + rx * y + z))
    lat, lon, _h = _ecef_to_geodetic(x, y, z, 6378137.0,
                                     1.0 / 298.257223563)
    return math.degrees(lat), math.degrees(lon)


def hk1980_to_scene_metres(easting, northing):
    """HK1980 grid -> (eastM, northM) relative to Hung Hom."""
    lat, lon = hk1980_to_wgs84(easting, northing)
    return (lon - LON0) * KX, (lat - LAT0) * KY


def validate_false_origin():
    lat, lon = hk1980_to_wgs84(_HK_FE, _HK_FN)
    residual_m = math.hypot((lat - 22.310602) * KY,
                            (lon - 114.181009) * KX)
    return lat, lon, residual_m


# ---------------------------------------------------------------- alignment
SECTION_ELEV_Y = {0: 0.0, 1: -4.2, 2: 0.0, 3: 0.0, 4: -2.2}


class Alignment:
    def __init__(self, path):
        data = json.loads(Path(path).read_text())
        self.pts = [(float(p[0]), float(p[1])) for p in data["points"]]
        self.types = [int(p[2]) for p in data["points"]]
        self.cum = [0.0]
        for i in range(1, len(self.pts)):
            self.cum.append(self.cum[-1] + math.hypot(
                self.pts[i][0] - self.pts[i - 1][0],
                self.pts[i][1] - self.pts[i - 1][1]))
        self.length_m = self.cum[-1]
        # Smoothed vertical profile, same kernel as logic.js (+/-90 m).
        self.elev = []
        for idx in range(len(self.pts)):
            total = wsum = 0.0
            for j in range(len(self.pts)):
                d = abs(self.cum[j] - self.cum[idx])
                if d > 90.0:
                    continue
                w = 1.0 - d / 90.0
                total += SECTION_ELEV_Y[self.types[j]] * w
                wsum += w
            self.elev.append(total / wsum if wsum else 0.0)
        # Opposite-track segments: each segment offset by OPP_LATERAL_M
        # to the right of travel, as scene.js builds corridorSegs.
        # Right vector in (east, north) for heading (hx, hy) is (hy, -hx).
        self.opp_segs = []
        for i in range(len(self.pts) - 1):
            (ax, ay), (bx, by) = self.pts[i], self.pts[i + 1]
            dx, dy = bx - ax, by - ay
            length = math.hypot(dx, dy) or 1.0
            rx, ry = dy / length, -dx / length
            self.opp_segs.append((
                (ax + rx * OPP_LATERAL_M, ay + ry * OPP_LATERAL_M),
                (bx + rx * OPP_LATERAL_M, by + ry * OPP_LATERAL_M)))

    def elev_y(self, chainage):
        s = max(0.0, min(self.length_m, chainage))
        lo = 0
        while lo < len(self.cum) - 2 and self.cum[lo + 1] < s:
            lo += 1
        seg = max(0.001, self.cum[lo + 1] - self.cum[lo])
        t = (s - self.cum[lo]) / seg
        return self.elev[lo] + (self.elev[lo + 1] - self.elev[lo]) * t

    def point_at(self, chainage):
        """Interpolated (eastM, northM) at a chainage, clamped."""
        s = max(0.0, min(self.length_m, chainage))
        lo = 0
        while lo < len(self.cum) - 2 and self.cum[lo + 1] < s:
            lo += 1
        seg = max(0.001, self.cum[lo + 1] - self.cum[lo])
        t = (s - self.cum[lo]) / seg
        return (self.pts[lo][0]
                + (self.pts[lo + 1][0] - self.pts[lo][0]) * t,
                self.pts[lo][1]
                + (self.pts[lo + 1][1] - self.pts[lo][1]) * t)

    def nearest(self, x, y):
        """(distanceM, chainageM) of the closest alignment point."""
        best_d2, best_s = float("inf"), 0.0
        for i in range(len(self.pts) - 1):
            ax, ay = self.pts[i]
            dx, dy = self.pts[i + 1][0] - ax, self.pts[i + 1][1] - ay
            len2 = dx * dx + dy * dy or 1.0
            t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / len2))
            d2 = (x - (ax + dx * t)) ** 2 + (y - (ay + dy * t)) ** 2
            if d2 < best_d2:
                best_d2 = d2
                best_s = self.cum[i] + math.sqrt(len2) * t
        return math.sqrt(best_d2), best_s


def _point_seg_dist(px, py, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    len2 = dx * dx + dy * dy or 1.0
    t = max(0.0, min(1.0, ((px - a[0]) * dx + (py - a[1]) * dy) / len2))
    return math.hypot(px - (a[0] + dx * t), py - (a[1] + dy * t))


def _orient(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _segs_intersect(a, b, c, d):
    o1, o2 = _orient(a, b, c), _orient(a, b, d)
    o3, o4 = _orient(c, d, a), _orient(c, d, b)
    return (o1 > 0) != (o2 > 0) and (o3 > 0) != (o4 > 0)


def _seg_seg_dist(a, b, c, d):
    if _segs_intersect(a, b, c, d):
        return 0.0
    return min(_point_seg_dist(a[0], a[1], c, d),
               _point_seg_dist(b[0], b[1], c, d),
               _point_seg_dist(c[0], c[1], a, b),
               _point_seg_dist(d[0], d[1], a, b))


def bbox_polyline_dist(bbox, segs):
    """Min distance from an axis-aligned bbox (minx,miny,maxx,maxy)
    to a list of segments ((ax,ay),(bx,by)). Conservative footprint."""
    minx, miny, maxx, maxy = bbox
    corners = [(minx, miny), (maxx, miny), (maxx, maxy), (minx, maxy)]
    edges = [(corners[i], corners[(i + 1) % 4]) for i in range(4)]
    best = float("inf")
    for a, b in segs:
        # Cheap reject: segment bbox expanded by current best.
        if (max(a[0], b[0]) < minx - best or min(a[0], b[0]) > maxx + best
                or max(a[1], b[1]) < miny - best
                or min(a[1], b[1]) > maxy + best):
            continue
        for px, py in (a, b):
            if minx <= px <= maxx and miny <= py <= maxy:
                return 0.0
        for edge in edges:
            d = _seg_seg_dist(edge[0], edge[1], a, b)
            if d < best:
                best = d
                if best == 0.0:
                    return 0.0
    return best


# ---------------------------------------------------------------- download
def parse_station(text):
    """NAME:CHAINAGE[:LAT:LON] -> (name, chainageM, lat|None, lon|None)."""
    parts = text.rsplit(":", 3)
    if len(parts) == 4:
        name, chainage, lat, lon = parts
        return name, float(chainage), float(lat), float(lon)
    parts = text.rsplit(":", 1)
    if len(parts) == 2:
        return parts[0], float(parts[1]), None, None
    raise ValueError("station must be NAME:CHAINAGE[:LAT:LON]: %r" % text)


def _fetch_json(req, what):
    """urlopen + JSON decode with retries on transient network
    failures (the FeatureServer occasionally drops connections
    mid-run). Error messages never include the request URL."""
    last = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                raise RuntimeError(
                    "%s rate-limited (HTTP 429); stopping" % what)
            last = "HTTP %d" % exc.code
            print("  %s failed (%s, attempt %d), retrying"
                  % (what, last, attempt + 1), flush=True)
            time.sleep(5 * (attempt + 1))
        except Exception as exc:
            last = type(exc).__name__
            print("  %s failed (%s, attempt %d), retrying"
                  % (what, last, attempt + 1), flush=True)
            time.sleep(5 * (attempt + 1))
    raise RuntimeError("%s failed after retries: %s" % (what, last))


def discover_sheets(alignment, chainage_min, chainage_max, corridor_m):
    """Sheet numbers whose polygons intersect the alignment polyline
    over the chainage range buffered by corridor_m, via the
    FeatureServer (POST, because the polyline makes the GET URL too
    long). Only SHEETNO is requested, so no key-bearing field is
    involved. Reproduces DEFAULT_SHEETS for the default segment."""
    path = [alignment.point_at(chainage_min)]
    path += [alignment.pts[i] for i in range(len(alignment.pts))
             if chainage_min < alignment.cum[i] < chainage_max]
    path.append(alignment.point_at(chainage_max))
    lonlat = [[LON0 + east / KX, LAT0 + north / KY]
              for east, north in path]
    data = urllib.parse.urlencode({
        "where": "1=1",
        "outFields": "SHEETNO",
        "returnGeometry": "false",
        "f": "json",
        "geometry": json.dumps(
            {"paths": [lonlat], "spatialReference": {"wkid": 4326}}),
        "geometryType": "esriGeometryPolyline",
        "spatialRel": "esriSpatialRelIntersects",
        "distance": corridor_m,
        "units": "esriSRUnit_Meter",
        "inSR": 4326,
        "orderByFields": "SHEETNO",
    }).encode("utf-8")
    req = urllib.request.Request(
        FEATURESERVER, data=data,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    payload = _fetch_json(req, "FeatureServer sheet discovery")
    if "error" in payload:
        raise RuntimeError("FeatureServer sheet discovery failed: %s"
                           % payload["error"].get("message", "unknown"))
    sheets = sorted({f["attributes"]["SHEETNO"]
                     for f in payload.get("features", [])})
    if not sheets:
        raise RuntimeError("FeatureServer sheet discovery found no "
                           "sheets for chainage %.0f..%.0f"
                           % (chainage_min, chainage_max))
    return sheets


def query_sheet_urls(sheets):
    """{sheet: (revision_date_str, gltf_zip_url)} from FeatureServer.

    The URL contains a key; callers must never print or persist it.
    """
    where = "SHEETNO IN (" + ",".join("'%s'" % s for s in sheets) + ")"
    params = urllib.parse.urlencode({
        "where": where,
        "outFields": "SHEETNO,REVISIONDATE,Format_glTF",
        "returnGeometry": "false",
        "f": "json",
    })
    req = urllib.request.Request(
        FEATURESERVER + "?" + params,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    payload = _fetch_json(req, "FeatureServer query")
    if "error" in payload:
        raise RuntimeError("FeatureServer query failed: %s"
                           % payload["error"].get("message", "unknown"))
    hkt = timezone(timedelta(hours=8))
    out = {}
    for feature in payload.get("features", []):
        attrs = feature["attributes"]
        sheet = attrs["SHEETNO"]
        revision = datetime.fromtimestamp(
            attrs["REVISIONDATE"] / 1000.0, tz=hkt).strftime("%Y-%m-%d")
        out[sheet] = (revision, attrs.get("Format_glTF"))
    missing = [s for s in sheets if s not in out]
    if missing:
        raise RuntimeError("FeatureServer returned no row for: %s"
                           % ", ".join(missing))
    return out


def ensure_zip(sheet, url, zip_dir, processed_zips, refresh_url=None):
    """Download sheet zip into zip_dir if missing/corrupt.

    /tmp is a small tmpfs here, so if free space runs low the zips of
    already-processed sheets are deleted (they can be re-downloaded);
    the current sheet zip is never deleted mid-processing. The
    download URL carries a key that may expire during a long run, so
    a failed or non-zip response is retried with a freshly queried
    URL (refresh_url) before giving up.
    """
    path = zip_dir / (sheet + ".zip")
    if path.exists() and zipfile.is_zipfile(path):
        return path, False
    if not url:
        raise RuntimeError("No Format_glTF URL for sheet %s" % sheet)
    # A segment's sheet zips total far more than the /tmp tmpfs
    # holds (13 sheets / about 610 MB for the original pilot, 18
    # sheets / about 890 MB for Hung Hom-Kowloon Tong, largest
    # single zip 120 MB), so cached zips cannot all be kept. Before
    # downloading, free space by deleting already-processed zips
    # first, then the largest other cached sheet zips (they are
    # re-downloaded when their turn comes). The current sheet is
    # never deleted.
    def free_bytes():
        return shutil.disk_usage(zip_dir).free

    while free_bytes() < 224 * 1024 * 1024 and processed_zips:
        victim = processed_zips.pop(0)
        if victim.exists():
            print("  freeing space: deleting processed zip %s"
                  % victim.name, flush=True)
            victim.unlink()
    if free_bytes() < 224 * 1024 * 1024:
        others = sorted(
            (p for p in zip_dir.glob("*.zip") if p != path),
            key=lambda p: p.stat().st_size, reverse=True)
        for victim in others:
            if free_bytes() >= 224 * 1024 * 1024:
                break
            print("  freeing space: deleting cached zip %s"
                  % victim.name, flush=True)
            victim.unlink()
    part = zip_dir / (sheet + ".zip.part")
    last_error = None
    for attempt in range(8):
        if attempt:
            time.sleep(min(60, 5 * attempt))
            if refresh_url is not None:
                try:
                    url = refresh_url(sheet) or url
                except Exception as exc:
                    print("  URL refresh for sheet %s failed (%s), "
                          "keeping previous URL"
                          % (sheet, type(exc).__name__), flush=True)
        # Resume a partial download with a Range request when one
        # is on disk: the download endpoint sometimes truncates a
        # response silently (short of Content-Length) or trickles,
        # and restarting a 40-120 MB zip from zero is the slowest
        # path. A 200 reply means the server ignored the range and
        # the part file is rewritten from scratch.
        resume_from = part.stat().st_size if part.exists() else 0
        headers = {"User-Agent": USER_AGENT}
        if resume_from:
            headers["Range"] = "bytes=%d-" % resume_from
        req = urllib.request.Request(url, headers=headers)
        meta = ""
        expected_total = None
        try:
            with urllib.request.urlopen(req, timeout=600) as resp:
                length = resp.headers.get("Content-Length")
                meta = "HTTP %s %s length=%s" % (
                    resp.status,
                    resp.headers.get("Content-Type", "?"),
                    length if length is not None else "?")
                if resp.status == 206 and resume_from:
                    mode = "ab"
                    if length is not None:
                        expected_total = resume_from + int(length)
                else:
                    mode = "wb"
                    resume_from = 0
                    if length is not None:
                        expected_total = int(length)
                with open(part, mode) as fh:
                    shutil.copyfileobj(resp, fh, length=1024 * 1024)
        except urllib.error.HTTPError as exc:
            # Never echo the URL (it carries a key); status only.
            if exc.code == 429:
                part.unlink(missing_ok=True)
                raise RuntimeError(
                    "Download for sheet %s rate-limited (HTTP 429); "
                    "stopping" % sheet)
            if exc.code == 416 and part.exists() \
                    and zipfile.is_zipfile(part):
                part.replace(path)
                return path, True
            last_error = "Download failed for sheet %s: HTTP %d" % (
                sheet, exc.code)
            print("  %s (attempt %d), retrying with fresh URL"
                  % (last_error, attempt + 1), flush=True)
            if exc.code in (400, 401, 403, 404, 410):
                part.unlink(missing_ok=True)
            continue
        except Exception as exc:
            last_error = "Download failed for sheet %s: %s" % (
                sheet, type(exc).__name__)
            print("  %s (attempt %d), retrying with fresh URL"
                  % (last_error, attempt + 1), flush=True)
            continue  # keep .part for Range resume
        if zipfile.is_zipfile(part):
            part.replace(path)
            return path, True
        received = part.stat().st_size
        last_error = ("Download for sheet %s is not a zip (%s, "
                      "received %d bytes)"
                      % (sheet, meta, received))
        if expected_total is None or received >= expected_total:
            part.unlink(missing_ok=True)
        # else truncated: keep .part and resume on the next attempt
        print("  %s (attempt %d), retrying with fresh URL"
              % (last_error, attempt + 1), flush=True)
    raise RuntimeError(last_error)


# ---------------------------------------------------------------- glTF
_COMPONENT_DTYPES = {
    5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16,
    5125: np.uint32, 5126: np.float32,
}
_TYPE_COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read_accessor(gltf, bin_data, index):
    acc = gltf["accessors"][index]
    view = gltf["bufferViews"][acc["bufferView"]]
    dtype = _COMPONENT_DTYPES[acc["componentType"]]
    ncomp = _TYPE_COMPONENTS[acc["type"]]
    offset = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = view.get("byteStride")
    itemsize = np.dtype(dtype).itemsize * ncomp
    if stride and stride != itemsize:
        raw = np.frombuffer(bin_data, dtype=np.uint8,
                            count=acc["count"] * stride, offset=offset)
        raw = raw.reshape(acc["count"], stride)[:, :itemsize]
        arr = raw.copy().view(dtype).reshape(acc["count"], ncomp)
    else:
        arr = np.frombuffer(bin_data, dtype=dtype,
                            count=acc["count"] * ncomp,
                            offset=offset).reshape(acc["count"], ncomp)
    arr = np.array(arr)  # writable copy, detach from bytes
    if acc.get("normalized"):
        info = np.iinfo(dtype)
        arr = np.maximum(arr.astype(np.float64) / info.max, -1.0)
    return arr


def node_matrix(node):
    """Column-major glTF node matrix as a 4x4 numpy array (row-major
    storage, applied as M @ [x, y, z, 1])."""
    if "matrix" in node:
        return np.array(node["matrix"], dtype=np.float64).reshape(4, 4).T
    m = np.eye(4)
    if "scale" in node:
        m = np.diag([*node["scale"], 1.0]) @ m
    if "rotation" in node:
        x, y, z, w = node["rotation"]
        rot = np.array([
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w),
             2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z),
             2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w),
             1 - 2 * (x * x + y * y)]])
        full = np.eye(4)
        full[:3, :3] = rot
        m = full @ m
    if "translation" in node:
        trans = np.eye(4)
        trans[:3, 3] = node["translation"]
        m = trans @ m
    return m


def iter_primitives(gltf):
    """Yield (world_matrix, primitive) walking the scene graph."""
    nodes = gltf.get("nodes", [])
    scene = gltf.get("scenes", [{}])[gltf.get("scene", 0)]
    stack = [(i, np.eye(4)) for i in scene.get("nodes", [])]
    while stack:
        idx, parent = stack.pop()
        node = nodes[idx]
        world = parent @ node_matrix(node)
        if "mesh" in node:
            for prim in gltf["meshes"][node["mesh"]]["primitives"]:
                yield world, prim
        for child in node.get("children", []):
            stack.append((child, world))


def model_bbox_enu(gltf):
    """Footprint bbox in HK1980 (E, N) and height range, from accessor
    min/max corners transformed by node matrices. No bin read needed."""
    mins, maxs = [], []
    for world, prim in iter_primitives(gltf):
        acc = gltf["accessors"][prim["attributes"]["POSITION"]]
        lo, hi = acc["min"], acc["max"]
        for cx in (lo[0], hi[0]):
            for cy in (lo[1], hi[1]):
                for cz in (lo[2], hi[2]):
                    p = world @ np.array([cx, cy, cz, 1.0])
                    mins.append(p[:3])
                    maxs.append(p[:3])
    pts = np.array(mins + maxs)
    # glTF world: X = easting, Y = height, Z = -northing.
    return (pts[:, 0].min(), -pts[:, 2].max(),
            pts[:, 0].max(), -pts[:, 2].min()), \
        (pts[:, 1].min(), pts[:, 1].max())


def load_model_geometry(zf, gltf_name, gltf):
    """Concatenated (positions ENU metres, normals ENU, colours RGB
    0..1, triangle indices) for one model, in HK1980 coordinates."""
    bin_name = gltf_name.rsplit("/", 1)[0] + "/" + \
        gltf["buffers"][0]["uri"]
    bin_data = zf.read(bin_name)
    pos_parts, nor_parts, col_parts, idx_parts = [], [], [], []
    vertex_offset = 0
    raw_triangles = 0
    for world, prim in iter_primitives(gltf):
        if prim.get("mode", 4) != 4:
            continue
        attrs = prim["attributes"]
        local = read_accessor(gltf, bin_data, attrs["POSITION"]) \
            .astype(np.float64)
        homog = np.hstack([local, np.ones((len(local), 1))])
        world_pos = (world @ homog.T).T[:, :3]
        # glTF (X east, Y up, Z -north) -> ENU (east, north, up)
        pos = np.column_stack([world_pos[:, 0], -world_pos[:, 2],
                               world_pos[:, 1]])
        if "NORMAL" in attrs:
            n_local = read_accessor(gltf, bin_data, attrs["NORMAL"]) \
                .astype(np.float64)
            n_world = (world[:3, :3] @ n_local.T).T
            normals = np.column_stack([n_world[:, 0], -n_world[:, 2],
                                       n_world[:, 1]])
        else:
            normals = np.zeros_like(pos)
            normals[:, 2] = 1.0
        material = gltf.get("materials", [{}])[prim.get("material", 0)] \
            if gltf.get("materials") else {}
        base = material.get("pbrMetallicRoughness", {}) \
            .get("baseColorFactor", [1, 1, 1, 1])[:3]
        if "COLOR_0" in attrs:
            colors = read_accessor(gltf, bin_data, attrs["COLOR_0"]) \
                .astype(np.float64)[:, :3]
            if colors.max() > 1.0:  # un-normalised integer colours
                colors = colors / 255.0
            colors = colors * np.array(base)
        else:
            colors = np.tile(np.array(base, dtype=np.float64),
                             (len(pos), 1))
        if "indices" in prim:
            indices = read_accessor(gltf, bin_data, prim["indices"]) \
                .reshape(-1).astype(np.int64)
        else:
            indices = np.arange(len(pos), dtype=np.int64)
        raw_triangles += len(indices) // 3
        pos_parts.append(pos)
        nor_parts.append(normals)
        col_parts.append(np.clip(colors, 0.0, 1.0))
        idx_parts.append(indices.reshape(-1, 3) + vertex_offset)
        vertex_offset += len(pos)
    if not pos_parts:
        return None
    return (np.vstack(pos_parts), np.vstack(nor_parts),
            np.vstack(col_parts), np.vstack(idx_parts), raw_triangles)


# ---------------------------------------------------------------- simplify
def cluster_vertices(pos, colors, tris, cell_m, min_area):
    """Vertex clustering on a cell_m grid (scene units internally).

    The cluster representative is the original vertex closest to the
    cluster centroid (medoid), so wall planes and corners stay on
    their original surfaces instead of being averaged inward. Colour
    buckets are part of the key so colour boundaries are not merged;
    normals are deliberately not part of the key (sharp-edge normal
    splitting happens after decimation, see split_normals), because
    splitting by source normal roughly triples the vertex count.
    Degenerate, duplicate and very small triangles are dropped.
    Returns (pos, colors, tris).
    """
    cell = np.array([cell_m * 0.5, cell_m * 0.5, cell_m * 0.5])
    grid = np.floor(pos / cell).astype(np.int64)
    cbucket = np.clip((colors * 8).astype(np.int64), 0, 7)
    key = np.hstack([grid, cbucket])
    _uniq, inverse = np.unique(key, axis=0, return_inverse=True)
    inverse = inverse.reshape(-1)
    n_clusters = inverse.max() + 1
    counts = np.bincount(inverse, minlength=n_clusters).astype(np.float64)
    mean_pos = np.zeros((n_clusters, 3))
    np.add.at(mean_pos, inverse, pos)
    mean_pos /= counts[:, None]
    # Medoid representative per cluster.
    dist2 = np.sum((pos - mean_pos[inverse]) ** 2, axis=1)
    order = np.lexsort((dist2, inverse))
    first = np.ones(len(order), dtype=bool)
    first[1:] = inverse[order][1:] != inverse[order][:-1]
    representative = order[first]
    # representative[i] is a vertex of cluster i because lexsort by
    # (inverse, dist2) groups clusters in order.
    new_pos = pos[representative]
    new_col = np.zeros((n_clusters, 3))
    np.add.at(new_col, inverse, colors)
    new_col /= counts[:, None]

    new_tris = inverse[tris]
    keep = (new_tris[:, 0] != new_tris[:, 1]) & \
        (new_tris[:, 1] != new_tris[:, 2]) & \
        (new_tris[:, 0] != new_tris[:, 2])
    new_tris = new_tris[keep]
    if len(new_tris):
        # Drop exact duplicate triangles (same winding); reversed
        # duplicates are kept, they are the other face of a wall.
        _u, first_idx = np.unique(new_tris, axis=0, return_index=True)
        new_tris = new_tris[np.sort(first_idx)]
        a = new_pos[new_tris[:, 0]]
        b = new_pos[new_tris[:, 1]]
        c = new_pos[new_tris[:, 2]]
        area = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
        new_tris = new_tris[area >= min_area]
    if not len(new_tris):
        return new_pos[:0], new_col[:0], new_tris.reshape(0, 3)
    used, remap = np.unique(new_tris.reshape(-1), return_inverse=True)
    return new_pos[used], new_col[used], remap.reshape(-1, 3)


def _quadric_from_plane(nx, ny, nz, d, weight):
    return [weight * nx * nx, weight * nx * ny, weight * nx * nz,
            weight * nx * d, weight * ny * ny, weight * ny * nz,
            weight * ny * d, weight * nz * nz, weight * nz * d,
            weight * d * d]


def _quadric_cost(q, p):
    x, y, z = p
    return (q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z
            + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z
            + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9])


def _edge_collapse_point(q, pu, pv):
    """QEM-optimal point for quadric q, falling back to the best of
    the endpoints/midpoint when the system is near-singular."""
    a00, a01, a02 = q[0], q[1], q[2]
    a11, a12, a22 = q[4], q[5], q[7]
    b0, b1, b2 = -q[3], -q[6], -q[8]
    det = (a00 * (a11 * a22 - a12 * a12)
           - a01 * (a01 * a22 - a12 * a02)
           + a02 * (a01 * a12 - a11 * a02))
    scale = max(abs(a00), abs(a11), abs(a22), 1e-12)
    if abs(det) > 1e-10 * scale ** 3:
        x = (b0 * (a11 * a22 - a12 * a12)
             - a01 * (b1 * a22 - a12 * b2)
             + a02 * (b1 * a12 - a11 * b2)) / det
        y = (a00 * (b1 * a22 - a12 * b2)
             - b0 * (a01 * a22 - a12 * a02)
             + a02 * (a01 * b2 - b1 * a02)) / det
        z = (a00 * (a11 * b2 - b1 * a12)
             - a01 * (a01 * b2 - b1 * a02)
             + b0 * (a01 * a12 - a11 * a02)) / det
        # Reject wild extrapolation far outside the edge.
        mid = ((pu[0] + pv[0]) / 2, (pu[1] + pv[1]) / 2,
               (pu[2] + pv[2]) / 2)
        edge_len = math.dist(pu, pv)
        if math.dist((x, y, z), mid) <= max(edge_len, 0.5):
            return (x, y, z)
    candidates = [pu, pv, ((pu[0] + pv[0]) / 2, (pu[1] + pv[1]) / 2,
                           (pu[2] + pv[2]) / 2)]
    return min(candidates, key=lambda p: _quadric_cost(q, p))


def decimate(pos, colors, tris, target_tris):
    """Quadric-error edge-collapse decimation to about target_tris.

    Face-plane quadrics are area-weighted; boundary edges get extra
    perpendicular-plane quadrics so open silhouettes shrink last.
    Collapses that would flip a face normal or break the link
    condition (non-manifold result) are rejected. Returns
    (pos, colors, tris) with unused vertices removed.
    """
    import heapq

    if len(tris) <= target_tris or len(tris) == 0:
        return pos, colors, tris
    positions = [tuple(map(float, p)) for p in pos]
    vertex_colors = [tuple(map(float, c)) for c in colors]
    faces = [tuple(map(int, t)) for t in tris]
    alive_vertex = [True] * len(positions)
    alive_face = [True] * len(faces)
    vertex_faces = [set() for _ in positions]
    for fi, face in enumerate(faces):
        for v in face:
            vertex_faces[v].add(fi)

    def face_normal_area(face, override=None):
        pts = []
        for v in face:
            pts.append(override[1] if override and v == override[0]
                       else positions[v])
        ux, uy, uz = (pts[1][0] - pts[0][0], pts[1][1] - pts[0][1],
                      pts[1][2] - pts[0][2])
        vx, vy, vz = (pts[2][0] - pts[0][0], pts[2][1] - pts[0][1],
                      pts[2][2] - pts[0][2])
        nx = uy * vz - uz * vy
        ny = uz * vx - ux * vz
        nz = ux * vy - uy * vx
        length = math.sqrt(nx * nx + ny * ny + nz * nz)
        if length == 0:
            return (0.0, 0.0, 0.0), 0.0
        return (nx / length, ny / length, nz / length), length / 2

    quadrics = [[0.0] * 10 for _ in positions]
    edge_faces = {}
    for fi, face in enumerate(faces):
        normal, area = face_normal_area(face)
        if area == 0:
            continue
        d = -sum(normal[i] * positions[face[0]][i] for i in range(3))
        q = _quadric_from_plane(*normal, d, area)
        for v in face:
            qv = quadrics[v]
            for i in range(10):
                qv[i] += q[i]
        for a, b in ((face[0], face[1]), (face[1], face[2]),
                     (face[2], face[0])):
            edge_faces.setdefault((min(a, b), max(a, b)), []).append(fi)
    # Boundary preservation quadrics.
    for (a, b), flist in edge_faces.items():
        if len(flist) != 1:
            continue
        normal, _area = face_normal_area(faces[flist[0]])
        ex = positions[b][0] - positions[a][0]
        ey = positions[b][1] - positions[a][1]
        ez = positions[b][2] - positions[a][2]
        length = math.sqrt(ex * ex + ey * ey + ez * ez)
        if length == 0:
            continue
        ex, ey, ez = ex / length, ey / length, ez / length
        bx = ey * normal[2] - ez * normal[1]
        by = ez * normal[0] - ex * normal[2]
        bz = ex * normal[1] - ey * normal[0]
        bl = math.sqrt(bx * bx + by * by + bz * bz)
        if bl == 0:
            continue
        bx, by, bz = bx / bl, by / bl, bz / bl
        d = -(bx * positions[a][0] + by * positions[a][1]
              + bz * positions[a][2])
        q = _quadric_from_plane(bx, by, bz, d, length * 5.0)
        for v in (a, b):
            qv = quadrics[v]
            for i in range(10):
                qv[i] += q[i]

    def edge_cost(u, v):
        q = [quadrics[u][i] + quadrics[v][i] for i in range(10)]
        point = _edge_collapse_point(q, positions[u], positions[v])
        return max(_quadric_cost(q, point), 0.0), point

    heap = []
    for (a, b) in edge_faces:
        cost, _point = edge_cost(a, b)
        heap.append((cost, a, b))
    heapq.heapify(heap)
    face_count = len(faces)
    rejected = set()

    def neighbours(v):
        out = set()
        for fi in vertex_faces[v]:
            if alive_face[fi]:
                out.update(faces[fi])
        out.discard(v)
        return out

    while face_count > target_tris and heap:
        cost, u, v = heapq.heappop(heap)
        if not (alive_vertex[u] and alive_vertex[v]) or u == v:
            continue
        shared = [fi for fi in vertex_faces[u] & vertex_faces[v]
                  if alive_face[fi]]
        if not shared:
            continue
        current_cost, point = edge_cost(u, v)
        if current_cost > cost * 1.001 + 1e-12:
            heapq.heappush(heap, (current_cost, u, v))
            continue
        if (u, v) in rejected:
            continue
        # Link condition: common neighbours must be exactly the
        # vertices opposite the shared edge.
        opposite = set()
        for fi in shared:
            opposite.update(faces[fi])
        opposite.discard(u)
        opposite.discard(v)
        if neighbours(u) & neighbours(v) != opposite:
            rejected.add((u, v))
            continue
        # Normal flip check on faces that survive the collapse.
        flip = False
        for fi in vertex_faces[u] | vertex_faces[v]:
            if not alive_face[fi] or fi in shared:
                continue
            old_normal, old_area = face_normal_area(faces[fi])
            if old_area == 0:
                continue
            new_face = tuple(u if x == v else x for x in faces[fi])
            if len(set(new_face)) < 3:
                continue
            new_normal, new_area = face_normal_area(
                new_face, override=(u, point))
            if new_area == 0 or sum(
                    old_normal[i] * new_normal[i] for i in range(3)) < 0.1:
                flip = True
                break
        if flip:
            rejected.add((u, v))
            continue
        # Collapse v into u at the QEM point.
        positions[u] = point
        vertex_colors[u] = tuple(
            (vertex_colors[u][i] + vertex_colors[v][i]) / 2
            for i in range(3))
        for i in range(10):
            quadrics[u][i] += quadrics[v][i]
        alive_vertex[v] = False
        for fi in list(vertex_faces[v]):
            if not alive_face[fi]:
                continue
            face = faces[fi]
            if u in face:
                alive_face[fi] = False
                face_count -= 1
                for x in face:
                    vertex_faces[x].discard(fi)
            else:
                faces[fi] = tuple(u if x == v else x for x in face)
                vertex_faces[u].add(fi)
        vertex_faces[v] = set()
        for w in neighbours(u):
            a, b = (u, w) if u < w else (w, u)
            rejected.discard((a, b))
            c, _p = edge_cost(a, b)
            heapq.heappush(heap, (c, a, b))

    out_faces = [faces[fi] for fi in range(len(faces)) if alive_face[fi]]
    if not out_faces:
        return pos[:0], colors[:0], np.zeros((0, 3), dtype=np.int64)
    tris_out = np.array(out_faces, dtype=np.int64)
    used, remap = np.unique(tris_out.reshape(-1), return_inverse=True)
    pos_out = np.array([positions[v] for v in used], dtype=np.float64)
    col_out = np.array([vertex_colors[v] for v in used],
                       dtype=np.float64)
    return pos_out, col_out, remap.reshape(-1, 3)


def split_normals(pos, colors, tris, angle_deg=80.0):
    """Split vertices where incident face normals differ by more
    than angle_deg, so sharp building edges keep flat shading while
    coplanar faces share vertices. Vertex normals are area-weighted
    averages of their face group. Returns (pos, normals, colors,
    tris)."""
    if not len(tris):
        return pos, np.zeros_like(pos), colors, tris
    a, b, c = pos[tris[:, 0]], pos[tris[:, 1]], pos[tris[:, 2]]
    cross = np.cross(b - a, c - a)
    double_area = np.linalg.norm(cross, axis=1)
    face_normals = np.zeros_like(cross)
    nonzero = double_area > 0
    face_normals[nonzero] = cross[nonzero] / double_area[nonzero, None]
    cos_limit = math.cos(math.radians(angle_deg))
    vertex_faces = [[] for _ in range(len(pos))]
    for fi, face in enumerate(tris):
        for v in face:
            vertex_faces[v].append(fi)
    out_pos, out_nor, out_col = [], [], []
    corner_index = {}
    for v in range(len(pos)):
        groups = []  # [rep_normal, weighted_normal_sum, [face indices]]
        for fi in vertex_faces[v]:
            normal = face_normals[fi]
            placed = False
            for group in groups:
                if float(np.dot(normal, group[0])) >= cos_limit:
                    group[1] += normal * double_area[fi]
                    group[2].append(fi)
                    placed = True
                    break
            if not placed:
                groups.append([normal, normal * double_area[fi], [fi]])
        for _rep, weighted, flist in groups:
            length = np.linalg.norm(weighted)
            normal = weighted / length if length else np.array(
                [0.0, 1.0, 0.0])
            index = len(out_pos)
            out_pos.append(pos[v])
            out_nor.append(normal)
            out_col.append(colors[v])
            for fi in flist:
                corner_index[(fi, v)] = index
    out_tris = np.array(
        [[corner_index[(fi, int(v))] for v in face]
         for fi, face in enumerate(tris)], dtype=np.int64)
    return (np.array(out_pos), np.array(out_nor), np.array(out_col),
            out_tris)


def decimation_ratio(distance_m):
    """Fraction of clustered triangles to keep, by distance from the
    alignment. Near-track models carry the visible detail; corridor
    edge models sit in fog (far plane about 400 m in scene.js)."""
    if distance_m < 80:
        return 0.8
    if distance_m < 160:
        return 0.66
    if distance_m < 240:
        return 0.52
    if distance_m < 380:
        return 0.4
    return 0.26



# ------------------------------------------------- facade tint + clearance
_FACADE_PALETTE = [
    (0.84, 0.78, 0.69), (0.78, 0.80, 0.82), (0.86, 0.80, 0.74),
    (0.74, 0.78, 0.84), (0.88, 0.84, 0.76), (0.80, 0.72, 0.64),
    (0.76, 0.82, 0.76), (0.84, 0.74, 0.70), (0.79, 0.79, 0.77),
    (0.72, 0.76, 0.80),
]


def facade_colors(model, nor):
    """Per-model procedural facade tint encoded as vertex colours.

    The non-textured source is uniform 0.8 grey (white models).
    Wall colour is seeded by model ID so neighbouring buildings
    differ; tall blocks trend glass blue-grey; roof faces are
    darker warm grey; infrastructure is plain concrete. The
    renderer shader adds the window grid on top.
    """
    seed = int(hashlib.md5(model["model_id"].encode()).hexdigest()[:8], 16)
    wall = np.array(_FACADE_PALETTE[seed % len(_FACADE_PALETTE)])
    jitter = 0.94 + (seed >> 8) % 13 / 100.0  # 0.94..1.06
    wall = np.clip(wall * jitter, 0, 1)
    if model["kind"] == "INFRASTRUCTURE":
        wall = np.array([0.72, 0.73, 0.74])
    elif model["height_m"] > 70:
        wall = wall * 0.35 + np.array([0.58, 0.70, 0.80]) * 0.65
    elif model["height_m"] > 40:
        wall = wall * 0.6 + np.array([0.66, 0.74, 0.82]) * 0.4
    col = np.tile(wall, (len(nor), 1))
    roof = nor[:, 1] > 0.55
    col[roof] = np.array([0.42, 0.40, 0.38]) * jitter
    under = nor[:, 1] < -0.55
    col[under] = np.array([0.30, 0.30, 0.30])
    return col


def min_vertex_clearance_m(pos, own_segs, opp_segs, cum, centre_chainage):
    """Min distance (metres) from any vertex to either track
    centreline. Segments are sliced to a chainage window around
    the model; the window is far wider than any model extent."""
    import bisect
    xy = np.column_stack([pos[:, 0] * 2.0, -pos[:, 2] * 2.0])
    lo = max(0, bisect.bisect_left(cum, centre_chainage - 600) - 1)
    hi = min(len(own_segs), bisect.bisect_right(cum, centre_chainage + 600))
    best = float("inf")
    for segs in (own_segs, opp_segs):
        for i in range(lo, hi):
            (ax, ay), (bx, by) = segs[i]
            dx, dy = bx - ax, by - ay
            len2 = dx * dx + dy * dy or 1.0
            t = np.clip(((xy[:, 0] - ax) * dx + (xy[:, 1] - ay) * dy) / len2,
                        0.0, 1.0)
            d = np.hypot(xy[:, 0] - (ax + dx * t), xy[:, 1] - (ay + dy * t))
            best = min(best, float(d.min()))
    return best


# ---------------------------------------------------------------- build
def build(args):
    lat, lon, residual = validate_false_origin()
    print("EPSG:2326 false origin -> WGS84 (%.6f, %.6f), "
          "residual vs (22.310602, 114.181009): %.3f m"
          % (lat, lon, residual))
    if residual > 1.0:
        raise RuntimeError("Coordinate conversion validation failed")

    chainage_min = args.chainage_min
    chainage_max = args.chainage_max
    corridor_m = args.corridor_m
    stations = ([parse_station(s) for s in args.station]
                if args.station else list(DEFAULT_STATIONS))
    if chainage_max <= chainage_min:
        raise RuntimeError("--chainage-max must exceed --chainage-min")
    print("segment chainage %.0f..%.0f corridor %.0f m stations %s "
          "clearance %.1f m / station %.1f m within %.0f m"
          % (chainage_min, chainage_max, corridor_m,
             ", ".join("%s@%.0f" % (name, chainage)
                       for name, chainage, _la, _lo in stations),
             args.clearance_m, args.station_clearance_m,
             args.station_clearance_range_m))

    alignment = Alignment(ROOT / "data" / "align-eal-huh-tap.json")
    own_segs = [(alignment.pts[i], alignment.pts[i + 1])
                for i in range(len(alignment.pts) - 1)]

    # Landmark sanity: station WGS84 -> scene metres vs the
    # alignment point at the station chainage.
    landmarks = []
    for name, chainage, slat, slon in stations:
        if slat is None:
            continue
        east_m = (slon - LON0) * KX
        north_m = (slat - LAT0) * KY
        align_east, align_north = alignment.point_at(chainage)
        landmark_residual = math.hypot(east_m - align_east,
                                       north_m - align_north)
        _dist, nearest_chainage = alignment.nearest(east_m, north_m)
        landmarks.append({
            "name": name,
            "chainageM": chainage,
            "wgs84": [slat, slon],
            "sceneMetres": [round(east_m, 1), round(north_m, 1)],
            "alignmentMetres": [round(align_east, 1),
                                round(align_north, 1)],
            "residualM": round(landmark_residual, 1),
            "nearestChainageM": round(nearest_chainage, 1),
        })
        print("landmark %s chainage %.0f scene (%.1f, %.1f) alignment "
              "(%.1f, %.1f) residual %.1f m nearest chainage %.0f"
              % (name, chainage, east_m, north_m, align_east,
                 align_north, landmark_residual, nearest_chainage))
        if landmark_residual > 150.0:
            raise RuntimeError(
                "Landmark %s residual %.1f m exceeds 150 m; check "
                "station coordinates/chainage" % (name,
                                                  landmark_residual))

    zip_dir = Path(args.zip_dir)
    zip_dir.mkdir(parents=True, exist_ok=True)

    if args.sheets:
        sheets = [s.strip() for s in args.sheets.split(",") if s.strip()]
    elif (chainage_min == DEFAULT_CHAINAGE_MIN
          and chainage_max == DEFAULT_CHAINAGE_MAX
          and corridor_m == DEFAULT_CORRIDOR_M):
        sheets = list(DEFAULT_SHEETS)
    elif args.no_download:
        raise RuntimeError("--no-download with a non-default segment "
                           "needs an explicit --sheets list (sheet "
                           "discovery is an online query)")
    else:
        sheets = discover_sheets(alignment, chainage_min, chainage_max,
                                 corridor_m)
    print("sheets (%d): %s" % (len(sheets), ", ".join(sheets)))

    sheet_info = {}
    revision_cache = zip_dir / "revisions.json"
    cached_revisions = {}
    if revision_cache.exists():
        cached_revisions = json.loads(revision_cache.read_text())
    if not args.no_download:
        sheet_info = query_sheet_urls(sheets)
        # Cache revision dates only (merged across segments);
        # download URLs (with key) are never persisted.
        cached_revisions.update(
            {sheet: info[0] for sheet, info in sheet_info.items()})
        revision_cache.write_text(json.dumps(
            cached_revisions, indent=1, sort_keys=True))
    else:
        sheet_info = {sheet: (cached_revisions.get(sheet), None)
                      for sheet in sheets}
    revisions = set()
    sheet_revisions = {}

    seen_models = set()
    pending = []  # clustered models awaiting decimation
    stats = {"models": 0, "raw_triangles": 0, "candidates": 0,
             "excluded_clearance": 0, "excluded_vertex_clearance": 0,
             "duplicates": 0, "sheets_read": 0,
             "clustered_triangles": 0,
             "min_clearance_m": None, "min_station_clearance_m": None}
    processed_zips = []
    excluded_examples = []

    for sheet in sheets:
        revision, url = sheet_info.get(sheet, (None, None))
        if revision:
            revisions.add(revision)
            sheet_revisions[sheet] = revision
        if args.no_download:
            zip_path = zip_dir / (sheet + ".zip")
            if not (zip_path.exists() and zipfile.is_zipfile(zip_path)):
                raise RuntimeError(
                    "--no-download but %s is missing/corrupt" % zip_path)
            downloaded = False
        else:
            def refresh_url(sheet_name):
                fresh = query_sheet_urls(sheets)
                sheet_info.update(fresh)
                return fresh.get(sheet_name, (None, None))[1]

            zip_path, downloaded = ensure_zip(
                sheet, url, zip_dir, processed_zips,
                refresh_url=refresh_url)
        size_mb = zip_path.stat().st_size / 1e6
        digest = hashlib.sha256(zip_path.read_bytes()).hexdigest()[:12]
        sheet_models = sheet_candidates = sheet_kept = 0
        with zipfile.ZipFile(zip_path) as zf:
            entries = {}
            for name in zf.namelist():
                parts = name.split("/")
                if (len(parts) == 3 and parts[0] in
                        ("BUILDING", "INFRASTRUCTURE")
                        and name.endswith(".gltf")):
                    entries[parts[1]] = name
            for model_id, gltf_name in sorted(entries.items()):
                sheet_models += 1
                if model_id in seen_models:
                    stats["duplicates"] += 1
                    continue
                seen_models.add(model_id)
                gltf = json.loads(zf.read(gltf_name))
                (e_min, n_min, e_max, n_max), _h = model_bbox_enu(gltf)
                # Footprint bbox in scene metres. Converting the bbox
                # centre and offsetting corners in metres is accurate
                # to centimetres at model scale and consistent with
                # the alignment's own kx/ky construction.
                ce, cn = hk1980_to_scene_metres(
                    (e_min + e_max) / 2, (n_min + n_max) / 2)
                half_e = (e_max - e_min) / 2
                half_n = (n_max - n_min) / 2
                bbox = (ce - half_e, cn - half_n,
                        ce + half_e, cn + half_n)
                if bbox_polyline_dist(bbox, own_segs) > corridor_m:
                    continue
                corner_chainages = [
                    alignment.nearest(x, y)[1]
                    for x in (bbox[0], bbox[2])
                    for y in (bbox[1], bbox[3])]
                centre_distance, centre_chainage = alignment.nearest(ce, cn)
                chain_lo = min(corner_chainages + [centre_chainage])
                chain_hi = max(corner_chainages + [centre_chainage])
                if chain_hi < chainage_min or chain_lo > chainage_max:
                    continue
                sheet_candidates += 1
                stats["candidates"] += 1
                # Clearance from both tracks (conservative bbox).
                # Near-station is decided by the footprint chainage
                # interval overlapping the station range, not just
                # the centre, so a large model reaching into the
                # platform zone is held to the station threshold.
                near_station = any(
                    chain_lo <= s + args.station_clearance_range_m
                    and chain_hi >= s - args.station_clearance_range_m
                    for _name, s, _la, _lo in stations)
                threshold = (args.station_clearance_m if near_station
                             else args.clearance_m)
                clearance = min(bbox_polyline_dist(bbox, own_segs),
                                bbox_polyline_dist(bbox,
                                                   alignment.opp_segs))
                if clearance < threshold:
                    stats["excluded_clearance"] += 1
                    if len(excluded_examples) < 12:
                        excluded_examples.append(
                            "%s@%.0fm/%.1fm" % (model_id,
                                                centre_chainage,
                                                clearance))
                    continue
                geometry = load_model_geometry(zf, gltf_name, gltf)
                if geometry is None:
                    continue
                pos_enu, nor_enu, colors, tris, raw_tris = geometry
                stats["raw_triangles"] += raw_tris
                # ENU (HK1980 metres) -> scene metres rel. Hung Hom:
                # convert the model bbox centre, offset vertices in
                # metres (see bbox note above).
                east_m = ce + (pos_enu[:, 0] - (e_min + e_max) / 2)
                north_m = cn + (pos_enu[:, 1] - (n_min + n_max) / 2)
                min_height = pos_enu[:, 2].min()
                elev_y = alignment.elev_y(centre_chainage)
                scene_pos = np.column_stack([
                    east_m * 0.5,
                    -1.3 + elev_y + (pos_enu[:, 2] - min_height) * 0.5,
                    -north_m * 0.5,
                ])
                # Simplify stage 1: 0.9 m vertex clustering. QEM
                # decimation and sharp-edge normal splitting happen
                # after all sheets are read, so --target-triangles
                # can solve the global decimation scale against the
                # true clustered total. Source normals are not
                # carried through; split_normals recomputes them from
                # final face geometry in scene axes (which also
                # handles the uniform 0.5 scale correctly).
                pos, col, tri = cluster_vertices(
                    scene_pos, colors, tris, args.cell_m, args.min_area)
                if not len(tri):
                    continue
                if args.coarse_target_triangles:
                    c_pos, c_col, c_tri = cluster_vertices(
                        scene_pos, colors, tris,
                        args.coarse_cell_m, args.min_area * 4)
                    if not len(c_tri):
                        c_pos, c_col, c_tri = pos, col, tri
                else:
                    c_pos = c_col = c_tri = None
                stats["clustered_triangles"] += len(tri)
                base_y = -1.3 + elev_y
                roof_y = base_y + (pos_enu[:, 2].max() - min_height) * 0.5
                pending.append({
                    "model_id": model_id,
                    "kind": gltf_name.split("/")[0],
                    "height_m": float(pos_enu[:, 2].max() - min_height),
                    "pos": pos, "col": col, "tri": tri,
                    "coarse_pos": c_pos, "coarse_col": c_col,
                    "coarse_tri": c_tri,
                    "centre_distance": centre_distance,
                    "centre_chainage": centre_chainage,
                    "base_y": base_y, "roof_y": roof_y,
                    "clearance": clearance,
                    "near_station": near_station,
                })
                if (stats["min_clearance_m"] is None
                        or clearance < stats["min_clearance_m"]):
                    stats["min_clearance_m"] = clearance
                if near_station and (
                        stats["min_station_clearance_m"] is None
                        or clearance
                        < stats["min_station_clearance_m"]):
                    stats["min_station_clearance_m"] = clearance
                sheet_kept += 1
                stats["models"] += 1
        stats["sheets_read"] += 1
        processed_zips.append(zip_path)
        print("%s rev=%s %.1f MB sha256:%s %s models=%d candidates=%d "
              "kept=%d cumulative kept=%d raw=%d clustered=%d"
              % (sheet, revision or "cached", size_mb, digest,
                 "downloaded" if downloaded else "cached",
                 sheet_models, sheet_candidates, sheet_kept,
                 stats["models"], stats["raw_triangles"],
                 stats["clustered_triangles"]), flush=True)

    if len(revisions) > 1:
        print("WARNING: sheets have differing revision dates: %s"
              % sorted(revisions))
    revision_date = max(revisions) if revisions else None
    if revision_date is None:
        raise RuntimeError("No revision date known (run without "
                           "--no-download at least once)")
    if not pending:
        raise RuntimeError("No models kept for this segment")

    # Simplify stage 2: QEM decimation, two LOD tiers from the same
    # clustered source. Fine floors (small models exempt to 36
    # triangles, floor 30) keep small buildings from melting into
    # blobs; coarse uses lower floors (exempt 12, floor 10) so
    # thousands of distant models can collapse towards massing
    # boxes inside the coarse
    # budget. --target-triangles solves the fine scale;
    # --coarse-target-triangles solves the coarse scale the same
    # way (0.97 factor: decimation can fall slightly short of its
    # per-model target when collapses are rejected).
    def model_target(model, scale, small_exempt, tri_floor,
                     tier_name="fine"):
        n = len(model["coarse_tri"] if tier_name == "coarse"
                else model["tri"])
        if n <= small_exempt:
            return n
        ratio = decimation_ratio(model["centre_distance"]) * scale
        return max(tri_floor, int(round(n * ratio)))

    def solve_scale(target, small_exempt, tri_floor, label):
        def predicted(scale):
            return sum(model_target(m, scale, small_exempt, tri_floor,
                                    label)
                       for m in pending)
        if not target:
            print("%s decimation scale %.3f predicted %d triangles"
                  % (label, args.decimate_scale,
                     predicted(args.decimate_scale)))
            return args.decimate_scale
        goal = int(target * 0.97)
        if predicted(1.0) <= goal:
            scale = 1.0
        else:
            lo_s, hi_s = 0.005, 1.0
            for _ in range(44):
                mid_s = (lo_s + hi_s) / 2
                if predicted(mid_s) > goal:
                    hi_s = mid_s
                else:
                    lo_s = mid_s
            scale = lo_s
        print("%s target triangles %d: decimation scale %.3f "
              "predicted %d" % (label, target, scale, predicted(scale)))
        if predicted(scale) > target:
            print("WARNING: %s per-model floors alone exceed the "
                  "target; raise the target or --cell-m" % label)
        return scale

    fine_exempt = 36 if args.target_triangles else 48
    fine_floor = 30 if args.target_triangles else 36
    fine_scale = solve_scale(args.target_triangles, fine_exempt,
                             fine_floor, "fine")
    coarse_target = args.coarse_target_triangles
    coarse_scale = (solve_scale(coarse_target, 12, 10, "coarse")
                    if coarse_target else None)

    tiers = [("fine", fine_scale, fine_exempt, fine_floor)]
    if coarse_target:
        tiers.append(("coarse", coarse_scale, 12, 10))
    # chunks[key][tier] -> bucket
    chunks = {}
    for model_idx, model in enumerate(pending):
        if model_idx % 1000 == 0:
            print("decimate %d/%d" % (model_idx, len(pending)), flush=True)
        chunk_key = int(math.floor(
            max(chainage_min, min(chainage_max - 1e-6,
                                  model["centre_chainage"])) / CHUNK_M))
        for tier_name, scale, exempt, floor in tiers:
            target = model_target(model, scale, exempt, floor,
                                  tier_name)
            src = ((model["coarse_pos"], model["coarse_col"],
                    model["coarse_tri"]) if tier_name == "coarse"
                   else (model["pos"], model["col"], model["tri"]))
            pos, col, tri = decimate(src[0], src[1], src[2], target)
            if not len(tri):
                continue
            pos = np.array(pos, dtype=np.float64, copy=True)
            # QEM points can extrapolate slightly past the model
            # base/roof; clamp y to the model's own height range.
            pos[:, 1] = np.clip(pos[:, 1], model["base_y"] - 0.02,
                                model["roof_y"] + 0.02)
            pos, nor, col, tri = split_normals(pos, col, tri)
            if not len(tri):
                continue
            # Per-vertex clearance: QEM/clustering can move vertices
            # outside the footprint bbox that passed the first check.
            # Any vertex inside the clearance of either centreline
            # drops the whole model, so no building can sit on the
            # track in the shipped payload.
            threshold = (args.station_clearance_m
                         if model["near_station"] else args.clearance_m)
            if min_vertex_clearance_m(
                    pos, own_segs, alignment.opp_segs, alignment.cum,
                    model["centre_chainage"]) < threshold:
                stats["excluded_vertex_clearance"] += 1
                continue
            col = facade_colors(model, nor)
            bucket = chunks.setdefault(chunk_key, {}).setdefault(
                tier_name, {"pos": [], "nor": [], "col": [],
                            "tri": [], "models": 0})
            offset = sum(len(p) for p in bucket["pos"])
            bucket["pos"].append(pos)
            bucket["nor"].append(nor)
            bucket["col"].append(col)
            bucket["tri"].append(tri + offset)
            bucket["models"] += 1
    pending = []

    def encode_tier(bucket, origin):
        pos = np.vstack(bucket["pos"])
        nor = np.vstack(bucket["nor"])
        col = np.vstack(bucket["col"])
        tri = np.vstack(bucket["tri"])
        quantized = np.round((pos - np.array(origin)) * POS_SCALE)
        if np.abs(quantized).max() > 32767:
            raise RuntimeError(
                "Chunk positions exceed Int16 range at x%d "
                "(max %.0f); split the chunk"
                % (POS_SCALE, np.abs(quantized).max()))
        positions = quantized.astype("<i2")
        normals = np.clip(np.round(nor * 127), -127, 127).astype(np.int8)
        colors = np.clip(np.round(col * 255), 0, 255).astype(np.uint8)
        if len(pos) < 65536:
            indices = tri.reshape(-1).astype("<u2")
            index_type = "uint16"
        else:
            indices = tri.reshape(-1).astype("<u4")
            index_type = "uint32"
        return {
            "vertexCount": int(len(pos)),
            "triangleCount": int(len(tri)),
            "indexType": index_type,
            "positionsB64": base64.b64encode(
                positions.tobytes()).decode("ascii"),
            "normalsB64": base64.b64encode(
                normals.tobytes()).decode("ascii"),
            "colorsB64": base64.b64encode(
                colors.tobytes()).decode("ascii"),
            "indicesB64": base64.b64encode(
                indices.tobytes()).decode("ascii"),
        }, len(pos), len(tri)

    out_chunks = []
    tier_totals = {name: [0, 0] for name, _s, _e, _f in tiers}
    for key in sorted(chunks):
        # Shared origin from the fine tier so both tiers quantize
        # against the same reference and the LOD switch cannot
        # shift buildings sideways.
        fine_bucket = chunks[key].get("fine") or \
            next(iter(chunks[key].values()))
        fine_pos = np.vstack(fine_bucket["pos"])
        origin = [round(float((fine_pos[:, 0].min()
                               + fine_pos[:, 0].max()) / 2), 2),
                  0.0,
                  round(float((fine_pos[:, 2].min()
                               + fine_pos[:, 2].max()) / 2), 2)]
        chunk_out = {
            "key": key,
            "centreM": int(key * CHUNK_M + CHUNK_M / 2),
            "halfM": 150,
            "origin": origin,
            "posScale": POS_SCALE,
        }
        if coarse_target:
            chunk_out["lod"] = {}
        for tier_name, _scale, _e, _f in tiers:
            bucket = chunks[key].get(tier_name)
            if not bucket:
                continue
            encoded, nv, nt = encode_tier(bucket, origin)
            tier_totals[tier_name][0] += nv
            tier_totals[tier_name][1] += nt
            if coarse_target:
                chunk_out["lod"][tier_name] = encoded
            else:
                chunk_out.update(encoded)
            print("chunk %d %s centreM=%d models=%d vertices=%d "
                  "triangles=%d origin=%s"
                  % (key, tier_name, chunk_out["centreM"],
                     bucket["models"], nv, nt, origin))
        out_chunks.append(chunk_out)
    total_vertices, total_triangles = tier_totals["fine"]

    payload = {
        "formatVersion": 2 if coarse_target else 1,
        "source": SOURCE,
        "attribution": ATTRIBUTION,
        "sheets": sheets,
        "revisionDate": revision_date,
        "sheetRevisionDates": sheet_revisions,
        "chainageRange": [int(chainage_min), int(chainage_max)],
        "lod": ({
            "switchDistanceM": int(args.lod_switch_m),
            "fine": {"vertices": tier_totals["fine"][0],
                     "triangles": tier_totals["fine"][1],
                     "targetTriangles": args.target_triangles,
                     "cellM": args.cell_m},
            "coarse": {"vertices": tier_totals["coarse"][0],
                       "triangles": tier_totals["coarse"][1],
                       "targetTriangles": coarse_target},
        } if coarse_target else None),
        "corridorM": int(corridor_m),
        "quantization": {
            "positions": "Int16LE base64; sceneUnits = chunk.origin + "
                         "value/chunk.posScale; x=eastM*0.5, "
                         "z=-northM*0.5, "
                         "y=-1.3+elevY+(heightM-modelMinHeightM)*0.5",
            "normals": "Int8 base64; value/127",
            "colors": "Uint8 base64 RGB",
            "indices": "Uint16LE or Uint32LE base64 per tier "
                       "indexType",
        },
        "coordinateValidation": {
            "method": "EPSG:2326 inverse Transverse Mercator "
                      "(International 1924) + 7-parameter Helmert "
                      "towgs84 (-162.619,-276.959,-161.764,0.067753,"
                      "-2.243648,-1.158828,-1.094246) to WGS84; "
                      "scene metres relative to Hung Hom "
                      "(22.3050328,114.1819828), "
                      "kx=111320*cos(lat0), ky=110540",
            "falseOriginHk1980": [_HK_FE, _HK_FN],
            "falseOriginWgs84": [round(lat, 6), round(lon, 6)],
            "falseOriginResidualM": round(residual, 3),
            "landmarks": landmarks,
        },
        "stats": {
            "models": stats["models"],
            "triangles": total_triangles,
            "vertices": total_vertices,
            "candidates": stats["candidates"],
            "excludedClearance": stats["excluded_clearance"],
            "excludedVertexClearance": stats["excluded_vertex_clearance"],
            "rawTriangles": stats["raw_triangles"],
            "clusteredTriangles": stats["clustered_triangles"],
            "clearanceM": args.clearance_m,
            "stationClearanceM": args.station_clearance_m,
            "stationClearanceRangeM": args.station_clearance_range_m,
            "minClearanceM": (round(stats["min_clearance_m"], 2)
                              if stats["min_clearance_m"] is not None
                              else None),
            "minStationClearanceM": (
                round(stats["min_station_clearance_m"], 2)
                if stats["min_station_clearance_m"] is not None
                else None),
        },
        "chunks": out_chunks,
    }
    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = ROOT / out_path
    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    out_path.write_text(text)
    print("candidates=%d excluded_clearance=%d "
          "excluded_vertex_clearance=%d duplicates=%d "
          "raw_triangles=%d clustered_triangles=%d" % (stats["candidates"],
                                stats["excluded_clearance"],
                                stats["excluded_vertex_clearance"],
                                stats["duplicates"],
                                stats["raw_triangles"],
                                stats["clustered_triangles"]))
    print("excluded examples: %s" % ", ".join(excluded_examples))
    print("models=%d fine vertices=%d triangles=%d chunks=%d"
          % (stats["models"], total_vertices, total_triangles,
             len(out_chunks)))
    if coarse_target:
        print("coarse vertices=%d triangles=%d (%.1f%% of fine)"
              % (tier_totals["coarse"][0], tier_totals["coarse"][1],
                 100.0 * tier_totals["coarse"][1]
                 / max(1, total_triangles)))
    print("wrote %s (%.2f MB)" % (out_path, len(text) / 1e6))
    verify_output(out_path, alignment, own_segs, args.clearance_m)
    return payload


def verify_output(path, alignment=None, own_segs=None, clearance_m=0):
    """Decode the written file and check counts, ranges and winding."""
    payload = json.loads(Path(path).read_text())
    assert payload["formatVersion"] in (1, 2)
    tier_totals = {}
    winding_ok = winding_total = degenerate_total = 0
    y_min, y_max = float("inf"), float("-inf")
    for chunk in payload["chunks"]:
        tier_items = (chunk["lod"].items()
                      if payload["formatVersion"] == 2
                      else [("fine", chunk)])
        for tier_name, tier in tier_items:
            pos = np.frombuffer(base64.b64decode(tier["positionsB64"]),
                                dtype="<i2").reshape(-1, 3).astype(np.float64)
            nor = np.frombuffer(base64.b64decode(tier["normalsB64"]),
                                dtype=np.int8).reshape(-1, 3).astype(np.float64)
            col = np.frombuffer(base64.b64decode(tier["colorsB64"]),
                                dtype=np.uint8).reshape(-1, 3)
            idx_dtype = "<u2" if tier.get("indexType") == "uint16" else "<u4"
            idx = np.frombuffer(base64.b64decode(tier["indicesB64"]),
                                dtype=idx_dtype).reshape(-1, 3)
            assert len(pos) == tier["vertexCount"] == len(nor) == len(col)
            assert len(idx) == tier["triangleCount"]
            assert idx.min() >= 0 and idx.max() < len(pos)
            normal_len = np.linalg.norm(nor, axis=1)
            assert normal_len.min() > 100 and normal_len.max() < 145, \
                (normal_len.min(), normal_len.max())
            scene = pos / chunk.get("posScale", 100) + np.array(chunk["origin"])
            if alignment is not None and clearance_m:
                mc = min_vertex_clearance_m(
                    scene, own_segs, alignment.opp_segs, alignment.cum,
                    chunk["centreM"])
                assert mc >= clearance_m - 0.1, \
                    ("vertex clearance %.2f m in chunk %s %s"
                     % (mc, chunk["key"], tier_name))
            y_min = min(y_min, scene[:, 1].min())
            y_max = max(y_max, scene[:, 1].max())
            a, b, c = scene[idx[:, 0]], scene[idx[:, 1]], scene[idx[:, 2]]
            face_n = np.cross(b - a, c - a)
            vert_n = nor[idx[:, 0]] + nor[idx[:, 1]] + nor[idx[:, 2]]
            dots = np.einsum("ij,ij->i", face_n, vert_n)
            winding_ok += int((dots > 0).sum())
            winding_total += len(idx)
            degenerate_total += int(
                (np.linalg.norm(face_n, axis=1) == 0).sum())
            totals = tier_totals.setdefault(tier_name, [0, 0])
            totals[0] += len(pos)
            totals[1] += len(idx)
    assert tier_totals["fine"][0] == payload["stats"]["vertices"]
    assert tier_totals["fine"][1] == payload["stats"]["triangles"]
    if payload["formatVersion"] == 2:
        for tier_name in ("fine", "coarse"):
            assert tier_totals[tier_name][0] == \
                payload["lod"][tier_name]["vertices"]
            assert tier_totals[tier_name][1] == \
                payload["lod"][tier_name]["triangles"]
        assert tier_totals["coarse"][1] < tier_totals["fine"][1] * 0.5
    assert winding_ok > 0.9 * winding_total, \
        (winding_ok, winding_total)
    print("verify: tiers=%s y range %.2f..%.2f "
          "winding/normal agreement %.1f%% degenerate=%d"
          % ({k: tuple(v) for k, v in tier_totals.items()},
             y_min, y_max,
             100.0 * winding_ok / max(1, winding_total),
             degenerate_total))

def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--zip-dir", default="/tmp/gov3d")
    parser.add_argument("--out",
                        default="data/gov3d-eal-shatin-taiwai.json")
    parser.add_argument("--chainage-min", type=float,
                        default=DEFAULT_CHAINAGE_MIN,
                        help="segment start chainage in metres")
    parser.add_argument("--chainage-max", type=float,
                        default=DEFAULT_CHAINAGE_MAX,
                        help="segment end chainage in metres")
    parser.add_argument("--corridor-m", type=float,
                        default=DEFAULT_CORRIDOR_M,
                        help="corridor half-width from the alignment")
    parser.add_argument("--station", action="append", default=None,
                        metavar="NAME:CHAINAGE[:LAT:LON]",
                        help="station landmark for clearance and "
                             "coordinate validation; repeatable. "
                             "Defaults to Tai Wai and Sha Tin")
    parser.add_argument("--sheets", default=None,
                        help="comma-separated sheet numbers; default "
                             "is the original pilot list for the "
                             "default segment, otherwise discovered "
                             "from the FeatureServer")
    parser.add_argument("--clearance-m", type=float,
                        default=DEFAULT_CLEARANCE_M,
                        help="minimum model bbox distance from either "
                             "track centreline")
    parser.add_argument("--station-clearance-m", type=float,
                        default=DEFAULT_CLEARANCE_STATION_M,
                        help="minimum model bbox distance from either "
                             "track centreline near stations (must "
                             "clear the platform envelope)")
    parser.add_argument("--station-clearance-range-m", type=float,
                        default=DEFAULT_STATION_CLEARANCE_RANGE_M,
                        help="chainage half-range around a station "
                             "where the station clearance applies")
    parser.add_argument("--cell-m", type=float, default=0.9,
                        help="vertex clustering cell size in metres")
    parser.add_argument("--decimate-scale", type=float, default=1.0,
                        help="multiplier on the distance-based "
                             "decimation ratio (budget tuning)")
    parser.add_argument("--target-triangles", type=int, default=0,
                        help="solve the decimation scale to land "
                             "near this total triangle count "
                             "(overrides --decimate-scale)")
    parser.add_argument("--coarse-target-triangles", type=int,
                        default=0,
                        help="also emit a strongly decimated coarse "
                             "LOD tier near this total triangle "
                             "count (formatVersion 2)")
    parser.add_argument("--coarse-cell-m", type=float, default=5.0,
                        help="vertex clustering cell for the coarse "
                             "LOD tier source")
    parser.add_argument("--lod-switch-m", type=float, default=1000,
                        help="train distance where the renderer "
                             "switches fine to coarse")
    parser.add_argument("--min-area", type=float, default=0.01,
                        help="drop triangles below this area "
                             "(scene units^2)")
    parser.add_argument("--no-download", action="store_true",
                        help="use cached zips only (revision date "
                             "still needs one online run)")
    args = parser.parse_args()
    build(args)


if __name__ == "__main__":
    main()
