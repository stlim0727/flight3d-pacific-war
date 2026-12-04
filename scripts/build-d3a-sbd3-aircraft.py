"""Build the Aichi D3A1 and Douglas SBD-3 exterior GLBs from reproducible geometry.

Run from the repository root:

    blender --background --factory-startup --disable-autoexec \
      --python-exit-code 1 --python scripts/build-d3a-sbd3-aircraft.py

Aircraft use the pack convention: +Y up, -Z forward, +X starboard, metres.
"""

import math
import os

import bpy
from mathutils import Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTPUTS = {
    "D3A": os.path.join(ROOT, "assets/d3a-single.glb"),
    "SBD3": os.path.join(ROOT, "assets/sbd3-entity.glb"),
}

MATERIALS = {}


def material(name, color, roughness=0.7, metalness=0.0):
    if name in MATERIALS:
        return MATERIALS[name]
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metalness
    MATERIALS[name] = mat
    return mat


def palette(variant):
    if variant == "D3A":
        return {
            "upper": material("ijn-ash-green", (0.30, 0.33, 0.23), 0.74),
            "lower": material("ijn-light-grey", (0.64, 0.67, 0.65), 0.72),
            "metal": material("ijn-metal-fittings", (0.22, 0.23, 0.22), 0.48, 0.5),
            "tire": material("ijn-tire", (0.035, 0.036, 0.038), 0.95),
            "hub": material("ijn-prop-hub", (0.26, 0.27, 0.25), 0.52, 0.45),
            "glass": material("ijn-canopy-glass", (0.28, 0.38, 0.44), 0.18, 0.12),
            "stripe": material("ijn-wing-band", (0.76, 0.13, 0.09), 0.65),
        }
    return {
        "upper": material("usn-blue-grey", (0.31, 0.38, 0.43), 0.72),
        "lower": material("usn-light-grey", (0.73, 0.75, 0.74), 0.70),
        "metal": material("usn-metal-fittings", (0.21, 0.22, 0.23), 0.48, 0.5),
        "tire": material("usn-tire", (0.035, 0.036, 0.038), 0.95),
        "hub": material("usn-prop-hub", (0.24, 0.25, 0.26), 0.52, 0.45),
        "glass": material("usn-canopy-glass", (0.28, 0.40, 0.46), 0.18, 0.12),
        "stripe": material("usn-insignia-white", (0.88, 0.89, 0.87), 0.65),
    }


def mesh(name, vertices, faces, mat, parent=None):
    data = bpy.data.meshes.new(name + "_mesh")
    data.from_pydata(vertices, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def box(name, center, size, mat, parent=None):
    cx, cy, cz = center
    sx, sy, sz = [value / 2 for value in size]
    vertices = [
        (cx - sx, cy - sy, cz - sz), (cx + sx, cy - sy, cz - sz),
        (cx + sx, cy + sy, cz - sz), (cx - sx, cy + sy, cz - sz),
        (cx - sx, cy - sy, cz + sz), (cx + sx, cy - sy, cz + sz),
        (cx + sx, cy + sy, cz + sz), (cx - sx, cy + sy, cz + sz),
    ]
    faces = [
        (0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
        (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7),
    ]
    return mesh(name, vertices, faces, mat, parent)


def prism(name, sections, mat, parent=None, close=True):
    ring = len(sections[0])
    vertices = [point for section in sections for point in section]
    faces = []
    for level in range(len(sections) - 1):
        for index in range(ring):
            next_index = (index + 1) % ring
            faces.append((
                level * ring + index,
                level * ring + next_index,
                (level + 1) * ring + next_index,
                (level + 1) * ring + index,
            ))
    if close:
        faces.append(tuple(reversed(range(ring))))
        faces.append(tuple(range((len(sections) - 1) * ring, len(sections) * ring)))
    return mesh(name, vertices, faces, mat, parent)


def ellipse(cx, cy, cz, radius_x, radius_y, segments=16):
    return [
        (cx + radius_x * math.cos(2 * math.pi * index / segments),
         cy + radius_y * math.sin(2 * math.pi * index / segments),
         cz)
        for index in range(segments)
    ]


def airfoil(name, root, tip, root_chord, tip_chord, thickness, mat, parent=None, dihedral=0):
    segments = 10
    upper = []
    lower = []
    for span_index, fraction in enumerate([0, 1]):
        leading = root if fraction == 0 else tip
        chord = root_chord if fraction == 0 else tip_chord
        for step in range(segments + 1):
            along = step / segments
            x = leading[0]
            y = leading[1] + fraction * dihedral
            z = leading[2] - chord / 2 + chord * along
            camber = thickness * chord * math.sin(math.pi * along)
            upper.append((x, y + camber * 0.6, z))
            lower.append((x, y - camber * 0.4, z))
    ring = len(upper)
    vertices = upper + lower
    faces = []
    for index in range(ring - 1):
        faces.extend([
            (index, index + 1, ring + index + 1, ring + index),
            (ring + index + 1, index + 1, index, ring + index),
        ])
    faces.extend([
        (0, ring, ring + 1, 1),
        (ring - 1, ring - 2, 2 * ring - 2, 2 * ring - 1),
    ])
    return mesh(name, vertices, faces, mat, parent)


def cylinder(name, center, radius, length, mat, parent=None, axis="x", segments=14):
    cx, cy, cz = center
    half = length / 2
    if axis == "x":
        a = [(cx - half, cy + radius * math.sin(t), cz + radius * math.cos(t)) for t in [2 * math.pi * i / segments for i in range(segments)]]
        b = [(cx + half, cy + radius * math.sin(t), cz + radius * math.cos(t)) for t in [2 * math.pi * i / segments for i in range(segments)]]
    elif axis == "y":
        a = [(cx + radius * math.sin(t), cy - half, cz + radius * math.cos(t)) for t in [2 * math.pi * i / segments for i in range(segments)]]
        b = [(cx + radius * math.sin(t), cy + half, cz + radius * math.cos(t)) for t in [2 * math.pi * i / segments for i in range(segments)]]
    else:
        a = [(cx + radius * math.sin(t), cy + radius * math.cos(t), cz - half) for t in [2 * math.pi * i / segments for i in range(segments)]]
        b = [(cx + radius * math.sin(t), cy + radius * math.cos(t), cz + half) for t in [2 * math.pi * i / segments for i in range(segments)]]
    return prism(name, [a, b], mat, parent)


def hinge(name, point, axis, parent, palette_colors):
    frame = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(frame)
    frame.parent = parent
    frame.location = point
    direction = Vector(axis).normalized()
    frame.rotation_mode = "QUATERNION"
    frame.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(direction)
    return frame


def build_wing(variant, side, pal):
    sign = -1 if side == "L" else 1
    if variant == "D3A":
        root_x, tip_x = sign * 1.05, sign * 5.71
        root_z, tip_z = -0.15, -0.38
        root_chord, tip_chord = 2.15, 1.15
        dihedral = 0.42
        aileron_x = sign * 4.77
        aileron_z = -0.57
        flap_x = sign * 3.55
        flap_z = -0.42
        aileron_size = 1.43
        flap_size = 1.50
    else:
        root_x, tip_x = sign * 1.14, sign * 6.25
        root_z, tip_z = -0.05, -0.45
        root_chord, tip_chord = 2.38, 1.18
        dihedral = 0.60
        aileron_x = sign * 5.28
        aileron_z = -0.72
        flap_x = sign * 3.86
        flap_z = -0.48
        aileron_size = 1.62
        flap_size = 1.68
    wing = mesh(
        f"{variant}_Wing_{side}",
        [], [], pal["upper"],
    )
    airfoil(f"{variant}_Wing_{side}_skin", (root_x, 0.10, root_z), (tip_x, 0.10 + dihedral, tip_z),
            root_chord, tip_chord, 0.13, pal["upper"], wing)
    airfoil(f"{variant}_Wing_{side}_under", (root_x, -0.09, root_z), (tip_x, -0.09 + dihedral, tip_z),
            root_chord * 0.98, tip_chord * 0.98, 0.10, pal["lower"], wing)
    box(f"{variant}_Wing_{side}_tip", (tip_x, 0.10 + dihedral, tip_z), (0.10, 0.20, tip_chord), pal["upper"], wing)

    aileron = hinge(f"{variant}_aileron{side}", (aileron_x, 0.09 + dihedral * abs(aileron_x / tip_x), aileron_z - aileron_size / 2), (sign, 0, 0), wing, pal)
    box(f"{variant}_aileron{side}_panel", (0, 0, aileron_size / 2), (aileron_size, 0.06, aileron_size), pal["upper"], aileron)
    flap = hinge(f"{variant}_flaps{side}", (flap_x, -0.02 + dihedral * abs(flap_x / tip_x), flap_z - flap_size / 2), (sign, 0, 0), wing, pal)
    box(f"{variant}_flaps{side}_panel", (0, 0, flap_size / 2), (flap_size, 0.05, flap_size), pal["lower"], flap)

    if variant == "SBD3":
        stripe_x = sign * 2.43
        box(f"{variant}_Wing_{side}_stripe", (stripe_x, 0.24, -0.60), (0.55, 0.02, 1.05), pal["stripe"], wing)
    return wing


def build_gear(variant, side, pal):
    sign = -1 if side == "L" else 1
    if variant == "D3A":
        wheel_x, wheel_y, wheel_z = sign * 3.50, -1.77, -1.25
        strut_top = (sign * 1.45, -0.30, -1.05)
        radius = 0.36
        axis = "x"
    else:
        wheel_x, wheel_y, wheel_z = sign * 3.60, -1.86, -1.40
        strut_top = (sign * 1.50, -0.35, -1.19)
        radius = 0.40
        axis = "x"
    gear = bpy.data.objects.new(f"{variant}_gear{side}", None)
    bpy.context.collection.objects.link(gear)
    gear.matrix_world = matrix_180_x @ Matrix.Translation(Vector(strut_top))
    for child in [gear, *gear.children_recursive]:
        child.matrix_world = matrix_180_x @ child.matrix_world
    cylinder(f"{variant}_gear{side}_strut", (wheel_x / 2 + strut_top[0] / 2, (wheel_y + strut_top[1]) / 2, (wheel_z + strut_top[2]) / 2),
             0.07, math.dist(strut_top, (wheel_x, wheel_y, wheel_z)), pal["metal"], gear, axis="y")
    wheel = cylinder(f"{variant}_wheel{side}", (wheel_x, wheel_y, wheel_z), radius, 0.20, pal["tire"], gear, axis=axis)
    cylinder(f"{variant}_wheel{side}_hub", (wheel_x + sign * 0.11, wheel_y, wheel_z), radius * 0.48, 0.03, pal["hub"], gear, axis=axis)
    return gear, wheel


def build_tail(variant, pal):
    length = 10.30 if variant == "D3A" else 10.09
    tail_z = length / 2 - 0.92
    vert = mesh(f"{variant}_VerticalTail", [], [], pal["upper"])
    prism(f"{variant}_VerticalTail_skin", [
        ellipse(0, 0.55, tail_z - 1.05, 0.10, 0.06, 8),
        ellipse(0, 1.72, tail_z + 0.40, 0.12, 0.06, 8),
        ellipse(0, 2.15, tail_z + 1.10, 0.07, 0.05, 8),
    ], pal["upper"], vert)
    rudder = hinge(f"{variant}_rudder", (0, 0.62, tail_z + 0.36), (0, 1, 0), vert, pal)
    box(f"{variant}_rudder_panel", (0, 1.31, 0.36), (0.11, 1.37, 0.74), pal["upper"], rudder)

    stab = mesh(f"{variant}_HorizontalTail", [], [], pal["upper"])
    airfoil(f"{variant}_HorizontalTail_skin", (-0.1, 0.58, tail_z), (-3.05, 0.78, tail_z + 0.30),
            1.65, 0.85, 0.12, pal["upper"], stab)
    airfoil(f"{variant}_HorizontalTail_skin_R", (0.1, 0.58, tail_z), (3.05, 0.78, tail_z + 0.30),
            1.65, 0.85, 0.12, pal["upper"], stab)
    elevator = {}
    for side, sign in (("L", -1), ("R", 1)):
        node = hinge(f"{variant}_elevator{side}", (sign * 1.70, 0.69, tail_z + 0.80), (1, 0, 0), stab, pal)
        box(f"{variant}_elevator{side}_panel", (0, 0, 0.36), (1.30, 0.06, 0.72), pal["upper"], node)
        elevator[side] = node
    return vert, stab, rudder, elevator


def build_propeller(variant, pal):
    hub_z = -5.15 if variant == "D3A" else -5.05
    pivot = bpy.data.objects.new(f"{variant}_Propeller", None)
    bpy.context.collection.objects.link(pivot)
    pivot.location = (0, 0.02, hub_z)
    cylinder(f"{variant}_Propeller_hub", (0, 0, 0), 0.22, 0.46, pal["hub"], pivot, axis="z")
    blades = 3 if variant == "D3A" else 3
    for index in range(blades):
        angle = 2 * math.pi * index / blades
        blade = bpy.data.objects.new(f"{variant}_Propeller_blade_{index}", None)
        bpy.context.collection.objects.link(blade)
        blade.parent = pivot
        blade.rotation_mode = "QUATERNION"
        blade.rotation_quaternion = (math.cos(angle / 2), 0, 0, math.sin(angle / 2))
        prism(f"{variant}_Propeller_blade_{index}_mesh", [
            [(0.16, -0.08, -0.06), (0.20, 0.08, -0.04), (0.20, 0.08, 0.04), (0.16, -0.08, 0.06)],
            [(1.25, -0.16, -0.10), (1.30, 0.12, -0.05), (1.30, 0.12, 0.05), (1.25, -0.16, 0.10)],
            [(1.88, -0.05, -0.03), (1.90, 0.06, -0.02), (1.90, 0.06, 0.02), (1.88, -0.05, 0.03)],
        ], pal["hub"], blade)
    return pivot


def build_variant(variant):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    pal = palette(variant)
    length = 10.30 if variant == "D3A" else 10.09
    span = 11.44 if variant == "D3A" else 12.50

    fuselage = prism(f"{variant}_Fuselage", [
        ellipse(0, 0.28, -4.95, 0.36, 0.31, 18),
        ellipse(0, 0.18, -4.05, 0.72, 0.55, 18),
        ellipse(0, 0.06, -2.20, 0.90, 0.70, 18),
        ellipse(0, 0.22, 0.30, 0.86, 0.65, 18),
        ellipse(0, 0.40, 2.40, 0.66, 0.50, 18),
        ellipse(0, 0.62, 4.30, 0.30, 0.26, 18),
    ], pal["upper"])
    lower = prism(f"{variant}_Fuselage_belly", [
        ellipse(0, -0.28, -4.80, 0.25, 0.16, 14),
        ellipse(0, -0.44, -3.40, 0.63, 0.30, 14),
        ellipse(0, -0.52, -1.80, 0.72, 0.34, 14),
        ellipse(0, -0.44, 0.60, 0.68, 0.32, 14),
        ellipse(0, -0.20, 3.20, 0.33, 0.18, 14),
    ], pal["lower"])

    canopy_z0, canopy_z1 = (-2.03, -0.15) if variant == "D3A" else (-2.25, -0.42)
    prism(f"{variant}_Canopy", [
        ellipse(0, 0.76, canopy_z0, 0.46, 0.30, 14),
        ellipse(0, 1.23, canopy_z0 + 0.55, 0.42, 0.38, 14),
        ellipse(0, 1.29, canopy_z1 - 0.35, 0.44, 0.35, 14),
        ellipse(0, 0.75, canopy_z1, 0.50, 0.25, 14),
    ], pal["glass"])
    box(f"{variant}_Canopy_frame", (0, 1.52, -1.15), (0.07, 0.07, 2.25), pal["metal"])

    if variant == "SBD3":
        prism(f"{variant}_Cowling", [
            ellipse(0, 0.30, -5.06, 0.67, 0.62, 18),
            ellipse(0, 0.30, -4.58, 0.78, 0.72, 18),
        ], pal["upper"])
    else:
        prism(f"{variant}_Cowling", [
            ellipse(0, 0.25, -5.20, 0.63, 0.58, 18),
            ellipse(0, 0.25, -4.72, 0.74, 0.68, 18),
        ], pal["upper"])

    for side in ("L", "R"):
        build_wing(variant, side, pal)
    build_tail(variant, pal)
    for side in ("L", "R"):
        build_gear(variant, side, pal)
    tail_gear = hinge(f"{variant}_gearTail", (0, -0.22, length / 2 - 1.46), (1, 0, 0), None, pal)
    cylinder(f"{variant}_gearTail_strut", (0, -0.48, length / 2 - 1.40), 0.05, 0.53, pal["metal"], tail_gear, axis="y")
    cylinder(f"{variant}_gearTail_wheel", (0, -0.72, length / 2 - 1.36), 0.15, 0.09, pal["tire"], tail_gear, axis="x")

    build_propeller(variant, pal)

    for side, sign in (("L", -1), ("R", 1)):
        if variant == "D3A":
            gun_z, gun_y = -3.05, 0.78
        else:
            gun_z, gun_y = -3.15, 0.84
        cylinder(f"{variant}_gun{side}", (sign * 0.46, gun_y, gun_z), 0.055, 0.90, pal["metal"], None, axis="z")

    bpy.context.view_layer.update()
    frame = Matrix.Rotation(math.pi, 4, "X")
    for obj in bpy.context.scene.objects:
        obj.matrix_world = frame @ obj.matrix_world
        if obj.parent is None and obj.name.startswith(f"{variant}_gear"):
            bpy.context.view_layer.update()
            pivot = obj.matrix_world.copy()
            for child in obj.children:
                child.matrix_world = frame.inverted() @ child.matrix_world
    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(OUTPUTS[variant]), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=OUTPUTS[variant], export_format="GLB", export_apply=True,
                              export_extras=True, export_yup=False, export_cameras=False, export_lights=False)
    print(f"{variant}: span={span:.2f} m length={length:.2f} m -> {OUTPUTS[variant]}")


for aircraft in ("D3A", "SBD3"):
    build_variant(aircraft)
