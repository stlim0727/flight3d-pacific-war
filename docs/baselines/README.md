# Raid combat baselines

`p0-combat-baseline.json` records fighter behaviour in the published Enterprise raid starts before any P0 tuning (#83). Regenerate it with:

```
node scripts/raid-baseline.mjs
```

The script flies `carrier-defense` and `enterprise-deck-scramble` for seeds 72–77 at 30 and 60 FPS through `tests/helpers/raidHarness.mjs`, the same harness as the regression test. Each run records the Flight3d and pack revisions it used.

## Metrics

Mode and gun state are sampled at the 5 Hz pilot decision rate. Pass distances are swept every frame.

| Key | Meaning |
|---|---|
| `legacy` | The six numbers the regression test has always printed, with their original definitions. Use them to compare with #72. |
| `chase` | Lengths of continuous `engage` runs per pilot: count, p50, p90 and max in seconds. |
| `gun.opportunities` | Entries into the AI trigger envelope (opponent within 500 m and 4° of the pilot's lead point, from true state). `opportunitySec` is the total time inside it. |
| `gun.bursts`, `roundsFired` | Bursts started and rounds spent, from cannon round counts. |
| `modes.seconds`, `modes.transitions` | Pilot-seconds per mode and counts of each `from>to` mode change. `engage>rejoin` is the raid chase-reset timer. |
| `separation` | Separation advisories entered, and contacts within 2 s of one. |
| `contacts.list` | Every aircraft contact with time, callsigns, side, both pilots' modes and damage. |
| `passes` | Closest approach of every pass inside 150 m, split by side, with counts under 10/20/50 m and p10/p50. |

## Caveats

- Fighter pilots seed their noise from their slot (`key * 37` in Flight3d `AirToAirMissileSystem`), not from the scenario seed. The scenario seed only drives the raid board. Seeds therefore barely change fighter behaviour.
- Logs, contacts and hull totals repeat exactly across frame rates. Per-frame pass sweeps can differ by one pass near a bucket edge, because a 30 FPS frame interpolates over twice the distance.
