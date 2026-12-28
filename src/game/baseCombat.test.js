// Run with: node --test "src/game/baseCombat.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_SHIELD_LEVELS,
  BASE_SHIELD_MAX_LEVEL,
  BASE_SHIELD_REGEN_DELAY_MS,
  PLANET_BASE_MAX_HP,
  SPACE_BASE_MAX_HP,
  applyBaseDamage,
  createBaseCombatState,
  getBaseShieldNextCost,
  getShipRepairCost,
  regenBaseShield,
  setBaseShieldLevel,
} from './baseCombat.js';
import { HomeBase } from './HomeBase.js';

test('createBaseCombatState initializes space and planet bases with clamped shield levels', () => {
  const space0 = createBaseCombatState('space', 0);
  assert.deepEqual(space0, {
    type: 'space',
    hp: SPACE_BASE_MAX_HP,
    maxHp: SPACE_BASE_MAX_HP,
    shield: BASE_SHIELD_LEVELS[0].maxShield,
    maxShield: BASE_SHIELD_LEVELS[0].maxShield,
    shieldLevel: 0,
    regenPerSec: BASE_SHIELD_LEVELS[0].regenPerSec,
    lastDamagedAt: 0,
  });

  const planet2 = createBaseCombatState('planet', 2);
  assert.equal(planet2.type, 'planet');
  assert.equal(planet2.hp, PLANET_BASE_MAX_HP);
  assert.equal(planet2.maxHp, PLANET_BASE_MAX_HP);
  assert.equal(planet2.shieldLevel, 2);
  assert.equal(planet2.shield, BASE_SHIELD_LEVELS[2].maxShield);
  assert.equal(planet2.maxShield, BASE_SHIELD_LEVELS[2].maxShield);
  assert.equal(planet2.regenPerSec, BASE_SHIELD_LEVELS[2].regenPerSec);

  const clampedHigh = createBaseCombatState('space', 99);
  assert.equal(clampedHigh.shieldLevel, BASE_SHIELD_MAX_LEVEL);
  assert.equal(clampedHigh.maxShield, BASE_SHIELD_LEVELS[BASE_SHIELD_MAX_LEVEL].maxShield);

  const clampedLow = createBaseCombatState('space', -5);
  assert.equal(clampedLow.shieldLevel, 0);
});

test('applyBaseDamage absorbs with shield first, overflows to hull, and destroys at 0 hp', () => {
  const state = createBaseCombatState('planet', 0); // 500 hp, 150 shield

  // Pure shield hit
  const r1 = applyBaseDamage(state, 100, 1000);
  assert.deepEqual(r1, {
    shieldAbsorbed: 100,
    hullDamage: 0,
    destroyed: false,
    hp: 500,
    maxHp: 500,
    shield: 50,
    maxShield: 150,
  });
  assert.equal(state.lastDamagedAt, 1000);

  // Overflow from shield to hull
  const r2 = applyBaseDamage(state, 200, 2000);
  assert.deepEqual(r2, {
    shieldAbsorbed: 50,
    hullDamage: 150,
    destroyed: false,
    hp: 350,
    maxHp: 500,
    shield: 0,
    maxShield: 150,
  });
  assert.equal(state.lastDamagedAt, 2000);

  // Lethal hull damage
  const r3 = applyBaseDamage(state, 400, 3000);
  assert.deepEqual(r3, {
    shieldAbsorbed: 0,
    hullDamage: 350,
    destroyed: true,
    hp: 0,
    maxHp: 500,
    shield: 0,
    maxShield: 150,
  });
});

test('regenBaseShield waits for 8s delay then regenerates up to maxShield while alive', () => {
  const state = createBaseCombatState('space', 1); // maxShield 300, regenPerSec 7
  applyBaseDamage(state, 100, 10000); // shield now 200, lastDamagedAt 10000

  // Before delay elapses -> no regen
  regenBaseShield(state, 2, 10000 + BASE_SHIELD_REGEN_DELAY_MS - 1);
  assert.equal(state.shield, 200);

  // Exactly at delay -> regens 7 * 2 = 14
  regenBaseShield(state, 2, 10000 + BASE_SHIELD_REGEN_DELAY_MS);
  assert.equal(state.shield, 214);

  // Clamps at maxShield
  regenBaseShield(state, 100, 10000 + BASE_SHIELD_REGEN_DELAY_MS + 5000);
  assert.equal(state.shield, 300);

  // Destroyed base does not regenerate shield
  applyBaseDamage(state, 1000, 30000);
  assert.equal(state.hp, 0);
  assert.equal(state.shield, 0);
  regenBaseShield(state, 10, 30000 + BASE_SHIELD_REGEN_DELAY_MS + 1000);
  assert.equal(state.shield, 0);
});

test('setBaseShieldLevel upgrades maxShield, regenPerSec, and boosts current shield by gained capacity', () => {
  const state = createBaseCombatState('space', 0); // maxShield 150
  applyBaseDamage(state, 100, 1000); // shield now 50

  // Upgrade 0 -> 1 (maxShield 150 -> 300, gained +150 -> shield becomes 200)
  setBaseShieldLevel(state, 1);
  assert.equal(state.shieldLevel, 1);
  assert.equal(state.maxShield, 300);
  assert.equal(state.regenPerSec, 7);
  assert.equal(state.shield, 200);

  // Clamps out-of-range level to max level
  setBaseShieldLevel(state, 10);
  assert.equal(state.shieldLevel, BASE_SHIELD_MAX_LEVEL);
  assert.equal(state.maxShield, 1050);
  assert.equal(state.regenPerSec, 22);
  // Gained 1050 - 300 = 750 -> 200 + 750 = 950
  assert.equal(state.shield, 950);

  // Downgrade clamps shield to new maxShield
  setBaseShieldLevel(state, 0);
  assert.equal(state.shieldLevel, 0);
  assert.equal(state.maxShield, 150);
  assert.equal(state.shield, 150);
});

test('getBaseShieldNextCost returns expected costs and null at max level', () => {
  assert.equal(getBaseShieldNextCost(0), 80);
  assert.equal(getBaseShieldNextCost(1), 140);
  assert.equal(getBaseShieldNextCost(2), 220);
  assert.equal(getBaseShieldNextCost(3), 320);
  assert.equal(getBaseShieldNextCost(4), null);
  assert.equal(getBaseShieldNextCost(99), null);
});

test('getShipRepairCost computes missingHp and alloy cost with minimum 5 when damaged', () => {
  assert.deepEqual(getShipRepairCost(100, 100), { needed: false, missingHp: 0, cost: 0 });
  assert.deepEqual(getShipRepairCost(110, 100), { needed: false, missingHp: 0, cost: 0 });
  // Small damage hits minimum cost of 5
  assert.deepEqual(getShipRepairCost(95, 100), { needed: true, missingHp: 5, cost: 5 });
  assert.deepEqual(getShipRepairCost(80, 100), { needed: true, missingHp: 20, cost: 5 });
  // Larger damage scales at ceil(missingHp / 4)
  assert.deepEqual(getShipRepairCost(79, 100), { needed: true, missingHp: 21, cost: 6 });
  assert.deepEqual(getShipRepairCost(0, 100), { needed: true, missingHp: 100, cost: 25 });
  // Fractional hp rounds missingHp up
  assert.deepEqual(getShipRepairCost(99.2, 100), { needed: true, missingHp: 1, cost: 5 });
});

test('HomeBase upgrades and persists space and planetary shield levels independently', () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };

  try {
    const home = new HomeBase();
    home.open('pubkey-shields');
    assert.equal(home.spaceShieldLevel, 0);
    assert.equal(home.planetShieldLevel, 0);
    assert.equal(home.nextSpaceShieldCost(), 80);
    assert.equal(home.nextPlanetShieldCost(), 80);

    // Insufficient alloy fails cleanly
    home.alloy = 50;
    const failSpace = home.upgradeSpaceShield();
    assert.equal(failSpace.ok, false);
    assert.equal(home.spaceShieldLevel, 0);
    assert.equal(home.alloy, 50);

    // Give enough alloy to upgrade space to L2 (80 + 140 = 220) and planet to L1 (80)
    home.collect(300); // alloy = 350
    assert.deepEqual(home.upgradeSpaceShield(), { ok: true, level: 1, cost: 80 });
    assert.deepEqual(home.upgradeSpaceShield(), { ok: true, level: 2, cost: 140 });
    assert.deepEqual(home.upgradePlanetShield(), { ok: true, level: 1, cost: 80 });
    assert.equal(home.alloy, 50);
    assert.equal(home.nextSpaceShieldCost(), 220);
    assert.equal(home.nextPlanetShieldCost(), 140);

    // Reload from localStorage and verify persistence
    const reloaded = new HomeBase();
    reloaded.open('pubkey-shields');
    assert.equal(reloaded.spaceShieldLevel, 2);
    assert.equal(reloaded.planetShieldLevel, 1);
    assert.equal(reloaded.alloy, 50);

    // Max out space shield (L2 -> L3: 220, L3 -> L4: 320)
    reloaded.collect(600);
    assert.deepEqual(reloaded.upgradeSpaceShield(), { ok: true, level: 3, cost: 220 });
    assert.deepEqual(reloaded.upgradeSpaceShield(), { ok: true, level: 4, cost: 320 });
    assert.equal(reloaded.nextSpaceShieldCost(), null);
    const maxed = reloaded.upgradeSpaceShield();
    assert.equal(maxed.ok, false);
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = prevStorage;
    }
  }
});
