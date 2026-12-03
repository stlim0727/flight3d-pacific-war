# Raid combat baselines

`p0-combat-baseline.json` records fighter behaviour in the published Enterprise raid starts before any P0 tuning (#83). It was re-recorded after Flight3d seeded formation pilots from the scenario seed (stlim0727/flight3d#1269), so each seed now flies a different fight. Regenerate it with:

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
| `separation` | Separation advisories entered, and contacts within 2 s of one. The rest describes each advisory at its onset, recomputed from true state with Flight3d's rule (closest approach within 4 s, clearance of both traffic radii plus 8 m): `withoutThreat` and `multiThreat` count onsets with no or several violating aircraft, `tcaP50Sec`/`tcaP10Sec` are the time left to closest approach, `turnsTowardTraffic` counts turns toward the side the primary threat is on now, `withTurnFlips` counts advisories whose commanded turn reversed while they lasted, and `ruleMismatch` counts onsets where the commanded turn differs from the recomputed rule (the 5 Hz sample can lag the decision by one tick). |
| `contacts.list` | Every aircraft contact with time, callsigns, side, both pilots' modes, damage and closing speed. `diagnosis` describes, for each pilot inside the 2 s window, its latest advisory: prior mode, lead time, threat count, whether the primary threat was the other aircraft, predicted closest approach (`tcaSec`, `missM`, `clearanceM`), current offset (`sideM` right-positive, `aheadM`, `dyM`), miss vector side (`missSideM`), the rule's and the commanded turn, turn reversals, heading change, bank at onset and at contact, and altitude change. |
| `passes` | Closest approach of every pass inside 150 m, split by side, with counts under 10/20/50 m and p10/p50. |

## Caveats

- The commanded turn is read through a pass-through wrapper on each fighter's `computeGuidance`; it records the heading argument and returns the original result unchanged.
- Logs, contacts and hull totals repeat exactly across frame rates. Per-frame pass sweeps can differ by one pass near a bucket edge, because a 30 FPS frame interpolates over twice the distance.
