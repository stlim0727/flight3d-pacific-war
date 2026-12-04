# Flight3d Pacific War Addon Pack

External distributed addon repository for [Flight3d](https://github.com/stlim0727/flight3d), implementing a Pacific War naval aviation scenario with USN & IJN aircraft carriers, WWII carrier fighters, and formation dogfighting.

## Included Addons (`catalog.json`)

| Addon ID | Type | Description |
| --- | --- | --- |
| `pacific/region/midway-sea` | `region` | Midway Atoll sea/sky palette & spawn bookmarks |
| `pacific/aircraft/f6f-hellcat` | `aircraft` | Grumman F6F Hellcat (USN) with 6× 12.7mm wing guns & animated control nodes |
| `pacific/aircraft/a6m2-zero` | `aircraft` | Mitsubishi A6M2 Reisen Zero (IJN) with 2× 20mm wing cannons (converted to standard metallicRoughness PBR) |
| `pacific/aircraft/d3a1-val` | `aircraft` | Aichi D3A1 Val (IJN) carrier dive bomber with 3× 7.7mm guns, using the existing credited D3A GLB |
| `pacific/aircraft/sbd3-dauntless` | `aircraft` | Douglas SBD-3 Dauntless (USN) carrier dive bomber with 2× 12.7mm guns, using the existing credited SBD-3 GLB |
| `pacific/vessel/ijn-akagi-1942` | `vessel` | IJN Aircraft Carrier *Akagi* (1942) — 260.7m, `-Z` bow, waterline-aligned, 19.8 MB |
| `pacific/vessel/usn-carrier` | `vessel` | USS Aircraft Carrier *Enterprise* CV-6 (1942) — Yorktown-class straight-deck, 246.7m, `-Z` bow, waterline-aligned |
| `pacific/scenario/cv6-long-final` | `scenario` | F6F recovery on Enterprise with a longer, higher start on final approach |

## Building and forking the catalog

`node scripts/build-manifests.mjs` regenerates the manifests and `catalog.json`.
Catalog entries are relative to `catalog.json`, and manifest assets are relative
to each `addon.json` by default. Flight3d resolves these paths against the
catalog or manifest URL it loaded.
Tier-0 scenario scripts and their entity models use SHA-256-pinned HTTPS URLs
for the catalog's Git commit. Commit changes to these resources before
regenerating the catalog, and publish that commit so Flight3d can fetch them.
`ADDON_PACK_REPO` and `GITHUB_REPOSITORY` select the repository for catalog
metadata and Tier-0 URLs. `ADDON_PACK_REF` and `GITHUB_REF_NAME` set `git.ref`.
The carrier pilot digest uses its working file.

Carrier Clash equips Enterprise and Akagi with one AA mount each. The mounts
track and fire visible bursts at opposing aircraft within 3 km. Long Final
equips Enterprise with the same mount, which stays idle during normal recovery.
The prototype uses visual effects for gunfire.

Carrier Defense starts eight Hellcats airborne. **USS Enterprise Deck Scramble** queues the same defenders at the moving carrier and launches one per available slot. A low aircraft over the deck or a recent deck hit holds the queue.

Enterprise starts with four hull points. Eight D3As each carry one payload token. On successive board turns, surviving fighters can turn a raider back, a deck station can intercept it, or its payload can reach a deck or water square. A deck hit costs one hull point and disables a station. Use **Order cover** twice per sortie to guarantee the next challenge by an available defender. The carrier wins once the surviving raiders have left and all released tokens are resolved.

**Next view** cycles between live fighters, available D3A viewpoints and the tower. **Take control** transfers a fighter and preserves the raid and its cover orders. **Restart** resets the seeded encounter. Regenerate the procedural raid models with `python3 scripts/build-carrier-defense-models.py`. The D3A aircraft model is [D3a by manilov.ap](https://sketchfab.com/3d-models/d3a-7645bea900a44402814f70e3d317ef52), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The model was aligned to the simulator’s forward axis and origin, simplified, and repacked into one PNG texture atlas.

Flight3d loads a fork with `?pack=<owner>/<repo>` or a GitHub/raw catalog URL.
The fork must publish its own regenerated `catalog.json` at that ref; otherwise
the catalog still describes the upstream pack. This requires Flight3d core with
relative addon URL resolution.

## Midway formation pilots

The Midway 4v4 scenario declares a `pilotProfile` for each formation. The
profile sets visual perception, reaction time, flight limits, and pursuit or
extension tuning. Update the profiles in `scripts/build-manifests.mjs` and
regenerate the catalog to publish a tuning change. The persona IDs let older
Flight3D releases keep using their built-in profiles.

## Carrier recovery

The CV-6 scenario selects the built-in `carrier-landing-v1` recovery in Flight3d
add-on API 1.1.0. The scenario supplies the approach, target vessel placement,
pilot tuning, and completion event. Flight3d owns aircraft setup, moving-deck
contact, arrestment, and trap scoring. Older pinned scenarios still use
`src/carrierMissionAdapter.js`.

CV-6 Long Final publishes a longer, higher initial approach on the same carrier.
The manifest pins the default recovery pilot in `src/carrierLandingPilot.js`.
Flight3D verifies the approval before running it in QuickJS. The program sees
the carrier pilot briefing and observations and can return the five flight
control axes. Flight3D applies the commands and judges the trap.
Its manifest pins `src/deckStatusBoard.js`, which reads the trusted recovery
phase and shows APPROACH, ON DECK, or WIRE CAUGHT. Flight3d checks the module digest against the published
`behavior-approvals.json` before execution. A source change requires a
regenerated manifest and an approval entry reviewed in this repository.
Keep entries for supported historical pins. The module requires
Flight3d add-on API 1.2.0 and runs as checksum-pinned code in a bounded
QuickJS Worker.

The same scenario also pins `src/carrierSteamTrail.js`, a separate
`carrier-effects` behavior. It emits steam puffs and a wake trail from bounded
deck-relative commands; Flight3d owns geometry, lifetimes, replay, and cleanup.

Run the seeded integration tests from a sibling Flight3d checkout:

```sh
FLIGHT3D_CORE_DIR=../flight3d npm test
```

## Asset Normalization

All GLBs were normalized from source meshes using `scripts/normalize-glbs.mjs`:
- Coordinate frame: `1 unit = 1m`, `+Y` up, `-Z` nose/bow forward, `+X` starboard
- `a6m2-zero.glb`: the source root scale is preserved and no control node is animated; the merged mesh has no separate propeller node
- `f6f-hellcat.glb`: the duplicate `.002_` airframe and ground plane are removed, leaving a single 13.06 m aircraft
- `d3a-single.glb` and `sbd3-entity.glb`: shared credited models under `assets/`, reused by the carrier-defense scenario and the playable D3A1/SBD-3 aircraft manifests
- `a6m2-zero.glb`: converted from deprecated `KHR_materials_pbrSpecularGlossiness` to standard `metallicRoughness` PBR
- `ijn-akagi-1942.glb`: resized textures and pruned primitives from 27.8 MB to 19.8 MB (within Flight3d's 25 MB single-asset budget)

## Licenses & Attribution

- **A6M2 Reisen**: KojfDiscord (Sketchfab, CC-BY-4.0)
- **D3A**: manilov.ap (Sketchfab, CC-BY-4.0)
- **SBD-3 Dauntless (War Thunder)**: KojfDiscord (Sketchfab, CC-BY-4.0)
- **F6F Hellcat**: ThomasBeerens (Sketchfab, CC-BY-NC-4.0)
- **IJN Akagi (1942)**: lxyun_2 (Sketchfab, CC-BY-NC-SA-4.0)
- **USS Enterprise CV-6 (1942)**: KojfDiscord (Sketchfab, CC-BY-4.0)
