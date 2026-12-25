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

Carrier Clash and the autonomous Enterprise encounters use the Midway 1942 AA
fit: Enterprise has 44 mount positions (56 barrels) and Akagi has 20 positions
(40 barrels), excluding Akagi's surface-action 200 mm guns. The core gives
every mount an autonomous gunner that tracks and leads hostile aircraft, then
fires ballistic rounds with finite flight time and swept-path hit tests. Hits
use the shared localized aircraft damage path. This pack declares the gun
ballistics and supplies the mount model and script; the script turns every
displayed mount to its gunner's current heading and pitch.

Carrier Defense and USS Enterprise Deck Scramble are autonomous air-combat encounters around Enterprise. Every Hellcat, Zero, and D3A is a real independently piloted aircraft from the scenario formations: there is no board raid, payload token, guard token, cover order, or scripted bomb-release timer. Spectator view cycles through live aircraft and the tower; Take control transfers the followed aircraft to the player. The pack supplies a pinned D3A formation pilot that establishes a lane, commits to a straight-in dive, proposes release from target geometry, and egresses. Flight3d validates the proposed controls and owns aircraft physics and release events.

Flight3d loads a fork with `?pack=<owner>/<repo>` or a GitHub/raw catalog URL.
The fork must publish its own regenerated `catalog.json` at that ref; otherwise
the catalog still describes the upstream pack. This requires Flight3d core with
relative addon URL resolution.

## Watch Hellcat Pursuit

Open the [Pacific War lobby](https://stlim0727.github.io/flight3d/?pack=pacific)
and launch **Hellcat Pursuit 1v1** or **Hellcat Pursuit 8v8**. Both demos begin in spectator mode. Use the
aircraft list to choose a view, then select **Take Control** to fly the selected aircraft.

## Renderless combat replays

Use a Flight3d checkout with its npm dependencies installed. The replay uses
the sibling `../flight3d` checkout by default. Set `FLIGHT3D_CORE_DIR` to use
another checkout.

Use the same catalog ID in the player link and the renderless command.

See the [F6F pilot contest](docs/f6f-contest.md) for submitted pilot modules and their renderless evaluation.
The [F6F gunnery benchmark](docs/f6f-gunnery-benchmark.md) reports fixed-shot impact zones and first-burst aim in the 1v1 demo.
[Launch Hellcat Pursuit 1v1](https://stlim0727.github.io/flight3d/?pack=pacific&scenario=pacific%2Fscenario%2Ff6f-vs-d3a-pursuit-1v1) or
[Launch Hellcat Pursuit 8v8](https://stlim0727.github.io/flight3d/?pack=pacific&scenario=pacific%2Fscenario%2Ff6f-vs-d3a-pursuit).

```sh
node scripts/renderless-replay.mjs                         # pursuit-8v8 demo default
node scripts/renderless-replay.mjs pursuit-1v1             # pursuit-1v1 demo default
node scripts/renderless-replay.mjs pacific/scenario/carrier-defense --seconds=180 --full
```

Short IDs such as `carrier-defense` also work. New scenarios published in the
catalog are available automatically. The replay loads the same formation,
vessel, pilot program, seed, and objective data as the player launch. Its
report includes formation counts, damage, kills, objective state, and scenario
events. Add `--full` for setup data, combat events, and pilot diagnostics.
In the browser, inspect `window.sim.scenarioReplaySnapshot()` for the current
objective state, formation counts, and aircraft damage.

Renderless results cover the manifest's autonomous encounter and declarative
objectives with no player input. The harness omits presentation scripts,
rendered terrain, and player flight and landing physics. Objectives that
require player actions, such as a carrier landing, remain pending in a
hands-off replay.

The head-on hunt is a synthetic tuning scenario with independently
configurable starts and armament. Its four-D3A damage goal is a benchmark for
that encounter.

```sh
node scripts/renderless-replay.mjs f6f-vs-d3a --disarm=d3a1-val --seed=72 --seconds=180
```

## Midway formation pilots

The Midway 4v4 scenario declares a `pilotProfile` for each formation. The
profile sets visual perception, reaction time, flight limits, and pursuit or
extension tuning. Update the profiles in `scripts/build-manifests.mjs` and
regenerate the catalog to publish a tuning change. The persona IDs let older
Flight3D releases keep using their built-in profiles.

### Thach Weave experiment

Choose **Thach Weave 2v1**, **2v2** or **4v4** in the Pacific lobby on a
Flight3d build with `pilotProfile.visualTactic` support. The original presets
keep their existing pilots. The experimental spectator label shows the current
decision and recent TX/RX calls. Older builds may silently use stock pilots.

For a local preview, start Vite in the matching Flight3d checkout with
`npm run dev -- --host 127.0.0.1 --port 5247 --strictPort`. In this pack run
`node scripts/serve-thach-pack.mjs` and follow its link. On Windows check out
the core with LF line endings so its published pack registry digest matches.

Set `FLIGHT3D_CORE_DIR` to that checkout for automated runs. Execute
`node scripts/thach-review.mjs` and open `thach-review.html` for a timeline.
Run `node scripts/thach-weave-benchmark.mjs 2v1 both 35 72` for JSON or
`node scripts/thach-weave-benchmark.mjs 2v1 compare 90 70 10` for ten paired
seeds. The [design and limits](docs/thach-weave.md) describe the experiment
in Korean.

## Carrier recovery

The CV-6 scenario selects the built-in `carrier-landing-v1` recovery in Flight3d
add-on API 1.1.0. The scenario supplies the approach, target vessel placement,
pilot tuning, and completion event. Flight3d owns aircraft setup, moving-deck
contact, arrestment, and trap scoring.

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

`scripts/compress-glbs.mjs` then shrinks the published payload: textures become
WebP and, for models with no runtime node lookups, vertices become 16-bit
(`KHR_mesh_quantization`). Aircraft keep float32 vertices and their node
transforms because their `aircraft.animation` hinge pivots and canopy normal
checks depend on them. Both extensions decode in three.js `GLTFLoader`, and
`tests/payloadBudget.test.mjs` holds the size budget, extension allowlist, and
un-baked control nodes.

## Downloaded ordnance & audio assets

`node scripts/fetch-assets.mjs [--force]` downloads, verifies, and transcodes the
Pacific War sound effects and low-poly ordnance models. All URLs, checksums,
licenses, and authors live in `assets/downloads.lock.json`; the script fails on
any source or output checksum mismatch, and `tests/downloads.test.js` re-checks
the committed files against that lockfile.

- `assets/audio/*.mp3` — Freesound HQ previews re-encoded to 128 kbps mp3 and
  trimmed. CC0 apart from the CC-BY-4.0 flyby and flak burst and the
  non-commercial `bomb-whistle-nc.mp3` (CC-BY-NC-4.0; `bomb-falling.mp3` is the
  CC0 substitute).
- `assets/models/*.glb` — CC0 low-poly bomb, deck turret, and cannon from
  Poly Pizza, as stand-ins for the credited SC250JA and Oerlikon/Type 96 mounts.
  They are previewed in `assets.html` and are not yet referenced by a manifest.

Sketchfab models (SC250JA, AA-gun collection, 40 mm Bofors) and the BOOM Library
ZU-23-2 pack need a logged-in or form-gated download, so they stay in the
lockfile's `unavailable` list with the exact reason. See `assets/CREDITS.md`.

The four carrier AA scenarios declare `scenario.soundAssets` for
`aa-gun-burst.mp3` and `flak-airburst.mp3`. Core fetches, SHA-256 verifies, and
decodes them; `carrierAa.js` emits `{ preset: 'sample', name: 'aa-gun-burst' }`
per burst while the raid siren keeps priority. The bomb GLB is gallery-only
until core accepts a model binding for `aircraft.weapons.bomb`.

## Licenses & Attribution

- **A6M2 Reisen**: KojfDiscord (Sketchfab, CC-BY-4.0)
- **D3A**: manilov.ap (Sketchfab, CC-BY-4.0)
- **SBD-3 Dauntless (War Thunder)**: KojfDiscord (Sketchfab, CC-BY-4.0)
- **F6F Hellcat**: ThomasBeerens (Sketchfab, CC-BY-NC-4.0)
- **IJN Akagi (1942)**: lxyun_2 (Sketchfab, CC-BY-NC-SA-4.0)
- **USS Enterprise CV-6 (1942)**: KojfDiscord (Sketchfab, CC-BY-4.0)
- **Downloaded SFX & ordnance stand-ins**: see `assets/CREDITS.md` (Freesound and Poly Pizza; CC0 / CC-BY-4.0 / one CC-BY-NC-4.0)
