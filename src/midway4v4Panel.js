export function create() {
  return { lastKey: null };
}

function buildStatusLine({
  ko,
  friendlyCount,
  hostileCount,
  friendlySpotted,
  hostileSpotted,
  friendlyCanFight,
  hostileCanFight,
  finished,
}) {
  if (finished) {
    if (friendlyCount && hostileCount) {
      if (friendlyCanFight || hostileCanFight) {
        const side = friendlyCanFight ? 'Zero' : 'Hellcat';
        return ko ? `${side} 편대 전투 불가` : `${side} can no longer fight`;
      }
      return ko ? '양측 편대 전투 불가' : 'Neither squadron can continue';
    }
    if (friendlyCount) return ko ? 'Hellcat 편대 생존' : 'Hellcat still airborne';
    if (hostileCount) return ko ? 'Zero 편대 생존' : 'Zero still airborne';
    return ko ? '양측 편대 전멸' : 'Both squadrons lost';
  }
  const fContact = ko ? (friendlySpotted ? '포착' : '탐색 중') : (friendlySpotted ? 'spotted' : 'searching');
  const hContact = ko ? (hostileSpotted ? '포착' : '탐색 중') : (hostileSpotted ? 'spotted' : 'searching');
  return `Hellcat ${friendlyCount} · ${fContact} | Zero ${hostileCount} · ${hContact}`;
}

export function step(handle, _tick, observation) {
  const obs = observation && typeof observation === 'object' ? observation : {};
  const ko = String(obs.locale ?? 'en').toLowerCase().startsWith('ko');
  const friendlyCount = Number.isFinite(obs.friendlyCount) ? obs.friendlyCount : 0;
  const hostileCount = Number.isFinite(obs.hostileCount) ? obs.hostileCount : 0;
  const friendlySpotted = Boolean(obs.friendlySpotted);
  const hostileSpotted = Boolean(obs.hostileSpotted);
  const friendlyCanFight = obs.friendlyCanFight !== false;
  const hostileCanFight = obs.hostileCanFight !== false;
  const finished = Boolean(obs.finished);
  const liveCount = Number.isFinite(obs.liveCount) ? obs.liveCount : (friendlyCount + hostileCount);
  const callsign = typeof obs.followed?.callsign === 'string' ? obs.followed.callsign : '';
  const canTakeControl = Boolean(obs.followed?.canTakeControl);

  const key = [
    ko ? 'ko' : 'en',
    friendlyCount,
    hostileCount,
    friendlySpotted ? 1 : 0,
    hostileSpotted ? 1 : 0,
    friendlyCanFight ? 1 : 0,
    hostileCanFight ? 1 : 0,
    finished ? 1 : 0,
    liveCount,
    callsign,
    canTakeControl ? 1 : 0,
  ].join('|');

  if (key === handle.lastKey) return null;
  handle.lastKey = key;

  const lines = [
    ko
      ? 'F6F 4 vs A6M2 4 · 8 km, 1,850 m · Hellcat 일격이탈, Zero 선회전'
      : '4 F6F vs 4 A6M2 · 8 km, 1,850 m · Hellcat extends; Zero turns',
    buildStatusLine({
      ko,
      friendlyCount,
      hostileCount,
      friendlySpotted,
      hostileSpotted,
      friendlyCanFight,
      hostileCanFight,
      finished,
    }),
  ];
  if (callsign) {
    lines.push(ko ? `추적 중: ${callsign}` : `Following ${callsign}`);
  }

  return {
    title: 'Midway 4v4 Dogfight',
    foldable: true,
    essential: true,
    minWidth: 260,
    lines,
    actions: [
      {
        id: 'take-control',
        label: ko ? '직접 조종' : 'Take control',
        capability: 'control.takeover.followed',
        disabled: !canTakeControl,
        primary: true,
      },
      {
        id: 'next-aircraft',
        label: ko ? '다음 기체' : 'Next aircraft',
        capability: 'camera.follow.cycle',
        disabled: liveCount < 2,
      },
      {
        id: 'restart',
        label: ko ? '재시작' : 'Restart',
        capability: 'scenario.restart',
      },
      {
        id: 'lobby',
        label: ko ? '로비' : 'Lobby',
        capability: 'flow.returnToLobby',
      },
    ],
  };
}

export function event() {
  return null;
}

export function snapshot(handle) {
  return { lastKey: handle.lastKey };
}

export function restore(handle, checkpoint) {
  if (!checkpoint || (checkpoint.lastKey !== null && typeof checkpoint.lastKey !== 'string')) {
    throw new Error('invalid-checkpoint');
  }
  handle.lastKey = checkpoint.lastKey;
}

export function dispose() {}
