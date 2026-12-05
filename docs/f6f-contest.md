# F6F pilot contest

Submit the raw URL of a self-contained JavaScript module up to 16 KiB. Start
from [the example entry](../examples/f6f-contest-entry.mjs). Use a commit SHA in
the URL so the entry can be replayed later. The evaluator can use the result's
SHA-256 as its public entry ID and keep the URL private. The URL itself reveals
the hosting account.

## Run a replay

Use Node 22.23.2 and install dependencies in the contest-enabled Flight3d checkout.
From the Pacific War pack checkout, point `FLIGHT3D_CORE_DIR` at that checkout.

```sh
export FLIGHT3D_CORE_DIR=/absolute/path/to/flight3d
node scripts/f6f-contest.mjs
node scripts/f6f-contest.mjs --file examples/f6f-contest-entry.mjs
node scripts/f6f-contest.mjs https://raw.githubusercontent.com/ACCOUNT/REPO/COMMIT/entry.mjs
node scripts/f6f-contest.mjs --file examples/f6f-contest-entry.mjs --scenario deck-scramble
```

The first command runs the stock pilot. If your environment requires an HTTPS
proxy, run Node with `NODE_USE_ENV_PROXY=1`. `--sha256 HEX` verifies the loaded
source against a prior result. Replays use the published scenario's seed and
fixed simulation step for 600 simulated seconds. Record both repository
commits alongside scores for reproducibility. Compare Val bomb releases,
gun hits before release, aircraft losses, and ammunition expenditure on the
same scenario and build. Hits before release include hits on Vals that never
released. The report contains the entry digest and omits the submission URL.

## ABI version 1

The example exports all six required functions. `create({ abiVersion, slot },
seed)` returns mutable state private to an individual aircraft. `slot` is
the zero-based pilot slot and `seed` is a deterministic per-aircraft integer.
The runner calls `step(state, { sample, timeSec }, observation)` on the
simulation's 0.2-second pilot samples when the aircraft can fight and squadron
separation or regrouping does not take precedence. Calls can have gaps. Use
`timeSec` for elapsed simulation time. Implement `event`, `snapshot`,
`restore`, and `dispose` as in the example. The evaluator uses `dispose`
for teardown and does not checkpoint between steps.

| Observation field | Meaning |
| --- | --- |
| `own.position`, `own.velocity` | World-space XYZ in meters and meters per second. +Y is up. |
| `own.heading`, `own.iasKnots` | Heading in radians, zero along −Z and +π/2 along +X. Indicated airspeed in knots. |
| `contact` | Last selected perceived contact or `null`. Fields are `key`, `position`, `velocity`, `ageSec`, `fresh`, and `strikePending` as of the observation. Extrapolate a stale contact using elapsed time at your discretion. |
| `mode` | Current stock guidance mode. |
| `baseline` | Stock `heading`, `altitude`, `speed`, and `bankLimit` in the units below. |

Return a plain JSON object with any subset of these fields. Omitted fields
keep the stock command. Return `{}` to keep every stock command.

| Output field | Units and valid values |
| --- | --- |
| `heading` | Radians in [−π, π], same convention as input. |
| `altitude` | Meters in [0, 10000], subject to terrain clearance. |
| `speed` | Desired speed in m/s in [35, 180]. |
| `bankLimit` | Degrees in [5, 70], capped by the aircraft profile. |
| `holdFire` | Boolean. `true` vetoes firing for this sample. The stock sight and trigger decide whether to fire. |

The downloaded module runs inside QuickJS WebAssembly with bounded source,
messages, memory, stack, and guest execution time. It has no imported modules,
network, filesystem, host objects, wall clock, or unseeded random number
generator. The runner accepts HTTPS file URLs on `raw.githubusercontent.com`
with redirects disabled. An invalid command, guest error or execution timeout
fails the replay with a nonzero exit code. The simulation owns perception,
collision avoidance, flight physics, damage and weapons.
