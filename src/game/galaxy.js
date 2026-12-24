/*
 * Deterministic 3-arm spiral galaxy layout: permanent black holes, spectral star systems,
 * player spawn point, and distant extragalactic skybox objects. Pure JS with no Three.js
 * dependency so it runs identically in tests and game logic.
 */
import { GAME_CONSTANTS } from './constants.js';
import { WORLD_CENTER } from './world.js';

export const GALAXY_RADIUS = GAME_CONSTANTS.WORLD_RADIUS;
export const GALAXY_ARMS = 3;

export const PLAYER_SPAWN = {
  x: WORLD_CENTER.x - 220,
  y: WORLD_CENTER.y + 32,
  z: WORLD_CENTER.z + 280,
};

export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  }
  return h >>> 0;
}

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const STAR_CLASSES = {
  O: { core: 0x9bb8ff, corona: 0x4f8bff, radius: 42 },
  B: { core: 0xcbe0ff, corona: 0x60a5fa, radius: 36 },
  G: { core: 0xfff3b0, corona: 0xfbbf24, radius: 33 },
  P: { core: 0xf5d0fe, corona: 0xc084fc, radius: 31 },
  K: { core: 0xffd29d, corona: 0xf97316, radius: 28 },
  M: { core: 0xff9e7d, corona: 0xef4444, radius: 24 },
};

const MINOR_BH_SPECS = [
  {
    id: 'bh-erebus',
    name: 'Erebus Singularity',
    horizonRadius: 14.0,
    dangerRadius: 60,
    gravityRange: 118,
    tilt: 0.34,
    accentHex: 0xa855f7,
    gapIndex: 0,
    baseRadius: 560,
  },
  {
    id: 'bh-vesper',
    name: 'Vesper Rift',
    horizonRadius: 13.0,
    dangerRadius: 56,
    gravityRange: 112,
    tilt: 0.44,
    accentHex: 0xec4899,
    gapIndex: 1,
    baseRadius: 700,
  },
  {
    id: 'bh-relay',
    name: 'Relay Maw',
    horizonRadius: 13.6,
    dangerRadius: 62,
    gravityRange: 120,
    tilt: 0.29,
    accentHex: 0x38bdf8,
    gapIndex: 2,
    baseRadius: 620,
  },
];

const SYSTEM_SPECS = [
  // 3 inner-arm systems (Solis Prime on arm 1 sits right near PLAYER_SPAWN)
  { id: 'sys-solis', name: 'Solis Prime', starClass: 'G', arm: 1, minR: 280, maxR: 350, rings: 4 },
  { id: 'sys-aether', name: 'Aether Beacon', starClass: 'B', arm: 0, minR: 300, maxR: 390, rings: 4 },
  { id: 'sys-satoshi', name: 'Satoshi Reach', starClass: 'P', arm: 2, minR: 300, maxR: 390, rings: 4 },
  // 6 mid-arm systems (2 per arm)
  { id: 'sys-kestrel', name: 'Kestrel Drift', starClass: 'K', arm: 0, minR: 620, maxR: 720, rings: 4 },
  { id: 'sys-nostr', name: 'Nostr Verge', starClass: 'O', arm: 1, minR: 640, maxR: 740, rings: 4 },
  { id: 'sys-helios', name: 'Helios Crossing', starClass: 'G', arm: 2, minR: 620, maxR: 720, rings: 4 },
  { id: 'sys-vega', name: 'Vega Haven', starClass: 'M', arm: 0, minR: 810, maxR: 910, rings: 4 },
  { id: 'sys-lyra', name: 'Lyra Foundry', starClass: 'P', arm: 1, minR: 830, maxR: 930, rings: 4 },
  { id: 'sys-draco', name: 'Draco Expanse', starClass: 'K', arm: 2, minR: 820, maxR: 920, rings: 4 },
  // 5 outer-arm systems
  { id: 'sys-cygnus', name: 'Cygnus Relay', starClass: 'M', arm: 0, minR: 970, maxR: 1070, rings: 4 },
  { id: 'sys-valkyrie', name: 'Valkyrie Spire', starClass: 'B', arm: 1, minR: 985, maxR: 1085, rings: 4 },
  { id: 'sys-onyx', name: 'Onyx Crown', starClass: 'P', arm: 2, minR: 970, maxR: 1070, rings: 4 },
  { id: 'sys-hyperion', name: 'Hyperion Gate', starClass: 'K', arm: 0, minR: 1020, maxR: 1120, rings: 4 },
  { id: 'sys-zenith', name: 'Zenith Bastion', starClass: 'O', arm: 2, minR: 1010, maxR: 1080, rings: 4 },
];

const GALAXY_PALETTES = [
  { core: 0xffe4b5, arm: 0x7dd3fc, knot: 0xf472b6 },
  { core: 0xfef08a, arm: 0x93c5fd, knot: 0xc084fc },
  { core: 0xffedd5, arm: 0xa5b4fc, knot: 0x38bdf8 },
  { core: 0xfde68a, arm: 0xf9a8d4, knot: 0x60a5fa },
  { core: 0xe0e7ff, arm: 0x818cf8, knot: 0xfbbf24 },
  { core: 0xfecdd3, arm: 0xfca5a5, knot: 0xfde047 },
];

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function normalize(v) {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function spiralAngle(armIndex, radius, armOffset, spiralTwist) {
  const armBase = (armIndex * Math.PI * 2) / GALAXY_ARMS + armOffset;
  return armBase + (radius / GALAXY_RADIUS) * spiralTwist;
}

function isMinorBlackHoleClear(pos, gravityRange, existingBlackHoles) {
  if (dist3(pos, WORLD_CENTER) > GALAXY_RADIUS * 0.76) return false;
  if (dist3(pos, PLAYER_SPAWN) <= gravityRange + 35) return false;
  for (const bh of existingBlackHoles) {
    if (dist3(pos, bh.position) <= gravityRange + bh.gravityRange + 35) return false;
  }
  return true;
}

function systemOrbitRadii(sunRadius) {
  const inner = Math.ceil(sunRadius * 2.55 + 22);
  return [inner, inner + 52, inner + 106, inner + 162];
}

function systemMaxReach(orbitRadii) {
  return orbitRadii[3] + 38;
}

function isOneSystemClear(index, items, blackHoles) {
  const a = items[index];
  const dCenter = dist3(a.position, WORLD_CENTER);
  if (dCenter >= GALAXY_RADIUS * 0.85) return false;
  if (dCenter + a.orbitRadii[3] >= GALAXY_RADIUS * 0.95) return false;

  const dSpawn = dist3(a.position, PLAYER_SPAWN);
  if (dSpawn <= a.sunRadius * 2.6 + 24) return false;
  if (a.id === 'sys-solis' && (dSpawn < 175 || dSpawn > 330)) return false;

  for (const bh of blackHoles) {
    if (dist3(a.position, bh.position) <= a.maxReach + bh.gravityRange + 24) return false;
  }
  for (let j = 0; j < items.length; j += 1) {
    if (j === index) continue;
    const b = items[j];
    if (dist3(a.position, b.position) <= a.maxReach + b.maxReach + 28) return false;
  }
  return true;
}

function areSystemsClear(items, blackHoles) {
  for (let i = 0; i < items.length; i += 1) {
    if (!isOneSystemClear(i, items, blackHoles)) return false;
  }
  return true;
}

function findOpenSystemPosition(index, items, blackHoles) {
  const a = items[index];
  let bestPos = null;
  let bestMargin = -Infinity;
  for (const yOff of [-115, 115, -75, 75, -35, 35, 0]) {
    for (let r = 460; r <= 1120; r += 40) {
      for (let t = 0; t < 48; t += 1) {
        const th = (t / 48) * Math.PI * 2;
        const cand = {
          x: WORLD_CENTER.x + Math.cos(th) * r,
          y: WORLD_CENTER.y + yOff,
          z: WORLD_CENTER.z + Math.sin(th) * r,
        };
        const dC = dist3(cand, WORLD_CENTER);
        let margin = Math.min(
          GALAXY_RADIUS * 0.85 - dC,
          GALAXY_RADIUS * 0.95 - a.orbitRadii[3] - dC,
          dist3(cand, PLAYER_SPAWN) - (a.sunRadius * 2.6 + 24)
        );
        for (const bh of blackHoles) {
          margin = Math.min(margin, dist3(cand, bh.position) - (a.maxReach + bh.gravityRange + 24));
        }
        for (let j = 0; j < items.length; j += 1) {
          if (j === index) continue;
          margin = Math.min(margin, dist3(cand, items[j].position) - (a.maxReach + items[j].maxReach + 28));
        }
        if (margin > bestMargin) {
          bestMargin = margin;
          bestPos = cand;
        }
      }
    }
  }
  return bestPos;
}

function buildBlackHoles(rand, armOffset, spiralTwist) {
  const blackHoles = [
    {
      id: 'bh-core',
      name: 'Cypher Core',
      isCore: true,
      position: { ...WORLD_CENTER },
      horizonRadius: 21,
      dangerRadius: 76,
      gravityRange: GAME_CONSTANTS.BLACKHOLE_GRAVITY_RANGE,
      pullStrength: GAME_CONSTANTS.BLACKHOLE_PULL_STRENGTH,
      orbitSwirl: GAME_CONSTANTS.BLACKHOLE_ORBIT_SWIRL,
      tilt: 0.22,
      accentHex: 0xf59e0b,
    },
  ];

  const minMinorR = 460;
  const maxMinorR = GALAXY_RADIUS * 0.74;

  for (const spec of MINOR_BH_SPECS) {
    const rJitter = (rand() - 0.5) * 32;
    const angleJitter = (rand() - 0.5) * 0.35;
    const yOffset = (rand() * 2 - 1) * 55;
    const baseR = Math.min(maxMinorR, Math.max(minMinorR, spec.baseRadius + rJitter));
    const baseAngle = spiralAngle(spec.gapIndex + 0.5, baseR, armOffset, spiralTwist) + angleJitter;

    let chosen = null;
    for (let attempt = 0; attempt < 96 && !chosen; attempt += 1) {
      const ringOffset = attempt === 0 ? 0 : ((attempt % 5) - 2) * 20;
      const r = Math.min(maxMinorR, Math.max(minMinorR, baseR + ringOffset));
      const sign = attempt % 2 === 0 ? 1 : -1;
      const theta = baseAngle + sign * Math.floor((attempt + 1) / 2) * 0.14;
      const candidate = {
        x: WORLD_CENTER.x + Math.cos(theta) * r,
        y: WORLD_CENTER.y + yOffset,
        z: WORLD_CENTER.z + Math.sin(theta) * r,
      };
      if (isMinorBlackHoleClear(candidate, spec.gravityRange, blackHoles)) {
        chosen = candidate;
      }
    }

    if (!chosen) {
      throw new Error(`Unable to place minor black hole ${spec.id} with required clearances`);
    }

    blackHoles.push({
      id: spec.id,
      name: spec.name,
      isCore: false,
      position: chosen,
      horizonRadius: spec.horizonRadius,
      dangerRadius: spec.dangerRadius,
      gravityRange: spec.gravityRange,
      pullStrength: 28,
      orbitSwirl: 21,
      tilt: spec.tilt,
      accentHex: spec.accentHex,
    });
  }

  return blackHoles;
}

function buildSystems(rand, armOffset, spiralTwist, blackHoles) {
  const systems = SYSTEM_SPECS.map((spec) => {
    const star = STAR_CLASSES[spec.starClass];
    const baseR = spec.minR + rand() * (spec.maxR - spec.minR);
    const angleJitter = (rand() - 0.5) * 0.28;
    const yOffset = (rand() * 2 - 1) * 115;
    const baseTheta = spiralAngle(spec.arm, baseR, armOffset, spiralTwist) + angleJitter;
    const orbitRadii = systemOrbitRadii(star.radius);

    return {
      id: spec.id,
      name: spec.name,
      starClass: spec.starClass,
      position: {
        x: WORLD_CENTER.x + Math.cos(baseTheta) * baseR,
        y: WORLD_CENTER.y + yOffset,
        z: WORLD_CENTER.z + Math.sin(baseTheta) * baseR,
      },
      sunRadius: star.radius,
      coreColor: star.core,
      coronaColor: star.corona,
      arm: spec.arm,
      orbitRadii,
      maxReach: systemMaxReach(orbitRadii),
    };
  });

  // Anchor sys-solis to the nearest clear point in 175..330 of PLAYER_SPAWN so it stays right near spawn
  const solis = systems[0];
  let bestSolis = null;
  let bestScore = Infinity;
  for (let yOff = -100; yOff <= 100; yOff += 20) {
    for (let r = 465; r <= 650; r += 12) {
      for (let a = 0; a < 72; a += 1) {
        const th = (a / 72) * Math.PI * 2;
        const cand = {
          x: WORLD_CENTER.x + Math.cos(th) * r,
          y: WORLD_CENTER.y + yOff,
          z: WORLD_CENTER.z + Math.sin(th) * r,
        };
        const dS = dist3(cand, PLAYER_SPAWN);
        const dC = dist3(cand, WORLD_CENTER);
        if (
          dS >= 175 &&
          dS <= 330 &&
          dC + solis.orbitRadii[3] < GALAXY_RADIUS * 0.95 &&
          blackHoles.every((bh) => dist3(cand, bh.position) > solis.maxReach + bh.gravityRange + 26)
        ) {
          const score = Math.abs(dS - 245) + dist3(cand, solis.position) * 0.2;
          if (score < bestScore) {
            bestScore = score;
            bestSolis = cand;
          }
        }
      }
    }
  }
  if (bestSolis) solis.position = bestSolis;

  // Deterministic 3D relaxation + relocation rounds enforce strict non-overlapping orbital reaches
  for (let round = 0; round < 8 && !areSystemsClear(systems, blackHoles); round += 1) {
    if (round > 0) {
      for (let i = 1; i < systems.length; i += 1) {
        if (isOneSystemClear(i, systems, blackHoles)) continue;
        const openPos = findOpenSystemPosition(i, systems, blackHoles);
        if (openPos) systems[i].position = openPos;
      }
    }

    for (let step = 0; step < 600 && !areSystemsClear(systems, blackHoles); step += 1) {
      for (let i = 0; i < systems.length; i += 1) {
        const a = systems[i];
        const p = a.position;

        const sdx = p.x - PLAYER_SPAWN.x;
        const sdy = p.y - PLAYER_SPAWN.y;
        const sdz = p.z - PLAYER_SPAWN.z;
        const dSpawn = Math.hypot(sdx, sdy, sdz) || 1;
        if (a.id === 'sys-solis') {
          if (dSpawn > 325) {
            const pull = (dSpawn - 325) * 0.5;
            p.x -= (sdx / dSpawn) * pull;
            p.y -= (sdy / dSpawn) * pull;
            p.z -= (sdz / dSpawn) * pull;
          } else if (dSpawn < 180) {
            const push = (180 - dSpawn) * 0.5;
            p.x += (sdx / dSpawn) * push;
            p.y += (sdy / dSpawn) * push;
            p.z += (sdz / dSpawn) * push;
          }
        } else {
          const minSpawnDist = a.sunRadius * 2.6 + 24 + 2;
          if (dSpawn < minSpawnDist) {
            const push = (minSpawnDist - dSpawn) * 0.45;
            p.x += (sdx / dSpawn) * push;
            p.y += (sdy / dSpawn) * push;
            p.z += (sdz / dSpawn) * push;
          }
        }

        for (const bh of blackHoles) {
          const bdx = p.x - bh.position.x;
          const bdy = p.y - bh.position.y;
          const bdz = p.z - bh.position.z;
          const dBh = Math.hypot(bdx, bdy, bdz) || 1;
          const reqBh = a.maxReach + bh.gravityRange + 24 + 2;
          if (dBh < reqBh) {
            const push = (reqBh - dBh) * 0.55;
            p.x += (bdx / dBh) * push - (bdz / dBh) * push * 0.25;
            p.y += (bdy / dBh) * push;
            p.z += (bdz / dBh) * push + (bdx / dBh) * push * 0.25;
          }
        }

        const cdx = p.x - WORLD_CENTER.x;
        const cdy = p.y - WORLD_CENTER.y;
        const cdz = p.z - WORLD_CENTER.z;
        const dCenter = Math.hypot(cdx, cdy, cdz) || 1;
        const maxCenter = Math.min(GALAXY_RADIUS * 0.85, GALAXY_RADIUS * 0.95 - a.orbitRadii[3]) - 2;
        if (dCenter > maxCenter) {
          const pull = (dCenter - maxCenter) * 0.55;
          p.x -= (cdx / dCenter) * pull;
          p.y -= (cdy / dCenter) * pull;
          p.z -= (cdz / dCenter) * pull;
        }

        for (let j = i + 1; j < systems.length; j += 1) {
          const b = systems[j];
          const q = b.position;
          const dx = q.x - p.x;
          const dy = q.y - p.y;
          const dz = q.z - p.z;
          const dPair = Math.hypot(dx, dy, dz) || 1;
          const reqPair = a.maxReach + b.maxReach + 28 + 2;
          if (dPair < reqPair) {
            const push = (reqPair - dPair) * 0.4;
            const wa = a.id === 'sys-solis' ? 0.05 : 0.5;
            const wb = 1 - wa;
            const sx = (dx / dPair) * push - (dz / dPair) * push * 0.2;
            const sz = (dz / dPair) * push + (dx / dPair) * push * 0.2;
            const sy = (dy / dPair) * push;
            p.x -= sx * wa * 2;
            p.y -= sy * wa * 2;
            p.z -= sz * wa * 2;
            q.x += sx * wb * 2;
            q.y += sy * wb * 2;
            q.z += sz * wb * 2;
          }
        }

        p.y = Math.max(WORLD_CENTER.y - 115, Math.min(WORLD_CENTER.y + 115, p.y));
      }
    }
  }

  if (!areSystemsClear(systems, blackHoles)) {
    throw new Error('Unable to place all star systems with required orbital clearances');
  }

  return systems.map(({ maxReach, ...sys }) => sys);
}

function buildDistantGalaxies(rand) {
  const galaxies = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  // 3 prominent hero galaxies spaced evenly around the sky so one is visible in almost every direction
  const heroBaseDirs = [
    { az: 0.45, el: 0.34 },
    { az: 0.45 + (Math.PI * 2) / 3, el: -0.36 },
    { az: 0.45 + (Math.PI * 4) / 3, el: 0.14 },
  ];

  for (let i = 0; i < heroBaseDirs.length; i += 1) {
    const az = heroBaseDirs[i].az + (rand() - 0.5) * 0.25;
    const el = heroBaseDirs[i].el + (rand() - 0.5) * 0.18;
    const cosEl = Math.cos(el);
    const dir = normalize({
      x: Math.cos(az) * cosEl,
      y: Math.sin(el),
      z: Math.sin(az) * cosEl,
    });
    const palette = GALAXY_PALETTES[i % GALAXY_PALETTES.length];
    galaxies.push({
      dir,
      distance: Math.round(3620 + rand() * 440),
      size: Math.round(520 + rand() * 200),
      type: i % 2, // spiral or barred spiral for maximum hero detail
      tilt: Number((0.35 + rand() * 0.75).toFixed(3)),
      roll: Number((rand() * Math.PI * 2).toFixed(3)),
      coreColor: palette.core,
      armColor: palette.arm,
      knotColor: palette.knot,
      brightness: Number((0.86 + rand() * 0.14).toFixed(3)),
      arms: 2 + Math.floor(rand() * 3),
    });
  }

  // 21 smaller deep-field galaxies distributed across the full 3D sphere via jittered Fibonacci lattice
  const deepCount = 21;
  const azOffset = rand() * Math.PI * 2;
  for (let i = 0; i < deepCount; i += 1) {
    const t = (i + 0.5) / deepCount;
    const baseY = 1 - 2 * t;
    const phi = azOffset + i * goldenAngle + (rand() - 0.5) * 0.35;
    const dy = Math.max(-0.98, Math.min(0.98, baseY + (rand() - 0.5) * 0.12));
    const rScale = Math.sqrt(Math.max(0, 1 - dy * dy));
    const dir = normalize({
      x: Math.cos(phi) * rScale,
      y: dy,
      z: Math.sin(phi) * rScale,
    });
    const palette = GALAXY_PALETTES[Math.floor(rand() * GALAXY_PALETTES.length)];
    galaxies.push({
      dir,
      distance: Math.round(3600 + rand() * 500),
      size: Math.round(200 + rand() * 280),
      type: Math.floor(rand() * 4),
      tilt: Number(((rand() * 2 - 1) * 1.25).toFixed(3)),
      roll: Number((rand() * Math.PI * 2).toFixed(3)),
      coreColor: palette.core,
      armColor: palette.arm,
      knotColor: palette.knot,
      brightness: Number((0.45 + rand() * 0.37).toFixed(3)),
      arms: 2 + Math.floor(rand() * 3),
    });
  }

  return galaxies;
}

/**
 * Builds the full deterministic galaxy layout for a given integer seed.
 */
export function buildGalaxyLayout(seed = 202604) {
  const s = (seed >>> 0) ^ hash('nostr-space-galaxy-v1');
  const rand = rng(s);
  const armOffset = 0.38 + (rand() - 0.5) * 0.2;
  const spiralTwist = 1.65;

  const blackHoles = buildBlackHoles(rand, armOffset, spiralTwist);
  const systems = buildSystems(rand, armOffset, spiralTwist, blackHoles);
  const distantGalaxies = buildDistantGalaxies(rand);

  return {
    center: { ...WORLD_CENTER },
    radius: GALAXY_RADIUS,
    arms: GALAXY_ARMS,
    blackHoles,
    systems,
    distantGalaxies,
  };
}

export const GALAXY_LAYOUT = buildGalaxyLayout();
