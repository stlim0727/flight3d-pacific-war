# Retrospective: CV-6 post-trap troubleshooting

This session fixed several adjacent defects, but repeatedly failed to prove that
the user-visible symptom was fixed. That is the main process failure.

## Technical causes missed

- **Tail sink:** the F6F's generated body-contact tail point was at
  `y ≈ +0.594`, while the actual tail-wheel hub is around `y ≈ -0.8`. The
  fuselage tail was supporting the aircraft before the tail wheel could touch.
  This was not measured until late in the session.
- **No takeoff / slow movement:** the trapped release restored the pre-mission
  throttle, which was zero, so the aircraft was left without usable power.
- **Mobile throttle:** mission acquisition disabled
  `touchControls.throttleActive`; release did not restore it. This mattered
  because the reported environment was mobile Chrome.
- **Post-trap control handoff:** earlier releases restored stale input-lock and
  trim state. Those were real bugs, but not sufficient to explain everything
  the user saw.
- **Mission completion flow:** the AI challenge completes and enters a scored
  or frozen state. "Controls are technically enabled" was incorrectly treated
  as equivalent to "the game is continuing as a free-flight sortie."
- **Deck-relative friction:** the heavy dragged feeling was initially suspected
  to be wheel friction computed in world coordinates. Flight3d already contains
  the deck-relative fix in `flightsim-core` commit `a0ba121`. The final
  renderless trace with correctly installed dependencies shows deck-relative
  speed staying near `0.25 m/s`, so the original world-frame friction drag is
  not the remaining cause.
- **Post-trap attitude:** after a trap the F6F settles at a high nose-up
  attitude (~22° at trap, ~13–14° while stationary). With gear down and thrust
  along the body axis, the aircraft can remain near carrier speed even when
  throttle is advanced. This can still feel like being dragged. This was not
  distinguished from deck friction until the final renderless trace.
  A later force decomposition showed the gear contact force had an approximately
  `18 kN` rearward component, nearly cancelling the `18.7 kN` engine thrust.

## Why the problem was not identified or fixed reliably

- Optimized for making a plausible patch and PR instead of reproducing the
  user-visible behavior and proving it changed.
- Treated "sinking" and "cannot move" as single-cause bugs too early, when they
  were a stack of geometry, input, throttle, and mission-flow issues.
- Relied heavily on renderless seeded tests and source inspection. Those tests
  proved internal state changes, not that the live mobile scene looked or
  behaved correctly.
- Changed tests to match new assumptions too quickly, instead of adding
  symptom-level assertions.
- Merged PRs after CI passed, but CI passing only meant "no regressions
  detected," not "the reported symptom is fixed."
- Did not establish a reliable baseline: exact live bundle hash, scenario seed,
  mobile viewport, post-trap screenshots, and a telemetry dump.
- Chased deployment/version differences after each merge, which made the
  feedback loop noisier.
- Did not verify that the renderless harness was using the intended installed
  dependency version. A stale `node_modules` symlink made an early drag trace
  reproduce an old physics package; after reinstalling from `package-lock.json`
+  the result showed deck-relative friction was already correct.

## What should have been done first

- Reproduce in the same browser class: mobile Chrome with touch controls.
- Capture after-trap telemetry every 0.5–1 s:
  - `gameFlow.state`
  - `pilotArena.active` / `pilotArena.record.status`
  - throttle, brake, parking brake, input blocked
  - gear state and wheel compression
  - body contacts
  - world velocity and deck-relative velocity
  - deck surface sample
  - aircraft Y and tail-contact clearance
- Take a screenshot sequence from touchdown through 10 seconds after the trap.
- Compare the live bundle marker and catalog commit before and after each patch.
- Verify dependency resolution in the harness:
  - `readlink -f node_modules/@stlim0727/flightsim-core`
  - presence of `getSurfaceVelocity` in the installed `LandingGear.js`
  - installed package commit matching `package-lock.json`
- Require concrete symptom-level acceptance:
  - tail visibly above the deck
  - tail wheel grounded
  - throttle input changes engine output, airspeed, and ground speed
  - aircraft can accelerate along the deck
  - deck-relative speed stays near zero during carrier-speed travel
  - post-trap pitch/attitude is recorded and compared against a known
    takeoff-ready attitude
- Ship one hypothesis at a time and verify the symptom disappears before
  merging.

## Bottom line

The earlier PRs fixed real defects, but they were overclaimed as final fixes.
The reliable lesson is to establish a live post-trap diagnostic loop before
patching, rather than relying on source-level inference.

## Renderless verification result (current main)

A renderless seeded trap followed by a manual throttle-up segment produced:

- trap succeeded at tick 3635 with gear down, throttle 0.25, controls enabled
- at trap, aircraft velocity exactly matched carrier velocity
  (`-11.317768 m/s` x), deck-relative velocity was zero
- with the corrected installed physics package, deck-relative speed stayed
  around `0.24–0.28 m/s` over the next 5 seconds instead of increasing to
  `6+ m/s`
- aircraft stayed at carrier speed (~11.3 m/s) and did not accelerate, despite
  engine thrust near `18.7 kN`
- post-trap pitch was ~22° at trap and ~13–14° thereafter, so thrust was largely
  vertical rather than along the deck
- gear force decomposition showed an approximately `18 kN` rearward component,
  nearly equal and opposite to engine thrust. This is not wheel rolling
  resistance: the remaining body-support geometry still has the tail hull patch
  touching the deck. Body-support sliding friction uses `muSlide ≈ 0.45`, while
  wheel rolling resistance is only `0.02`, so a lightly loaded hull patch can
  produce several kN of drag. At F6F weight, full-weight sliding friction would
  be about `24 kN`, so an ~`18 kN` rearward load is plausible while the tail
  patch carries a large share of the vertical load.

Conclusion: current `main` no longer has the original world-frame wheel-friction
drag. The remaining failure to accelerate is dominated by body-support contact:
the tail hull patch is still touching the deck and applying high-friction
sliding resistance. The nose-high attitude increases this by loading the tail,
but ordinary wheel rolling friction is far too small to explain the measured
force. It is not the arrestor wire.
