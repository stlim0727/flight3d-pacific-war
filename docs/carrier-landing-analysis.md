# CV-6 carrier landing: bolters, approach fluctuation, and Flight3d #1185

Analysis only — no flight code is changed here. Prepared 2026-12-01.

## 1. Executive summary

- A `bolter` is a trap-judge failure, not a JavaScript error. It happens when the
  F6F touches down inside the arrestor zone but leaves it before arrestment
  stops the aircraft. The zone is 60 m long; at 135 kt the aircraft needs about
  46 m to stop, so only touchdowns in roughly the aft 14 m of the zone succeed.
- With sensor noise on (Pilot Arena / `mild-disturbance-v1` default), a 22-seed
  sweep produced **4 traps, 7 bolters, 12 `touchdown-outside-arrestor-zone`**.
  With noise off, every tested seed trapped. The seeded repo test only proves
  the noiseless case.
- The noisy touchdown scatter comes from the human-limited pilot's longitudinal
  controller: 0.2 s decisions, one-period command delay, noisy VSI/glide/altitude,
  and a `-650 fpm` target-VSI clamp. Pitch and altitude hunt even with noise off.
- Flight3d issue **#1185** is a *human-mode* F6F report, not an AI-pilot run. It
  shows the same longitudinal oscillation (pitch ~0.3–1.7°, ~3–4 s period) but
  ends in a crash landing, not a `bolter`. A hands-off reproduction with the
  reported build and normalized F6F config did **not** reproduce the sustained
  oscillation, so the source of that wobble is not established by the report.
- Profile-gain tuning (`rampSinkFpm`, `rampRangeM`, `glideslopeDeg`,
  `centerRateGain`, `approachKnots`) did not improve trap rate. Fixing the
  bolter path needs a structural change to the glide reference or arrestor
  engagement, not a gain tweak.

## 2. Evidence and revisions

| Item | Source |
| --- | --- |
| Addon adapter | `src/carrierMissionAdapter.js`, `addons/pacific/vessel/usn-carrier/addon.json`; the analyzed scenario was the removed `cv6-carrier-landing` manifest |
| Trap judge / pilot used in reproduction | Flight3d core commit `c748a666` (`src/arena/carrierTrap.js`, `src/pilot/examples/carrierLanding.js`) |
| Issue report build | Flight3d core commit `2fbdae19915a` |
| Integration test | `tests/carrierMissionAdapter.test.js`, run with `FLIGHT3D_CORE_DIR` pointed at a carrier-capable core checkout |
| Community report | Flight3d issue [#1185](https://github.com/stlim0727/flight3d/issues/1185) and its attached `flight3d-report-…zip` |

The current sibling core `HEAD` (`f6c0a7a7`) no longer contains the carrier pilot
module, so plain `npm test` cannot resolve the integration import; all headless
numbers below used a temporary extraction of `c748a666`. No browser/GPU run was
part of this analysis. Temporary harnesses were deleted after use.

## 3. Why every approach can end in `bolter`

### 3.1 Judge logic

`updateCarrierTrap()` in core `src/arena/carrierTrap.js` emits `bolter` when:

1. at first touchdown, `deckRelativeSpeedMps > maximumTouchdownSpeedMps` (78 m/s), or
2. after touchdown, `!inArrestorZone && forwardProgressM > maximumBolterDistanceM` (15 m)
   while the aircraft has not stopped.

Other failures (`touchdown-outside-arrestor-zone`, `hard-touchdown`,
`unstable-touchdown`, `bounce`, `left-deck`) are separate reasons.

### 3.2 Arrestor geometry and energy

CV-6 declares `arrestorZone: { minZ: 45, maxZ: 105, decelMps2: 35 }` in
`addons/pacific/vessel/usn-carrier/addon.json`.

- Approach speed: 135 kt IAS (~69.4 m/s); deck speed 22 kt (~11.3 m/s);
  deck-relative speed ≈ 57–58 m/s.
- Stopping distance at 35 m/s²: `57² / (2 × 35) ≈ 46 m`.
- Zone length: 60 m. Therefore touchdown must occur at `localZ ≥ ~91 m` to stop
  before `localZ = 45`.

The adapter applies deceleration only while `deckSurfaceAt()` reports
`inArrestorZone`, and only after `snapshot()` has observed
`grounded && inArrestorZone` (`src/carrierMissionAdapter.js:158-160`,
`:353-375`). Once the aircraft crosses the forward edge of the zone, the
decelerating force disappears and the judge sees a high-speed, forward-progress
exit — a `bolter`.

### 3.3 Measured endpoints

Seed sweep, `environmentProfile: mild-disturbance-v1` (noise on):

| seed | final `localZ` | `forwardProgressM` | deck-relative speed | reason |
| --- | --- | --- | --- | --- |
| 2 | 44.9 m | 23.8 m | 39.9 m/s | `bolter` |
| 4 | 33.9 m | 15.4 m | 54.1 m/s | `bolter` |
| 11 | 45.0 m | 44.1 m | 15.9 m/s | `bolter` |
| 7 | 45.6 m | 48.4 m | 0 m/s | `trapped` |

Across 22 seeds (`20787`, `7`, `42`, `1..20`): **4 trapped / 7 bolter /
12 `touchdown-outside-arrestor-zone`**. Pilot Arena's daily seed at report time
(2026-11-30), `20787`, produced `touchdown-outside-arrestor-zone` at
`localZ 122.2`; the same seed with `calm-debug-v1` trapped at `localZ 47.2`,
relative speed 0.

Noise off (seeds `1,2,3,7,11,42`, plus seed 7 with a 15° carrier heading
offset): all trapped. This explains why the seeded repo test is green while
Pilot Arena runs fail: it passes `environmentProfile: 'calm-debug-v1'` and
`noise: false` (`tests/carrierMissionAdapter.test.js:122-124`), whereas the
adapter defaults noise to on unless that profile is used
(`src/carrierMissionAdapter.js:37`).

### 3.4 Gain tuning did not fix it

Same 22 noisy seeds, one changed setting at a time:

| change | trapped / 22 |
| --- | --- |
| baseline | 4 |
| `rampSinkFpm: -500` | 1 |
| `rampSinkFpm: -200` | 2 |
| `rampRangeM: 60` / `30` | 0 / 0 |
| `rampSinkFpm: -200, rampRangeM: 60` | 0 |
| `glideslopeDeg: 3` / `4` | 1 / 2 |
| `approachKnots: 125` | 4 |
| `centerRateGain: 0.5` | 4 |

Lateral gain reduction changes nothing; vertical changes mostly produce harder
or earlier touchdowns. The trap window is set by geometry and touchdown-point
dispersion, not by the lateral PD gains.

## 4. Why the plane fluctuates on approach (AI pilot path)

Core `src/pilot/examples/carrierLanding.js` (revision `c748a666`) is a
human-limited PD controller with 0.2 s decisions and one-period command delay:

```
elevator = (targetVsi - vsi) * 0.00045 - pitchRate * 0.035
targetVsi (groove) = clamp(glideVz * 196.85, -650, 100)   // fpm
centerTargetBank = -0.12*centerline - 0.9*centerRate - 0.08*headingError   // ±7°
```

`targetVsi` is clamped to −650 fpm although a 3.5° slope at 135 kt needs about
−835 fpm. `pitchRate` and `centerRate` are derived from 0.2 s-apart sensor
samples with a 0.6 s rate filter, while `PilotPerception` adds correlated noise
(IAS ±1 kt, VSI ±30 fpm, altitude ±3 ft, pitch/roll ±0.2°, centerline ±0.5 m,
glide ±0.12°; AR(1) ρ ≈ 0.82 over 0.2 s) and the manifest declares a 24-tick
reaction delay plus 24-tick decision period.

Measured with the diagnostic harness:

| signal | noise off (seed 7) | noise on (seed 2) |
| --- | --- | --- |
| centerline SD | 0.211 m | 0.449 m |
| roll SD | 0.032° | 0.383° |
| glide-error SD | 0.179° | 0.239° |
| aileron command SD | 0.001 | 0.024 |
| elevator command SD | 0.145 | 0.097 |
| VSI SD | 272 fpm | 164 fpm |

Even with noise off, pitch alternated 0.34° → 1.91°, VSI −622 ↔ −689 fpm, and
radio altitude 146–319 ft around the nominal 3.5° path. That longitudinal
hunting disperses the touchdown point by tens of meters; the noisy case crosses
the narrow arrestor window and produces the failures in section 3.

## 5. Flight3d issue #1185 — human-mode report

Issue text: “f6f fluctuate during carrier landing approach”. The attached report
contains `report.json`, `full-report.json`, and a cockpit screenshot.

| field | value |
| --- | --- |
| feedback | `fluctuate`, severity `major` |
| build | `2fbdae19915a` |
| page | `https://stlim0727.github.io/flight3d/` |
| place label | `CV-6 Carrier Landing Demo` |
| aircraft / pilot mode | `f6f-hellcat` / **`human`** |
| scenario (report field) | `cruise` |
| duration | 22.45 s, 113 samples |
| start | 260 ft, 135 kt, heading 270° |
| end | on deck, 59 ft, 57 kt, gear collapsed, `belly` + `nose` body contacts |
| peak g | 3.32 at t = 20.7 s |

The samples show a longitudinal oscillation: pitch cycles roughly 0.34° →
1.73° with a ~3–4 s period, g swings 0.91–1.14; roll stays under 0.1° and
heading stays near 270°. It ends in a hard landing with collapsed gear and body
contact, not a `bolter` judge result. No MissionRunner record or adapter
diagnostics are present, so this is not the AI-pilot flight from sections 3–4.

Hands-off reproduction on the reported build with the normalized F6F descriptor
(`massKg 5528`, derived `Iyy 48304 kg·m²`, `solveTrim`: trim `3.042°`, α
`3.830°`, throttle `0.432`) settled at pitch ≈ 2.2° within about 1 s and showed
no sustained cycle over 20 s. Therefore the descriptor and its inherited
stability defaults do **not** reproduce the wobble alone.

Evidence strength:

- **Proven:** human mode, longitudinal-only oscillation, crash ending, no AI
  record in report; hands-off airframe is stable in the same configuration.
- **Inferred, not proven:** human elevator input, or residual controller/trim
  state after a mission takeover, excited the oscillation. The report has no
  control-input channel, so this cannot be settled from the attachment.

Related calibration gap worth fixing regardless: the F6F descriptor declares
only `cd0Clean`, `claPerRad`, `oswaldEfficiency`, `alphaStallDeg` and gear
geometry. It leaves `meanChordM`, `tailArmM`, `cm0`, `cma`, `cmQ` and `cmDe` at
library defaults sized for a much larger airframe (`meanChordM 3.99`,
`Cma −0.85`, `Cmq −15.5`). This affects handling fidelity; it is not proven to
be the #1185 cause.

## 6. Separate finding: adapter URL contract

The published scenario manifest carries
`"url": "../../../../src/carrierMissionAdapter.js"`, while core
`addonContract.validateAddonManifest()` and `addonMissionAdapterLoader.js`
require `/^https:\/\//`. Core tests normalize manifest URLs before validation,
so the mismatch is hidden there. If the deployed core enforces that contract on
pack activation, the symptom would be an activation/load error
(`missionAdapter.url must be an https URL`, `mission-adapter-fetch-failed`, or
`mission-adapter-checksum-mismatch`) rather than a flight-path oscillation.
Not observed in issue #1185; listed here so it is not lost.

## 7. Fix plan

Ordered by risk and evidence strength.

### Phase 1 — stop mission state leaking into manual flight (this repo)

`src/carrierMissionAdapter.js`: `prepare()` changes pitch trim, throttle, gear,
flaps, spoilers and wind; `release()` restores only control-disable flags and
brakes. Save the affected fields at `prepare()` and restore them in `release()`.
Acceptance: after `release()`, every changed field equals its pre-mission value;
`npm test` remains green.

### Phase 2 — instrument future reports (core)

Add `elevator`, `aileron`, `rudder`, `throttle`, `pitchTrim`, `pitchRateDegS`
and the active wind vector to report samples. Acceptance: the next `fluctuate`
report distinguishes input-driven from airframe-driven oscillation.

### Phase 3 — calibrate F6F longitudinal handling (this repo)

Declare F6F-specific `meanChordM` (≈ 31 / 13.06 ≈ 2.37 m), `tailArmM`, `cm0`,
`cma`, `cmQ`, `cmDe` and explicit inertia in
`addons/pacific/aircraft/f6f-hellcat/addon.json`; tune `elevatorSensitivity`.
Acceptance: 20 s hands-off at 135 kt settles within ±0.2° after 2 s; a 0.5 s
elevator pulse decays within 3 s; trap envelope unchanged.

### Phase 4 — widen the actual trap window (core + scenario)

The addon-only gain sweep failed. Fix the cause of touchdown dispersion:
reference the pilot's ball/glide to the arrestor zone instead of
`rangeToRampM`, or latch wire engagement so deceleration continues after zone
exit, or move/widen the arrestor zone. Acceptance: with noise on, at least 18
of the 22 seeds used above finish as `trapped`; no increase in hard landings.

### Phase 5 — verification

Run the seeded integration test, the 22-seed sweep with noise on, the calm-mode
sweep, and a browser/GPU carrier run with manual takeover. Re-run the exact
report conditions (CV-6 start, 135 kt, heading 270, human control, 22 s) and
compare the pitch trace with #1185 before closing that issue.

## 8. Verification already performed

- `FLIGHT3D_CORE_DIR=<c748a666 extraction> npm test` → **7 passed / 0 failed**.
- 22-seed noisy sweep → 4 trapped / 7 bolter / 12 touchdown-outside-zone.
- 8 calm runs (6 seeds, the report-time daily seed, and a 15° heading-offset
  case) → all trapped.
- Two tuning sweeps, 11 configurations total → baseline among the best (4/22).
- Hands-off F6F longitudinal run on core `2fbdae19915a` → stable, no reproduced
  #1185 oscillation.
- Issue #1185 report zip downloaded and parsed; 113 samples inspected.

No repository source files were changed by the analysis itself.

## 9. Implemented fix (2026-12-01)

- `src/carrierMissionAdapter.js`: `prepare()` now snapshots the aircraft's
  pre-mission trim, throttle, gear, flaps, spoilers, reverser, wind and control
  state; `release()` restores it. Manual takeover no longer inherits approach
  trim/configuration. This addresses the most plausible session-state
  contributor to #1185; the report cannot prove that it was the cause.
- `scripts/build-manifests.mjs`, generated CV-6 manifest and `catalog.json`:
  arrestor zone widened from `minZ 45 / maxZ 105` to `minZ 20 / maxZ 120`
  (100 m), keeping `decelMps2 35`. This gives noisy approaches enough deck to
  stop instead of leaving the zone at 40+ m/s.
- `tests/carrierMissionAdapter.test.js`: new test asserts that trim, throttle,
  flaps, spoilers, gear and wind are restored on release.
- Regenerated the scenario manifest and catalog after the adapter source commit:
  the published `missionAdapter.sha256` now matches the source, so
  checksum-validated loading accepts the updated adapter. A regression test
  asserts this equality.

Measured effect on the same 22 noisy seeds: **13 trapped / 4 bolter /
6 `touchdown-outside-arrestor-zone`**, up from 4 / 7 / 12. The calm-mode trap
test and heading-offset case still pass. `npm test` with the carrier-capable
core revision: **9 passed / 0 failed**.

Not implemented here: F6F stability-coefficient calibration (no validated
target values; hands-off run was already stable), flight-report control-input
instrumentation, and a core-side glide-reference change. Those remain phases 2
and 3 in the plan above and need changes in the Flight3d core repository.

## 10. Issue #39 — apparent scale and post-trap drift (2026-12-01)

Report `755f8091-…` (`buildCommit 3cb5e9756dc6`, F6F, `pilotMode: ai`, 26.84 s)
contains two complaints: “the aircraft looks too large beside the carrier deck;
is the scale accurate?” and “after a successful trap the aircraft seems to be
dragged backwards.”

### 10.1 Scale is correct now; manifest width was not

- F6F GLB world bounds: `13.06 × 4.416 × 10.105 m`, matching the declared
  `wingspanM 13.06` and `lengthM 10.24`.
- CV-6 GLB cross-section at deck height is about `34 m` wide, matching the
  historical Yorktown-class flight deck (`33.37 m`), not the hull waterline
  (`25.34 m`). Source: [Yorktown class specifications](https://naval-encyclopedia.com/ww2/us/yorktown-class-aircraft-carriers.php).
- The published vessel manifest had those two values reversed in effect:
  `beamM 33.4` used the flight-deck width, while `flightDeck.widthM 26.2` used
  a waterline-beam-sized value for the collision surface. Changed to
  `beamM 25.34` and `flightDeck.widthM 33.37`; regenerated manifests and
  catalog. F6F wingspan is 39% of the deck width, which is historically right.
  The chase camera (`chaseDistance 16 m`, `chaseHeight 4 m`) makes the aircraft
  look larger than that ratio in a close screenshot.

### 10.2 Post-trap drift is a core ground-friction bug

| time (s) | world x (m) | IAS (kt) | reading |
| --- | --- | --- | --- |
| 21.0 | -1395.28 | 22.87 | deck-relative stop: aircraft moving with carrier |
| 23.8 | -1427.09 | 21.98 | still locked to 22 kt carrier speed |
| 24.0 | -1429.36 | 22.32 | trap confirmed; adapter released (~3 s of `stopTicks`) |
| 26.8 | -1439.19 | 0.26 | world speed ~0, carrier still ~11.3 m/s |

From 21.0–23.8 s the aircraft covers 31.81 m in 2.8 s (11.36 m/s), equal to
the carrier's 22 kt. That is correct arrested motion. After mission release,
`LandingGear` derives wheel contact velocity from `sim.linearVelocity` only, so
rolling friction pulls the airframe to zero world velocity. The carrier keeps
moving, and the aircraft slides aft relative to the deck. The adapter's
deck-relative compensation (`src/carrierMissionAdapter.js:407-433`) runs only
while MissionRunner owns physics; `release()` ends it.

Fix belongs in Flight3d core: pass the deck surface velocity into the gear
contact calculation (or retain an arrestor hold after mission result). No core
change is included here; the manifest width fix above is independent.

## 11. Rate-sensor bug and carrier pilot patch (2026-12-01)

`PilotPerception` exposes `pitchRateDegS` / `rollRateDegS` with 0.15°/s noise,
but the carrier adapter always reported 0. `MissionRunner` calls
`adapter.snapshot(tick)` both at a decision boundary and at the end of the
previous physics tick **with the same `tick`**. The adapter recomputed rates
from `previousAttitude` on every call, so the decision observation subtracted
two attitudes from the same instant. This is why the valley pilot's
sensor-rate pattern (`read(instruments.pitchRateDegS)` with finite-difference
fallback) could not be used by the carrier pilot.

`src/carrierMissionAdapter.js` now caches rates by tick: repeated snapshots at
the same tick reuse the last rates, and new ticks divide the attitude delta by
`(tick - previousAttitudeTick) * physicsDt`. Verified: decision observations
now carry real rates (e.g. 1.69, 2.94, 2.48°/s during the first approach
seconds) instead of 0.

`docs/carrier-pilot-rate-sensor.patch` applies the validated core-pilot change
(Flight3d `src/pilot/examples/carrierLanding.js`): use the low-noise sensor
rates with finite-difference fallback, as in `valley.js`, and convert glide
error into a path error in metres, as in `landing.js`, while keeping the F6F's
original gains and −650 fpm target clamp. Direct gain porting from the B738
pilot was tested and rejected: pitch SD rose from 0.76° to ~1.4° and traps fell
from 13/22 to 2/22.

Renderless comparison on build `2fbdae19915a` with the current addon files:

| pilot | traps / 22 noisy seeds | pitch SD (calm seed 7) | elevator SD (calm seed 7) |
| --- | --- | --- | --- |
| baseline carrier pilot | 13 | 0.763° | 0.145 |
| sensor rates only | 5 | 0.531° | 0.126 |
| sensor rates + path error (`carrier-pilot-rate-sensor.patch`) | **12** | **0.531°** | **0.126** |

The patch keeps trap rate statistically level while cutting pitch dispersion
~30%. It is delivered as a patch file because the Flight3d core checkout is a
separate repository with unrelated user work in progress; no core files were
modified here.
