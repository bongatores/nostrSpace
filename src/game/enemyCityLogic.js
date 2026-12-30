/*
 * Pure deterministic logic for the Brimstone Enemy Citadel City & Garrison Army.
 * No Three.js dependency so it runs identically in Node unit tests and the browser.
 */
import { PLANET_DEFS, anyTangent, glideOnSphere, hash, rng, tangentOnSphere } from './planets.js';

export const CITADEL_REBUILD_MS = 5 * 60 * 1000;
export const CITADEL_CITY_VICTORY_ALLOY = 1000;
export const CITADEL_CITY_VICTORY_SCORE = 2500;

export const CITADEL_CORE_SHIELD_REGEN_RATE = 28;
export const CITADEL_CORE_SHIELD_REGEN_DELAY_MS = 3000;
export const CITADEL_CORE_PROTECTED_DAMAGE_SCALE = 0.4;
export const CITADEL_OTHER_SHIELD_REGEN_RATE = 6;
export const CITADEL_OTHER_SHIELD_REGEN_DELAY_MS = 10000;

const RAW_CENTER_DIR = { x: 0.42, y: 0.78, z: 0.46 };

function normalizeVec3(v) {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-8) return { x: 0, y: 1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function crossVec3(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export const CITADEL_CENTER_DIR = normalizeVec3(RAW_CENTER_DIR);

function getBrimstoneRadius() {
  const brim = PLANET_DEFS.find((p) => p.id === 'brimstone');
  return brim && Number.isFinite(brim.radius) ? brim.radius : 22.84;
}

/**
 * Places a structure at exact geodesic `arcDist` and azimuth `angle` around `centerDir`
 * on a sphere of `sphereRadius`, using `glideOnSphere` from `./planets.js`.
 */
function placeOnCitadelSphere(centerDir, t1, t2, angle, arcDist, sphereRadius) {
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const tanDir = {
    x: t1.x * cosA + t2.x * sinA,
    y: t1.y * cosA + t2.y * sinA,
    z: t1.z * cosA + t2.z * sinA,
  };
  const p = { x: centerDir.x, y: centerDir.y, z: centerDir.z };
  const theta = Math.min(Math.PI * 0.46, Math.max(0, arcDist / sphereRadius));
  const projectedLen = Math.tan(theta) * sphereRadius;
  glideOnSphere(p, tanDir, projectedLen, sphereRadius);

  const outward = { x: tanDir.x, y: tanDir.y, z: tanDir.z };
  tangentOnSphere(p, outward);
  return { dir: normalizeVec3(p), tangent: normalizeVec3(outward) };
}

/**
 * Deterministically creates Brimstone's 15-structure fortified Enemy Citadel City state:
 * - 1 Command Spire (core)
 * - 4 Shield Generators (inner ring, ~11u)
 * - 4 Shipyard Hangars / Barracks (mid ring, ~14-16u)
 * - 6 Heavy Defense / AA Towers (outer perimeter, ~17-21u)
 */
export function createCitadelState(seed = 77) {
  const rand = rng(hash(`brimstone-citadel-v1-${seed}`));
  const sphereRadius = getBrimstoneRadius();
  const centerDir = { ...CITADEL_CENTER_DIR };
  const t1 = normalizeVec3(anyTangent(centerDir));
  const t2 = normalizeVec3(crossVec3(centerDir, t1));

  const structures = [];

  // 1) Command Spire (Core)
  structures.push({
    id: 'citadel-core',
    type: 'core',
    label: 'Command Spire',
    dir: { ...centerDir },
    tangent: { ...t1 },
    arcDist: 0,
    maxHp: 1200,
    hp: 1200,
    maxShield: 600,
    shield: 600,
    radius: 4.2,
    height: 18.0,
    alloyReward: 400,
    scoreReward: 1000,
    alive: true,
    lastDamagedAt: 0,
  });

  // 2) 4 Shield Generators (inner ring ~11u from center)
  for (let i = 0; i < 4; i += 1) {
    const angle = i * (Math.PI * 0.5) + (rand() - 0.5) * 0.14;
    const arcDist = 10.6 + rand() * 0.9;
    const { dir, tangent } = placeOnCitadelSphere(centerDir, t1, t2, angle, arcDist, sphereRadius);
    structures.push({
      id: `citadel-generator-${i}`,
      type: 'generator',
      label: `Shield Generator ${i + 1}`,
      dir,
      tangent,
      arcDist,
      maxHp: 350,
      hp: 350,
      maxShield: 120,
      shield: 120,
      radius: 2.3,
      height: 7.5,
      alloyReward: 120,
      scoreReward: 250,
      alive: true,
      lastDamagedAt: 0,
    });
  }

  // 3) 4 Shipyard Hangars / Barracks (mid ring ~14-16u from center, diagonal between generators)
  for (let i = 0; i < 4; i += 1) {
    const angle = Math.PI * 0.25 + i * (Math.PI * 0.5) + (rand() - 0.5) * 0.1;
    const arcDist = 14.1 + rand() * 1.2;
    const { dir, tangent } = placeOnCitadelSphere(centerDir, t1, t2, angle, arcDist, sphereRadius);
    structures.push({
      id: `citadel-hangar-${i}`,
      type: 'hangar',
      label: `Shipyard Hangar ${i + 1}`,
      dir,
      tangent,
      arcDist,
      maxHp: 320,
      hp: 320,
      maxShield: 100,
      shield: 100,
      radius: 3.1,
      height: 6.0,
      alloyReward: 90,
      scoreReward: 200,
      alive: true,
      lastDamagedAt: 0,
    });
  }

  // 4) 6 Heavy Defense / AA Towers (outer perimeter ~17-21u from center, staggered from hangars)
  const turretBaseAngles = [0, 1.18, 1.96, Math.PI, Math.PI + 1.18, Math.PI + 1.96];
  for (let i = 0; i < 6; i += 1) {
    const angle = turretBaseAngles[i] + (rand() - 0.5) * 0.08;
    const arcDist = i === 0 || i === 3 ? 17.8 + rand() * 1.4 : 19.4 + rand() * 1.4;
    const { dir, tangent } = placeOnCitadelSphere(centerDir, t1, t2, angle, arcDist, sphereRadius);
    structures.push({
      id: `citadel-turret-${i}`,
      type: 'turret',
      label: `Heavy AA Tower ${i + 1}`,
      dir,
      tangent,
      arcDist,
      maxHp: 280,
      hp: 280,
      maxShield: 80,
      shield: 80,
      radius: 2.1,
      height: 9.5,
      fireCooldownMs: 1150,
      range: 165,
      damage: 14,
      alloyReward: 80,
      scoreReward: 180,
      alive: true,
      lastDamagedAt: 0,
      lastFireAt: 0,
    });
  }

  return {
    seed,
    sphereRadius,
    centerDir,
    structures,
    cityDestroyed: false,
    destroyedAt: 0,
    totalStructures: structures.length,
    aliveCount: structures.length,
    troopers: [],
  };
}

function countAliveByType(state, type) {
  if (!state || !Array.isArray(state.structures)) return 0;
  let count = 0;
  for (let i = 0; i < state.structures.length; i += 1) {
    const s = state.structures[i];
    if (s.alive && s.type === type) count += 1;
  }
  return count;
}

/**
 * Applies damage to a citadel structure by id.
 * - Shield absorbs damage before hull HP.
 * - While ANY Shield Generator is alive, the Command Spire's active shield resists damage
 *   (damageScale = 0.4), making the Core heavily fortified until generators are knocked out.
 * - Destroying all 15 structures marks `state.cityDestroyed = true` and awards the city victory bonus.
 */
export function damageCitadelStructure(state, structureId, amount, now = Date.now()) {
  if (!state || !Array.isArray(state.structures)) {
    return {
      hit: false,
      destroyed: false,
      structure: null,
      alloyEarned: 0,
      scoreEarned: 0,
      cityCleared: false,
      victoryAlloy: 0,
      victoryScore: 0,
    };
  }

  const structure = state.structures.find((s) => s.id === structureId) || null;
  const rawDmg = Number(amount);
  if (!structure || !structure.alive || !Number.isFinite(rawDmg) || rawDmg <= 0) {
    return {
      hit: false,
      destroyed: false,
      structure,
      alloyEarned: 0,
      scoreEarned: 0,
      cityCleared: false,
      victoryAlloy: 0,
      victoryScore: 0,
    };
  }

  const generatorsAlive = countAliveByType(state, 'generator');
  const damageScale =
    structure.type === 'core' && structure.shield > 0 && generatorsAlive > 0
      ? CITADEL_CORE_PROTECTED_DAMAGE_SCALE
      : 1.0;

  structure.lastDamagedAt = now;

  let remaining = rawDmg;
  let shieldDamage = 0;
  let hullDamage = 0;

  if (structure.shield > 0) {
    const effectiveShieldHit = remaining * damageScale;
    if (effectiveShieldHit <= structure.shield) {
      structure.shield = Math.max(0, structure.shield - effectiveShieldHit);
      shieldDamage = effectiveShieldHit;
      remaining = 0;
    } else {
      shieldDamage = structure.shield;
      const rawUsedByShield = structure.shield / damageScale;
      structure.shield = 0;
      remaining = Math.max(0, remaining - rawUsedByShield);
    }
  }

  if (remaining > 0) {
    hullDamage = Math.min(structure.hp, remaining);
    structure.hp = Math.max(0, structure.hp - remaining);
  }

  if (structure.hp <= 0) {
    structure.hp = 0;
    structure.shield = 0;
    structure.alive = false;

    let aliveCount = 0;
    for (let i = 0; i < state.structures.length; i += 1) {
      if (state.structures[i].alive) aliveCount += 1;
    }
    state.aliveCount = aliveCount;

    let cityCleared = false;
    let victoryAlloy = 0;
    let victoryScore = 0;
    if (!state.cityDestroyed && state.aliveCount === 0) {
      state.cityDestroyed = true;
      state.destroyedAt = now;
      cityCleared = true;
      victoryAlloy = CITADEL_CITY_VICTORY_ALLOY;
      victoryScore = CITADEL_CITY_VICTORY_SCORE;
    }

    return {
      hit: true,
      destroyed: true,
      structure,
      shieldDamage,
      hullDamage,
      shieldAbsorbed: shieldDamage > 0 && hullDamage === 0,
      damageScale,
      alloyEarned: structure.alloyReward,
      scoreEarned: structure.scoreReward,
      cityCleared,
      victoryAlloy,
      victoryScore,
    };
  }

  return {
    hit: true,
    destroyed: false,
    structure,
    shieldDamage,
    hullDamage,
    shieldAbsorbed: shieldDamage > 0 && hullDamage === 0,
    damageScale,
    alloyEarned: 0,
    scoreEarned: 0,
    cityCleared: false,
    victoryAlloy: 0,
    victoryScore: 0,
  };
}

/**
 * Steps shield regeneration across all surviving citadel structures:
 * - Command Spire: regenerates rapidly (28/s after 3s) ONLY while >= 1 Shield Generator lives.
 * - Other structures: regenerate slowly (6/s after 10s).
 */
export function stepCitadelRegen(state, dt, now = Date.now()) {
  if (!state || !Array.isArray(state.structures)) return state;
  const stepDt = Math.max(0, Number(dt) || 0);
  if (stepDt <= 0 || state.cityDestroyed) return state;

  const generatorsAlive = countAliveByType(state, 'generator');

  for (let i = 0; i < state.structures.length; i += 1) {
    const s = state.structures[i];
    if (!s.alive || s.shield >= s.maxShield) continue;

    if (s.type === 'core') {
      if (generatorsAlive > 0 && now - s.lastDamagedAt >= CITADEL_CORE_SHIELD_REGEN_DELAY_MS) {
        s.shield = Math.min(s.maxShield, s.shield + CITADEL_CORE_SHIELD_REGEN_RATE * stepDt);
      }
    } else if (now - s.lastDamagedAt >= CITADEL_OTHER_SHIELD_REGEN_DELAY_MS) {
      s.shield = Math.min(s.maxShield, s.shield + CITADEL_OTHER_SHIELD_REGEN_RATE * stepDt);
    }
  }

  return state;
}

/**
 * Returns whether a totally destroyed citadel has elapsed its 5-minute rebuild cooldown.
 */
export function canRebuildCitadel(state, now = Date.now()) {
  if (!state || !state.cityDestroyed || !state.destroyedAt) return false;
  return now - state.destroyedAt >= CITADEL_REBUILD_MS;
}

/**
 * Returns the maximum number of orbital defense fighter ships Brimstone maintains
 * based on surviving Hangars and Command Spire, capped for mobile & desktop.
 */
export function getCitadelArmadaLimit(state, isMobile = false) {
  if (!state || state.cityDestroyed || state.aliveCount <= 0) return 0;
  const hangarsAlive = countAliveByType(state, 'hangar');
  const coreAlive = countAliveByType(state, 'core') > 0;
  if (isMobile) {
    return Math.min(8, 2 + hangarsAlive * 1 + (coreAlive ? 2 : 0));
  }
  return Math.min(14, 4 + hangarsAlive * 2 + (coreAlive ? 2 : 0));
}

/**
 * Returns the maximum number of ground garrison troopers defending Brimstone's citadel streets,
 * scaling down as Hangars are destroyed and dropping to 0 when the city is destroyed.
 */
export function getCitadelGroundTrooperLimit(state, isMobile = false) {
  if (!state || state.cityDestroyed || state.aliveCount <= 0) return 0;
  const hangarsAlive = countAliveByType(state, 'hangar');
  const coreAlive = countAliveByType(state, 'core') > 0;
  if (isMobile) {
    return Math.min(6, 1 + hangarsAlive * 1 + (coreAlive ? 1 : 0));
  }
  return Math.min(10, 1 + hangarsAlive * 2 + (coreAlive ? 1 : 0));
}

/**
 * Summarizes the citadel's live siege status for the HUD.
 */
export function getCitadelHudSummary(state) {
  if (!state || !Array.isArray(state.structures)) {
    return {
      aliveCount: 0,
      totalStructures: 0,
      coreHp: 0,
      coreMaxHp: 0,
      coreShield: 0,
      coreMaxShield: 0,
      generatorsAlive: 0,
      turretsAlive: 0,
      hangarsAlive: 0,
      cityDestroyed: true,
      progressPct: 100,
    };
  }

  let aliveCount = 0;
  let generatorsAlive = 0;
  let turretsAlive = 0;
  let hangarsAlive = 0;
  let core = null;

  for (let i = 0; i < state.structures.length; i += 1) {
    const s = state.structures[i];
    if (s.type === 'core') core = s;
    if (!s.alive) continue;
    aliveCount += 1;
    if (s.type === 'generator') generatorsAlive += 1;
    else if (s.type === 'turret') turretsAlive += 1;
    else if (s.type === 'hangar') hangarsAlive += 1;
  }

  const totalStructures = state.totalStructures || state.structures.length;
  const destroyedCount = Math.max(0, totalStructures - aliveCount);
  const progressPct =
    totalStructures > 0 ? Math.round((destroyedCount / totalStructures) * 100) : 100;

  return {
    aliveCount,
    totalStructures,
    coreHp: core ? Math.max(0, core.hp) : 0,
    coreMaxHp: core ? core.maxHp : 0,
    coreShield: core ? Math.max(0, core.shield) : 0,
    coreMaxShield: core ? core.maxShield : 0,
    generatorsAlive,
    turretsAlive,
    hangarsAlive,
    cityDestroyed: Boolean(state.cityDestroyed || aliveCount === 0),
    progressPct,
  };
}
