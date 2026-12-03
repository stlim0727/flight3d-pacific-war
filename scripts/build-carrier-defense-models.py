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


def write_glb(filename, points, color):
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
    metadata = json.dumps(doc, separators=(",", ":")).encode()
    metadata += b" " * (-len(metadata) % 4)
    chunks = struct.pack("<I4s", len(metadata), b"JSON") + metadata
    chunks += struct.pack("<I4s", len(binary), b"BIN\0") + binary
    (ASSETS / filename).write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks)


def main():
    # Keep the battery positions aligned with the script's muzzle origins.
    metadata_size = struct.unpack_from("<I", (ASSETS / "carrier-aa.glb").read_bytes(), 12)[0]
    source = (ASSETS / "carrier-aa.glb").read_bytes()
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
    for name, pitch_deg in (("level", 0), ("dive", -47)):
        pitch = math.radians(pitch_deg)
        cos, sin = math.cos(pitch), math.sin(pitch)
        points = [(dx + x, y * cos - z * sin, dz + y * sin + z * cos)
                  for dx, dz in FLIGHT for x, y, z in plane]
        write_glb(f"d3a-{name}-flight.glb", points, (0.30, 0.37, 0.28))

    bomb = mesh([((0, 0, 0), (0.75, 2.8, 0.75)),
                 ((0, 1.0, 0), (1.05, 0.55, 1.05))])
    bombs = [(dx + x, y, dz + z) for dx, dz in FLIGHT for x, y, z in bomb]
    write_glb("d3a-bomb-salvo.glb", bombs, (0.28, 0.25, 0.20))


if __name__ == "__main__":
    main()
