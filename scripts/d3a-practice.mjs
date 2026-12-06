import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { loadPack, createCombat, scenarioByName } from './renderless-replay.mjs';
import { create, step } from '../src/d3aFormationPilot.js';

const core = resolve(process.env.FLIGHT3D_CORE_DIR ?? '../flight3d');
const fromCore = file => import(pathToFileURL(resolve(core, file)).href);
const { Vector3, Quaternion, Euler } = await fromCore('node_modules/three/build/three.module.js');
const { BanditFlightModel } = await fromCore('src/weapons/BanditFlightModel.js');
const { pack, unregister } = await loadPack();
const dt = 1 / 120;

function flightProbe(config, slot, spawnM, speed) {
  const position = new Vector3(-slot * 43, spawnM, 0);
  const velocity = new Vector3(0, 0, -speed);
  const model = new BanditFlightModel(position, velocity, { aircraftConfig: config });
  const guest = create({ slot, course: 0, speed });
  const attitude = new Euler(0, 0, 0, 'YXZ');
  const reference = { position: { x: 0, y: 0, z: -8000 } };
  let diveEntry = null;
  let minimumClearanceM = position.y;
  let settledTicks = 0;
  let settledSec = null;
  for (let tick = 0; tick < 95 / dt; tick++) {
    if (tick % 24 === 0) {
      attitude.setFromQuaternion(model.quaternion);
      const command = step(guest, tick, {
        own: { position, velocity, angularVelocity: model.angularVelocity,
          heading: -attitude.y, pitch: attitude.x, bank: -attitude.z,
          alpha: model.aero.alpha, beta: model.aero.beta },
        reference,
        payloadAvailable: true,
      });
      model.applyCommand(command);
      if (guest.phase === 'dive' && diveEntry === null) {
        diveEntry = { timeSec: tick * dt, altitudeM: position.y, verticalSpeedMps: velocity.y };
      }
      if (command.release) break;
    }
    if (guest.phase === 'ingress') {
      const settled = Math.abs(position.y - (1500 + 15 * slot)) <= 20 && Math.abs(velocity.y) <= 1;
      settledTicks = settled ? settledTicks + 1 : 0;
      if (settledTicks === 3 / dt) settledSec ??= (tick - settledTicks + 1) * dt;
    }
    model.step(dt, 0, position.y);
    minimumClearanceM = Math.min(minimumClearanceM, position.y);
    if (position.y <= 0) break;
  }
  return { slot, spawnM, diveEntry, minimumClearanceM, settledSec };
}

try {
  const formation = scenarioByName(pack, 'carrier-defense').formations.find(f => f.aircraftId === 'd3a1-val');
  const config = pack.aircrafts.find(a => a.id === formation.aircraftId).config;
  const { AirToAirMissileSystem } = await createCombat();
  const speed = formation.start.speedKnots * 0.514444;
  for (const factor of [0.9, 1, 1.1]) {
    const spawnM = Math.round(formation.start.altitudeM * factor);
    const rows = Array.from({ length: formation.count }, (_, slot) => flightProbe(config, slot, spawnM, speed));
    console.log(JSON.stringify({ experiment: 'unarmed-altitude', spawnM, rows }));
  }

  const trials = [];
  for (const seed of [17, 72, 103]) {
    for (let slot = 0; slot < 8; slot++) {
      const combat = new AirToAirMissileSystem({ banditCount: 0 });
      const world = {
        active: false, playerBombsActive: true, onGround: false, playerAircraftId: formation.aircraftId,
        position: new Vector3(slot * 2, 60, 0),
        velocity: new Vector3(Math.sin(seed + slot) * 0.5, 0, -12),
        quaternion: new Quaternion(), terrainHeight: () => 0,
      };
      assert.ok(combat.releasePlayerBomb(world));
      const stream = [];
      for (let time = 0; time < 10; time += dt) stream.push(...combat.update(dt, world));
      const [release, impact] = stream;
      assert.equal(stream.length, 2);
      assert.equal(release.type, 'bombRelease');
      assert.equal(impact.type, 'bombImpact');
      assert.equal(release.bombId, impact.bombId);
      assert.equal(impact.position.y, 0);
      trials.push({ seed, slot, dropId: `${seed}-${slot}-${release.bombId}`,
        release: { timeSec: release.timeSec, position: release.position },
        impact: { timeSec: impact.timeSec, position: impact.position, surface: impact.water ? 'water' : 'ground' },
        displacement: impact.position.clone().sub(release.position) });
    }
  }
  const spreadM = Math.max(...trials.flatMap(a => trials.map(b =>
    Math.hypot(a.displacement.x - b.displacement.x, a.displacement.z - b.displacement.z))));
  console.log(JSON.stringify({ experiment: 'inert-practice', spreadM, trials }));
} finally {
  unregister();
}
