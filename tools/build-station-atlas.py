#!/usr/bin/env python3
"""Pack MTR mod station block textures (MIT) into one atlas.

Reads only texture assets from the approved local clone; no repo
code is executed. MTR Corporation logo textures are excluded.
Cell order must match STATION_CELLS in scene.js.
"""
import json
import pathlib
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = pathlib.Path.home() / 'workspace/.scratch/mtr-mod-repo/fabric/src/' \
    'main/resources/assets/mtr/textures/block'
CELLS = [
    'psd_glass_bottom_2', 'psd_glass_top_2',
    'psd_door_bottom_left_2', 'psd_door_bottom_right_2',
    'psd_door_top_left_2', 'psd_door_top_right_2',
    'psd_top', 'platform_hk_1', 'tactile_map', 'mosaic_tile',
    'metal', 'light_on', 'rubbish', 'ticket_processor',
    'ticket_machine', 'station_pole', 'escalator',
    'lift_door_bottom_left_1', 'sign/exit_1', 'sign/train',
    'sign/tickets', 'sign/station', 'clock_face', 'apg_glass_bottom',
]
COLS, ROWS, CELL = 6, 4, 256
atlas = Image.new('RGBA', (COLS * CELL, ROWS * CELL), (0, 0, 0, 0))
for i, name in enumerate(CELLS):
    im = Image.open(SRC / (name + '.png')).convert('RGBA')
    # Fit inside the cell preserving aspect, nearest-neighbour to
    # keep the pixel-art look; centre in the cell.
    scale = min(CELL / im.width, CELL / im.height)
    size = (max(1, round(im.width * scale)),
            max(1, round(im.height * scale)))
    im = im.resize(size, Image.NEAREST)
    x = (i % COLS) * CELL + (CELL - size[0]) // 2
    y = (i // COLS) * CELL + (CELL - size[1]) // 2
    atlas.paste(im, (x, y))
out = ROOT / 'data/station-atlas.webp'
atlas.save(out, quality=92)
meta = {'cells': CELLS, 'cols': COLS, 'rows': ROWS,
        'source': 'Minecraft Transit Railway (MIT License)'}
(ROOT / 'data/station-atlas.json').write_text(json.dumps(meta, indent=1))
print(out, atlas.size, out.stat().st_size)
