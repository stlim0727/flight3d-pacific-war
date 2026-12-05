# Carrier anti-aircraft fire

## The retired `guard` token

Carrier Defense releases up to #96 ran a board raid: `src/carrierDefense.js`
displayed Flight3d's `CarrierRaid` board. Its deck stations played `guard`
tokens. A `guard` token was a board abstraction, not gunfire:

- A deck station played the token on a raider's fourth two-second board turn.
  The outcome was a die roll (`draw(4) === 0`), decided when the token was
  played.
- On the next turn a successful token marked the raider `intercepted`. The
  script then dropped the D3A display model. It showed no explosion or fall.
- The token fired no rounds and changed no aircraft's `damage` or `alive`
  state. It bypassed the gun path (`bulletHit` → `_damageTarget`) and the
  collision path (`aircraftContact` → `_damageTarget`).

Since #97, every D3A in Carrier Defense and Deck Scramble is a real piloted
aircraft. Fighters shoot it down through the shared damage path, which emits
`damage`, `detonation` and `kill` events for the hit and the shoot-down. Deck Scramble still declares a
`defend-vessel` objective, but because a pack pilot flies the strike, Flight3d
creates its `CarrierRaid` in launch-only mode, with no raiders and no `guard`
tokens. No published scenario reaches the `guard` path.

The pack therefore no longer ships `src/carrierDefense.js`,
`scripts/build-carrier-defense-models.py`, or the models that only the board
used (`enterprise-aa-battery`, `f6f-deck`, `raid-payload`, `d3a-bomb-salvo`,
`d3a-level-flight`, `d3a-dive-flight`). Catalogs published before #97 pin
those files at their own commits and keep working.

## Carrier batteries

Each mount has an autonomous gunner instead of a fixed, hitscan turret. It
scores eligible hostiles by predicted closest approach, so a nearby closing
aircraft outranks a farther aircraft already departing. It then waits through
its reaction delay, slews toward a lead solution, and fires short bursts only
after the sight settles. The lead solution advances the target by projectile
flight time and aims above it to compensate gravity; seeded aim error keeps
the shot from being perfect. Assignments are spread across a vessel's mounts
so simultaneous threats meet a fire screen rather than every gun stacking on
one aircraft. The scene script reads the gunner's heading and pitch and turns
the displayed mount to match, then draws a short tracer beam in the 3D scene
for each burst it observes; the bright segment travels outward from the muzzle
instead of remaining as a static beam. One cue is emitted per observed burst,
up to the core's 64-cue budget, so a full two-carrier salvo is visible.

Rounds use the same ballistic projectile model as aircraft guns: finite muzzle
velocity, drag, gravity, lifetime and swept-path hit tests. A round damages an
aircraft only after it actually reaches the target; bursts never apply damage
at the firing instant. Hits still flow through Flight3D's shared localized
damage path. Batteries skip aircraft at 80% global damage.

The declared outfits follow the Midway 1942 fit, counting one mount per
emplacement and one barrel per gun tube:

| Carrier | AA/DP outfit | Mounts | Barrels |
| --- | --- | ---: | ---: |
| USS Enterprise | 8× 5"/38 single, 4× 1.1"/75 quadruple, 32× 20 mm single | 44 | 56 |
| IJN Akagi | 6× 120 mm twin, 14× 25 mm twin | 20 | 40 |

Akagi's count excludes the 200 mm guns carried for surface action. Enterprise's
20 mm figure follows the 32-gun Midway study; the April 1942 refit table lists
30 guns, which would give 42 mounts and 54 barrels. The earlier eight mounts
were a representative sample equal to Enterprise's 5"/38 mount count.

Each mount declares `barrels`; Flight3D creates one ballistic port per barrel
and divides the mount's aggregate rate of fire between them. Per-hit damage is
scaled by caliber and mount count so that the full outfit stays near the
previous representative battery's overall lethality rather than multiplying
it by 44 or 20.

| Mount | Range | Burst interval | Muzzle velocity | Hit radius | Aim error |
| --- | ---: | ---: | ---: | ---: | ---: |
| Enterprise 5"/38 single | 8,000 m | 2.5 s | 820 m/s | 14 m | 0.45° |
| Enterprise 1.1"/75 quadruple | 6,000 m | 2.0 s | 820 m/s | 10 m | 0.35° |
| Enterprise 20 mm single | 3,500 m | 0.5 s | 844 m/s | 6 m | 0.60° |
| Akagi 120 mm twin | 7,500 m | 3.0 s | 840 m/s | 12 m | 0.55° |
| Akagi 25 mm twin | 4,500 m | 0.75 s | 900 m/s | 7 m | 0.50° |

Aircraft manifests define incoming damage with `aircraft.damageMultiplier`
and per-fuselage-hit ignition probability with `aircraft.fuelFireChance`.
Weapon mounts define projectile speed in m/s with `muzzleVelocityMps`, and
use the dimensionless `gravityScale` in projectile flight and the gunsight.
The Zero's cannon and nose machine guns have separate ammunition counts.
