#!/usr/bin/env python3
"""
Build WWII Pacific 1942 seated pilot GLBs for the USN Grumman F6F Hellcat
and IJN Mitsubishi A6M2 Zero using headless Blender (bpy / bmesh).

Coordinate convention (Flight3d / glTF):
  +X right (starboard), +Y up, -Z forward (nose), 1 unit = 1 meter.

Hierarchy per exported GLB (matches Flight3d pilotGeometry / civilPilotGeometry):
  <F6F_Pilot_Model | A6M2_Pilot_Model>   (placed at cockpit seat H-point)
    ├── Pilot_Seat                       (seat-pack parachute cushion)
    ├── Pilot_Body
    │     ├── Pilot_Torso                (reclined chest/shoulders, gear, harness)
    │     ├── Pilot_Arm_L / Pilot_Arm_R  (sleeves + posed leather gloves)
    │     └── Pilot_Leg_L / Pilot_Leg_R  (trousers + boots)
    └── Pilot_Head                       (identity rotation at neck pivot; hides cleanly in cockpit view)

Usage:
  blender --background --factory-startup --disable-autoexec \
    --python-exit-code 1 --python scripts/build-pacific-pilots.py
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(SCRIPT_DIR)

TRI_MIN = 800
TRI_MAX = 2000


def g2b(x, y, z):
    """Convert glTF/Flight3d (+X right, +Y up, -Z fwd) to Blender (+X right, +Y fwd, +Z up)."""
    return Vector((x, -z, y))


def b2g(vec):
    """Convert Blender (+X right, +Y fwd, +Z up) to glTF/Flight3d (+X right, +Y up, -Z fwd)."""
    return (vec.x, vec.z, -vec.y)


def srgb_hex_to_linear(hex_str):
    """Convert #rrggbb sRGB hex to linear RGBA tuple for Blender Principled BSDF."""
    s = hex_str.lstrip("#")
    r, g, b = (int(s[i:i + 2], 16) / 255.0 for i in (0, 2, 4))

    def to_lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (to_lin(r), to_lin(g), to_lin(b), 1.0)


def make_material(name, hex_color, roughness=0.75, metallic=0.0):
    """Create a compact Principled BSDF material without image textures."""
    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = srgb_hex_to_linear(hex_color)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def create_collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def link_obj(obj, collection, parent=None):
    collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def make_empty(name, collection, parent=None, location=(0.0, 0.0, 0.0), rotation_euler=(0.0, 0.0, 0.0)):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_size = 0.05
    obj.location = Vector(location)
    obj.rotation_euler = Euler(rotation_euler, "XYZ")
    return link_obj(obj, collection, parent)


def finalize_bmesh(bm, mesh_name, obj_name, collection, parent, mat, smooth=True):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(mesh_name)
    bm.to_mesh(mesh)
    bm.free()
    if smooth and len(mesh.polygons) > 0:
        mesh.shade_smooth()
    obj = bpy.data.objects.new(obj_name, mesh)
    obj.data.materials.append(mat)
    return link_obj(obj, collection, parent)


def add_mirror(obj):
    mod = obj.modifiers.new("Mirror", "MIRROR")
    mod.use_axis = (True, False, False)
    mod.use_clip = True
    mod.use_mirror_merge = True
    mod.merge_threshold = 0.001
    return mod


def add_subsurf(obj, levels=1):
    mod = obj.modifiers.new("Subsurf", "SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    return mod


def add_solidify(obj, thickness, offset=0.0):
    mod = obj.modifiers.new("Solidify", "SOLIDIFY")
    mod.thickness = thickness
    mod.offset = offset
    mod.use_rim = True
    return mod


def add_bevel(obj, width, segments=1):
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "NONE"
    return mod


def loft_half_cage(
    name,
    collection,
    parent,
    rings_gltf,
    mat,
    subsurf_levels=1,
    mirror=True,
    cap_start=True,
    cap_end=True,
):
    """
    Build a half-cage mesh on X >= 0 from cross-section rings in glTF coordinates.
    When mirror=True, rings span front-center (X=0) -> +X -> back-center (X=0),
    or a closed ring entirely on +X (e.g. chest lobes). Applies Mirror then Subsurf.
    """
    bm = bmesh.new()
    ring_verts = []
    for ring in rings_gltf:
        verts = [bm.verts.new(g2b(x, y, z)) for (x, y, z) in ring]
        ring_verts.append(verts)

    n_pts = len(ring_verts[0])
    closed_loop = not mirror
    for i in range(len(ring_verts) - 1):
        r0 = ring_verts[i]
        r1 = ring_verts[i + 1]
        max_j = n_pts if closed_loop else n_pts - 1
        for j in range(max_j):
            jn = (j + 1) % n_pts
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))

    if cap_start and len(ring_verts[0]) >= 3:
        bm.faces.new(tuple(reversed(ring_verts[0])))
    if cap_end and len(ring_verts[-1]) >= 3:
        bm.faces.new(tuple(ring_verts[-1]))

    obj = finalize_bmesh(bm, name, name, collection, parent, mat, smooth=True)
    if mirror:
        add_mirror(obj)
    if subsurf_levels > 0:
        add_subsurf(obj, subsurf_levels)
    return obj


def loft_tube_cage(name, collection, parent, stations_gltf, mat, sides=4, subsurf_levels=1, mirror=False):
    """
    Loft a closed tube along a 3D polyline of (center_gltf_xyz, radius_w, radius_d)
    using parallel transport frames in Blender space, followed by optional Mirror and Subsurf.
    """
    centers = [g2b(*st[0]) for st in stations_gltf]
    bm = bmesh.new()
    rings = []

    # Initial frame
    t0 = (centers[1] - centers[0]).normalized()
    ref = Vector((1.0, 0.0, 0.0))
    if abs(t0.dot(ref)) > 0.9:
        ref = Vector((0.0, 0.0, 1.0))
    w_axis = (ref - t0 * ref.dot(t0)).normalized()
    d_axis = t0.cross(w_axis).normalized()

    for idx, (_, rw, rd) in enumerate(stations_gltf):
        if idx == 0:
            tangent = t0
        elif idx == len(stations_gltf) - 1:
            tangent = (centers[idx] - centers[idx - 1]).normalized()
        else:
            tangent = (centers[idx + 1] - centers[idx - 1]).normalized()

        # Parallel transport w_axis
        w_axis = (w_axis - tangent * w_axis.dot(tangent))
        if w_axis.length < 1e-6:
            w_axis = Vector((1.0, 0.0, 0.0))
        w_axis.normalize()
        d_axis = tangent.cross(w_axis).normalized()

        ring = []
        for s in range(sides):
            ang = 2.0 * math.pi * s / sides + (math.pi / sides if sides == 4 else 0.0)
            pt = centers[idx] + w_axis * (rw * math.cos(ang)) + d_axis * (rd * math.sin(ang))
            ring.append(bm.verts.new(pt))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(sides):
            jn = (j + 1) % sides
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bm.faces.new(tuple(reversed(rings[0])))
    bm.faces.new(tuple(rings[-1]))

    obj = finalize_bmesh(bm, name, name, collection, parent, mat, smooth=True)
    if mirror:
        add_mirror(obj)
    if subsurf_levels > 0:
        add_subsurf(obj, subsurf_levels)
    return obj


def ribbon_strip(name, collection, parent, pairs_gltf, mat, thickness=0.009, mirror=True):
    """
    Build a thin strap ribbon from paired left/right edge points [(pA, pB), ...] in glTF coords,
    applying optional Mirror and Solidify.
    """
    bm = bmesh.new()
    rows = []
    for p_a, p_b in pairs_gltf:
        va = bm.verts.new(g2b(*p_a))
        vb = bm.verts.new(g2b(*p_b))
        rows.append((va, vb))

    for i in range(len(rows) - 1):
        bm.faces.new((rows[i][0], rows[i][1], rows[i + 1][1], rows[i + 1][0]))

    obj = finalize_bmesh(bm, name, name, collection, parent, mat, smooth=True)
    if mirror:
        add_mirror(obj)
    add_solidify(obj, thickness, offset=0.0)
    return obj


def beveled_box(
    name,
    collection,
    parent,
    center_gltf,
    size_gltf,
    rot_euler_gltf,
    mat,
    bevel_width=0.008,
    bevel_segments=1,
    mirror=False,
):
    """Create a beveled box positioned in glTF coordinates."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size_gltf
    # Blender size: (sx, sz, sy)
    mat_scale = Matrix.Diagonal((sx, sz, sy, 1.0))
    # glTF euler XYZ -> Blender euler (rx, -rz, ry)
    rx, ry, rz = rot_euler_gltf
    mat_rot = Euler((rx, -rz, ry), "XYZ").to_matrix().to_4x4()
    mat_trans = Matrix.Translation(g2b(*center_gltf))
    bmesh.ops.transform(bm, matrix=mat_trans @ mat_rot @ mat_scale, verts=bm.verts)

    obj = finalize_bmesh(bm, name, name, collection, parent, mat, smooth=True)
    if mirror:
        add_mirror(obj)
    if bevel_width > 0:
        add_bevel(obj, bevel_width, bevel_segments)
    return obj


def build_goggle_pair(collection, parent, spec, mat_frame, mat_lens, mat_strap):
    """Build twin angled leather-and-metal flying goggles + reflective lenses + strap."""
    gx = spec["goggle_x"]
    gy = spec["goggle_y"]
    gz = spec["goggle_z"]
    pitch = spec["goggle_pitch"]
    yaw = spec["goggle_yaw"]
    rx = spec["goggle_rx"]
    ry = spec["goggle_ry"]

    bm_f = bmesh.new()
    sides = 6
    depth = 0.018
    front_ring = []
    back_ring = []
    rot = Euler((pitch, -yaw, 0.0), "XYZ").to_matrix()
    center_b = g2b(gx, gy, gz)
    for s in range(sides):
        ang = 2.0 * math.pi * s / sides
        lx = rx * math.cos(ang)
        lz_up = ry * math.sin(ang)
        vf = rot @ Vector((lx, depth * 0.5, lz_up)) + center_b
        vb = rot @ Vector((lx, -depth * 0.5, lz_up)) + center_b
        front_ring.append(bm_f.verts.new(vf))
        back_ring.append(bm_f.verts.new(vb))

    for s in range(sides):
        sn = (s + 1) % sides
        bm_f.faces.new((back_ring[s], back_ring[sn], front_ring[sn], front_ring[s]))
    bm_f.faces.new(tuple(front_ring))
    bm_f.faces.new(tuple(reversed(back_ring)))

    # Nose bridge connecting to X=0
    bridge_pts = [
        (0.0, gy + 0.005, gz - 0.005),
        (gx - rx * 0.85, gy + 0.005, gz + 0.004),
        (gx - rx * 0.85, gy - 0.005, gz + 0.004),
        (0.0, gy - 0.005, gz - 0.005),
    ]
    b_front = [bm_f.verts.new(g2b(x, y, z - 0.004)) for (x, y, z) in bridge_pts]
    b_back = [bm_f.verts.new(g2b(x, y, z + 0.004)) for (x, y, z) in bridge_pts]
    bm_f.faces.new(tuple(b_front))
    bm_f.faces.new(tuple(reversed(b_back)))
    for i in range(4):
        inext = (i + 1) % 4
        bm_f.faces.new((b_back[i], b_back[inext], b_front[inext], b_front[i]))

    frame_obj = finalize_bmesh(bm_f, "Pilot_Head_Goggles", "Pilot_Head_Goggles", collection, parent, mat_frame, smooth=True)
    add_mirror(frame_obj)

    # Reflective goggle lenses sitting cleanly in front of frame cups
    bm_l = bmesh.new()
    lens_front = []
    lens_back = []
    for s in range(sides):
        ang = 2.0 * math.pi * s / sides
        lx = rx * 0.78 * math.cos(ang)
        lz_up = ry * 0.76 * math.sin(ang)
        vf = rot @ Vector((lx, depth * 0.62, lz_up)) + center_b
        vb = rot @ Vector((lx, depth * 0.35, lz_up)) + center_b
        lens_front.append(bm_l.verts.new(vf))
        lens_back.append(bm_l.verts.new(vb))
    bm_l.faces.new(tuple(lens_front))
    bm_l.faces.new(tuple(reversed(lens_back)))
    for s in range(sides):
        sn = (s + 1) % sides
        bm_l.faces.new((lens_back[s], lens_back[sn], lens_front[sn], lens_front[s]))
    lens_obj = finalize_bmesh(bm_l, "Pilot_Head_GoggleLens", "Pilot_Head_GoggleLens", collection, parent, mat_lens, smooth=True)
    add_mirror(lens_obj)

    # Elastic strap hugging the evaluated outer surface of the helmet tightly
    hw = spec["helmet_w"]
    strap_y = gy - 0.015
    strap_pairs = [
        ((gx + rx * 0.80, gy + 0.007, gz + 0.008), (gx + rx * 0.80, gy - 0.008, gz + 0.008)),
        ((hw * 0.90, strap_y + 0.005, -0.018), (hw * 0.90, strap_y - 0.010, -0.018)),
        ((hw * 0.68, strap_y - 0.014, 0.056), (hw * 0.68, strap_y - 0.029, 0.056)),
        ((0.0, strap_y - 0.020, 0.081), (0.0, strap_y - 0.035, 0.081)),
    ]
    ribbon_strip("Pilot_Head_GoggleStrap", collection, parent, strap_pairs, mat_strap, thickness=0.005, mirror=True)


def build_pilot(variant_key):
    """Build one seated WWII Pacific pilot in a clean Blender scene."""
    if variant_key == "f6f":
        spec = {
            "root_name": "F6F_Pilot_Model",
            "ref_glb": os.path.join(REPO_ROOT, "addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb"),
            "out_glb": os.path.join(REPO_ROOT, "addons/pacific/aircraft/f6f-hellcat/assets/f6f-pilot.glb"),
            "h_point_gltf": (0.0, 0.692, -0.955),
            "recline_deg": 8.0,
            "shoulder_scale_x": 1.02,
            "torso_scale_z": 1.02,
            "seat_pack_center": (0.0, -0.104, -0.005),
            "seat_pack_size": (0.37, 0.088, 0.32),
            "neck_torso_gltf": (0.0, 0.468, 0.005),
            "helmet_w": 0.098,
            "goggle_x": 0.036,
            "goggle_y": 0.160,
            "goggle_z": -0.084,
            "goggle_pitch": 0.36,
            "goggle_yaw": 0.24,
            "goggle_rx": 0.026,
            "goggle_ry": 0.021,
            "stick_grip_gltf": (0.012, 0.850, -1.320),
            "throttle_grip_gltf": (-0.275, 0.865, -1.300),
            "elbow_r_gltf": (0.255, 0.855, -1.070),
            "elbow_l_gltf": (-0.270, 0.840, -1.070),
            "knee_x": 0.145,
            "knee_y": 0.665,
            "knee_z": -1.345,
            "ankle_x": 0.135,
            "ankle_y": 0.305,
            "ankle_z": -1.555,
            "palette": {
                "suit": ("usn-khaki-suit", "#7f724d", 0.86, 0.0),
                "gear": ("usn-mae-west-yellow", "#ffbf00", 0.52, 0.0),
                "harness": ("usn-parachute-harness", "#d4c8aa", 0.84, 0.0),
                "hardware": ("usn-harness-hardware", "#9ca4aa", 0.32, 0.85),
                "helmet": ("usn-leather-helmet", "#5c361d", 0.48, 0.04),
                "goggle_frame": ("usn-goggle-frame", "#26282b", 0.52, 0.35),
                "goggle_lens": ("usn-goggle-lens", "#8db4c4", 0.10, 0.78),
                "skin": ("pilot-skin", "#c89272", 0.62, 0.0),
                "glove": ("usn-leather-gloves", "#2b211a", 0.58, 0.04),
                "boot": ("usn-leather-boots", "#281c14", 0.50, 0.05),
                "seat_pack": ("usn-seat-pack", "#555d42", 0.88, 0.0),
                "mask": ("usn-oxygen-mask", "#313a30", 0.68, 0.04),
            },
        }
    elif variant_key == "a6m2":
        spec = {
            "root_name": "A6M2_Pilot_Model",
            "ref_glb": os.path.join(REPO_ROOT, "addons/pacific/aircraft/a6m2-zero/assets/a6m2-zero.glb"),
            "out_glb": os.path.join(REPO_ROOT, "addons/pacific/aircraft/a6m2-zero/assets/a6m2-pilot.glb"),
            "h_point_gltf": (0.0, 0.072, -1.490),
            "recline_deg": 13.0,
            "shoulder_scale_x": 0.93,
            "torso_scale_z": 0.95,
            "seat_pack_center": (0.0, -0.104, 0.008),
            "seat_pack_size": (0.34, 0.084, 0.31),
            "neck_torso_gltf": (0.0, 0.460, 0.005),
            "helmet_w": 0.094,
            "goggle_x": 0.035,
            "goggle_y": 0.156,
            "goggle_z": -0.082,
            "goggle_pitch": 0.36,
            "goggle_yaw": 0.24,
            "goggle_rx": 0.025,
            "goggle_ry": 0.020,
            # Exact measured top of Object_7 comp#33 control stick is (0.000, 0.279, -1.835)
            "stick_grip_gltf": (0.000, 0.280, -1.835),
            "throttle_grip_gltf": (-0.215, 0.285, -1.805),
            "elbow_r_gltf": (0.205, 0.285, -1.560),
            "elbow_l_gltf": (-0.225, 0.280, -1.555),
            "knee_x": 0.125,
            "knee_y": 0.105,
            "knee_z": -1.815,
            "ankle_x": 0.120,
            "ankle_y": -0.066,
            "ankle_z": -1.995,
            "palette": {
                "suit": ("ijn-brown-suit", "#4a301f", 0.82, 0.0),
                "scarf": ("ijn-white-scarf", "#f2eee2", 0.72, 0.0),
                "harness": ("ijn-parachute-harness", "#baa37a", 0.84, 0.0),
                "hardware": ("ijn-harness-hardware", "#a89870", 0.34, 0.82),
                "helmet": ("ijn-leather-helmet", "#4b2b17", 0.48, 0.05),
                "fur": ("ijn-helmet-fur", "#e8dac0", 0.94, 0.0),
                "goggle_frame": ("ijn-goggle-frame", "#2a231e", 0.48, 0.42),
                "goggle_lens": ("ijn-goggle-lens", "#9ab2ba", 0.10, 0.78),
                "skin": ("pilot-skin", "#cfa07e", 0.62, 0.0),
                "glove": ("ijn-leather-gloves", "#241913", 0.56, 0.04),
                "boot": ("ijn-leather-boots", "#211610", 0.50, 0.05),
                "seat_pack": ("ijn-seat-pack", "#4c4b39", 0.88, 0.0),
            },
        }
    else:
        raise ValueError(f"Unknown variant: {variant_key}")

    bpy.ops.wm.read_factory_settings(use_empty=True)

    # 1. Import read-only reference aircraft GLB into Reference_Aircraft collection
    ref_col = create_collection("Reference_Aircraft")
    before_objs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=spec["ref_glb"])
    ref_objs = [o for o in bpy.data.objects if o not in before_objs]
    for obj in ref_objs:
        for c in list(obj.users_collection):
            c.objects.unlink(obj)
        ref_col.objects.link(obj)

    # 2. Build Pilot_Export hierarchy
    pilot_col = create_collection("Pilot_Export")
    h_pt = Vector(spec["h_point_gltf"])
    recline_rad = math.radians(spec["recline_deg"])

    root = make_empty(spec["root_name"], pilot_col, location=g2b(*h_pt))
    seat_grp = make_empty("Pilot_Seat", pilot_col, parent=root)
    body_grp = make_empty("Pilot_Body", pilot_col, parent=root)
    torso_grp = make_empty(
        "Pilot_Torso",
        pilot_col,
        parent=body_grp,
        rotation_euler=(recline_rad, 0.0, 0.0),
    )

    neck_b = Euler((recline_rad, 0.0, 0.0), "XYZ").to_matrix() @ g2b(*spec["neck_torso_gltf"])
    head_grp = make_empty("Pilot_Head", pilot_col, parent=root, location=neck_b, rotation_euler=(0.0, 0.0, 0.0))

    # Create materials
    mats = {k: make_material(*v) for k, v in spec["palette"].items()}

    # 3. Seat-pack parachute cushion (under Pilot_Seat)
    beveled_box(
        "Pilot_Seat_ParachutePack",
        pilot_col,
        seat_grp,
        spec["seat_pack_center"],
        spec["seat_pack_size"],
        (0.0, 0.0, 0.0),
        mats["seat_pack"],
        bevel_width=0.015,
        bevel_segments=1,
    )

    # 4. Shared seated torso half-cage (under Pilot_Torso, Mirror + Subsurf)
    sx = spec["shoulder_scale_x"]
    sz = spec["torso_scale_z"]
    torso_rings = [
        # Pelvis base sitting on parachute pack
        [(0.0, -0.025, -0.100 * sz), (0.145 * sx, -0.025, -0.065 * sz), (0.145 * sx, -0.025, 0.075 * sz), (0.0, -0.025, 0.105 * sz)],
        # Lower waist
        [(0.0, 0.120, -0.102 * sz), (0.148 * sx, 0.120, -0.065 * sz), (0.148 * sx, 0.120, 0.070 * sz), (0.0, 0.120, 0.098 * sz)],
        # Mid chest
        [(0.0, 0.285, -0.118 * sz), (0.174 * sx, 0.285, -0.070 * sz), (0.170 * sx, 0.285, 0.072 * sz), (0.0, 0.285, 0.102 * sz)],
        # Upper chest / shoulder yoke
        [(0.0, 0.430, -0.108 * sz), (0.200 * sx, 0.415, -0.045 * sz), (0.194 * sx, 0.415, 0.055 * sz), (0.0, 0.430, 0.092 * sz)],
        # Collar rim base (kept low so first-person view stays clear)
        [(0.0, 0.485, -0.068 * sz), (0.074 * sx, 0.485, -0.025 * sz), (0.072 * sx, 0.485, 0.045 * sz), (0.0, 0.490, 0.072 * sz)],
    ]
    loft_half_cage("Pilot_Body_Torso", pilot_col, torso_grp, torso_rings, mats["suit"], subsurf_levels=1, mirror=True)

    # 5. Parachute harness straps, lap belt & chest buckle (under Pilot_Torso)
    harness_pairs = [
        # Over-shoulder strap from upper back -> collarbone -> chest -> buckle
        ((0.092 * sx, 0.405, 0.092 * sz), (0.120 * sx, 0.405, 0.084 * sz)),
        ((0.092 * sx, 0.452, 0.042 * sz), (0.120 * sx, 0.448, 0.038 * sz)),
        ((0.090 * sx, 0.458, -0.045 * sz), (0.118 * sx, 0.452, -0.045 * sz)),
        ((0.082 * sx, 0.375, -0.116 * sz), (0.108 * sx, 0.375, -0.110 * sz)),
        ((0.052 * sx, 0.265, -0.126 * sz), (0.078 * sx, 0.265, -0.122 * sz)),
        ((0.018 * sx, 0.145, -0.116 * sz), (0.042 * sx, 0.145, -0.113 * sz)),
    ]
    ribbon_strip("Pilot_Body_Harness", pilot_col, torso_grp, harness_pairs, mats["harness"], thickness=0.010, mirror=True)

    # Snug lap belt wrapping from central buckle around pelvis hips (no floating thigh straps)
    lap_belt_pairs = [
        ((0.022, 0.160, -0.114 * sz), (0.022, 0.128, -0.114 * sz)),
        ((0.112 * sx, 0.154, -0.086 * sz), (0.112 * sx, 0.122, -0.086 * sz)),
        ((0.156 * sx, 0.148, -0.015 * sz), (0.156 * sx, 0.116, -0.015 * sz)),
    ]
    ribbon_strip("Pilot_Body_LapBelt", pilot_col, torso_grp, lap_belt_pairs, mats["harness"], thickness=0.010, mirror=True)

    beveled_box(
        "Pilot_Body_HarnessBuckle",
        pilot_col,
        torso_grp,
        (0.0, 0.145, -0.116 * sz),
        (0.054, 0.054, 0.018),
        (0.0, 0.0, 0.0),
        mats["hardware"],
        bevel_width=0.0,
        bevel_segments=1,
    )

    # 6. Variant-specific torso/neck gear
    if variant_key == "f6f":
        # Bright yellow USN B-4 Mae West life vest (puffed collar + bold twin inflatable chest lobes)
        mae_west_stations = [
            ((0.036, 0.478, 0.072), 0.032, 0.032),
            ((0.094, 0.460, 0.000), 0.048, 0.044),
            ((0.104, 0.365, -0.118), 0.066, 0.050),
            ((0.076, 0.180, -0.126), 0.058, 0.042),
        ]
        loft_tube_cage("Pilot_Body_MaeWest", pilot_col, torso_grp, mae_west_stations, mats["gear"], sides=3, subsurf_levels=1, mirror=True)
    else:
        # Crisp white silk scarf wrapped inside Pilot_Head (front ring drapes neatly over jacket collar)
        scarf_rings = [
            [(0.0, -0.055, -0.132), (0.056, -0.045, -0.095), (0.068, -0.032, 0.040), (0.0, -0.022, 0.066)],
            [(0.0, -0.012, -0.105), (0.078, -0.005, -0.048), (0.078, 0.002, 0.044), (0.0, 0.006, 0.070)],
            [(0.0, 0.024, -0.084), (0.068, 0.026, -0.036), (0.066, 0.028, 0.038), (0.0, 0.032, 0.064)],
        ]
        loft_half_cage("Pilot_Head_Scarf", pilot_col, head_grp, scarf_rings, mats["scarf"], subsurf_levels=1, mirror=True)

    # 7. Arms & posed hands (under Pilot_Body, in H-point local coords)
    for side, suffix in [(-1.0, "L"), (1.0, "R")]:
        arm_grp = make_empty(f"Pilot_Arm_{suffix}", pilot_col, parent=body_grp)
        sh_in = b2g(Euler((recline_rad, 0.0, 0.0), "XYZ").to_matrix() @ g2b(side * 0.145 * sx, 0.398, 0.0))
        sh_cap = b2g(Euler((recline_rad, 0.0, 0.0), "XYZ").to_matrix() @ g2b(side * 0.195 * sx, 0.402, 0.0))
        elbow = tuple(Vector(spec[f"elbow_{suffix.lower()}_gltf"]) - h_pt)
        grip = tuple(Vector(spec["stick_grip_gltf" if side > 0 else "throttle_grip_gltf"]) - h_pt)
        grip_dir = (Vector(grip) - Vector(elbow)).normalized()
        wrist = tuple(Vector(grip) - grip_dir * 0.048)

        # Anchor sleeve root inside torso shoulder so armpit has zero gap from any angle
        sleeve_end = tuple(Vector(wrist) + grip_dir * 0.015)
        sleeve_stations = [
            (sh_in, 0.086, 0.082),
            (sh_cap, 0.082, 0.078),
            (elbow, 0.068, 0.066),
            (sleeve_end, 0.050, 0.048),
        ]
        loft_tube_cage(f"Pilot_Arm_{suffix}_Sleeve", pilot_col, arm_grp, sleeve_stations, mats["suit"], sides=3, subsurf_levels=1)

        # Posed dark leather glove overlapping wrist cuff and centering cleanly on grip
        glove_in = tuple(Vector(wrist) - grip_dir * 0.045)
        glove_cuff = tuple(Vector(wrist))
        glove_palm = tuple(Vector(grip))
        glove_tip = tuple(Vector(grip) + grip_dir * 0.050)
        glove_stations = [
            (glove_in, 0.042, 0.040),
            (glove_cuff, 0.054, 0.052),
            (glove_palm, 0.056, 0.050),
            (glove_tip, 0.036, 0.030),
        ]
        loft_tube_cage(f"Pilot_Arm_{suffix}_Glove", pilot_col, arm_grp, glove_stations, mats["glove"], sides=3, subsurf_levels=1)

    # 8. Legs & boots (under Pilot_Body, in H-point local coords)
    for side, suffix in [(-1.0, "L"), (1.0, "R")]:
        leg_grp = make_empty(f"Pilot_Leg_{suffix}", pilot_col, parent=body_grp)
        hip = (side * 0.088 * sx, 0.015, 0.025)
        knee = tuple(Vector((side * spec["knee_x"], spec["knee_y"], spec["knee_z"])) - h_pt)
        ankle = tuple(Vector((side * spec["ankle_x"], spec["ankle_y"], spec["ankle_z"])) - h_pt)
        mid_thigh = tuple(Vector(hip).lerp(Vector(knee), 0.55))
        ankle_tuck = (ankle[0], ankle[1] - 0.032, ankle[2] - 0.010)

        leg_stations = [
            (hip, 0.116, 0.110),
            (mid_thigh, 0.102, 0.098),
            (knee, 0.086, 0.084),
            (ankle_tuck, 0.062, 0.062),
        ]
        loft_tube_cage(f"Pilot_Leg_{suffix}_Trouser", pilot_col, leg_grp, leg_stations, mats["suit"], sides=3, subsurf_levels=1)

        # Combat leather boot (oriented forward-down toward rudder pedal)
        boot_center = (ankle[0], ankle[1] - 0.022, ankle[2] - 0.058)
        beveled_box(
            f"Pilot_Leg_{suffix}_Boot",
            pilot_col,
            leg_grp,
            boot_center,
            (0.096, 0.076, 0.192),
            (-0.22, 0.0, 0.0),
            mats["boot"],
            bevel_width=0.012,
            bevel_segments=1,
        )

    # 9. Pilot_Head assembly (origin at neck pivot, rotation strictly identity)
    # 9a. Neck, jaw, cheekbones, nose bridge, brow
    face_rings = [
        # Neck base
        [(0.0, -0.025, -0.055), (0.058, -0.025, -0.022), (0.058, -0.025, 0.036), (0.0, -0.025, 0.052)],
        # Jaw / chin
        [(0.0, 0.036, -0.094), (0.068, 0.044, -0.044), (0.068, 0.048, 0.036), (0.0, 0.048, 0.064)],
        # Cheekbone / nose bridge
        [(0.0, 0.104, -0.114), (0.076, 0.104, -0.048), (0.078, 0.106, 0.040), (0.0, 0.108, 0.082)],
        # Brow / cranium
        [(0.0, 0.172, -0.076), (0.072, 0.172, -0.026), (0.072, 0.172, 0.038), (0.0, 0.172, 0.074)],
    ]
    loft_half_cage("Pilot_Head_Face", pilot_col, head_grp, face_rings, mats["skin"], subsurf_levels=1, mirror=True)

    # 9b. Brown leather flying helmet (crown, nape, brow ridge, padded ear cups)
    hw = spec["helmet_w"]
    helmet_rings_clean = [
        # Nape & ear flap (front edge sweeps up over brow-ear curve)
        [(0.0, 0.032, 0.088), (hw * 0.90, 0.038, 0.036), (hw * 0.94, 0.048, -0.025), (0.0, 0.146, -0.094)],
        # Mid ear-cup dome
        [(0.0, 0.104, 0.102), (hw * 1.15, 0.102, 0.035), (hw * 1.12, 0.106, -0.032), (0.0, 0.158, -0.096)],
        # Brow / forehead band
        [(0.0, 0.170, 0.096), (hw * 0.98, 0.170, 0.030), (hw * 0.92, 0.170, -0.048), (0.0, 0.168, -0.096)],
        # Crown dome
        [(0.0, 0.236, 0.055), (hw * 0.70, 0.236, 0.015), (hw * 0.66, 0.236, -0.030), (0.0, 0.236, -0.060)],
    ]
    loft_half_cage("Pilot_Head_Helmet", pilot_col, head_grp, helmet_rings_clean, mats["helmet"], subsurf_levels=1, mirror=True)

    # Ear-cup leather pads (compact low-poly caps, smooth shaded)
    beveled_box(
        "Pilot_Head_EarCups",
        pilot_col,
        head_grp,
        (hw * 0.94, 0.098, 0.002),
        (0.026, 0.066, 0.056),
        (0.0, 0.0, 0.0),
        mats["helmet"],
        bevel_width=0.0,
        bevel_segments=1,
        mirror=True,
    )

    # Chin strap from ear cups under chin
    chin_pairs = [
        ((hw * 0.88, 0.078, -0.022), (hw * 0.88, 0.078, -0.005)),
        ((0.066, 0.040, -0.060), (0.068, 0.040, -0.042)),
        ((0.0, 0.020, -0.088), (0.0, 0.020, -0.070)),
    ]
    ribbon_strip("Pilot_Head_ChinStrap", pilot_col, head_grp, chin_pairs, mats["helmet"], thickness=0.006, mirror=True)

    # 9c. Goggles on helmet forehead + strap
    build_goggle_pair(
        pilot_col,
        head_grp,
        spec,
        mats["goggle_frame"],
        mats["goggle_lens"],
        mats["goggle_frame"],
    )

    # 9d. Variant-specific headgear
    if variant_key == "f6f":
        # USN A-14 style oxygen mask (wide sculpted face cup + flexible hose curving onto chest)
        mask_stations = [
            ((0.0, 0.062, -0.076), 0.078, 0.068),
            ((0.0, 0.056, -0.120), 0.052, 0.048),
            ((0.0, 0.024, -0.132), 0.026, 0.026),
            ((-0.028, -0.035, -0.142), 0.021, 0.021),
            ((-0.060, -0.128, -0.134), 0.021, 0.021),
        ]
        loft_tube_cage("Pilot_Head_OxygenMask", pilot_col, head_grp, mask_stations, mats["mask"], sides=3, subsurf_levels=1)
    else:
        # IJN creamy sheepskin fur trim hugging the helmet brow & ear opening
        fur_stations = [
            ((0.022, 0.162, -0.090), 0.022, 0.018),
            ((0.060, 0.150, -0.070), 0.022, 0.019),
            ((0.082, 0.112, -0.046), 0.022, 0.019),
            ((0.080, 0.060, -0.022), 0.022, 0.019),
        ]
        loft_tube_cage("Pilot_Head_FurTrim", pilot_col, head_grp, fur_stations, mats["fur"], sides=3, subsurf_levels=1, mirror=True)

    # 10. Evaluate modifiers, compute clearance & triangle audit against reference aircraft
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()

    pilot_meshes = []
    def collect_meshes(obj):
        if obj.type == "MESH":
            pilot_meshes.append(obj)
        for c in obj.children:
            collect_meshes(c)

    collect_meshes(root)

    total_tris = 0
    pilot_min = Vector((999.0, 999.0, 999.0))
    pilot_max = Vector((-999.0, -999.0, -999.0))
    part_bounds = {}

    for obj in pilot_meshes:
        eval_obj = obj.evaluated_get(depsgraph)
        eval_mesh = eval_obj.to_mesh()
        eval_mesh.calc_loop_triangles()
        tris = len(eval_mesh.loop_triangles)
        total_tris += tris

        pmin = Vector((999.0, 999.0, 999.0))
        pmax = Vector((-999.0, -999.0, -999.0))
        for v in eval_mesh.vertices:
            wg = Vector(b2g(eval_obj.matrix_world @ v.co))
            for a in range(3):
                pmin[a] = min(pmin[a], wg[a])
                pmax[a] = max(pmax[a], wg[a])
                pilot_min[a] = min(pilot_min[a], wg[a])
                pilot_max[a] = max(pilot_max[a], wg[a])
        part_bounds[obj.name] = (pmin, pmax, tris)
        eval_obj.to_mesh_clear()

    # Check cockpit clearance against reference glass/airframe meshes (cast at x=0 and x=0.04 to clear A6M2 center mullion)
    glass_name = "Object_26" if variant_key == "f6f" else "Object_5"
    glass_obj = next((o for o in ref_objs if o.name == glass_name and o.type == "MESH"), None)
    canopy_crown_y = None
    if glass_obj is not None:
        head_z_mid = (part_bounds["Pilot_Head_Helmet"][0].z + part_bounds["Pilot_Head_Helmet"][1].z) * 0.5
        inv = glass_obj.matrix_world.inverted()
        for ray_x in (0.0, 0.04):
            orig = g2b(ray_x, h_pt.y + 0.3, head_z_mid)
            ok, loc, _, _ = glass_obj.ray_cast(inv @ orig, (inv.to_3x3() @ Vector((0.0, 0.0, 1.0))).normalized())
            if ok:
                y_hit = (glass_obj.matrix_world @ loc).z
                canopy_crown_y = y_hit if canopy_crown_y is None else min(canopy_crown_y, y_hit)

    print(f"=== {variant_key.upper()} PILOT BUILD AUDIT ===")
    print(f"  Triangles: {total_tris} (target {TRI_MIN}..{TRI_MAX})")
    print(f"  World bbox (glTF): x[{pilot_min.x:.3f}, {pilot_max.x:.3f}] y[{pilot_min.y:.3f}, {pilot_max.y:.3f}] z[{pilot_min.z:.3f}, {pilot_max.z:.3f}]")
    if canopy_crown_y is not None:
        headroom = canopy_crown_y - pilot_max.y
        print(f"  Canopy crown at helmet Z: {canopy_crown_y:.3f} m -> headroom = {headroom * 100:.1f} cm")
        if headroom < 0.04:
            raise RuntimeError(f"{variant_key} helmet headroom too small: {headroom:.3f} m")

    for pname, (bmin, bmax, tris) in part_bounds.items():
        print(f"    {pname:28s}: tris={tris:3d}  x[{bmin.x:+.3f},{bmax.x:+.3f}] y[{bmin.y:+.3f},{bmax.y:+.3f}] z[{bmin.z:+.3f},{bmax.z:+.3f}]")

    if not (TRI_MIN <= total_tris <= TRI_MAX):
        raise RuntimeError(f"{variant_key} triangle count {total_tris} outside [{TRI_MIN}, {TRI_MAX}]")

    # 11. Strip read-only Reference_Aircraft before export so zero aircraft geometry leaks
    for obj in list(ref_objs):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.collections.remove(ref_col)
    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)

    bpy.ops.object.select_all(action="DESELECT")
    def select_tree(obj):
        obj.select_set(True)
        for c in obj.children:
            select_tree(c)
    select_tree(root)

    os.makedirs(os.path.dirname(spec["out_glb"]), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=spec["out_glb"],
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
        use_selection=True,
    )
    size_kb = os.path.getsize(spec["out_glb"]) / 1024.0
    print(f"  Exported: {spec['out_glb']} ({size_kb:.1f} KB)")

    # 12. Re-import check in a fresh Blender scene
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=spec["out_glb"])
    re_objs = {o.name: o for o in bpy.data.objects}
    for req in (
        spec["root_name"],
        "Pilot_Seat",
        "Pilot_Body",
        "Pilot_Torso",
        "Pilot_Head",
        "Pilot_Arm_L",
        "Pilot_Arm_R",
        "Pilot_Leg_L",
        "Pilot_Leg_R",
    ):
        if req not in re_objs:
            raise RuntimeError(f"Re-import missing required node {req} in {spec['out_glb']}")

    head_re = re_objs["Pilot_Head"]
    q = head_re.rotation_quaternion
    if abs(q.w - 1.0) > 1e-4 or abs(q.x) > 1e-4 or abs(q.y) > 1e-4 or abs(q.z) > 1e-4:
        raise RuntimeError(f"Re-imported Pilot_Head rotation is not identity: {tuple(q)}")

    re_tris = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"  Re-import verified: {len(bpy.data.objects)} nodes, {re_tris} tris, {len(bpy.data.materials)} materials")


def parse_args():
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1:]
    else:
        args = []
    if not args:
        return ["f6f", "a6m2"]
    return args


def main():
    for variant in parse_args():
        build_pilot(variant)


if __name__ == "__main__":
    main()
