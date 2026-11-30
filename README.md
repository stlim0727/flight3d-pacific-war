# Flight3d Pacific War Addon Pack

External distributed addon repository for [Flight3d](https://github.com/stlim0727/flight3d), implementing a Pacific War naval aviation scenario with USN & IJN aircraft carriers, WWII carrier fighters, and formation dogfighting.

## Included Addons (`catalog.json`)

| Addon ID | Type | Description |
| --- | --- | --- |
| `pacific/region/midway-sea` | `region` | Midway Atoll sea/sky palette & spawn bookmarks |
| `pacific/aircraft/f6f-hellcat` | `aircraft` | Grumman F6F Hellcat (USN) with 6× 12.7mm wing guns & animated control nodes |
| `pacific/aircraft/a6m2-zero` | `aircraft` | Mitsubishi A6M2 Reisen Zero (IJN) with 2× 20mm wing cannons (converted to standard metallicRoughness PBR) |
| `pacific/vessel/ijn-akagi-1942` | `vessel` | IJN Aircraft Carrier *Akagi* (1942) — 260.7m, `-Z` bow, waterline-aligned, 19.8 MB |
| `pacific/vessel/usn-carrier` | `vessel` | USS Aircraft Carrier *Enterprise* CV-6 (1942) — Yorktown-class straight-deck, 246.7m, `-Z` bow, waterline-aligned |
| `pacific/scenario/midway-dogfight` | `scenario` | USN vs IJN carrier task forces + friendly F6F CAP & hostile A6M2 formations |
| `pacific/scenario/cv6-carrier-landing` | `scenario` | F6F CV-6 recovery groove with an addon mission adapter and trusted trap judge |


## Building and forking the catalog

`node scripts/build-manifests.mjs` regenerates the manifests and `catalog.json`.
Catalog entries are relative to `catalog.json`, and manifest assets are relative
to each `addon.json`; no owner, repo, host, or branch is baked into resource
URLs. Flight3d resolves them against the catalog/manifest URL it loaded.
`ADDON_PACK_REPO` and `GITHUB_REPOSITORY` only set `git.repository` metadata;
`ADDON_PACK_REF` and `GITHUB_REF_NAME` set `git.ref`.
Asset digests are read from committed blobs, so local uncommitted asset edits are
not reflected in a generated catalog until they are committed.

Flight3d loads a fork with `?pack=<owner>/<repo>` or a GitHub/raw catalog URL.
The fork must publish its own regenerated `catalog.json` at that ref; otherwise
the catalog still describes the upstream pack. This requires Flight3d core with
relative addon URL resolution.

## Carrier mission adapter

`src/carrierMissionAdapter.js` is the addon-side bridge for `carrier-landing-v1`.
It reads the F6F descriptor, CV-6 deck descriptor, and the scenario `pilotProfile`
rather than hard-coding aircraft or vessel data in Flight3d core. Flight3d keeps
the mission runner, trusted trap judge, carrier pilot skills, perception, and
briefing protocol; this adapter only prepares the carrier-relative approach and
shapes observations from trusted snapshots.

Run the seeded integration test from a sibling Flight3d checkout:

```sh
FLIGHT3D_CORE_DIR=../flight3d npm test
```

The test proves the F6F starts on a carrier-relative groove, the pilot drives it
with protocol-valid controls, the trusted judge reports a trap, and the scenario
objective and mission debrief agree on that result.

## Asset Normalization

All GLBs were normalized from source meshes using `scripts/normalize-glbs.mjs`:
- Coordinate frame: `1 unit = 1m`, `+Y` up, `-Z` nose/bow forward, `+X` starboard
- `a6m2-zero.glb`: the source root scale is preserved and no control node is animated; the merged mesh has no separate propeller node
- `f6f-hellcat.glb`: the duplicate `.002_` airframe and ground plane are removed, leaving a single 13.06 m aircraft
- `a6m2-zero.glb`: converted from deprecated `KHR_materials_pbrSpecularGlossiness` to standard `metallicRoughness` PBR
- `ijn-akagi-1942.glb`: resized textures and pruned primitives from 27.8 MB to 19.8 MB (within Flight3d's 25 MB single-asset budget)

## Licenses & Attribution

- **A6M2 Reisen**: KojfDiscord (Sketchfab, CC-BY-4.0)
- **F6F Hellcat**: ThomasBeerens (Sketchfab, CC-BY-NC-4.0)
- **IJN Akagi (1942)**: lxyun_2 (Sketchfab, CC-BY-NC-SA-4.0)
- **USS Enterprise CV-6 (1942)**: KojfDiscord (Sketchfab, CC-BY-4.0)
