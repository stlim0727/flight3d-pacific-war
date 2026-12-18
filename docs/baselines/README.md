# Raid combat baselines

`p0-combat-baseline.json` records fighter behaviour in the published Enterprise raid starts for the P0 work (#83). The current file follows stage 2, predictive separation (#85): Flight3d `d92bc814` picks the separation turn from where traffic is now and along both aircraft's current turns, rolls faster while separating, and climbs or descends away from the threat. The pre-tuning baseline, on Flight3d `75e86a40` with seeded formation pilots (stlim0727/flight3d#1269), is in git history at `144bff4`. Keep this file for historical comparisons. The current scenarios and pilot programs have changed since #97.

## Measure the current pack

Run from the pack root with a compatible Flight3d checkout and its dependencies in `../flight3d` or set `FLIGHT3D_CORE_DIR`. The default output is `raid-current.json` (ignored by Git).

```
npm run raid:baseline
node scripts/raid-summary.mjs
node scripts/raid-baseline.mjs --seeds 72 --fps 30,60 --out sample.json
```

The harness uses the published renderless replay, the pack's reviewed behavior hashes and a seed override before formation creation. Each run lasts 90 simulated seconds. Carrier Defense has a survival objective, so hull is null and the log comparison uses scenario events. Deck Scramble uses the staged raid log and integrity. Neither represents measured physical vessel damage.

The script flies `carrier-defense` and `enterprise-deck-scramble` for seeds 72–77 at 30 and 60 FPS through `tests/helpers/raidHarness.mjs`, also used by the integration test. The report records the Flight3d and pack revisions. The historical runs stopped at scenario completion after 38–74 seconds, so raw totals have different observation windows.

Run `node scripts/raid-summary.mjs [path-to-report.json]` to compare chase, gun, mode and separation metrics across frame rates per seed. The table sums contacts, pilots who fired, opportunities and separation pilot-seconds per scenario and FPS, and takes the longest chase. A pilot appearing in six runs counts up to six times.

## Metrics

Mode and gun state are sampled at the 5 Hz pilot decision rate. Pass distances are swept every frame.

| Key | Meaning |
|---|---|
| `legacy` | The six numbers the regression test has always printed, with their original definitions. Use them to compare with #72. |
| `chase` | Lengths of continuous `engage` runs per pilot: count, p50, p90 and max in seconds. |
| `gun.opportunities` | Entries into the historical reference envelope (opponent within 500 m and 4° of the pilot's lead point, from true state). `opportunitySec` is the total time inside it. |
| `gun.bursts`, `roundsFired` | Bursts started and rounds spent, from cannon round counts. |
| `modes.seconds`, `modes.transitions` | Pilot-seconds per mode and counts of each `from>to` mode change. `engage>rejoin` is the raid chase-reset timer. |
| `separation` | Separation advisories entered, and contacts within 2 s of one. Each advisory is read from Flight3d's own record of it, `dogfight.separationTurn` (`{ otherKey, direction, vertical }`), and its threat's position comes from true state at onset. `turnsTowardTraffic` and `climbsTowardTraffic` count onsets that turn toward the side, or climb or descend toward the altitude, the threat is on now (more than 1 m to the side, more than 3 m above or below). Flight3d judges the turn along predicted paths against every nearby aircraft, so a turn toward the threat's current side is not by itself a wrong turn. `withTurnFlips` and `withThreatSwitches` count advisories whose direction or threat changed while they lasted, `rangeP50M` is the median threat range at onset, and `byCause` gives onsets and pilot-seconds per prior mode and threat relation (`sameGroup`, `sameSide`, `opposing`). |
| `contacts.list` | Every aircraft contact with time, callsigns, side, both pilots' modes, damage and closing speed. `diagnosis` describes, for each pilot inside the 2 s window, its latest advisory: prior mode, lead time, whether the threat was the other aircraft and its relation, the threat's range, closing speed, geometry and current offset (`sideM` right-positive, `aheadM`, `dyM`), the advised turn and vertical sense, whether either pointed toward the threat, direction and threat changes, heading change, bank at onset and at contact, and altitude change. |
| `passes` | Closest approach of every pass inside 150 m, split by side, with counts under 10/20/50 m and p10/p50. |

## Caveats

- Metrics only read simulation state; nothing is written back to the pilots or their flight models.
- `repeatableAcrossFps` compares status, log, contact count and hull only (null for one rate). Pilot metrics can diverge even when those fields match. Per-frame pass sweeps can differ by one pass near a bucket edge, because a 30 FPS frame interpolates over twice the distance.

## Enterprise 90 second reference (#83)

enterprise-90s.json preserves the pre-change matrix at pack 9f2abda and core 57088f5e.
New reports also include gun.allOpportunities (entries against any live opponent,
including add-on bombers), gun.gunDamageEvents (gun damage events across both sides)
and chase.sameTargetMaxSec (continuous engage with the same contact key).
Missing fields in old reports are unknown, never zero.

Set RAID_MATRIX=1 and run node --test tests/raidMetrics.test.mjs for the
long regression test (seeds 72–95, both scenarios, 30/60 FPS). This checks
contacts and scenario outcomes. Use raid-summary.mjs for tactical differences.
