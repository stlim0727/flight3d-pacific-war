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
- Require concrete symptom-level acceptance:
  - tail visibly above the deck
  - tail wheel grounded
  - throttle input changes engine output, airspeed, and ground speed
  - aircraft can accelerate along the deck
- Ship one hypothesis at a time and verify the symptom disappears before
  merging.

## Bottom line

The earlier PRs fixed real defects, but they were overclaimed as final fixes.
The reliable lesson is to establish a live post-trap diagnostic loop before
patching, rather than relying on source-level inference.
