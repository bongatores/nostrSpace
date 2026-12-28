export const SPACE_BASE_MAX_HP = 600;
export const PLANET_BASE_MAX_HP = 500;
export const BASE_SHIELD_MAX_LEVEL = 4;

export const BASE_SHIELD_LEVELS = [
  { maxShield: 150, regenPerSec: 4, cost: 0 },
  { maxShield: 300, regenPerSec: 7, cost: 80 },
  { maxShield: 500, regenPerSec: 11, cost: 140 },
  { maxShield: 750, regenPerSec: 16, cost: 220 },
  { maxShield: 1050, regenPerSec: 22, cost: 320 },
];

export const BASE_SHIELD_REGEN_DELAY_MS = 8000;

function clampShieldLevel(level) {
  const n = Number(level);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(BASE_SHIELD_MAX_LEVEL, Math.floor(n)));
}

export function createBaseCombatState(type = 'space', shieldLevel = 0) {
  const normalizedType = type === 'planet' ? 'planet' : 'space';
  const maxHp = normalizedType === 'planet' ? PLANET_BASE_MAX_HP : SPACE_BASE_MAX_HP;
  const lvl = clampShieldLevel(shieldLevel);
  const spec = BASE_SHIELD_LEVELS[lvl];
  return {
    type: normalizedType,
    hp: maxHp,
    maxHp,
    shield: spec.maxShield,
    maxShield: spec.maxShield,
    shieldLevel: lvl,
    regenPerSec: spec.regenPerSec,
    lastDamagedAt: 0,
  };
}

export function setBaseShieldLevel(state, level) {
  const lvl = clampShieldLevel(level);
  const spec = BASE_SHIELD_LEVELS[lvl];
  const gained = Math.max(0, spec.maxShield - state.maxShield);
  state.shieldLevel = lvl;
  state.maxShield = spec.maxShield;
  state.regenPerSec = spec.regenPerSec;
  state.shield = Math.max(0, Math.min(state.maxShield, state.shield + gained));
  return state;
}

export function applyBaseDamage(state, amount, now = Date.now()) {
  const dmg = Math.max(0, Number(amount) || 0);
  const shieldAbsorbed = Math.min(state.shield, dmg);
  state.shield = Math.max(0, state.shield - shieldAbsorbed);
  const remaining = dmg - shieldAbsorbed;
  const hullDamage = Math.min(state.hp, remaining);
  state.hp = Math.max(0, state.hp - hullDamage);
  if (dmg > 0) {
    state.lastDamagedAt = now;
  }
  return {
    shieldAbsorbed,
    hullDamage,
    destroyed: state.hp <= 0,
    hp: state.hp,
    maxHp: state.maxHp,
    shield: state.shield,
    maxShield: state.maxShield,
  };
}

export function regenBaseShield(state, dt, now = Date.now()) {
  if (
    state.hp > 0 &&
    state.shield < state.maxShield &&
    now - state.lastDamagedAt >= BASE_SHIELD_REGEN_DELAY_MS
  ) {
    state.shield = Math.min(state.maxShield, state.shield + state.regenPerSec * Math.max(0, dt));
  }
  return state.shield;
}

export function getBaseShieldNextCost(level) {
  const lvl = clampShieldLevel(level);
  if (lvl >= BASE_SHIELD_MAX_LEVEL) return null;
  return BASE_SHIELD_LEVELS[lvl + 1].cost;
}

export function getShipRepairCost(hp, maxHp) {
  const missingHp = Math.max(0, Math.ceil(maxHp - hp));
  if (missingHp <= 0) {
    return { needed: false, missingHp: 0, cost: 0 };
  }
  const cost = Math.max(5, Math.ceil(missingHp / 4));
  return { needed: true, missingHp, cost };
}
