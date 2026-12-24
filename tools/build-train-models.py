#!/usr/bin/env python3
"""Convert Minecraft Transit Railway (MIT) Blockbench train models into
compact merged geometry for Next Focus.

Only model/texture assets are read; no code from that repo is executed.
Source repo: https://github.com/Minecraft-Transit-Railway/Minecraft-Transit-Railway
(MIT License, Copyright (c) 2022 Jonathan Ho). Adapted models keep that
attribution in the site footer, README and data/train-*.json metadata.

Usage: python3 tools/build-train-models.py /path/to/Minecraft-Transit-Railway
Outputs data/train-{r,m,a}.json (quantised geometry, base64) and
data/train-{r,m,a}.webp (full-resolution texture, logos painted out).
"""
import base64
import json
import math
import os
import struct
import sys

from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Scene scale: model width is 42 Blockbench units; match the existing
# scene train width of 2.9 units. Floor (model y=0) sits at scene y=0.68,
# just above the platform slab top (0.625).
SCALE = 2.9 / 42.0
FLOOR_Y = 0.68
CAR_GAP = 0.55

MODELS = {
    # key: (bbmodel, texture, vehicle property files, definition files,
    #       label, logo paint-out rects in original texture pixels)
    'r': ('r_train', 'r_train.png',
          ['r_train_common', 'r_train_head_1', 'r_train_end_2'],
          ['urban_line_base', 'r_train'],
          'R-train style (East Rail)',
          []),
    'm': ('m_train', 'm_train.png',
          ['m_train_common', 'm_train_head_1', 'm_train_end_2'],
          ['urban_line_base'],
          'M-train style (urban lines)',
          # small round emblem on cab front + centre dot on red band
          [(845, 865, 880, 900, (52, 56, 60)), (880, 935, 915, 965, (165, 20, 30))]),
    'a': ('a_train', 'a_train_tcl.png',
          ['a_train_tcl_common', 'a_train_tcl_head_1', 'a_train_tcl_end_2'],
          ['urban_line_base'],
          'A-stock style (Tung Chung)',
          []),
}


def load_groups(model_path):
    d = json.load(open(model_path))
    els = {e['uuid']: e for e in d['elements']}
    groups = {}

    def walk(node):
        if isinstance(node, str):
            return [node]
        uuids = []
        for c in node.get('children', []):
            uuids += walk(c)
        groups[node['name']] = uuids
        return uuids

    for n in d['outliner']:
        walk(n)
    return d, els, groups


def rot_matrix(rx, ry, rz):
    """Euler XYZ (degrees), R = Rx * Ry * Rz, matching Three.js order."""
    ax, ay, az = [math.radians(a) for a in (rx, ry, rz)]
    cx, sx, cy, sy, cz, sz = (math.cos(ax), math.sin(ax), math.cos(ay),
                              math.sin(ay), math.cos(az), math.sin(az))
    # Rx*Ry*Rz expanded
    return [
        [cy * cz, -cy * sz, sy],
        [cx * sz + sx * sy * cz, cx * cz - sx * sy * sz, -sx * cy],
        [sx * sz - cx * sy * cz, sx * cz + cx * sy * sz, cx * cy],
    ]


def apply(m, v):
    return [sum(m[i][j] * v[j] for j in range(3)) for i in range(3)]


# Face corner templates: (name, outward, [(x,y,z) selectors, (u,v) corner])
# Selectors pick min(0)/max(1) per axis. u right / v down as seen from
# outside the face.
FACES = {
    'east':  ((1, 0, 0),  [((1, 1, 1), (0, 0)), ((1, 1, 0), (1, 0)),
                           ((1, 0, 0), (1, 1)), ((1, 0, 1), (0, 1))]),
    'west':  ((-1, 0, 0), [((0, 1, 0), (0, 0)), ((0, 1, 1), (1, 0)),
                           ((0, 0, 1), (1, 1)), ((0, 0, 0), (0, 1))]),
    'south': ((0, 0, 1),  [((0, 1, 1), (0, 0)), ((1, 1, 1), (1, 0)),
                           ((1, 0, 1), (1, 1)), ((0, 0, 1), (0, 1))]),
    'north': ((0, 0, -1), [((1, 1, 0), (0, 0)), ((0, 1, 0), (1, 0)),
                           ((0, 0, 0), (1, 1)), ((1, 0, 0), (0, 1))]),
    'up':    ((0, 1, 0),  [((0, 1, 0), (0, 0)), ((1, 1, 0), (1, 0)),
                           ((1, 1, 1), (1, 1)), ((0, 1, 1), (0, 1))]),
    'down':  ((0, -1, 0), [((0, 0, 1), (0, 0)), ((1, 0, 1), (1, 0)),
                           ((1, 0, 0), (1, 1)), ((0, 0, 0), (0, 1))]),
}


def bucket_for(stage, door_mult, flipped):
    # Follow the MTR mod render batches: exterior / interior /
    # interior_translucent (glass) are separate batches. Merging the
    # translucent glass into the opaque interior bucket forced a
    # shader discard cutout in the web renderer, which flickered.
    if door_mult:
        effective = door_mult * (-1 if flipped else 1)
        base = 'doorPos' if effective > 0 else 'doorNeg'
        # Interior and exterior door faces are coplanar in the source
        # model (the interior plane sits on the exterior box face).
        # Merging both stages into one always-visible bucket made the
        # plain exterior back-face cover the interior door texture.
        # Keep them as separate render batches like the mod itself.
        if stage == 'INTERIOR_TRANSLUCENT':
            return base + 'Glass'
        return base + ('Interior' if stage in ('INTERIOR', 'LIGHT')
                       else 'Exterior')
    if stage == 'INTERIOR_TRANSLUCENT':
        return 'glass'
    if stage in ('INTERIOR', 'LIGHT'):
        return 'interior'
    return 'exterior'


def build_car(repo, key, cfg):
    bbmodel, tex_name, prop_files, def_files, label, _ = cfg
    assets = os.path.join(repo, 'fabric/src/main/resources/assets/mtr')
    d, els, groups = load_groups(os.path.join(
        assets, 'models/vehicle', bbmodel + '.bbmodel'))
    res_w = d['resolution']['width']
    res_h = d['resolution']['height']

    definitions = {}
    for df in def_files:
        dd = json.load(open(os.path.join(
            assets, 'properties/definition', df + '.json')))
        for p in dd['positionDefinitions']:
            definitions[p['name']] = p

    # Collect placements: (group name, position dict, flipped, bucket)
    # Buckets: exterior static, interior static, and the two sliding
    # door directions (effective sign after placement flip), so the
    # carriage interior uses the model interior and doors can animate.
    placements = []
    for pf in prop_files:
        pd = json.load(open(os.path.join(
            assets, 'properties/vehicle', pf + '.json')))
        for part in pd['parts']:
            stage = part.get('renderStage')
            if part.get('type') == 'DOORWAY':
                continue
            if stage not in ('EXTERIOR', 'ALWAYS_ON_LIGHT', 'INTERIOR',
                             'INTERIOR_TRANSLUCENT', 'LIGHT') \
                    and part.get('type') != 'FLOOR':
                continue
            door_mult = part.get('doorZMultiplier')
            for pos_name in part.get('positionDefinitions', []):
                definition = definitions.get(pos_name)
                if not definition:
                    print(f'  warn {key}: missing definition {pos_name}')
                    continue
                for pos in definition.get('positions', []):
                    for g in part['names']:
                        placements.append((g, pos, False,
                                           bucket_for(stage if part.get('type') != 'FLOOR' else 'INTERIOR', door_mult, False)))
                for pos in definition.get('positionsFlipped', []):
                    for g in part['names']:
                        placements.append((g, pos, True,
                                           bucket_for(stage if part.get('type') != 'FLOOR' else 'INTERIOR', door_mult, True)))

    buckets = {name: ([], [], [], [])
               for name in ('exterior', 'interior', 'glass',
                          'doorPosInterior', 'doorNegInterior',
                          'doorPosExterior', 'doorNegExterior',
                          'doorPosGlass', 'doorNegGlass')}
    cubes = 0
    skipped = 0
    for group_name, pos, flipped, bucket in placements:
        verts, uvs, norms, idx = buckets[bucket]
        for uuid in groups.get(group_name, []):
            e = els[uuid]
            if 'from' not in e or 'to' not in e:
                continue
            lo = [min(e['from'][i], e['to'][i]) for i in range(3)]
            hi = [max(e['from'][i], e['to'][i]) for i in range(3)]
            dims = [hi[i] - lo[i] for i in range(3)]
            # Keep every cube: carriage fully follows the MTR mod
            # model (door light dots, thin poles, straps included).
            cubes += 1
            rot = e.get('rotation') or [0, 0, 0]
            origin = e.get('origin') or [0, 0, 0]
            m = rot_matrix(rot[0], rot[1], rot[2]) if any(rot) else None

            def transform(pt):
                v = [pt[i] - origin[i] for i in range(3)]
                if m:
                    v = apply(m, v)
                v = [v[i] + origin[i] for i in range(3)]
                if flipped:
                    v = [-v[0], v[1], -v[2]]
                return [v[0] + pos.get('x', 0), v[1] + pos.get('y', 0),
                        v[2] + pos.get('z', 0)]

            for face_name, (outward, corners) in FACES.items():
                face = e.get('faces', {}).get(face_name)
                if not face or face.get('texture') is None:
                    continue
                uv = face.get('uv')
                if not uv:
                    continue
                # Degenerate face (zero area in model space) still emitted
                # by Blockbench for thin boxes; skip if truly flat in the
                # two axes spanning the face.
                pts = []
                for sel, (uu, vv) in corners:
                    pt = [hi[i] if sel[i] else lo[i] for i in range(3)]
                    pts.append(transform(pt))
                # Normal from winding; flip order if facing inward.
                a, b, c = pts[0], pts[1], pts[2]
                ux, uy, uz = b[0]-a[0], b[1]-a[1], b[2]-a[2]
                vx, vy, vz = c[0]-a[0], c[1]-a[1], c[2]-a[2]
                nx, ny, nz = uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx
                length = math.sqrt(nx*nx + ny*ny + nz*nz)
                if length < 1e-9:
                    continue
                nx, ny, nz = nx/length, ny/length, nz/length
                # Outward direction after element rotation / flip.
                o = list(outward)
                if m:
                    o = apply(m, o)
                if flipped:
                    o = [-o[0], o[1], -o[2]]
                order = [0, 1, 2, 3]
                if nx*o[0] + ny*o[1] + nz*o[2] < 0:
                    order = [3, 2, 1, 0]
                    nx, ny, nz = -nx, -ny, -nz
                base = len(verts) // 3
                for oi in order:
                    sel, (uu, vv) = corners[oi]
                    p = pts[oi]
                    verts.extend(p)
                    u = (uv[0] + (uv[2] - uv[0]) * uu) / res_w
                    v = 1.0 - (uv[1] + (uv[3] - uv[1]) * vv) / res_h
                    uvs.extend([u, v])
                    norms.extend([nx, ny, nz])
                idx.extend([base, base+1, base+2, base, base+2, base+3])
    return buckets, cubes, skipped


def to_scene(verts, z_mid=None):
    """Model units -> scene units, centred on z, floor at FLOOR_Y.

    z_mid MUST be shared across buckets (pass the exterior midpoint):
    centring each bucket on its own extent shifts doors/interior/
    glass relative to the exterior shell, so doorways misalign and
    door panels sit half a doorway off centre."""
    zs = verts[2::3]
    if z_mid is None:
        z_mid = (min(zs) + max(zs)) / 2
    out = []
    for i in range(0, len(verts), 3):
        out.extend([verts[i] * SCALE,
                    verts[i+1] * SCALE + FLOOR_Y,
                    (verts[i+2] - z_mid) * SCALE])
    length = (max(zs) - min(zs)) * SCALE
    return out, length


def merge_two_cars(verts, uvs, norms, idx, car_len, swap_doors=False):
    """Cab car at front (-z), mirrored cab car behind: noses outward."""
    off = car_len / 2 + CAR_GAP / 2
    all_v, all_uv, all_n, all_i = [], [], [], []
    for car in range(2):
        base = len(all_v) // 3
        for i in range(0, len(verts), 3):
            x, y, z = verts[i], verts[i+1], verts[i+2]
            if car == 0:
                all_v.extend([x, y, z - off])
                all_n.extend(norms[i:i+3])
            else:
                all_v.extend([-x, y, -z + off])
                all_n.extend([-norms[i], norms[i+1], -norms[i+2]])
        all_uv.extend(uvs)
        # Second car is rotated 180 degrees about Y (x,z negated):
        # a proper rotation, so winding is preserved.
        all_i.extend(v + base for v in idx)
    return all_v, all_uv, all_n, all_i


def merge_cars_cross(first, second, car_len):
    """Car 0 geometry from `first`, rotated car 1 geometry from
    `second`. Used for doors: the rear car is rotated 180 degrees, so
    its slide direction reverses and buckets cross over."""
    off = car_len / 2 + CAR_GAP / 2
    all_v, all_uv, all_n, all_i = [], [], [], []
    for car, (verts, uvs, norms, idx) in enumerate((first, second)):
        base = len(all_v) // 3
        for i in range(0, len(verts), 3):
            x, y, z = verts[i], verts[i+1], verts[i+2]
            if car == 0:
                all_v.extend([x, y, z - off])
                all_n.extend(norms[i:i+3])
            else:
                all_v.extend([-x, y, -z + off])
                all_n.extend([-norms[i], norms[i+1], -norms[i+2]])
        all_uv.extend(uvs)
        all_i.extend(v + base for v in idx)
    return all_v, all_uv, all_n, all_i


def quantise(verts, uvs, norms, idx):
    pos = struct.pack('<%dh' % len(verts),
                      *[max(-32768, min(32767, round(v * 1000))) for v in verts])
    uv = struct.pack('<%dH' % len(uvs),
                     *[max(0, min(65535, round(v * 65535))) for v in uvs])
    nor = struct.pack('<%db' % len(norms),
                      *[max(-127, min(127, round(v * 127))) for v in norms])
    if max(idx) < 65536:
        ind = struct.pack('<%dH' % len(idx), *idx)
        index_type = 'uint16'
    else:
        ind = struct.pack('<%dI' % len(idx), *idx)
        index_type = 'uint32'
    b64 = lambda b: base64.b64encode(b).decode()
    return {'position': b64(pos), 'uv': b64(uv), 'normal': b64(nor),
            'index': b64(ind), 'indexType': index_type}


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 1
    repo = sys.argv[1]
    assets = os.path.join(repo, 'fabric/src/main/resources/assets/mtr')
    for key, cfg in MODELS.items():
        buckets, cubes, skipped = build_car(repo, key, cfg)
        # Car length from exterior extent (all buckets share placement).
        ext_zs = buckets['exterior'][0][2::3]
        ext_z_mid = (min(ext_zs) + max(ext_zs)) / 2
        ext_verts, car_len = to_scene(buckets['exterior'][0], ext_z_mid)
        geometries = {}
        total_tris = 0
        total_verts = 0
        bucket_tris = {}
        scene_buckets = {}
        for name, (verts, uvs, norms, idx) in buckets.items():
            if idx:
                verts, _ = to_scene(verts, ext_z_mid)
            scene_buckets[name] = (verts, uvs, norms, idx)
        merged = {
            'exterior': merge_two_cars(*scene_buckets['exterior'], car_len),
            'interior': merge_two_cars(*scene_buckets['interior'], car_len),
            # Rear car rotated 180 degrees: door buckets cross over.
            'doorPosInterior': merge_cars_cross(
                scene_buckets['doorPosInterior'],
                scene_buckets['doorNegInterior'], car_len),
            'doorNegInterior': merge_cars_cross(
                scene_buckets['doorNegInterior'],
                scene_buckets['doorPosInterior'], car_len),
            'doorPosExterior': merge_cars_cross(
                scene_buckets['doorPosExterior'],
                scene_buckets['doorNegExterior'], car_len),
            'doorNegExterior': merge_cars_cross(
                scene_buckets['doorNegExterior'],
                scene_buckets['doorPosExterior'], car_len),
            'glass': merge_two_cars(*scene_buckets['glass'], car_len),
            'doorPosGlass': merge_cars_cross(scene_buckets['doorPosGlass'],
                                             scene_buckets['doorNegGlass'], car_len),
            'doorNegGlass': merge_cars_cross(scene_buckets['doorNegGlass'],
                                             scene_buckets['doorPosGlass'], car_len),
        }
        for name, (verts, uvs, norms, idx) in merged.items():
            if not idx:
                bucket_tris[name] = 0
                continue
            geometries[name] = quantise(verts, uvs, norms, idx)
            bucket_tris[name] = len(idx) // 3
            total_tris += len(idx) // 3
            total_verts += len(verts) // 3
        data = {
            'label': cfg[4],
            'source': 'Adapted from Minecraft Transit Railway train model '
                      f'({cfg[0]}), MIT License, Copyright (c) 2022 Jonathan Ho',
            'carLength': round(car_len, 3),
            'trainLength': round(car_len * 2 + CAR_GAP, 3),
            'vertexCount': total_verts,
            'triangleCount': total_tris,
            'bucketTriangles': bucket_tris,
            'geometry': geometries['exterior'],
            'geometries': geometries,
        }
        out_json = os.path.join(BASE, 'data', f'train-{key}.json')
        with open(out_json, 'w') as f:
            json.dump(data, f, separators=(',', ':'))
        # Texture: paint out logos, keep full source resolution
        # (1280-1344 px). Downscaling to 768 with Lanczos blurred the
        # pixel-art texels; q92 WebP is only ~15 KB larger per train.
        im = Image.open(os.path.join(
            assets, 'textures/vehicle', cfg[1])).convert('RGBA')
        draw = ImageDraw.Draw(im)
        for (x0, y0, x1, y1, colour) in cfg[5]:
            draw.rectangle([x0, y0, x1, y1], fill=colour)
        out_tex = os.path.join(BASE, 'data', f'train-{key}.webp')
        im.save(out_tex, 'WEBP', quality=92, method=6)
        print(f'{key}: {cfg[4]} cubes/car={cubes} skipped={skipped} '
              f'verts={data["vertexCount"]} tris={data["triangleCount"]} '
              f'carLen={car_len:.2f} json={os.path.getsize(out_json)}B '
              f'tex={os.path.getsize(out_tex)}B')
    return 0


if __name__ == '__main__':
    sys.exit(main())
