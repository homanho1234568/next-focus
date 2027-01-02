"""Blender headless calibration check for one government glTF model.

Extracts one BUILDING model from a cached sheet zip, imports it
into Blender, and prints its bounding-box dimensions. Compare
with tools/build-gov3d.py: footprint metres x 0.5 and height
metres x 0.5 must match the payload geometry scale (uniform
0.5 units/m, no vertical squash).

  blender --background --factory-startup \
      --python tools/blender-gov3d-check.py -- \
      .gov3d-cache/11-NW-25D.zip /tmp/gov-sample
"""
import os
import sys
import zipfile

import bpy


def main():
    zip_path, work = sys.argv[sys.argv.index("--") + 1:]
    os.makedirs(work, exist_ok=True)
    with zipfile.ZipFile(zip_path) as zf:
        names = [n for n in zf.namelist()
                 if n.startswith("BUILDING/") and n.endswith(".gltf")]
        name = sorted(names)[len(names) // 2]
        folder = os.path.dirname(name)
        for entry in zf.namelist():
            if entry.startswith(folder + "/"):
                zf.extract(entry, work)
    gltf_path = os.path.join(work, name)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=gltf_path)
    mins = [1e18] * 3
    maxs = [-1e18] * 3
    verts = 0
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        verts += len(obj.data.vertices)
        for corner in obj.bound_box:
            world = obj.matrix_world @ __import__("mathutils").Vector(corner)
            for i in range(3):
                mins[i] = min(mins[i], world[i])
                maxs[i] = max(maxs[i], world[i])
    dims = [maxs[i] - mins[i] for i in range(3)]
    print("BLENDER GOV CHECK model=%s verts=%d" % (name, verts))
    print("BLENDER GOV CHECK bbox min=%s max=%s" %
          ([round(v, 2) for v in mins], [round(v, 2) for v in maxs]))
    print("BLENDER GOV CHECK dims_m x=%.2f y=%.2f z=%.2f "
          "(Blender Z-up import: x east, y north, z up)" % tuple(dims))
    print("BLENDER GOV CHECK payload scale 0.5 units/m -> "
          "footprint %.2f x %.2f units, height %.2f units" %
          (dims[0] * 0.5, dims[1] * 0.5, dims[2] * 0.5))


main()
