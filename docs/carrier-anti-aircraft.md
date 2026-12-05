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
acquires the nearest eligible hostile, waits through its reaction delay, slews
the mount toward a lead solution, and fires short bursts only after the sight
settles. The lead solution advances the target by projectile flight time and
aims above it to compensate gravity; seeded aim error keeps the shot from being
perfect. The scene script reads the gunner's heading and pitch and turns the
displayed mount to match.

Rounds use the same ballistic projectile model as aircraft guns: finite muzzle
velocity, drag, gravity, lifetime and swept-path hit tests. A round damages an
aircraft only after it actually reaches the target; bursts never apply damage
at the firing instant. Hits still flow through Flight3D's shared localized
damage path. Batteries skip aircraft at 80% global damage.

| Carrier | Range | Burst interval | Muzzle velocity | Hit radius | Aim error |
| --- | ---: | ---: | ---: | ---: | ---: |
| Enterprise | 6,000 m | 0.5 s | 900 m/s | 12 m | 0.15° |
| Akagi | 4,800 m | 0.75 s | 880 m/s | 11 m | 0.25° |

Aircraft manifests define incoming damage with `aircraft.damageMultiplier`
and per-fuselage-hit ignition probability with `aircraft.fuelFireChance`.
Weapon mounts define projectile speed in m/s with `muzzleVelocityMps`, and
use the dimensionless `gravityScale` in projectile flight and the gunsight.
The Zero's cannon and nose machine guns have separate ammunition counts.
