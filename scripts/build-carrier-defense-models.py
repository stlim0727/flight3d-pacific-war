"""Build the simple static GLBs used by the carrier defense script."""
import json
import math
import struct
from pathlib import Path

ASSETS = Path(__file__).resolve().parents[1] / "assets"
FLIGHT = [(-24, 10), (-8, 0), (8, 0), (24, 10)]


def box(center, size):
    points = []
    for axis in range(3):
        u, v = (axis + 1) % 3, (axis + 2) % 3
        for side in (-1, 1):
            corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
            indices = [0, 1, 2, 0, 2, 3] if side == 1 else [0, 2, 1, 0, 3, 2]
            for index in indices:
                a, b = corners[index]
                point = list(center)
                point[axis] += side * size[axis] / 2
                point[u] += a * size[u] / 2
                point[v] += b * size[v] / 2
                points.append(point)
    return points


def mesh(parts):
    return [point for center, size in parts for point in box(center, size)]


def write_glb(filename, points, color, normals=False):
    binary = b"".join(struct.pack("<3f", *point) for point in points)
    doc = {
        "asset": {"version": "2.0"},
        "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "material": 0}]}],
        "materials": [{"extensions": {"KHR_materials_unlit": {}},
                       "pbrMetallicRoughness": {"baseColorFactor": [*color, 1]}}],
        "extensionsUsed": ["KHR_materials_unlit"],
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": [{"buffer": 0, "byteLength": len(binary), "target": 34962}],
        "accessors": [{
            "bufferView": 0, "componentType": 5126, "count": len(points), "type": "VEC3",
            "min": list(map(min, zip(*points))), "max": list(map(max, zip(*points))),
        }],
    }
    if normals:
        offset = len(binary)
        vectors = []
        for start in range(0, len(points), 3):
            a, b, c = points[start:start + 3]
            u = [b[i] - a[i] for i in range(3)]
            v = [c[i] - a[i] for i in range(3)]
            n = [u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3] for i in range(3)]
            vectors.extend([struct.pack("<3f", *(x / math.hypot(*n) for x in n))] * 3)
        binary += b"".join(vectors)
        doc["buffers"][0]["byteLength"] = len(binary)
        doc["bufferViews"].append({"buffer": 0, "byteOffset": offset, "byteLength": len(binary) - offset, "target": 34962})
        doc["accessors"].append({"bufferView": 1, "componentType": 5126, "count": len(points), "type": "VEC3"})
        doc["meshes"][0]["primitives"][0]["attributes"]["NORMAL"] = 1
    metadata = json.dumps(doc, separators=(",", ":")).encode()
    metadata += b" " * (-len(metadata) % 4)
    chunks = struct.pack("<I4s", len(metadata), b"JSON") + metadata
    chunks += struct.pack("<I4s", len(binary), b"BIN\0") + binary
    (ASSETS / filename).write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks)


def main():
    # Keep the battery positions aligned with the script's muzzle origins.
    source = (ASSETS / "carrier-aa.glb").read_bytes()
    metadata_size = struct.unpack_from("<I", source, 12)[0]
    doc = json.loads(source[20:20 + metadata_size])
    count = doc["accessors"][0]["count"]
    gun = list(struct.iter_unpack("<3f", source[28 + metadata_size:28 + metadata_size + 12 * count]))
    battery = [(x + dx, y, z + dz) for dz in (-85, -48, 43, 82)
               for dx in (-14, 14) for x, y, z in gun]
    write_glb("enterprise-aa-battery.glb", battery, (0.35, 0.4, 0.38))

    plane = mesh([
        ((0, 0, 0), (1.3, 1.4, 10.2)),
        ((0, -0.45, -0.9), (14.4, 0.3, 3.0)),
        ((0, 0.65, -0.2), (0.8, 0.8, 2.8)),
        ((0, 0.45, 4.0), (5.1, 0.3, 1.6)),
        ((0, 1.15, 4.0), (0.3, 1.8, 1.7)),
        ((-2.2, -1.05, -1.3), (0.45, 1.4, 0.9)),
        ((2.2, -1.05, -1.3), (0.45, 1.4, 0.9)),
    ])
    # d3a-single.glb is the separately imported and credited D3A model.
    for name, pitch_deg in (("level", 0), ("dive", -47)):
        pitch = math.radians(pitch_deg)
        cos, sin = math.cos(pitch), math.sin(pitch)
        points = [(dx + x, y * cos - z * sin, dz + y * sin + z * cos)
                  for dx, dz in FLIGHT for x, y, z in plane]
        write_glb(f"d3a-{name}-flight.glb", points, (0.30, 0.37, 0.28))

    # Staged Hellcats on deck: nose toward -Z, wheels 1.75 m below the origin.
    hellcat = mesh([
        ((0, 0, 0), (1.5, 1.6, 10.2)),
        ((0, 0, -4.6), (1.9, 1.9, 1.0)),
        ((0, 0, -5.25), (3.9, 0.25, 0.12)),
        ((0, -0.5, -0.8), (13.1, 0.35, 2.6)),
        ((0, 0.95, -0.6), (0.8, 0.7, 2.2)),
        ((0, 0.3, 4.3), (5.0, 0.25, 1.4)),
        ((0, 1.2, 4.4), (0.25, 1.9, 1.5)),
        ((-1.6, -1.2, -1.3), (0.35, 1.1, 0.6)),
        ((1.6, -1.2, -1.3), (0.35, 1.1, 0.6)),
    ])
    write_glb("f6f-deck.glb", hellcat, (0.20, 0.27, 0.36))

    bomb = mesh([((0, 0, 0), (0.75, 2.8, 0.75)),
                 ((0, 1.0, 0), (1.05, 0.55, 1.05))])
    write_glb("raid-payload.glb", bomb, (0.28, 0.25, 0.20), normals=True)
    bombs = [(dx + x, y, dz + z) for dx, dz in FLIGHT for x, y, z in bomb]
    write_glb("d3a-bomb-salvo.glb", bombs, (0.28, 0.25, 0.20))


if __name__ == "__main__":
    main()
