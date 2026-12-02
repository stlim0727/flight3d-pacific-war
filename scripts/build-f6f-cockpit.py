"""Build the F6F Hellcat 3D cockpit interior from a reproducible Blender scene.

The exterior GLB is imported read-only as a fitting reference, never modified.
Only the generated interior meshes are exported. Run from the repository root:

    blender --background --factory-startup --disable-autoexec \
      --python-exit-code 1 --python scripts/build-f6f-cockpit.py
"""

import math
import os
from mathutils import Vector

import bpy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REFERENCE = os.path.join(ROOT, "addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb")
OUTPUT = os.path.join(ROOT, "addons/pacific/aircraft/f6f-hellcat/assets/f6f-cockpit.glb")

MATERIALS = {}


def material(name, color, roughness=0.82, metalness=0.0, emission=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metalness
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1)
        bsdf.inputs["Emission Strength"].default_value = 0.18
    MATERIALS[name] = mat
    return mat


def init_materials():
    material("usn-zinc-chromate-green", (0.29, 0.34, 0.17), 0.86, 0.06)
    material("usn-interior-green-dark", (0.19, 0.23, 0.12), 0.90, 0.04)
    material("usn-interior-green-wear", (0.42, 0.46, 0.26), 0.67, 0.12)
    material("matte-black-panel", (0.025, 0.027, 0.029), 0.95, 0.0)
    material("dark-bezel", (0.045, 0.048, 0.050), 0.58, 0.28)
    material("gunmetal", (0.20, 0.21, 0.21), 0.48, 0.72)
    material("aluminum-wear", (0.53, 0.55, 0.52), 0.44, 0.68)
    material("leather-grip", (0.09, 0.08, 0.07), 0.93, 0.0)
    material("canvas-strap", (0.28, 0.25, 0.16), 0.96, 0.0)
    material("switch-red", (0.48, 0.05, 0.035), 0.68, 0.02)
    material("dial-face", (0.83, 0.83, 0.75), 0.91, 0.0)
    glass = material("dial-glass", (0.62, 0.70, 0.72), 0.16, 0.10, emission=(0.03, 0.04, 0.05))
    glass.blend_method = "BLEND"
    glass.use_nodes = True
    glass.node_tree.nodes.get("Principled BSDF").inputs["Alpha"].default_value = 0.22


def mesh_object(name, verts, faces, mat, parent=None, uv_center=None, local=False):
    if parent and not local:
        bpy.context.view_layer.update()
        inverse = parent.matrix_world.inverted()
        verts = [inverse @ Vector(vertex) for vertex in verts]
    mesh = bpy.data.meshes.new(name + "_mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    if uv_center is not None:
        center_x, center_y, radius = uv_center
        uv = mesh.uv_layers.new(name="UVMap")
        for polygon in mesh.polygons:
            for loop_index in polygon.loop_indices:
                vertex = mesh.vertices[mesh.loops[loop_index].vertex_index].co
                uv.data[loop_index].uv = (
                    0.5 + (vertex[0] - center_x) / (2 * radius),
                    0.5 + (vertex[1] - center_y) / (2 * radius),
                )
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(MATERIALS[mat] if isinstance(mat, str) else mat)
    if parent:
        obj.parent = parent
    return obj


def to_blender(point):
    return point


def to_quaternion(source, target):
    dot = source.dot(target)
    if dot > 0.99999:
        return (1, 0, 0, 0)
    if dot < -0.99999:
        return (0, 1, 0, 0)
    axis = source.cross(target).normalized()
    return (math.sqrt((1 + dot) / 2), *axis * math.sqrt((1 - dot) / 2))


def box(name, center, size, mat, parent=None, local=False):
    cx, cy, cz = to_blender(center)
    sx, sy, sz = (value * 0.5 for value in size)
    verts = [(cx + dx * sx, cy + dy * sy, cz + dz * sz)
             for dz in (-1, 1) for dy in (-1, 1) for dx in (-1, 1)]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1),
             (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return mesh_object(name, verts, faces, mat, parent, local=local)


def cylinder(name, center, radius, depth, mat, axis="z", segments=12, parent=None, uv_center=None, local=False):
    cx, cy, cz = to_blender(center)
    verts = []
    for level in (-depth / 2, depth / 2):
        for i in range(segments):
            angle = 2 * math.pi * i / segments
            u, v = math.cos(angle) * radius, math.sin(angle) * radius
            if axis == "z":
                verts.append((cx + u, cy + v, cz + level))
            elif axis == "y":
                verts.append((cx + u, cy + level, cz - v))
            else:
                verts.append((cx + level, cy + u, cz + v))
    faces = []
    for i in range(segments):
        nxt = (i + 1) % segments
        a, b = i, nxt
        if axis == "y":
            a, b = b, a
        faces.append((a, b, segments + b, segments + a))
    cap_bottom = tuple(range(segments))
    cap_top = tuple(range(segments, 2 * segments))
    if axis == "y":
        faces.extend((cap_bottom, tuple(reversed(cap_top))))
    else:
        faces.extend((tuple(reversed(cap_bottom)), cap_top))
    return mesh_object(name, verts, faces, mat, parent, uv_center, local=local)


def tapered_box(name, center, size, top_scale, mat):
    """Trapezoid prism: bottom rectangle at y-low, top rectangle narrowed."""
    cx, cy, cz = to_blender(center)
    sx, sy, sz = (value * 0.5 for value in size)
    verts = []
    for level, scale in ((-1, 1), (1, top_scale)):
        verts.extend([
            (cx - sx * scale, cy + level * sy, cz - sz),
            (cx + sx * scale, cy + level * sy, cz - sz),
            (cx + sx * scale, cy + level * sy, cz + sz),
            (cx - sx * scale, cy + level * sy, cz + sz),
        ])
    faces = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 1, 5, 4),
             (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return mesh_object(name, verts, faces, mat)


def rod(name, start, end, radius, mat, segments=8, parent=None, local=False):
    start, end = Vector(start), Vector(end)
    direction = end - start
    rotation = to_quaternion(Vector((0, 0, 1)), direction.normalized())
    midpoint = (start + end) * 0.5
    local_midpoint = midpoint
    obj = cylinder(name, (0, 0, 0), radius, direction.length, mat, segments=segments, parent=parent, local=local)
    obj.location = local_midpoint
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = rotation
    return obj


def pivot(name, location):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.location = to_blender(location)
    return obj


def dial_face(name, center, radius, kind, accent=(0.75, 0.66, 0.33)):
    """Bake a crisp procedural dial into a small RGBA PNG via Blender's image API."""
    size = 128
    pixels = [0.0] * (size * size * 4)
    horizon = (0.30, 0.52, 0.72) if kind == "attitude" else (0.06, 0.06, 0.07)

    def put(x, y, color, alpha=1.0):
        ix, iy = int(x + 0.5), int(y + 0.5)
        if 0 <= ix < size and 0 <= iy < size:
            offset = (iy * size + ix) * 4
            pixels[offset:offset + 4] = (*color, alpha)

    def line(x0, y0, x1, y1, color, width=1):
        steps = int(max(abs(x1 - x0), abs(y1 - y0)) * 2) + 1
        for step in range(steps + 1):
            t = step / steps
            px, py = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
            for dx in range(-width, width + 1):
                for dy in range(-width, width + 1):
                    put(px + dx, py + dy, color)

    def disc(cx, cy, radius_px, color):
        for yy in range(int(cy - radius_px), int(cy + radius_px + 1)):
            for xx in range(int(cx - radius_px), int(cx + radius_px + 1)):
                if (xx - cx) ** 2 + (yy - cy) ** 2 <= radius_px ** 2:
                    put(xx, yy, color)

    face = (0.055, 0.055, 0.058) if kind in ("attitude", "turn") else (0.86, 0.85, 0.77)
    ink = (0.93, 0.93, 0.88) if kind in ("attitude", "turn") else (0.08, 0.08, 0.08)
    c = (size - 1) / 2
    for yy in range(size):
        for xx in range(size):
            if (xx - c) ** 2 + (yy - c) ** 2 <= (c - 1) ** 2:
                put(xx, yy, face)
    if kind == "attitude":
        disc(c, c + 20, 46, horizon)
        line(c - 45, c + 20, c + 45, c + 20, (0.95, 0.94, 0.80), 1)
        line(c, c - 8, c, c + 48, (0.95, 0.94, 0.80), 1)
    if kind == "turn":
        disc(c, c + 16, 15, (0.12, 0.12, 0.13))
        line(c - 14, c + 16, c + 14, c + 16, ink)
    for index in range(12):
        angle = 2 * math.pi * index / 12
        inner = c - (8 if index % 3 else 13)
        line(c + math.sin(angle) * inner, c + math.cos(angle) * inner,
             c + math.sin(angle) * (c - 3), c + math.cos(angle) * (c - 3), ink)
    if kind == "compass":
        for index, label_y in enumerate((c + 31, c - 31)):
            line(c - 8, label_y, c + 8, label_y, accent, 1)
    if kind in ("attitude", "turn"):
        line(c, c - 22, c, c - 42, accent, 2)
    else:
        angle = 2 * math.pi * (0.12 if kind == "pressure" else 0.40 if kind == "rpm" else 0.27)
        line(c, c, c + math.sin(angle) * (c - 25), c + math.cos(angle) * (c - 25), accent, 2)
    disc(c, c, 3.5, accent)

    image = bpy.data.images.new(name, width=size, height=size, alpha=True)
    image.pixels.foreach_set(pixels)
    image.pack()
    mat = bpy.data.materials.new(name + "_mat")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
    texture = nodes.new("ShaderNodeTexImage")
    texture.image = image
    mat.node_tree.links.new(texture.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    MATERIALS[name + "_mat"] = mat
    return disk(name, center, radius, name + "_mat", axis="z", segments=20, uv_center=(center[0], center[1], radius))


def disk(name, center, radius, mat, axis="y", segments=20, uv_center=None):
    return cylinder(name, center, radius, 0.004, mat, axis=axis, segments=segments, uv_center=uv_center)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if not os.path.isfile(REFERENCE):
        raise SystemExit(f"Missing read-only F6F reference: {REFERENCE}")
    bpy.ops.import_scene.gltf(filepath=REFERENCE)
    reference_counts = {
        object_.name: len(object_.data.vertices)
        for object_ in bpy.data.objects if object_.type == "MESH"
    }
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for datablocks in (bpy.data.meshes, bpy.data.materials, bpy.data.images):
        for block in list(datablocks):
            if block.users == 0:
                datablocks.remove(block)
    init_materials()

    # Envelope fitted to the supplied airframe: the windshield sill sits at
    # y~1.13/z~-1.83; the interior stays aft of it and below y=1.13.
    panel_z = -1.61
    floor = -0.08
    side_x = 0.53

    # Glareshield and coaming: closes the forward gap beneath the armored sill
    # without crossing the glass or reproducing the exterior canopy frame.
    box("Coaming_Top", (0, 1.045, -1.705), (0.70, 0.055, 0.24), "usn-zinc-chromate-green")
    box("Coaming_Lip", (0, 1.085, -1.805), (0.66, 0.075, 0.055), "matte-black-panel")
    box("Coaming_Down", (0, 0.91, -1.665), (0.62, 0.24, 0.028), "matte-black-panel")
    for sign in (-1, 1):
        box(f"Coaming_Side_{sign}", (sign * 0.37, 0.98, -1.66),
            (0.025, 0.18, 0.20), "usn-zinc-chromate-green")

    # Mk 8 reflector sight housing/combiner, kept below the pilot's horizon.
    box("Gunsight_Pedestal", (0, 0.88, -1.545), (0.09, 0.07, 0.06), "dark-bezel")
    box("Gunsight_Housing", (0, 0.99, -1.575), (0.205, 0.13, 0.16), "dark-bezel")
    box("Gunsight_Combiner", (0, 1.052, -1.585), (0.16, 0.006, 0.12), "dial-glass")

    # Main instrument panel: black recessed bezel field, green lower sub-panels.
    box("Panel_Substructure", (0, 0.86, panel_z - 0.05), (0.79, 0.46, 0.075), "usn-interior-green-dark")
    box("Panel_Face", (0, 0.85, panel_z - 0.005), (0.73, 0.40, 0.018), "matte-black-panel")
    for sign in (-1, 1):
        box(f"Panel_SideBox_{sign}", (sign * 0.355, 0.72, panel_z - 0.06),
            (0.09, 0.20, 0.03), "matte-black-panel")

    instruments = [
        (-0.245, 1.005, 0.068, "attitude", "Artificial_Horizon"),
        (0.245, 1.005, 0.068, "attitude", "Attitude_Repeater"),
        (0.0, 1.005, 0.080, "attitude", "Gyro_Compass"),
        (-0.245, 0.88, 0.068, "airspeed", "Airspeed"),
        (0.245, 0.88, 0.068, "rpm", "Tachometer"),
        (0.0, 0.875, 0.080, "attitude", "Directional_Gyro"),
        (-0.335, 0.88, 0.045, "pressure", "Manifold_Pressure"),
        (0.335, 0.88, 0.045, "pressure", "Oil_Pressure"),
        (-0.335, 0.78, 0.045, "rpm", "Fuel_Pressure"),
        (0.335, 0.78, 0.045, "rpm", "Oil_Temp"),
        (-0.235, 0.77, 0.048, "turn", "Turn_and_Bank"),
        (0.235, 0.77, 0.048, "pressure", "Altimeter"),
        (-0.130, 0.755, 0.043, "pressure", "VSI"),
        (0.130, 0.755, 0.043, "pressure", "Fuel_Gauge"),
    ]
    for x, y, radius, kind, label in instruments:
        z = panel_z + 0.010
        cylinder(f"Bezel_{label}", (x, y, z), radius * 1.17, 0.018, "dark-bezel", axis="z", segments=16)
        dial_face(f"Dial_{label}", (x, y, z + 0.013), radius, kind)
        disk(f"Glass_{label}", (x, y, z + 0.017), radius * 0.96, "dial-glass", axis="z", segments=16)

    # Lower panel: switches, breakers and gear/flap handles.
    box("Lower_Panel", (0, 0.615, -1.565), (0.58, 0.17, 0.02), "matte-black-panel")
    for index in range(8):
        x = -0.25 + index * 0.071
        cylinder(f"Switch_{index}", (x, 0.642, -1.548), 0.009, 0.021,
                 "switch-red" if index in (0, 6) else "gunmetal", axis="z", segments=8)
    for sign, label in ((-1, "Gear"), (1, "Flaps")):
        x = sign * 0.30
        box(f"{label}_Gate", (x, 0.565, -1.560), (0.055, 0.10, 0.018), "dark-bezel")
        cylinder(f"{label}_Handle", (x, 0.585, -1.542), 0.015, 0.05, "switch-red", axis="z", segments=10)

    # Tub, side consoles and stringers.
    tapered_box("Tub_Floor", (0, floor, -0.63), (0.86, 0.06, 1.86), 0.94, "usn-interior-green-dark")
    box("Floorboard_Wear", (0, floor + 0.036, -0.68), (0.52, 0.012, 1.45), "usn-interior-green-wear")
    for sign in (-1, 1):
        side = f"{'Port' if sign < 0 else 'Starboard'}"
        tapered_box(f"{side}_Console", (sign * 0.435, 0.29, -1.04),
                    (0.24, 0.51, 1.28), 0.86, "usn-zinc-chromate-green")
        box(f"{side}_Console_Top", (sign * 0.40, 0.55, -1.05),
            (0.24, 0.035, 1.24), "usn-interior-green-wear")
        box(f"{side}_Console_Face", (sign * 0.335, 0.47, -1.45),
            (0.025, 0.22, 0.36), "matte-black-panel")
        for rib, z in enumerate((-1.35, -0.95, -0.55, -0.15)):
            box(f"{side}_Rib_{rib}", (sign * 0.515, 0.40, z),
                (0.035, 0.88, 0.035), "usn-zinc-chromate-green")
        box(f"{side}_Stringer", (sign * 0.51, 0.78, -0.65),
            (0.032, 0.045, 1.60), "aluminum-wear")

    # Port throttle quadrant: throttle, prop rpm and mixture levers.
    box("Throttle_Quadrant", (-0.40, 0.61, -1.18), (0.19, 0.045, 0.36), "matte-black-panel")
    for name, x, color in (("Throttle", -0.45, "aluminum-wear"),
                           ("Propeller", -0.40, "gunmetal"),
                           ("Mixture", -0.35, "switch-red")):
        lever = pivot(f"{name}_Lever", (x, 0.635, -1.17))
        bpy.context.view_layer.update()
        box(f"{name}_Grip", (0, 0.085, 0), (0.025, 0.15, 0.028), color, lever, local=True)
        cylinder(f"{name}_Pivot", (x, 0.635, -1.17), 0.024, 0.025, "dark-bezel", axis="x", segments=10)

    # Starboard radio/trim panel, trim wheel and electrical switches.
    box("Radio_Panel", (0.39, 0.70, -1.28), (0.17, 0.11, 0.30), "matte-black-panel")
    for index in range(6):
        cylinder(f"Radio_Knob_{index}", (0.485, 0.705 - (index // 3) * 0.055, -1.35 + (index % 3) * 0.07),
                 0.016, 0.018, "gunmetal", axis="x", segments=10)
    trim = pivot("Trim_Wheel", (0.485, 0.58, -0.99))
    cylinder("Trim_Rim", (0, 0, 0), 0.082, 0.018, "gunmetal", axis="x", segments=16, parent=trim, local=True)
    for index in range(8):
        angle = 2 * math.pi * index / 8
        rod(f"Trim_Spoke_{index}",
            (0, 0, 0),
            (0, math.sin(angle) * 0.077, math.cos(angle) * 0.077),
            0.004, "aluminum-wear", segments=6, parent=trim, local=True)
    for index in range(5):
        cylinder(f"Electrical_Switch_{index}", (0.535, 0.55, -1.52 + index * 0.055),
                 0.009, 0.022, "switch-red" if index == 2 else "gunmetal", axis="x", segments=8)

    # Seat, armor backrest and harness straps: aft of the panel, no overlap with
    # the supplied pilot model, and below the existing canopy frame.
    box("Seat_Pan", (0, 0.10, -0.18), (0.44, 0.07, 0.44), "usn-interior-green-dark")
    box("Seat_Back", (0, 0.43, 0.075), (0.44, 0.60, 0.055), "usn-interior-green-dark")
    box("Armor_Backrest", (0, 0.46, 0.115), (0.36, 0.42, 0.028), "aluminum-wear")
    for sign in (-1, 1):
        box(f"Harness_{sign}", (sign * 0.10, 0.40, 0.035),
            (0.055, 0.52, 0.014), "canvas-strap")

    # Center stick: pivot at the floor socket, grip at pilot hand height.
    stick = pivot("Control_Stick", (0, 0.07, -0.60))
    rod("Stick_Shaft", (0, 0, 0), (0, 0.49, -0.06), 0.022, "gunmetal", parent=stick, local=True)
    bpy.context.view_layer.update()
    box("Stick_Grip", (0, 0.55, -0.06), (0.055, 0.17, 0.055), "leather-grip", stick, local=True)
    cylinder("Trigger_Guard", (0, 0.53, -0.015), 0.026, 0.010, "aluminum-wear", axis="z", segments=10, parent=stick, local=True)
    cylinder("Stick_Socket", (0, 0.07, -0.60), 0.075, 0.045, "dark-bezel", axis="y", segments=12)

    # Rudder pedal assemblies ahead of the seat.
    for sign in (-1, 1):
        pedal = pivot(f"Rudder_Pedal_{'Left' if sign < 0 else 'Right'}", (sign * 0.19, 0.05, -1.09))
        rod(f"Pedal_Rail_{sign}", (sign * 0.19, 0.04, -1.00), (sign * 0.19, 0.04, -1.23),
            0.014, "gunmetal", segments=6)
        bpy.context.view_layer.update()
        box(f"Pedal_Plate_{sign}", (0, 0.05, -0.06),
            (0.13, 0.02, 0.13), "usn-interior-green-wear", pedal, local=True)
        for bar in range(4):
            box(f"Pedal_Grip_{sign}_{bar}", (0, 0.065, -0.105 + bar * 0.03),
                (0.115, 0.008, 0.011), "aluminum-wear", pedal, local=True)

    # Cables and floor hardware add depth without occluding the forward view.
    rod("Cable_Port", (-0.27, 0.12, -1.46), (-0.05, 0.20, -0.70), 0.006, "gunmetal", segments=6)
    rod("Cable_Starboard", (0.27, 0.12, -1.46), (0.05, 0.20, -0.70), 0.006, "gunmetal", segments=6)

    scene = bpy.context.scene
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    bpy.ops.export_scene.gltf(
        filepath=OUTPUT,
        export_format="GLB",
        use_selection=False,
        export_apply=False,
        export_yup=False,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
    )
    triangles = sum(len(obj.data.polygons) - 2 for obj in bpy.data.objects if obj.type == "MESH")
    print(f"F6F cockpit: {triangles} triangles -> {OUTPUT}")
    print(f"Read-only reference meshes retained: {reference_counts}")


if __name__ == "__main__":
    build()
