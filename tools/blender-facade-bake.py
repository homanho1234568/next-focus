"""Blender headless facade atlas bake for Next Focus gov3d buildings.

Run with the portable Blender in the workspace:
  ~/workspace/index-homanho/tools/blender-5.3.1-linux-x64/blender \
      --background --factory-startup \
      --python tools/blender-facade-bake.py -- data/facade-atlas.png

What Blender does here: creates a 512x512 image datablock and
bakes a 4x4 atlas of procedural window-bay variants (frame, glass
gradient + reflection, mullions, sill shadow, curtains/blinds,
lit windows, wall AC units) into it, then saves PNG. The three.js
gov facade shader samples this atlas with world-coordinate UVs
(one cell per 2.6 m window pitch x 3 m floor), choosing the
variant by cell hash. Alpha channel is the window mask.

What Blender does NOT do: geometry decimation, clearance and
coordinate conversion stay in tools/build-gov3d.py (custom QEM +
per-vertex track clearance, verified there); running 4,871 gov
models through Blender decimate modifiers was not attempted.
This is a procedural facade, not photographic texture.
"""
import sys

import bpy
import numpy as np

SIZE = 512
CELLS = 4
CELL = SIZE // CELLS


def draw_cell(img, cx, cy, variant):
    """Draw one window bay. img is (SIZE, SIZE, 4) float, y up."""
    rng = np.random.default_rng(1000 + variant * 37)
    x0, y0 = cx * CELL, cy * CELL
    yy, xx = np.mgrid[0:CELL, 0:CELL]
    u, v = xx / CELL, yy / CELL
    cell = np.zeros((CELL, CELL, 4), dtype=np.float32)

    # Window opening: u 0.22..0.78, v 0.32..0.86 (matches shader grid).
    win = (u >= 0.22) & (u <= 0.78) & (v >= 0.32) & (v <= 0.86)
    frame = (u >= 0.18) & (u <= 0.82) & (v >= 0.28) & (v <= 0.90)
    # Frame: light grey with slight vertical shading.
    shade = 0.82 + 0.12 * v
    cell[frame] = np.stack([shade, shade, shade * 0.98,
                            np.ones_like(shade)], axis=-1)[frame]
    # Glass: variant-dependent base with diagonal reflection band.
    bases = [(0.10, 0.17, 0.24), (0.16, 0.26, 0.36), (0.08, 0.13, 0.20),
             (0.22, 0.34, 0.44), (0.12, 0.20, 0.30), (0.30, 0.40, 0.48)]
    base = np.array(bases[variant % len(bases)], dtype=np.float32)
    if variant == 13:  # lit warm window
        base = np.array([0.78, 0.62, 0.36], dtype=np.float32)
    refl = np.exp(-((u + v - 1.05) ** 2) / 0.02) * 0.35
    grad = 0.75 + 0.45 * v
    glass = np.clip(base[None, None, :] * grad[:, :, None] +
                    refl[:, :, None], 0, 1)
    cell[win, :3] = glass[win]
    cell[win, 3] = 1.0
    # Curtains / blinds on some variants.
    if variant % 4 == 1:
        curt = win & (u < 0.42)
        cell[curt, :3] = np.array([0.82, 0.80, 0.74], dtype=np.float32)
    if variant % 4 == 3:
        blind = win & (np.sin(v * 90.0) > 0.2)
        cell[blind, :3] = cell[blind, :3] * 0.45 + 0.38
    # Mullions: centre vertical + horizontal.
    mull = win & ((np.abs(u - 0.5) < 0.022) | (np.abs(v - 0.59) < 0.02))
    cell[mull, :3] = np.array([0.55, 0.57, 0.58], dtype=np.float32)
    # Sill shadow under the window.
    sill = (u >= 0.18) & (u <= 0.82) & (v >= 0.24) & (v < 0.28)
    cell[sill] = np.array([0.25, 0.25, 0.25, 0.55], dtype=np.float32)
    # Wall AC unit under some windows.
    if variant % 3 == 0:
        ac = (u >= 0.30) & (u <= 0.62) & (v >= 0.06) & (v <= 0.22)
        cell[ac] = np.array([0.78, 0.79, 0.78, 1.0], dtype=np.float32)
        grille = ac & (np.sin(v * 160.0) > 0.3)
        cell[grille, :3] *= 0.55
        cell[ac & (u > 0.58), :3] *= 0.8
    # Subtle noise so flat areas do not band.
    noise = (rng.random((CELL, CELL, 1), dtype=np.float32) - 0.5) * 0.03
    cell[:, :, :3] = np.clip(cell[:, :, :3] + noise, 0, 1)
    img[y0:y0 + CELL, x0:x0 + CELL] = cell


def main():
    out = sys.argv[sys.argv.index("--") + 1]
    img = np.zeros((SIZE, SIZE, 4), dtype=np.float32)
    for cy in range(CELLS):
        for cx in range(CELLS):
            draw_cell(img, cx, cy, cy * CELLS + cx)
    image = bpy.data.images.new("facade-atlas", SIZE, SIZE, alpha=True)
    image.pixels = img.ravel().tolist()
    image.filepath_raw = out
    image.file_format = "PNG"
    image.save()
    print("BLENDER FACADE ATLAS SAVED", out, image.size[:])


main()
