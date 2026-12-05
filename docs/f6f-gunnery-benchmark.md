# F6F gunnery benchmark

Use a Flight3d checkout with dependencies installed and run from the Pacific War
checkout. Export both repository commit IDs with results when comparing runs.

```sh
FLIGHT3D_CORE_DIR=/path/to/flight3d node scripts/f6f-gunnery-benchmark.mjs
FLIGHT3D_CORE_DIR=/path/to/flight3d node --test tests/f6fGunneryBenchmark.test.mjs
```

The JSON includes two benchmarks.

- **Fixed** runs the stock Hellcat cannon and impact-damage code at 120 Hz.
  Both aircraft are held at 900 m. A centered ballistic-sight burst is fired
  from the rear, 30° off the rear, and the side at 183 m and 305 m. The
  output reports rounds, impacts, hit zones and immediate accumulated damage.
  Delayed fire and wing failure are outside this fixed fixture.
- **Pursuit** uses the seeded 180 s Hellcat Pursuit 1v1 scenario. It reports
  the first actual burst time, rounds and impacts, plus signed yaw and pitch
  between the nose and the ballistic sight computed from the Val's actual
  position and velocity at first fire. Positive yaw is right and positive
  pitch is up. The trace does not feed the true-state sight to the pilot.

The distances are opening-fire checkpoints from the
[27 May 1945 F6F-5N vs Val report](https://dl.ndl.go.jp/pid/4015082)
and the [17 April 1945 F6F-5 vs Judy report](https://dl.ndl.go.jp/pid/4005726).
The Val remains the target in both fixed tests. The benchmarks record game
behavior and do not estimate historical hit counts. See
[Flight3d issue #1338](https://github.com/stlim0727/flight3d/issues/1338) for the
experiment results and limitations.
