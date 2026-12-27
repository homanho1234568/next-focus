#!/usr/bin/env python3
"""Convert CR450BF-0501 MTR4 pack OBJ cars to Next Focus train-hsr.json.

Source model: SanbrinaYao Work / GPTAstra_Addon, CC BY-NC-SA 4.0
(add-on pack). Non-commercial use with attribution only; the
converted model files are NOT part of the MIT open-source repo.
Vertex-clustering decimation for mobile PWA.
Usage: build-cr450.py <extracted_pack_dir>
"""
import base64, json, math, os, struct, sys
from PIL import Image

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'data')
# Atlas layout (2048x2048): letter0 TL, letter1 TR, paint BL, fin BR.
ATLAS = {'letter0': (0, 0.5, 0.5, 0.5), 'letter1': (0.5, 0.5, 0.5, 0.5),
         'paint': (0, 0, 0.5, 0.5), 'fin': (0.5, 0, 0.5, 0.5),
         'white': (0, 0, 0.5, 0.5), 'silver': (0, 0, 0.5, 0.5),
         'lower': (0, 0, 0.5, 0.5), 'liner': (0, 0, 0.5, 0.5),
         'foot': (0, 0, 0.5, 0.5)}

def parse_obj(path):
    verts, uvs, faces = [], [], []  # faces: (mat, [(v,vt),...])
    mat = 'paint'
    for line in open(path, encoding='utf-8', errors='ignore'):
        if line.startswith('v '):
            p = line.split(); verts.append((float(p[1]), float(p[2]), float(p[3])))
        elif line.startswith('vt '):
            p = line.split(); uvs.append((float(p[1]), float(p[2])))
        elif line.startswith('usemtl '):
            mat = line.split()[1].split('#')[0]
        elif line.startswith('f '):
            idx = []
            for tok in line.split()[1:]:
                a = tok.split('/')
                v = int(a[0]) - 1
                vt = int(a[1]) - 1 if len(a) > 1 and a[1] else -1
                idx.append((v, vt))
            for i in range(1, len(idx) - 1):
                faces.append((mat, (idx[0], idx[i], idx[i + 1])))
    return verts, uvs, faces

def transform(p, car):
    # Rotate 180 deg about Y (nose to -z for car0, right doors +x),
    # scale width/height to scene train envelope, place car centre.
    x, y, z = -p[0] * 0.86, p[1] * 0.86, -p[2]
    if car == 1:
        z = z * 1.13  # stretch 25.2 m car to match 28.5 m cab car
    centre = -14.525 if car == 0 else 14.525
    return (x, y, z + centre)

TEX = {}
for _n in ('letter0', 'letter1', 'paint', 'fin', 'white', 'silver',
           'lower', 'liner', 'foot'):
    try:
        TEX[_n] = Image.open(os.path.join(SRC, _n + '.png')).convert('RGB')
    except Exception:
        pass

def sample(mat, u, v):
    img = TEX.get(mat) or TEX['paint']
    w, h = img.size
    x = min(w - 1, max(0, int((u % 1.0) * w)))
    y = min(h - 1, max(0, int((1 - (v % 1.0)) * h)))
    return img.getpixel((x, y))

def decimate(parts, grid, window_cut=False):
    """parts: list of (verts, uvs, faces, car). Returns geometry dict."""
    clusters = {}
    positions, uv_out, colours, index = [], [], [], []
    for verts, uvs, faces, car in parts:
        for mat, tri in faces:
            if window_cut:
                pts = [transform(verts[vi], car) for vi, ti in tri]
                if all(abs(p[0]) > 1.22 and 1.55 < p[1] < 2.85
                       for p in pts):
                    continue  # window band opening
            ids = []
            for vi, ti in tri:
                p = transform(verts[vi], car)
                u, v = uvs[ti] if 0 <= ti < len(uvs) else (0.0, 0.0)
                au, av = u % 1.0, v % 1.0
                col = sample(mat, u, v)
                key = (round(p[0] / grid), round(p[1] / grid),
                       round(p[2] / grid),
                       col[0] // 96, col[1] // 96, col[2] // 96)
                cid = clusters.get(key)
                if cid is None:
                    cid = len(positions) // 3
                    clusters[key] = cid
                    positions.extend(p); uv_out.extend((au, av)); colours.extend(col)
                ids.append(cid)
            if len(set(ids)) == 3:
                index.extend(ids)
    # Dedupe identical triangles, drop degenerate-area faces.
    seen, clean = set(), []
    for i in range(0, len(index), 3):
        t = tuple(sorted(index[i:i + 3]))
        if t in seen:
            continue
        seen.add(t)
        a, b, c = (positions[j * 3:j * 3 + 3] for j in index[i:i + 3])
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
        area2 = (uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + \
                (ux * vy - uy * vx) ** 2
        if area2 > 1e-8:
            clean.extend(index[i:i + 3])
    # Averaged vertex normals.
    normals = [0.0] * len(positions)
    for i in range(0, len(clean), 3):
        a, b, c = (positions[j * 3:j * 3 + 3] for j in clean[i:i + 3])
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
        nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
        for j in clean[i:i + 3]:
            normals[j * 3] += nx; normals[j * 3 + 1] += ny
            normals[j * 3 + 2] += nz
    for i in range(0, len(normals), 3):
        l = math.sqrt(sum(x * x for x in normals[i:i + 3])) or 1.0
        for k in range(3):
            normals[i + k] /= l
    def b64(fmt, vals):
        return base64.b64encode(struct.pack('<' + fmt * len(vals), *vals)).decode()
    return {
        'position': b64('h', [max(-32767, min(32767, round(x * 1000)))
                              for x in positions]),
        'uv': b64('H', [max(0, min(65535, round(x * 65535))) for x in uv_out]),
        'normal': b64('b', [max(-127, min(127, round(x * 127))) for x in normals]),
        'color': b64('B', colours),
        'index': b64('I', clean), 'indexType': 'uint32',
    }, len(clean) // 3

def load(name, car):
    v, u, f = parse_obj(os.path.join(SRC, name + '.obj'))
    return (v, u, f, car)

geometries, buckets = {}, {}
jobs = {
    'exterior': ([load('c01_body', 0), load('c01_head', 0),
                  load('c02_body', 1)], 0.22),
    'interior': ([load('c01_inside', 0), load('c02_inside', 1)], 0.36, True),
    # Plug doors: one panel per doorway. doorPos slides +z,
    # doorNeg slides -z (away from car centre after rotation).
    'doorPos': ([load('c01_door_r2', 0), load('c01_door_l2', 0),
                 load('c02_door_r2', 1), load('c02_door_l2', 1)], 0.08),
    'doorNeg': ([load('c02_door_r1', 1), load('c02_door_l1', 1)], 0.08),
}
for name, job in jobs.items():
    parts, grid = job[0], job[1]
    geo, tris = decimate(parts, grid, job[2] if len(job) > 2 else False)
    geometries[name] = geo
    buckets[name] = tris
    print(name, tris, 'triangles')
# Same door geometry serves interior/exterior batches (DoubleSide).
for side in ('doorPos', 'doorNeg'):
    geometries[side + 'Interior'] = geometries[side]
    geometries[side + 'Exterior'] = geometries[side]
    buckets[side + 'Interior'] = buckets[side]
    buckets[side + 'Exterior'] = buckets[side]
    del geometries[side], buckets[side]

data = {
    'label': 'CR450BF-0501 (SanbrinaYao Work)',
    'source': 'CR450BF-0501 add-on pack by SanbrinaYao Work / '
              'GPTAstra_Addon, CC BY-NC-SA 4.0, non-commercial use, '
              'decimated for web; not part of the MIT repo',
    'carLength': 28.5, 'trainLength': 57.55,
    'triangleCount': sum(buckets[k] for k in
                         ('exterior', 'interior', 'doorPosInterior',
                          'doorNegInterior')),
    'bucketTriangles': buckets, 'geometries': geometries,
}
with open(os.path.join(OUT, 'train-hsr.json'), 'w') as fh:
    json.dump(data, fh)

# Texture atlas.
atlas = Image.new('RGB', (2048, 2048), (240, 240, 240))
for name, (ax, ay, aw, ah) in [('letter0', ATLAS['letter0']),
                               ('letter1', ATLAS['letter1']),
                               ('paint', ATLAS['paint']),
                               ('fin', ATLAS['fin'])]:
    img = Image.open(os.path.join(SRC, name + '.png')).convert('RGB')
    # OBJ v origin bottom-left; image rows top-down. Flip each tile
    # vertically so v maps correctly after atlas offset (ay from bottom).
    tile = img.resize((1024, 1024)).transpose(Image.FLIP_TOP_BOTTOM)
    atlas.paste(tile, (int(ax * 2048), int((1 - ay - ah) * 2048)))
atlas.save(os.path.join(OUT, 'train-hsr.webp'), quality=88)
print('wrote train-hsr.json/.webp, total tris', data['triangleCount'])
