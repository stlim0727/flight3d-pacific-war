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

Flight3D resolves each battery burst as seeded hit rolls against eligible
opposing AI aircraft. Each battery fires three rounds per burst. A hit adds
3.5% base aircraft damage and resolves shrapnel against the fuselage (50%),
left wing (15%), right wing (15%) or tail (20%). Batteries skip aircraft at
80% global damage. The carrier scene script draws the visual mount.

| Carrier | Range | Burst interval | Hit chance per round |
| --- | ---: | ---: | ---: |
| Enterprise | 6,000 m | 0.5 s | 7.5% |
| Akagi | 4,800 m | 0.75 s | 4% |

Aircraft manifests define incoming damage with `aircraft.damageMultiplier`
and per-fuselage-hit ignition probability with `aircraft.fuelFireChance`.
Weapon mounts define projectile speed in m/s with `muzzleVelocityMps`, and
use the dimensionless `gravityScale` in projectile flight and the gunsight.
The Zero's cannon and nose machine guns have separate ammunition counts.
