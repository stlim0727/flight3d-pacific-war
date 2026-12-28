import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function gitInfo(args, fallback) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim() || fallback;
  } catch {
    return fallback;
  }
}

function repoSlug(value) {
  const trimmed = String(value ?? '').trim().replace(/\/+$/, '').replace(/\.git$/, '');
  return (/(?:^|@|\/\/)github\.com[:/]([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)$/.exec(trimmed)
    ?? /^([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)$/.exec(trimmed))?.[1] ?? null;
}

function resolveRepo() {
  const explicit = process.env.ADDON_PACK_REPO || process.env.GITHUB_REPOSITORY;
  const slug = explicit ? repoSlug(explicit) : repoSlug(gitInfo(['remote', 'get-url', 'origin'], ''));
  if (!slug) throw new Error('Cannot determine GitHub repo; set ADDON_PACK_REPO=owner/repo');
  return slug;
}

const REPO = resolveRepo();
// Pin each executable resource to the commit that last changed its bytes.
const resourceCommit = relPath => execFileSync('git', ['log', '-1', '--format=%H', '--', relPath], { cwd: ROOT, encoding: 'utf8' }).trim();
const CHECK = process.argv.includes('--check');

function sha256File(relPath) {
  const bytes = fs.readFileSync(path.join(ROOT, relPath));
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

// Tier-0 resources require HTTPS. Hash the same committed bytes the URL serves.
function pinnedResource(relPath) {
  return {
    url: `https://raw.githubusercontent.com/${REPO}/${resourceCommit(relPath)}/${relPath}`,
    sha256: sha256File(relPath),
  };
}

function writeJson(relPath, data) {
  const full = path.join(ROOT, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify(data, null, 2)}\n`);
  if (CHECK) {
    if (!fs.existsSync(full) || !fs.readFileSync(full).equals(bytes)) {
      throw new Error(`Generated file differs: ${relPath}. Run npm run generate.`);
    }
  } else fs.writeFileSync(full, bytes);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function relativeFrom(manifestPath, target) {
  return path.posix.relative(path.posix.dirname(manifestPath), target);
}

const f6fGlb = 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb';
const f6fCockpitGlb = 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-cockpit.glb';
const a6m2Glb = 'addons/pacific/aircraft/a6m2-zero/assets/a6m2-zero.glb';
const d3aGlb = 'assets/d3a-single.glb';
const bombGlb = 'assets/models/bomb-lowpoly.glb';
const sbd3Glb = 'assets/sbd3-entity.glb';
const akagiGlb = 'addons/pacific/vessel/ijn-akagi-1942/assets/ijn-akagi-1942.glb';
const usnCarrierGlb = 'addons/pacific/vessel/usn-carrier/assets/usn-carrier.glb';
const boardJs = 'src/deckStatusBoard.js';
const steamJs = 'src/carrierSteamTrail.js';
const carrierPilotJs = 'src/carrierLandingPilot.js';
const midway4v4PanelJs = 'src/midway4v4Panel.js';
const midwayManifest = 'addons/pacific/region/midway-sea/addon.json';
const f6fManifest = 'addons/pacific/aircraft/f6f-hellcat/addon.json';
const a6m2Manifest = 'addons/pacific/aircraft/a6m2-zero/addon.json';
const d3aManifest = 'addons/pacific/aircraft/d3a1-val/addon.json';
const sbd3Manifest = 'addons/pacific/aircraft/sbd3-dauntless/addon.json';
const akagiManifest = 'addons/pacific/vessel/ijn-akagi-1942/addon.json';
const usnCarrierManifest = 'addons/pacific/vessel/usn-carrier/addon.json';
const cv6Manifest = 'addons/pacific/scenario/cv6-long-final/addon.json';

const f6fSha = sha256File(f6fGlb);
const f6fCockpitSha = sha256File(f6fCockpitGlb);
const a6m2Sha = sha256File(a6m2Glb);
const d3aSha = sha256File(d3aGlb);
const sbd3Sha = sha256File(sbd3Glb);
const akagiSha = sha256File(akagiGlb);
const usnCarrierSha = sha256File(usnCarrierGlb);
const boardSha = sha256File(boardJs);
const steamSha = sha256File(steamJs);
const carrierPilotSha = sha256File(carrierPilotJs);
const midway4v4PanelSha = sha256File(midway4v4PanelJs);

// Core PR #1439: samples are declared by the pack and verified by the host.
// The guest only emits the short name; no URL or digest crosses the sandbox.
const carrierAaSoundAssets = [
  { id: 'aa-gun-burst', ...pinnedResource('assets/audio/aa-gun-burst.mp3') },
  { id: 'flak-airburst', ...pinnedResource('assets/audio/flak-airburst.mp3') },
];

const carrierAaScript = {
  id: 'carrier-aa',
  kind: 'scenario-script',
  abiVersion: 1,
  ...pinnedResource('src/carrierAa.js'),
  capabilities: ['world.clock', 'world.vessels', 'world.aircraft', 'world.player', 'fx.emit', 'audio.playSound'],
};

const enterpriseAaGun = {
  muzzleVelocityMps: 900,
  roundsPerSecond: 8,
  projectileMassKg: 0.9,
  projectileDiameterM: 0.04,
  dragCoefficient: 0.02,
  lifeSeconds: 8,
  hitRadiusM: 12,
  targetRadiusM: 8,
  reactionSec: 0.35,
  slewDegPerSec: 70,
  aimErrorDeg: 0.15,
  acceptanceDeg: 1.5,
};

const akagiAaGun = {
  muzzleVelocityMps: 880,
  roundsPerSecond: 7,
  projectileMassKg: 0.9,
  projectileDiameterM: 0.04,
  dragCoefficient: 0.02,
  lifeSeconds: 8,
  hitRadiusM: 11,
  targetRadiusM: 7,
  reactionSec: 0.5,
  slewDegPerSec: 55,
  aimErrorDeg: 0.25,
  acceptanceDeg: 2,
};

function aaGun(overrides) {
  return { dragCoefficient: 0.02, lifeSeconds: 8, ...overrides };
}

const enterpriseFiveInchGun = aaGun({
  barrels: 1, roundsPerSecond: 2, roundsPerBurst: 1, burstIntervalSec: 2.5,
  muzzleVelocityMps: 820, projectileMassKg: 25, projectileDiameterM: 0.127,
  lifeSeconds: 12, hitRadiusM: 14, targetRadiusM: 9, rangeM: 8000,
  reactionSec: 0.8, slewDegPerSec: 30, aimErrorDeg: 0.45, acceptanceDeg: 2,
  damagePerHit: 0.012,
});

const enterpriseQuadrupleGun = aaGun({
  barrels: 4, roundsPerSecond: 8, roundsPerBurst: 8, burstIntervalSec: 1.3,
  muzzleVelocityMps: 820, projectileMassKg: 0.4, projectileDiameterM: 0.028,
  hitRadiusM: 10, targetRadiusM: 7, rangeM: 6000,
  reactionSec: 0.6, slewDegPerSec: 45, aimErrorDeg: 0.35, acceptanceDeg: 2,
  damagePerHit: 0.0013,
});

const enterpriseTwentyMmGun = aaGun({
  barrels: 1, roundsPerSecond: 8, roundsPerBurst: 12, burstIntervalSec: 1.65,
  muzzleVelocityMps: 844, projectileMassKg: 0.12, projectileDiameterM: 0.02,
  hitRadiusM: 6, targetRadiusM: 5, rangeM: 3500,
  reactionSec: 0.4, slewDegPerSec: 70, aimErrorDeg: 0.6, acceptanceDeg: 2.5,
  damagePerHit: 0.00075,
});

const akagi120MmGun = aaGun({
  barrels: 2, roundsPerSecond: 2, roundsPerBurst: 2, burstIntervalSec: 3,
  muzzleVelocityMps: 840, projectileMassKg: 21, projectileDiameterM: 0.12,
  lifeSeconds: 12, hitRadiusM: 12, targetRadiusM: 8, rangeM: 7500,
  reactionSec: 0.9, slewDegPerSec: 25, aimErrorDeg: 0.55, acceptanceDeg: 2.2,
  damagePerHit: 0.01,
});

const akagi25MmGun = aaGun({
  barrels: 2, roundsPerSecond: 8, roundsPerBurst: 10, burstIntervalSec: 1.5,
  muzzleVelocityMps: 900, projectileMassKg: 0.25, projectileDiameterM: 0.025,
  hitRadiusM: 7, targetRadiusM: 5, rangeM: 4500,
  reactionSec: 0.6, slewDegPerSec: 50, aimErrorDeg: 0.5, acceptanceDeg: 2.5,
  damagePerHit: 0.0012,
});

function bothSides(stations, y, gun) {
  return stations.flatMap(z => [(-1), 1].map(side => ({ offset: [side * 18.5, y, z], gun })));
}

const enterpriseAaMounts = [
  ...[-78, -38, 28, 78].flatMap(z => [(-1), 1].map(side => ({
    offset: [side * 17.5, 15.5, z], gun: enterpriseFiveInchGun,
  }))),
  ...[-58, 52].flatMap(z => [(-1), 1].map(side => ({
    offset: [side * 10, 17.5, z], gun: enterpriseQuadrupleGun,
  }))),
  ...bothSides([-102, -88, -74, -60, -46, -32, -18, -4, 10, 24, 38, 52, 66, 80, 94, 108],
    17, enterpriseTwentyMmGun),
];

const akagiAaMounts = [
  ...[-85, -30, 30].map(z => ({ offset: [-17.5, 18.5, z], gun: akagi120MmGun })),
  ...[-55, 0, 60].map(z => ({ offset: [17.5, 18.5, z], gun: akagi120MmGun })),
  ...bothSides([-105, -80, -55, -30, 0, 30, 60], 18.5, akagi25MmGun),
];



const f6fDogfightProfile = {
  stallSpeedKnots: 84,
  visualTactic: 'thach-weave',
  reactionSec: { nominal: 0.5, startleMaximum: 1.2 },
  perception: { opticalRangeM: 5000, opticalBearingErrorDeg: 3, contactTtlSec: 1.2 },
  control: { bankLimitDeg: 60, loadLimitG: 7, pitchRateLimitDegS: 20, smoothSeconds: 0.2, vibrationRms: 0.04 },
  guidance: {
    pursuitSpeedOffsetMps: 12, searchSpeedOffsetMps: 0, cruiseStallFactor: 0, closingStallFactor: 1.8,
    extension: { stallFactor: 1.55, lostContactRangeM: 1000, durationSec: 5, speedOffsetMps: 18, bankLimitDeg: 25 },
  },
};

const a6m2DogfightProfile = {
  stallSpeedKnots: 78,
  visualTactic: 'visual-engage',
  reactionSec: { nominal: 0.4, startleMaximum: 1 },
  perception: { opticalRangeM: 5500, opticalBearingErrorDeg: 2, contactTtlSec: 1.4 },
  control: { bankLimitDeg: 65, loadLimitG: 6.5, pitchRateLimitDegS: 19, smoothSeconds: 0.18, vibrationRms: 0.035 },
  guidance: { pursuitSpeedOffsetMps: -8, searchSpeedOffsetMps: -8, cruiseStallFactor: 1.65, closingStallFactor: 1.65 },
};

const d3aBomberProfile = {
  stallSpeedKnots: 72,
  cruiseStallFactor: 1.6,
  control: { bankLimitDeg: 50, loadLimitG: 5, pitchRateLimitDegS: 15, smoothSeconds: 0.22, vibrationRms: 0.02 },
  dive: {
    startRangeM: [700, 5200], releaseRangeM: [200, 900],
    releaseAltitudeM: [100, 450], minimumAltitudeM: [80, 300],
    diveAngleDeg: [15, 60], speedStallFactor: [1.2, 2.4],
  },
};

function pursuitDemo({ id = 'f6f-vs-d3a-pursuit', count = 8 } = {}) {
  const solo = count === 1;
  const start = { latitude: 28.19, longitude: -177.375, altitudeM: 900, headingDeg: 90, speedKnots: solo ? 145 : 165 };
  const laneSpacingM = 180;
  const pursuitGapM = solo ? 500 : 850;
  const laneLatitude = index => start.latitude - (index - (count - 1) / 2) * laneSpacingM / 111_195;
  const dependencies = [
    { id: 'pacific/region/midway-sea', version: '1.0.0' },
    { id: 'pacific/aircraft/f6f-hellcat', version: '1.0.0' },
    { id: 'pacific/aircraft/d3a1-val', version: '1.0.0' },
  ];
  const title = solo ? 'Hellcat Pursuit 1v1' : 'Hellcat Pursuit 8v8';
  const fighters = Array.from({ length: count }, (_, index) => ({
    id: `hellcat-${index + 1}`,
    faction: 'friendly',
    aircraftId: 'f6f-hellcat',
    pilotPersonaId: 'f6f-dogfight',
    pilotProfile: {
      ...f6fDogfightProfile,
      ...(!solo && { perception: { ...f6fDogfightProfile.perception, opticalRangeM: 780 } }),
      guidance: { ...f6fDogfightProfile.guidance, pursuitSpeedOffsetMps: -3.5 },
      gunnery: {
        acceptanceM: 10, acceptanceDeg: 7, stableSec: 0.2, maxFireRangeM: solo ? 1200 : 650,
        sightHeadingGain: 0.5, sightAltitudeGain: 0.5, sightFollowSecureSec: 0.4,
        ...(solo && { firstPassRangeM: 550 }),
      },
    },
    count: 1,
    start: { ...start, latitude: laneLatitude(index) },
  }));
  const bombers = Array.from({ length: count }, (_, index) => ({
    id: index === 0 ? 'ijn-d3a-strike' : `ijn-d3a-strike-${index + 1}`,
    faction: 'hostile',
    aircraftId: 'd3a1-val',
    pilotPersonaId: 'd3a1-val-bomber',
    pilotKind: 'bomber',
    pilotProfile: d3aBomberProfile,
    count: 1,
    pattern: 'line-abreast',
    start: {
      ...start,
      latitude: laneLatitude(index),
      longitude: start.longitude + pursuitGapM / (111_320 * Math.cos(start.latitude * Math.PI / 180)),
      speedKnots: 145,
    },
  }));
  return {
    path: `addons/pacific/scenario/${id}/addon.json`,
    title,
    data: {
      schemaVersion: 1,
      id: `pacific/scenario/${id}`,
      publisher: 'pacific',
      version: '1.0.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies,
      license: 'CC0-1.0',
      attribution: 'Pacific War Theatre Pack',
      scenario: {
        id,
        title,
        kind: 'preset',
        spectator: true,
        aircraftId: 'f6f-hellcat',
        timeOfDay: 11,
        briefing: (solo
          ? 'Watch one Hellcat pursue one unarmed Val. Select Take Control to fly the followed aircraft.'
          : 'Watch eight Hellcats pursue eight unarmed Vals. Choose an aircraft to follow, or select Take Control to fly it.')
          + ' In the Hellcat, close to 250–300 m and fire a short half- to one-second burst when the sight is steady.',
        start: { frame: 'wgs84', ...start },
        objectives: [{ id: 'watch-pursuit', type: 'survive', durationSec: solo ? 180 : 90, seed: 72 }],
        events: [],
        formations: [...fighters, ...bombers],
        requiredAddons: dependencies,
      },
    },
  };
}

function enterpriseScenario({ id, title, staged }) {
  const formations = [
    {
      id: 'enterprise-scramble',
      faction: 'friendly',
      aircraftId: 'f6f-hellcat',
      pilotPersonaId: 'f6f-dogfight',
      pilotProfile: {
        ...f6fDogfightProfile,
        gunnery: {
          ballisticFireGate: true,
          predictiveBurst: true,
          sightHeadingGain: 0.65,
          sightAltitudeGain: 0.65,
          sightFollowSecureSec: 0.2,
        },
      },
      count: 8,
      pattern: 'finger-four',
      role: 'intercept',
      // Carrier Defense opens with an airborne fighter merge west of Enterprise.
      start: {
        latitude: 28.192, longitude: staged ? -177.334 : -177.359,
        altitudeM: staged ? 260 : 1080, headingDeg: 270, speedKnots: 165,
      },
      orbitRadiusM: 1600,
    },
    {
      id: 'ijn-raid-escort',
      faction: 'hostile',
      aircraftId: 'a6m2-zero',
      pilotPersonaId: 'a6m2-dogfight',
      pilotProfile: a6m2DogfightProfile,
      count: staged ? 4 : 8,
      pattern: 'v-formation',
      role: 'escort',
      start: { latitude: 28.19, longitude: -177.389, altitudeM: staged ? 1450 : 1080, headingDeg: 90, speedKnots: 195 },
      orbitRadiusM: 1600,
    },
    {
      id: 'ijn-d3a-strike',
      faction: 'hostile',
      aircraftId: 'd3a1-val',
      // Older simulator builds still bind the legacy persona.
      pilotPersonaId: 'd3a1-val-bomber',
      pilotKind: 'bomber',
      task: 'strike',
      pilotProgram: {
        kind: 'formation-pilot',
        abiVersion: 1,
        ...pinnedResource('src/d3aFormationPilot.js'),
        capabilities: ['pilot.observation.read', 'pilot.controls.propose'],
      },
      strikeTarget: { kind: 'vessel', id: 'enterprise-defense', offset: [0, 0, 0] },
      count: 8,
      pattern: 'v-formation',
      role: 'cap',
      start: { latitude: 28.19, longitude: -177.399, altitudeM: 1500, headingDeg: 90, speedKnots: 145 },
      orbitRadiusM: 2000,
    },
  ];
  return {
    schemaVersion: 1,
    id: 'pacific/scenario/' + id,
    publisher: 'pacific',
    version: '1.3.0',
    addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
    dependencies: [
      { id: 'pacific/region/midway-sea', version: '1.0.0' },
      { id: 'pacific/aircraft/f6f-hellcat', version: '1.0.0' },
      { id: 'pacific/aircraft/a6m2-zero', version: '1.0.0' },
      { id: 'pacific/aircraft/d3a1-val', version: '1.0.0' },
      { id: 'pacific/vessel/usn-carrier', version: '1.0.0' },
    ],
    license: 'CC0-1.0',
    attribution: 'Flight3d Pacific War Scenario Pack',
    scenario: {
      id,
      title,
      kind: 'challenge',
      spectator: true,
      spectatorViews: [
        { kind: 'vessel', label: 'CV-6 Tower', vesselId: 'enterprise-defense', offset: [12, 46, -8], pitchDeg: -8 },
      ],
      scripts: [carrierAaScript],
      soundAssets: carrierAaSoundAssets,
      briefing: staged
        ? 'Hellcats launch one by one from Enterprise and their AI pilots immediately join the autonomous air battle.'
        : 'Every Hellcat, Zero and D3A is an independently piloted aircraft. Watch the autonomous air battle around Enterprise, or take control of any live aircraft.',
      start: { frame: 'wgs84', latitude: 28.189, longitude: -177.332, altitudeM: 180, headingDeg: 270, speedKnots: 155 },
      objectives: staged
        ? [{ id: 'launch-and-fight', type: 'defend-vessel', vesselId: 'enterprise-defense',
            defenderGroupId: 'enterprise-scramble', escortGroupId: 'ijn-raid-escort',
            attackers: 8, integrity: 8, launchMode: 'staged', seed: 72 }]
        : [{ id: 'continue-until-quit', type: 'survive', durationSec: Number.MAX_SAFE_INTEGER }],
      events: [],
      formations,
      vessels: [{
        id: 'enterprise-defense',
        vesselId: 'usn-carrier',
        faction: 'friendly',
        start: { latitude: 28.190, longitude: -177.330, headingDeg: 270, speedKnots: 22 },
      }],
      requiredAddons: [
        { id: 'pacific/region/midway-sea', version: '1.0.0' },
        { id: 'pacific/aircraft/f6f-hellcat', version: '1.0.0' },
        { id: 'pacific/aircraft/a6m2-zero', version: '1.0.0' },
        { id: 'pacific/aircraft/d3a1-val', version: '1.0.0' },
        { id: 'pacific/vessel/usn-carrier', version: '1.0.0' },
      ],
    },
  };
}

function thachExperiment(count, pursuers) {
  const id = `thach-weave-${count}v${pursuers}`;
  const title = `Thach Weave ${count}v${pursuers} · Experimental`;
  const dependencies = ['region/midway-sea', 'aircraft/f6f-hellcat', 'aircraft/a6m2-zero']
    .map(name => ({ id: 'pacific/' + name, version: '1.0.0' }));
  const start = { latitude: 28.16, longitude: -177.42, altitudeM: 1850, headingDeg: 0, speedKnots: 195 };
  const eastDegree = 111320 * Math.cos(start.latitude * Math.PI / 180);
  const formations = [count, pursuers].flatMap((size, side) => Array.from({ length: size }, (_, i) => ({
    id: (side ? 'zero' : 'hellcat') + '-' + (i + 1),
    faction: side ? 'hostile' : 'friendly',
    aircraftId: side ? 'a6m2-zero' : 'f6f-hellcat',
    pilotProfile: side
      ? { ...a6m2DogfightProfile, visualTactic: 'visual-engage' }
      : { ...f6fDogfightProfile, visualTactic: 'thach-weave',
        gunnery: { ballisticFireGate: true, predictiveBurst: true } },
    count: 1,
    start: {
      ...start,
      longitude: start.longitude + (1300 * (i % 2) + 4000 * Math.floor(i / 2)) / eastDegree,
      latitude: start.latitude - (side ? 380 / 111195 : 0),
      speedKnots: side ? 198 : 195,
    },
  })));
  return {
    path: `addons/pacific/scenario/${id}/addon.json`,
    title,
    data: {
      schemaVersion: 1, id: 'pacific/scenario/' + id, publisher: 'pacific', version: '1.0.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies, license: 'CC0-1.0', attribution: 'Pacific War Theatre Pack',
      scenario: {
        id, title, kind: 'preset', spectator: true, aircraftId: 'f6f-hellcat', timeOfDay: 11,
        briefing: 'Follow a Hellcat pair warning each other about pursuing Zeros. Switch aircraft to compare what each pilot sees and decides. Requires a visual tactics build of Flight3d.',
        start: { frame: 'wgs84', ...start },
        objectives: [{ id: 'watch-weave', type: 'survive', durationSec: 120, seed: 72 }],
        events: [], formations, requiredAddons: dependencies,
      },
    },
  };
}

const manifests = [
  {
    path: 'addons/pacific/region/midway-sea/addon.json',
    title: 'Midway Atoll & Pacific Theatre (1942)',
    data: {
      schemaVersion: 1,
      id: 'pacific/region/midway-sea',
      publisher: 'pacific',
      version: '1.0.0',
      addonApiRange: { min: '1.0.0', maxExclusive: '2.0.0' },
      dependencies: [],
      license: 'CC0-1.0',
      attribution: 'Pacific War Theatre Region Pack',
      region: {
        bounds: { west: -178.0, south: 27.6, east: -176.6, north: 29.0 },
        origin: { latitude: 28.21, longitude: -177.38 },
        verticalDatum: 'EGM2008',
        palette: {
          sea: { deepColor: '#052b52', shallowColor: '#1ca3b8', roughness: 0.24 },
          sky: { hazeColor: '#d4e6f5' },
        },
        bookmarks: [
          {
            id: 'midway-atoll',
            label: 'Midway Atoll (1942)',
            latitude: 28.21,
            longitude: -177.38,
            headingDeg: 270,
            altitudeM: 1500,
          },
        ],
      },
    },
  },
  {
    path: 'addons/pacific/aircraft/f6f-hellcat/addon.json',
    title: 'Grumman F6F Hellcat (USN)',
    data: {
      schemaVersion: 1,
      id: 'pacific/aircraft/f6f-hellcat',
      publisher: 'pacific',
      version: '1.0.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies: [],
      license: 'CC-BY-NC-4.0',
      attribution: 'F6F by ThomasBeerens (Sketchfab, CC-BY-NC-4.0)',
      aircraft: {
        id: 'f6f-hellcat',
        faction: 'USN',
        role: 'Carrier Fighter',
        capabilities: ['carrier-capable', 'fighter', 'guns', 'propeller', 'tailhook'],
        description: 'Fictionalized Midway 1942 USN carrier fighter equipped with 6× 12.7mm M2 Browning machine guns.',
        gunsight: 'reflector-mk8',
        physics: {
          profile: 'flight-model-v1',
          name: 'Grumman F6F Hellcat',
          massKg: 5528,
          wingAreaM2: 31.0,
          wingspanM: 13.06,
          lengthM: 10.24,
          propulsion: { numEngines: 1, maxStaticThrustPerEngineN: 34000, fuelCapacityKg: 680 },
          audio: { engineType: 'piston', cylinders: 18, propellerBlades: 3, idleRpm: 650, maxRpm: 2700 },
          propulsionNote: 'F6F-3 R-2800-10 calibration: published 330 kt at critical altitude; thrust/drag are simulator tuning values fitted to measured envelope.',
          cockpit: {
            hasPhotoCockpit: false,
            // Center the eye inside the authored canopy, including in portrait.
            captainEyePos: { x: 0, y: 1.34, z: -1.05 },
            portraitEyeX: 0,
            portraitEyeY: 1.34,
            defaultLookPitchRad: 0,
            defaultFov: 68,
            exteriorFov: 55,
            chaseDistance: 16,
            chaseHeight: 4,
          },
          specs: {
            id: 'f6f-hellcat',
            name: 'Grumman F6F Hellcat',
            type: 'fighter',
            performanceEnvelope: { cruiseAltitudeM: 3000, startTasKnots: 185, vneKnots: 330, minSpecFraction: 0.8, maxSpecFraction: 1.25 },
          },
          aerodynamics: {
            cd0Clean: 0.015, claPerRad: 5.5, oswaldEfficiency: 0.8, alphaStallDeg: 16,
            flapAngles: [0, 20, 40],
          },
          landingGear: {
            isFixed: false,
            cgGroundHeightM: 2.2,
            gearTransitTimeSec: 4,
            contacts: [
              { id: 'mainLeft', localPos: { x: -1.2, y: -1.9, z: -2.08 }, wheelRadius: 0.31, restLength: 0.28, kSpring: 180000, cDamper: 20000 },
              { id: 'mainRight', localPos: { x: 1.2, y: -1.9, z: -2.08 }, wheelRadius: 0.31, restLength: 0.28, kSpring: 180000, cDamper: 20000 },
              { id: 'tail', localPos: { x: 0, y: -0.8, z: 3.71 }, wheelRadius: 0.12, restLength: 0.30, kSpring: 150000, cDamper: 12000, isSteerable: true, maxSteeringDeg: 25 },
            ],
            bodySupportPoints: [
              { id: 'engineL', position: [-1.5, -0.8415, -2.816] },
              { id: 'engineR', position: [1.5, -0.8415, -2.816] },
              { id: 'belly', position: [0, -0.99, 0] },
              { id: 'nose', position: [0, -0.8415, -4.352] },
              { id: 'tail', position: [0, -0.35, 4.608] },
              { id: 'wingL', position: [-6.53, 0.792, -0.4096] },
              { id: 'wingR', position: [6.53, 0.792, -0.4096] },
            ],
          },
        },
        model: { url: relativeFrom(f6fManifest, f6fGlb), sha256: f6fSha },
        cockpit: { url: relativeFrom(f6fManifest, f6fCockpitGlb), sha256: f6fCockpitSha, showExterior: true },
        controlBindings: {
          azimuth: 'F6F_Propellor_20',
        },
        animation: {
          schema: 'transform-v1',
          controls: {
            azimuth: { node: 'F6F_Propellor_20', axis: 'z', input: 'rpm', continuous: true, rpmRange: [25, 100] },
            elevator: { node: 'F6F_Tail_Flap_L_14', axis: 'x', input: 'elevator', rangeDeg: [-20, 20], invert: true },
            elevatorRight: { node: 'F6F_Tail_Flap_R_15', axis: 'x', input: 'elevator', rangeDeg: [-20, 20], invert: true },
            rudder: { node: 'F6F_Rudder_13', axis: 'y', input: 'rudder', rangeDeg: [-25, 25] },
            aileronLeft: { node: 'F6F_Wing_Flap_L_16', axis: 'x', input: 'aileron', rangeDeg: [-20, 20] },
            aileronRight: { node: 'F6F_Wing_Flap_R_18', axis: 'x', input: 'aileron', rangeDeg: [-20, 20], invert: true },
            flaps: { node: 'F6F_SplitFlap_L', axis: 'x', input: 'flapsIndex', rangeDeg: [0, 40] },
            flapsRight: { node: 'F6F_SplitFlap_R', axis: 'x', input: 'flapsIndex', rangeDeg: [0, 40] },
            gear: { node: 'F6F_Gear_L_1_7', axis: 'x', input: 'gearState', rangeDeg: [-97, 0] },
            gearRight: { node: 'F6F_Gear_R_1_10', axis: 'x', input: 'gearState', rangeDeg: [-97, 0] },
            gearTail: { node: 'F6F_Gear_B_4', axis: 'x', input: 'gearState', rangeDeg: [-105, 0] },
            gearDoorLeft: { node: 'F6F_Flap_L_1', axis: 'z', input: 'gearState', rangeDeg: [-85, 0] },
            gearDoorRight: { node: 'F6F_Flap_R_2', axis: 'z', input: 'gearState', rangeDeg: [0, 85], invert: true },
            gearDoorTail: { node: 'F6F_Flap_B_0', axis: 'x', input: 'gearState', rangeDeg: [-55, 0] },
            gearWheelLeft: { node: 'F6F_Wheel_L_5', axis: 'y', input: 'gearState', rangeDeg: [-90, 0] },
            gearWheelRight: { node: 'F6F_Wheel_R_8', axis: 'y', input: 'gearState', rangeDeg: [0, 90], invert: true },
          },
        },
        damageMultiplier: 0.7,
        fuelFireChance: 0.05,
        weapons: {
          missiles: false,
          rwr: false,
          guns: [
            {
              id: 'm2-browning-6x',
              caliberMm: 12.7,
              capacity: 2400,
              roundsPerSecond: 80,
              convergenceM: 275,
              muzzleVelocityMps: 880, gravityScale: 1,
              projectileMassKg: 0.045,
              damagePerHit: 25,
              targetRadiusM: 2.2,
              damageRangeM: 3.4,
              integrity: 1000,
              gunRangeM: 900,
              muzzleOffsets: [
                [-2.4, -0.1, -1.3],
                [2.4, -0.1, -1.3],
                [-2.8, -0.05, -1.2],
                [2.8, -0.05, -1.2],
                [-3.2, 0.0, -1.1],
                [3.2, 0.0, -1.1],
              ],
              tracerColor: '#ffaa33',
            },
          ],
        },
      },
      assets: [
        { url: relativeFrom(f6fManifest, f6fGlb), sha256: f6fSha },
        { url: relativeFrom(f6fManifest, f6fCockpitGlb), sha256: f6fCockpitSha },
      ],
    },
  },
  {
    path: 'addons/pacific/aircraft/a6m2-zero/addon.json',
    title: 'Mitsubishi A6M2 Reisen Zero (IJN)',
    data: {
      schemaVersion: 1,
      id: 'pacific/aircraft/a6m2-zero',
      publisher: 'pacific',
      version: '1.0.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies: [],
      license: 'CC-BY-4.0',
      attribution: 'A6M2 Reisen by KojfDiscord (Sketchfab, CC-BY-4.0)',
      aircraft: {
        id: 'a6m2-zero',
        faction: 'IJN',
        role: 'Carrier Fighter',
        capabilities: ['carrier-capable', 'fighter', 'guns', 'propeller', 'tailhook'],
        description: 'Imperial Japanese Navy carrier fighter armed with 2× 20mm Type 99 cannons.',
        gunsight: 'reflector-mk8',
        physics: {
          profile: 'flight-model-v1',
          name: 'Mitsubishi A6M2 Zero',
          massKg: 2410,
          wingAreaM2: 22.44,
          wingspanM: 12.0,
          lengthM: 9.06,
          propulsion: { numEngines: 1, maxStaticThrustPerEngineN: 18000, fuelCapacityKg: 380 },
          audio: { engineType: 'piston', cylinders: 14, propellerBlades: 3, idleRpm: 650, maxRpm: 2550 },
          propulsionNote: 'A6M2 Model 21 Sakae 12 calibration: published 288 kt at 4,550 m; thrust/drag are simulator tuning values fitted to measured envelope.',
          specs: {
            id: 'a6m2-zero',
            name: 'Mitsubishi A6M2 Zero',
            type: 'fighter',
            performanceEnvelope: { cruiseAltitudeM: 3000, startTasKnots: 175, vneKnots: 288, minSpecFraction: 0.8, maxSpecFraction: 1.25 },
          },
          aerodynamics: {
            cd0Clean: 0.014, claPerRad: 5.8, oswaldEfficiency: 0.8, alphaStallDeg: 17,
            flapAngles: [0, 20, 40],
          },
          landingGear: {
            isFixed: false,
            cgGroundHeightM: 1.94,
            gearTransitTimeSec: 4,
            contacts: [
              { id: 'mainLeft', localPos: { x: -2.01, y: -1.67, z: -2.57 }, wheelRadius: 0.32, restLength: 0.25, kSpring: 85000, cDamper: 8500 },
              { id: 'mainRight', localPos: { x: 2.01, y: -1.67, z: -2.57 }, wheelRadius: 0.32, restLength: 0.25, kSpring: 85000, cDamper: 8500 },
              { id: 'tail', localPos: { x: 0, y: -0.53, z: 3.69 }, wheelRadius: 0.16, restLength: 0.16, kSpring: 42500, cDamper: 4000, isSteerable: true, maxSteeringDeg: 25 },
            ],
          },
        },
        model: { url: relativeFrom(a6m2Manifest, a6m2Glb), sha256: a6m2Sha },
        controlBindings: {
          azimuth: 'A6M2_Propeller',
        },
        animation: {
          schema: 'transform-v1',
          controls: {
            azimuth: { node: 'A6M2_Propeller', axis: 'z', input: 'rpm', continuous: true, rpmRange: [25, 100] },
            elevator: { node: 'A6M2_elevatorLeft', axis: 'x', input: 'elevator', rangeDeg: [-20, 20], invert: true },
            elevatorRight: { node: 'A6M2_elevatorRight', axis: 'x', input: 'elevator', rangeDeg: [-20, 20], invert: true },
            rudder: { node: 'A6M2_rudder', axis: 'y', input: 'rudder', rangeDeg: [-25, 25] },
            aileronLeft: { node: 'A6M2_aileronLeft', axis: 'x', input: 'aileron', rangeDeg: [-20, 20] },
            aileronRight: { node: 'A6M2_aileronRight', axis: 'x', input: 'aileron', rangeDeg: [-20, 20], invert: true },
            flaps: { node: 'A6M2_flapsLeft', axis: 'x', input: 'flapsIndex', rangeDeg: [0, 40] },
            flapsRight: { node: 'A6M2_flapsRight', axis: 'x', input: 'flapsIndex', rangeDeg: [0, 40] },
            gear: { node: 'A6M2_gearLeft', axis: 'z', input: 'gearState', rangeDeg: [-90, 0], invert: true },
            gearRight: { node: 'A6M2_gearRight', axis: 'z', input: 'gearState', rangeDeg: [0, 90] },
            gearTail: { node: 'A6M2_gearTail', axis: 'x', input: 'gearState', rangeDeg: [0, 65] },
          },
        },
        damageMultiplier: 1.4,
        fuelFireChance: 0.35,
        weapons: {
          missiles: false,
          rwr: false,
          guns: [
            {
              id: 'type99-20mm-2x',
              caliberMm: 20,
              capacity: 120,
              roundsPerSecond: 18,
              muzzleVelocityMps: 600, gravityScale: 1.35,
              projectileMassKg: 0.128,
              damagePerHit: 90,
              targetRadiusM: 1.6,
              damageRangeM: 3.4,
              integrity: 1000,
              gunRangeM: 750,
              muzzleOffsets: [[-1.9, -0.1, -1.2], [1.9, -0.1, -1.2]],
              tracerColor: '#ff5522',
            },
            {
              id: 'type97-77mm-2x', caliberMm: 7.7, capacity: 1000, roundsPerSecond: 25,
              muzzleVelocityMps: 750, gravityScale: 1, projectileMassKg: 0.0075,
              damagePerHit: 8.9, integrity: 1000, targetRadiusM: 1.6, damageRangeM: 3.4,
              gunRangeM: 750, muzzleOffsets: [[-0.32, 0.25, -1.8], [0.32, 0.25, -1.8]],
            },
          ],
        },
      },
      assets: [{ url: relativeFrom(a6m2Manifest, a6m2Glb), sha256: a6m2Sha }],
    },
  },
  {
    path: d3aManifest,
    title: 'Aichi D3A1 Val (IJN)',
    data: {
      schemaVersion: 1,
      id: 'pacific/aircraft/d3a1-val',
      publisher: 'pacific',
      version: '1.0.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies: [],
      license: 'CC-BY-4.0',
      attribution: 'D3A by manilov.ap (Sketchfab, CC-BY-4.0); adapted for Flight3d Pacific War Pack',
      aircraft: {
        id: 'd3a1-val',
        faction: 'IJN',
        role: 'Carrier Dive Bomber',
        capabilities: ['bomb', 'carrier-capable', 'dive-bomber', 'guns', 'propeller', 'tailhook'],
        description: 'Midway 1942 IJN carrier dive bomber with fixed 7.7mm cowling and rear carrier guns.',
        gunsight: 'ww2-ring',
        physics: {
          profile: 'flight-model-v1',
          name: 'Aichi D3A1 Val',
          massKg: 3800,
          wingAreaM2: 25.5,
          wingspanM: 11.44,
          lengthM: 10.3,
          propulsion: { numEngines: 1, maxStaticThrustPerEngineN: 13000, fuelCapacityKg: 540 },
          audio: { engineType: 'piston', cylinders: 14, propellerBlades: 2, idleRpm: 650, maxRpm: 2500 },
          propulsionNote: 'D3A1 Model 11 Kinsei 43 calibration: published 210 kt at 3,000 m; thrust/drag are simulator tuning values fitted to the measured envelope.',
          cockpit: {
            hasPhotoCockpit: false,
            captainEyePos: { x: 0, y: 1.25, z: -1.6 },
            defaultLookPitchRad: 0,
            defaultFov: 68,
            exteriorFov: 55,
            chaseDistance: 16,
            chaseHeight: 4,
          },
          specs: {
            id: 'd3a1-val',
            name: 'Aichi D3A1 Val',
            type: 'dive-bomber',
            performanceEnvelope: { cruiseAltitudeM: 3000, startTasKnots: 140, vneKnots: 210, minSpecFraction: 0.8, maxSpecFraction: 1.25 },
          },
          aerodynamics: {
            cd0Clean: 0.019, claPerRad: 5.2, oswaldEfficiency: 0.78, alphaStallDeg: 15,
            flapAngles: [0, 20, 40],
          },
          landingGear: {
            isFixed: false,
            cgGroundHeightM: 1.83,
            gearTransitTimeSec: 4,
            contacts: [
              { id: 'mainLeft', localPos: { x: 0.6, y: -1.17, z: 2.3 }, wheelRadius: 0.36, restLength: 0.22, kSpring: 145000, cDamper: 15000 },
              { id: 'mainRight', localPos: { x: -0.6, y: -1.17, z: 2.3 }, wheelRadius: 0.36, restLength: 0.22, kSpring: 145000, cDamper: 15000 },
              { id: 'tail', localPos: { x: 0, y: -0.72, z: 4.31 }, wheelRadius: 0.15, restLength: 0.14, kSpring: 60000, cDamper: 6000, isSteerable: true, maxSteeringDeg: 25 },
            ],
          },
        },
        model: { url: relativeFrom(d3aManifest, d3aGlb), sha256: d3aSha },
        controlBindings: {},
        damageMultiplier: 2.8,
        fuelFireChance: 0.3,
        weapons: {
          missiles: false,
          rwr: false,
          bomb: {
            id: 'd3a-centerline', label: '250 kg IJN centerline bomb', mount: [0, -1.2, 0],
            model: { ...pinnedResource(bombGlb), lengthM: 2.5 },
          },
          guns: [{
            id: 'type-97-7-7mm-3x', caliberMm: 7.7, capacity: 1800, roundsPerSecond: 22,
            muzzleVelocityMps: 750, gravityScale: 1, projectileMassKg: 0.0075, damagePerHit: 8,
            targetRadiusM: 2, damageRangeM: 3, integrity: 900, gunRangeM: 700,
            muzzleOffsets: [[0, 0.78, -3.5], [-0.46, 0.78, -3.05], [0.46, 0.78, -3.05]],
            tracerColor: '#ffbb44',
          }],
        },
      },
      assets: [{ url: relativeFrom(d3aManifest, d3aGlb), sha256: d3aSha }],
    },
  },
  {
    path: sbd3Manifest,
    title: 'Douglas SBD-3 Dauntless (USN)',
    data: {
      schemaVersion: 1,
      id: 'pacific/aircraft/sbd3-dauntless',
      publisher: 'pacific',
      version: '1.0.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies: [],
      license: 'CC-BY-4.0',
      attribution: 'SBD-3 Dauntless (War Thunder) by KojfDiscord (Sketchfab, CC-BY-4.0); adapted for Flight3d Pacific War Pack',
      aircraft: {
        id: 'sbd3-dauntless',
        faction: 'USN',
        role: 'Carrier Dive Bomber',
        capabilities: ['bomb', 'carrier-capable', 'dive-bomber', 'guns', 'propeller', 'tailhook'],
        description: 'Midway 1942 USN carrier dive bomber with forward 12.7mm guns and twin rear 7.7mm guns.',
        gunsight: 'reflector-mk8',
        physics: {
          profile: 'flight-model-v1',
          name: 'Douglas SBD-3 Dauntless',
          massKg: 4300,
          wingAreaM2: 30.2,
          wingspanM: 12.5,
          lengthM: 10.09,
          propulsion: { numEngines: 1, maxStaticThrustPerEngineN: 14500, fuelCapacityKg: 610 },
          audio: { engineType: 'piston', cylinders: 9, propellerBlades: 3, idleRpm: 650, maxRpm: 2500 },
          propulsionNote: 'SBD-3 R-1820-52 calibration: published 200 kt at 4,265 m; thrust/drag are simulator tuning values fitted to the measured envelope.',
          cockpit: {
            hasPhotoCockpit: false,
            captainEyePos: { x: 0, y: 1.3, z: -1.72 },
            defaultLookPitchRad: 0,
            defaultFov: 68,
            exteriorFov: 55,
            chaseDistance: 16,
            chaseHeight: 4,
          },
          specs: {
            id: 'sbd3-dauntless',
            name: 'Douglas SBD-3 Dauntless',
            type: 'dive-bomber',
            performanceEnvelope: { cruiseAltitudeM: 3000, startTasKnots: 145, vneKnots: 200, minSpecFraction: 0.8, maxSpecFraction: 1.25 },
          },
          aerodynamics: {
            cd0Clean: 0.018, claPerRad: 5.3, oswaldEfficiency: 0.78, alphaStallDeg: 15,
            flapAngles: [0, 20, 40],
          },
          landingGear: {
            isFixed: false,
            cgGroundHeightM: 1.91,
            gearTransitTimeSec: 4,
            contacts: [
              { id: 'mainLeft', localPos: { x: 0.65, y: -1.21, z: 2.59 }, wheelRadius: 0.4, restLength: 0.22, kSpring: 155000, cDamper: 16000 },
              { id: 'mainRight', localPos: { x: -0.65, y: -1.21, z: 2.59 }, wheelRadius: 0.4, restLength: 0.22, kSpring: 155000, cDamper: 16000 },
              { id: 'tail', localPos: { x: 0, y: -0.72, z: 4.21 }, wheelRadius: 0.15, restLength: 0.14, kSpring: 60000, cDamper: 6000, isSteerable: true, maxSteeringDeg: 25 },
            ],
          },
        },
        model: { url: relativeFrom(sbd3Manifest, sbd3Glb), sha256: sbd3Sha },
        controlBindings: {},
        damageMultiplier: 1,
        fuelFireChance: 0.15,
        weapons: {
          missiles: false,
          rwr: false,
          bomb: {
            id: 'sbd-centerline', label: '500 lb USN centerline bomb', mount: [0, -1.3, 0],
            model: { ...pinnedResource(bombGlb), lengthM: 2.3 },
          },
          guns: [{
            id: 'm2-browning-2x', caliberMm: 12.7, capacity: 660, roundsPerSecond: 18,
            muzzleVelocityMps: 880, gravityScale: 1, projectileMassKg: 0.045, damagePerHit: 25,
            targetRadiusM: 2.1, damageRangeM: 3.2, integrity: 1000, gunRangeM: 850,
            muzzleOffsets: [[-0.46, 0.84, -3.6], [0.46, 0.84, -3.6]],
            tracerColor: '#ffaa33',
          }],
        },
      },
      assets: [{ url: relativeFrom(sbd3Manifest, sbd3Glb), sha256: sbd3Sha }],
    },
  },
  {
    path: 'addons/pacific/vessel/ijn-akagi-1942/addon.json',
    title: 'IJN Aircraft Carrier Akagi (1942)',
    data: {
      schemaVersion: 1,
      id: 'pacific/vessel/ijn-akagi-1942',
      publisher: 'pacific',
      version: '1.0.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies: [],
      license: 'CC-BY-NC-SA-4.0',
      attribution: 'IJN Aircraft Carrier Akagi (1942) by lxyun_2 (Sketchfab, CC-BY-NC-SA-4.0)',
      vessel: {
        id: 'ijn-akagi-1942',
        name: 'IJN Akagi (1942)',
        lengthM: 260.7,
        beamM: 31.3,
        heightM: 32.0,
        model: { url: relativeFrom(akagiManifest, akagiGlb), sha256: akagiSha },
        collisionBoxes: [
          { min: [-18.5, 18.5, 2.5], max: [-11.4, 24, 3] },
          { min: [-15.2, 18.5, 2.5], max: [-14.7, 27.8, 5.1] },
        ],
        antiAir: {
          faction: 'hostile',
          mounts: akagiAaMounts,
          rangeM: 4800,
          burstIntervalSec: 0.75,
          roundsPerBurst: 3,
          gun: akagiAaGun,
          damagePerHit: 0.035,
          minimumAltitudeM: 20,
          maximumAltitudeM: 4000,
        },
        flightDeck: {
          heightM: 18.5,
          lengthM: 249.2,
          widthM: 30.5,
          offsetX: 0,
          offsetZ: 0,
          arrestorZone: { minZ: 40, maxZ: 105, decelMps2: 20 },
          launchSlots: [
            { id: 'aft-1', x: 0, z: 90, headingOffsetDeg: 0 },
            { id: 'aft-2', x: 5, z: 102, headingOffsetDeg: 0 },
          ],
        },
      },
      assets: [{ url: relativeFrom(akagiManifest, akagiGlb), sha256: akagiSha }],
    },
  },
  {
    path: 'addons/pacific/vessel/usn-carrier/addon.json',
    title: 'USS Enterprise CV-6 (1942)',
    data: {
      schemaVersion: 1,
      id: 'pacific/vessel/usn-carrier',
      publisher: 'pacific',
      version: '1.0.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies: [],
      license: 'CC-BY-4.0',
      attribution: 'CV-6 USS Enterprise (War Thunder) by KojfDiscord (Sketchfab, CC-BY-4.0)',
      vessel: {
        id: 'usn-carrier',
        name: 'USS Enterprise CV-6 (1942)',
        lengthM: 246.7,
        beamM: 25.34,
        heightM: 50.8,
        model: { url: relativeFrom(usnCarrierManifest, usnCarrierGlb), sha256: usnCarrierSha },
        collisionBoxes: [
          { min: [8.3, 16.5, -33.2], max: [18.3, 20, 14] },
          { min: [5, 20, -33.2], max: [18.3, 27.9, 14] },
          { min: [3.3, 25.5, -28.5], max: [18.6, 37.6, 13.5] },
          { min: [8.3, 37.6, -22], max: [16.4, 42.2, 9.5] },
          { min: [10.5, 37.6, 2.5], max: [12.2, 50.8, 9.5] },
        ],
        antiAir: {
          faction: 'friendly',
          mounts: enterpriseAaMounts,
          rangeM: 6000,
          burstIntervalSec: 0.5,
          roundsPerBurst: 3,
          gun: enterpriseAaGun,
          damagePerHit: 0.035,
          minimumAltitudeM: 20,
          maximumAltitudeM: 4000,
        },
        flightDeck: {
          heightM: 16.5,
          lengthM: 245.0,
          widthM: 33.37,
          offsetX: 0,
          offsetZ: 0,
          arrestorZone: { minZ: 20, maxZ: 120, decelMps2: 35 },
          launchSlots: [
            { id: 'bow-1', x: -4, z: -75, headingOffsetDeg: 0 },
            { id: 'aft-1', x: 0, z: 90, headingOffsetDeg: 0 },
          ],
        },
      },
      assets: [{ url: relativeFrom(usnCarrierManifest, usnCarrierGlb), sha256: usnCarrierSha }],
    },
  },
  {
    path: 'addons/pacific/scenario/midway-dogfight/addon.json',
    title: 'Midway Carrier Clash (USN vs IJN)',
    data: {
      schemaVersion: 1,
      id: 'pacific/scenario/midway-dogfight',
      publisher: 'pacific',
      version: '1.0.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies: [
        { id: 'pacific/region/midway-sea', version: '1.0.0' },
        { id: 'pacific/aircraft/f6f-hellcat', version: '1.0.0' },
        { id: 'pacific/aircraft/a6m2-zero', version: '1.0.0' },
        { id: 'pacific/aircraft/d3a1-val', version: '1.0.0' },
        { id: 'pacific/aircraft/sbd3-dauntless', version: '1.0.0' },
        { id: 'pacific/vessel/usn-carrier', version: '1.0.0' },
        { id: 'pacific/vessel/ijn-akagi-1942', version: '1.0.0' },
      ],
      license: 'CC-BY-NC-SA-4.0',
      attribution: 'Flight3d Pacific War Scenario Pack',
      scenario: {
        id: 'midway-dogfight',
        scripts: [carrierAaScript],
      soundAssets: carrierAaSoundAssets,
        title: 'Midway Carrier Clash (USN vs IJN)',
        briefing: 'Fictionalized 1942 Midway carrier air clash: launch airborne on USN Task Force CAP in an F6F Hellcat alongside CV-6 Enterprise, intercept the incoming IJN A6M2 Zero formation, and hold air superiority over the fleet.',
        kind: 'challenge',
        start: {
          frame: 'wgs84',
          latitude: 28.20,
          longitude: -177.35,
          altitudeM: 1800,
          headingDeg: 270,
          speedKnots: 195,
        },
        objectives: [
          { id: 'intercept-ijn-cap', type: 'destroy-group', groupId: 'ijn-kido-butai-cap' },
          { id: 'survive-clash', type: 'survive', durationSec: 180 },
        ],
        events: [
          {
            trigger: 'on-time-elapsed',
            afterSec: 1,
            action: 'set-briefing',
            text: 'USN Task Force CAP: Intercept incoming A6M2 Zero formation west of Midway.',
          },
          {
            trigger: 'on-objective-complete',
            objectiveId: 'intercept-ijn-cap',
            action: 'set-briefing',
            text: 'Enemy CAP neutralized. Maintain air superiority over the fleet.',
          },
          {
            trigger: 'on-objective-complete',
            objectiveId: 'survive-clash',
            action: 'complete-scenario',
          },
        ],
        formations: [
          {
            id: 'usn-vf-escort',
            faction: 'friendly',
            aircraftId: 'f6f-hellcat',
            pilotProfile: f6fDogfightProfile,
            count: 4,
            pattern: 'finger-four',
            role: 'escort',
            start: { latitude: 28.20, longitude: -177.34, altitudeM: 1850, headingDeg: 270, speedKnots: 195 },
            orbitRadiusM: 1600,
          },
          {
            id: 'ijn-kido-butai-cap',
            faction: 'hostile',
            aircraftId: 'a6m2-zero',
            pilotProfile: a6m2DogfightProfile,
            count: 4,
            pattern: 'v-formation',
            role: 'intercept',
            start: { latitude: 28.21, longitude: -177.45, altitudeM: 2000, headingDeg: 90, speedKnots: 180 },
            orbitRadiusM: 1400,
          },
        ],
        vessels: [
          {
            id: 'tf16-carrier',
            vesselId: 'usn-carrier',
            faction: 'friendly',
            start: { latitude: 28.19, longitude: -177.33, headingDeg: 270, speedKnots: 22 },
          },
          {
            id: 'kidobutai-akagi',
            vesselId: 'ijn-akagi-1942',
            faction: 'hostile',
            start: { latitude: 28.22, longitude: -177.48, headingDeg: 90, speedKnots: 24 },
          },
        ],
        requiredAddons: [
          { id: 'pacific/region/midway-sea', version: '1.0.0' },
          { id: 'pacific/aircraft/f6f-hellcat', version: '1.0.0' },
          { id: 'pacific/aircraft/a6m2-zero', version: '1.0.0' },
          { id: 'pacific/aircraft/d3a1-val', version: '1.0.0' },
          { id: 'pacific/aircraft/sbd3-dauntless', version: '1.0.0' },
          { id: 'pacific/vessel/usn-carrier', version: '1.0.0' },
          { id: 'pacific/vessel/ijn-akagi-1942', version: '1.0.0' },
        ],
      },
    },
  },
  pursuitDemo(),
  pursuitDemo({ id: 'f6f-vs-d3a-pursuit-1v1', count: 1 }),
  {
    path: 'addons/pacific/scenario/midway-4v4/addon.json',
    title: 'Midway 4v4 Dogfight',
    data: {
      schemaVersion: 1,
      id: 'pacific/scenario/midway-4v4',
      publisher: 'pacific',
      version: '1.2.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies: [
        { id: 'pacific/region/midway-sea', version: '1.0.0' },
        { id: 'pacific/aircraft/f6f-hellcat', version: '1.0.0' },
        { id: 'pacific/aircraft/a6m2-zero', version: '1.0.0' },
      ],
      license: 'CC0-1.0',
      attribution: 'Pacific War Theatre Pack',
      scenario: {
        id: 'midway-4v4',
        title: 'Midway 4v4 Dogfight',
        kind: 'preset',
        spectator: true,
        timeOfDay: 11,
        briefing: 'Watch four Hellcats and four Zeros approach from opposite sides of the sea. Switch aircraft to follow either squadron as it spots and engages the other.',
        uiController: {
          abiVersion: 1,
          kind: 'scenario-flight-ui',
          replaceDefaultUi: true,
          capabilities: [
            'spectator.state.read',
            'flightUi.panel.set',
            'camera.follow.cycle',
            'control.takeover.followed',
            'scenario.restart',
            'flow.returnToLobby',
          ],
          url: relativeFrom('addons/pacific/scenario/midway-4v4/addon.json', midway4v4PanelJs),
          sha256: midway4v4PanelSha,
        },
        start: { frame: 'wgs84', latitude: 28.16, longitude: -177.42, altitudeM: 1850, headingDeg: 270, speedKnots: 195 },
        objectives: [{ id: 'watch-encounter', type: 'survive', durationSec: 180 }],
        events: [],
        formations: [
          {
            id: 'hellcat',
            faction: 'friendly',
            aircraftId: 'f6f-hellcat',
            pilotPersonaId: 'f6f-dogfight',
            pilotProfile: f6fDogfightProfile,
            count: 4,
            pattern: 'finger-four',
            start: { latitude: 28.16, longitude: -177.42, altitudeM: 1850, headingDeg: 270, speedKnots: 195 },
          },
          {
            id: 'zero',
            faction: 'hostile',
            aircraftId: 'a6m2-zero',
            pilotPersonaId: 'a6m2-dogfight',
            pilotProfile: a6m2DogfightProfile,
            count: 4,
            pattern: 'v-formation',
            start: { latitude: 28.16, longitude: -177.502, altitudeM: 1850, headingDeg: 90, speedKnots: 180 },
          },
        ],
        requiredAddons: [
          { id: 'pacific/region/midway-sea', version: '1.0.0' },
          { id: 'pacific/aircraft/f6f-hellcat', version: '1.0.0' },
          { id: 'pacific/aircraft/a6m2-zero', version: '1.0.0' },
        ],
      },
    },
  },
  {
    path: 'addons/pacific/scenario/carrier-defense/addon.json',
    title: 'USS Enterprise Carrier Defense',
    data: enterpriseScenario({ id: 'carrier-defense', title: 'USS Enterprise Carrier Defense', staged: false }),
  },
  {
    path: 'addons/pacific/scenario/enterprise-deck-scramble/addon.json',
    title: 'USS Enterprise Deck Scramble',
    data: enterpriseScenario({ id: 'enterprise-deck-scramble', title: 'USS Enterprise Deck Scramble', staged: true }),
  },
  {
    path: cv6Manifest,
    title: 'CV-6 Long Final',
    data: {
      schemaVersion: 1,
      id: 'pacific/scenario/cv6-long-final',
      publisher: 'pacific',
      version: '1.2.0',
      addonApiRange: { min: '1.8.0', maxExclusive: '2.0.0' },
      dependencies: [
        { id: 'pacific/region/midway-sea', version: '1.0.0' },
        { id: 'pacific/aircraft/f6f-hellcat', version: '1.0.0' },
        { id: 'pacific/vessel/usn-carrier', version: '1.0.0' },
      ],
      license: 'CC-BY-NC-SA-4.0',
      attribution: 'Flight3d Pacific War Scenario Pack',
      scenario: {
        id: 'cv6-long-final',
        scripts: [carrierAaScript],
      soundAssets: carrierAaSoundAssets,
        title: 'CV-6 Long Final',
        briefing: 'Start farther astern of Enterprise. Establish a steady glide path and keep the deck in sight as you close to the arrestor zone.',
        pilotProfile: {
          id: 'f6f-cv6-long-final-v1',
          missionId: 'carrier-landing-v1',
          carrierPilot: {
            rampRangeM: 120,
            glideslopeDeg: 3.5,
            maxBankDeg: 7,
            centerlineGain: 0.13,
            centerRateGain: 0.9,
            headingGain: 0.08,
            rolloutBrake: 0.8,
            throttleBase: 0.28,
            rampSinkFpm: -300,
          },
          recommendedSpeeds: { approachKnots: 135 },
        },
        recovery: 'carrier-landing-v1',
        pilotProgram: {
          kind: 'carrier-recovery-pilot',
          abiVersion: 1,
          url: relativeFrom(cv6Manifest, carrierPilotJs),
          sha256: carrierPilotSha,
          capabilities: ['pilot.observation.read', 'pilot.controls.propose'],
        },
        behavior: {
          abiVersion: 1,
          kind: 'carrier-deck-status-board',
          vesselId: 'tf16-carrier-recovery',
          capabilities: ['recovery.phase.read', 'board.setState'],
          url: relativeFrom(cv6Manifest, boardJs),
          sha256: boardSha,
        },
        effects: {
          abiVersion: 1,
          kind: 'carrier-effects',
          vesselId: 'tf16-carrier-recovery',
          capabilities: ['vessel.motion.read', 'effects.emitPuff'],
          url: relativeFrom(cv6Manifest, steamJs),
          sha256: steamSha,
        },
        kind: 'challenge',
        start: {
          frame: 'wgs84',
          latitude: 28.1900,
          longitude: -177.3140,
          altitudeM: 102,
          headingDeg: 270,
          speedKnots: 135,
        },
        objectives: [
          {
            id: 'trap-on-cv6',
            type: 'land-on-vessel',
            vesselId: 'tf16-carrier-recovery',
          },
        ],
        events: [
          {
            trigger: 'on-time-elapsed',
            afterSec: 1,
            action: 'set-briefing',
            text: 'Enterprise is ahead. Establish the glide path and hold the centerline.',
          },
          {
            trigger: 'on-objective-complete',
            objectiveId: 'trap-on-cv6',
            action: 'complete-scenario',
          },
        ],
        vessels: [
          {
            id: 'tf16-carrier-recovery',
            vesselId: 'usn-carrier',
            faction: 'friendly',
            start: { latitude: 28.19, longitude: -177.33, headingDeg: 270, speedKnots: 22 },
          },
        ],
        requiredAddons: [
          { id: 'pacific/region/midway-sea', version: '1.0.0' },
          { id: 'pacific/aircraft/f6f-hellcat', version: '1.0.0' },
          { id: 'pacific/vessel/usn-carrier', version: '1.0.0' },
        ],
      },
    },
  },
];


manifests.push(thachExperiment(2, 1), thachExperiment(2, 2), thachExperiment(4, 4));
const catalogEntries = manifests.map(entry => {
  const sha256 = writeJson(entry.path, entry.data);
  return {
    id: entry.data.id,
    version: entry.data.version,
    title: entry.title,
    publisher: entry.data.publisher,
    url: entry.path,
    sha256,
  };
});

writeJson('catalog.json', {
  schemaVersion: 1,
  git: {
    repository: `https://github.com/${REPO}`,
    ref: 'main',
  },
  pack: {
    id: 'pacific-war-1942',
    alias: 'pacific',
    title: 'Pacific War 1942',
    subtitle: 'Midway Carrier Operations',
    mode: 'exclusive',
    lobby: {
      layout: 'theater',
      theme: 'pacific-1942',
      defaultScenarioId: 'pacific/scenario/midway-dogfight',
      defaultAircraftId: 'pacific/aircraft/f6f-hellcat',
      playableAircraftIds: ['pacific/aircraft/f6f-hellcat', 'pacific/aircraft/a6m2-zero', 'pacific/aircraft/d3a1-val', 'pacific/aircraft/sbd3-dauntless'],
      backdropRegionId: 'pacific/region/midway-sea',
      hideBuiltin: true,
    },
    hud: {
      preset: 'ww2-prop',
      flightOverlay: 'reflector',
      engineReadout: 'propeller',
      gunsight: 'reflector-mk8',
      showRwr: false,
      showMissiles: false,
      showAutopilot: false,
      showObjectives: true,
      showVesselsOnCompass: true,
      contactMarkerMode: 'minimal',
      contactMarkers: {
        friendly: { color: '#60a5fa', aircraft: 'corners', vessel: 'rectangle' },
        hostile: { color: '#ff6b57', aircraft: 'diamond', vessel: 'rectangle' },
        neutral: { color: '#ffaa44', aircraft: 'corners', vessel: 'rectangle' },
      },
    },
  },
  addons: catalogEntries,
});

console.log(`Generated ${catalogEntries.length} manifests + catalog.json`);
