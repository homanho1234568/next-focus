#!/usr/bin/env python3
"""One-off alignment fix for bundled train-*.json (v24).

Root cause: build-train-models.py centred EACH bucket (exterior /
interior / glass / doors) on its own z extent in to_scene(), so
buckets whose parts do not span the full car (doors, interior,
glass) shifted ~0.6-1.8 scene units relative to the exterior shell.
Doorways in the interior shell did not line up with the exterior
doorway gaps, and door panels sat half a doorway off centre, which
read as black/missing doors that never closed.

The converter now shares the exterior z midpoint for every bucket.
For the already-bundled data (source repo not kept locally), this
script shifts each bucket back by the measured feature offset:
interior doorway gaps and door panel centres aligned to the
exterior doorway gap centres (car 0; car 1 is rotated 180 degrees,
so its shift sign flips). Glass windows centred between doorways.

Do NOT rerun on data regenerated with the fixed converter; the
alignmentFix marker in each JSON guards against double-shifting.
"""
import base64
import json
import os
import struct

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Measured offsets (scene units, car-0 direction) per model/bucket.
SHIFTS = {
    'r': {'interior': 1.178, 'doorPos': 1.005, 'doorNeg': 1.005,
          'glass': 2.145},
    'm': {'interior': 0.584, 'doorPos': 0.584, 'doorNeg': 0.584,
          'glass': 0.584},
    'a': {'interior': 1.752, 'doorPos': 1.200, 'doorNeg': 1.200,
          'glass': 1.200},
}


def shift_geometry(geo, delta):
    raw = base64.b64decode(geo['position'])
    vals = list(struct.unpack('<%dh' % (len(raw) // 2), raw))
    for i in range(2, len(vals), 3):
        z = vals[i] / 1000.0
        # Car 0 (z<0) shifts +delta; rotated car 1 (z>0) shifts -delta.
        z += delta if z < 0 else -delta
        vals[i] = max(-32768, min(32767, round(z * 1000)))
    geo['position'] = base64.b64encode(
        struct.pack('<%dh' % len(vals), *vals)).decode()


def main():
    for key, buckets in SHIFTS.items():
        path = os.path.join(BASE, 'data', f'train-{key}.json')
        with open(path) as f:
            data = json.load(f)
        if data.get('alignmentFix'):
            print(key, 'already fixed, skipping')
            continue
        for name, delta in buckets.items():
            geo = data['geometries'].get(name)
            if geo:
                shift_geometry(geo, delta)
                print(key, name, 'shifted', delta)
        data['alignmentFix'] = 'bucket-shift-v1'
        with open(path, 'w') as f:
            json.dump(data, f, separators=(',', ':'))


if __name__ == '__main__':
    main()
