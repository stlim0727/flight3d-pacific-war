# Downloaded asset credits

Files fetched from public, no-login sources and transcoded locally. Every entry
records the original URL, the author, and the license it was published under.
Re-check the license page before redistributing a build.

## Audio (`assets/audio/`)

Source audio came from Freesound **HQ preview** files (mp3), re-encoded to mp3
128 kbps 44.1 kHz stereo with `ffmpeg`, trimmed to the durations below. Previews
are the exact recording, only bitrate-reduced by Freesound.

| File | Duration | Original | Author | License |
| --- | --- | --- | --- | --- |
| `prop-plane-loop.mp3` | 20.0 s | [Propeller plane](https://freesound.org/people/Breviceps/sounds/515293/) | Breviceps | CC0-1.0 |
| `prop-plane-flyby.mp3` | 3.3 s | [Propeller plane flyby.flac](https://freesound.org/people/YuriNikolai/sounds/347973/) | YuriNikolai | CC-BY-4.0 |
| `aa-gun-burst.mp3` | 2.9 s | [antiair.ogg](https://freesound.org/people/PicassoCT/sounds/260939/) | PicassoCT | CC0-1.0 |
| `artillery-cannon.mp3` | 2.1 s | [GUNArtl_69thFieldArtilleryGun01](https://freesound.org/people/InMotionAudio/sounds/702245/) | InMotionAudio | CC0-1.0 |
| `flak-airburst.mp3` | 0.5 s | [Flak_Exp.wav](https://freesound.org/people/kantouth/sounds/104398/) | kantouth | CC-BY-4.0 |
| `bomb-falling.mp3` | 2.9 s | [Falling Bomb.wav](https://freesound.org/people/Daleonfire/sounds/506313/) | Daleonfire | CC0-1.0 |
| `bomb-explosion.mp3` | 8.0 s | [Explosion010.wav](https://freesound.org/people/klangfabrik/sounds/506211/) | klangfabrik | CC0-1.0 |
| `distant-blasts.mp3` | 12.0 s | [Distant Blasts.wav](https://freesound.org/people/DylanTheFish/sounds/455513/) | DylanTheFish | CC0-1.0 |
| `bomb-whistle-nc.mp3` | 15.0 s | [Bomb Whistle long.wav](https://freesound.org/people/chimerical/sounds/104551/) | chimerical | CC-BY-NC-4.0 |

`bomb-whistle-nc.mp3` is **CC-BY-NC-4.0** and stays out of any commercial build;
`bomb-falling.mp3` is the CC0 replacement for the same whistle cue.

Not fetched: [BOOM Library ZU-23-2](https://www.boomlibrary.com/sound-effects/free-sounds-zu-23-2/)
(70 WAV) — the page gates the archive behind a Mailchimp newsletter form, so it
needs a manual download. `artillery-cannon.mp3` covers the single-shot cue until
then.

## 3D models (`assets/models/`)

GLB files downloaded as-is (no re-export). All are CC0.

| File | Triangles | Notes | Author | License |
| --- | --- | --- | --- | --- |
| `bomb-lowpoly.glb` | 166 | [Bomb](https://poly.pizza/m/qGUAks6IHQ) — 0.82 m long, X-axis, nose at +X | Quaternius | CC0-1.0 |
| `aa-turret.glb` | 576 | [Turret](https://poly.pizza/m/mXKbcMPLSS) — barrel along +Z; its groups sit near (-2.0, 0.45, -1.5), so re-centre before mounting | Kenney | CC0-1.0 |
| `aa-cannon.glb` | 2 362 | [Cannon](https://poly.pizza/m/J15vlPVvKK) — 1.48 m, barrel along -Z, atlas texture | Quaternius | CC0-1.0 |

These are stylised low-poly stand-ins, not historical SC250/Type 96 replicas.
For the historically accurate meshes listed in the task (Sketchfab SC250JA, the
AA-gun collection, 40 mm Bofors), Sketchfab's download API returns
`401 Authentication credentials were not provided` without a token, so those
must be downloaded while signed in.

Scale guidance for the manifest: `bomb-lowpoly.glb` is 0.82 m along +X — scale
×3 and rotate -90° about Y for a 2.5 m bomb pointing along -Z. `aa-turret.glb`
is 0.9 m tall with the barrel towards +Z; rotate +90° about Y to aim along -Z
and subtract its (-2.0, 0, -1.5) group offset. `aa-cannon.glb` already points
along -Z.
