#!/usr/bin/env python3
"""Door geometry regression: authored panels must meet at doorway centre
with zero closed offset, and slide must clear the doorway when open.
Catches the v24 bug where a 0.449 closed offset pulled panels apart."""
import base64, json, struct, sys
ROOT = __file__.rsplit('/tests/', 1)[0]
SLIDE = {'r': 1.05, 'm': 1.05, 'a': 1.12}
fail = 0
for k, slide in SLIDE.items():
    d = json.load(open(f'{ROOT}/data/train-{k}.json'))
    centre = d['carLength'] / 2 + 0.275
    def panels(name, car):
        g = d['geometries'][name]
        raw = base64.b64decode(g['position'])
        v = struct.unpack('<%dh' % (len(raw) // 2), raw)
        sign = -1 if car == 0 else 1
        zs = sorted({round(v[i + 2] / 1000 - sign * centre, 3)
                     for i in range(0, len(v), 3)
                     if abs(v[i] / 1000) > 1.0 and (v[i + 2] < 0) == (car == 0)})
        ints, s, p = [], zs[0], zs[0]
        for z in zs[1:]:
            if z - p > 0.05:
                ints.append((s, p)); s = z
            p = z
        ints.append((s, p))
        edges=[a for a,_ in ints]
        return [(edges[i],edges[i+1]) for i in range(0,len(edges)-1,2)]
    for car in (0, 1):
        pos = panels('doorPosExterior', car)
        neg = panels('doorNegExterior', car)
        assert len(pos) == len(neg) == 5, (k, car, pos, neg)
        for (p0, p1), (n0, n1) in zip(sorted(pos), sorted(neg)):
            # pair up by nearest doorway: pos panel is +z half
            gap = p0 - n1
            width = (p1 - p0 + n1 - n0) / 2
            ok = abs(gap) < 0.02 and slide >= width
            print(k, 'car', car, 'doorway', round(n0, 3), round(p1, 3),
                  'centre-gap', round(gap, 3), 'panel-width', round(width, 3),
                  'slide', slide, 'OK' if ok else 'FAIL')
            fail += 0 if ok else 1
print('door geometry:', 'PASS' if fail == 0 else f'{fail} FAIL')
sys.exit(1 if fail else 0)
