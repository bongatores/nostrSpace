// Run with: node --test "src/game/shipUpgrades.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_UPGRADE_LEVEL,
  SHIP_UPGRADE_BASE_RANGE,
  SHIP_UPGRADE_STORAGE_KEY,
  SHIP_UPGRADE_TRACKS,
  ShipUpgrades,
  canUpgradeShipAtBase,
} from './shipUpgrades.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    dump: () => Object.fromEntries(map),
  };
}

function createMockHomeBase(initialAlloy = 0) {
  return {
    alloy: initialAlloy,
    spend(amount) {
      if (this.alloy < amount) return false;
      this.alloy -= amount;
      return true;
    },
  };
}

test('canUpgradeShipAtBase rejects when away from bases and allows near/docked at space or planet bases', () => {
  assert.equal(SHIP_UPGRADE_BASE_RANGE, 38);

  assert.deepEqual(canUpgradeShipAtBase(), {
    allowed: false,
    baseLabel: null,
    baseType: null,
  });
  assert.deepEqual(
    canUpgradeShipAtBase({ nearSpaceBase: false, dockedAtBase: false, nearPlanetBase: false }),
    { allowed: false, baseLabel: null, baseType: null }
  );

  const nearSpace = canUpgradeShipAtBase({ nearSpaceBase: true });
  assert.equal(nearSpace.allowed, true);
  assert.equal(nearSpace.baseType, 'space');
  assert.ok(typeof nearSpace.baseLabel === 'string' && nearSpace.baseLabel.length > 0);

  const docked = canUpgradeShipAtBase({ dockedAtBase: true });
  assert.equal(docked.allowed, true);
  assert.equal(docked.baseType, 'space');
  assert.ok(typeof docked.baseLabel === 'string' && docked.baseLabel.length > 0);

  const nearPlanet = canUpgradeShipAtBase({ nearPlanetBase: true });
  assert.equal(nearPlanet.allowed, true);
  assert.equal(nearPlanet.baseType, 'planet');
  assert.ok(typeof nearPlanet.baseLabel === 'string' && nearPlanet.baseLabel.length > 0);
});

test('ShipUpgrades.upgrade refuses when not near a base without spending alloy', () => {
  const storage = createMemoryStorage();
  const upgrades = new ShipUpgrades({ storage });
  const homeBase = createMockHomeBase(500);

  const res = upgrades.upgrade('hull', homeBase, {
    nearSpaceBase: false,
    dockedAtBase: false,
    nearPlanetBase: false,
  });

  assert.deepEqual(res, { ok: false, reason: 'not_near_base' });
  assert.equal(homeBase.alloy, 500);
  assert.equal(upgrades.getStats().levels.hull, 0);
});

test('ShipUpgrades.upgrade refuses when alloy is insufficient', () => {
  const storage = createMemoryStorage();
  const upgrades = new ShipUpgrades({ storage });
  const homeBase = createMockHomeBase(50); // Hull level 1 costs 60

  const res = upgrades.upgrade('hull', homeBase, { nearSpaceBase: true });

  assert.deepEqual(res, { ok: false, reason: 'insufficient_alloy', cost: 60 });
  assert.equal(homeBase.alloy, 50);
  assert.equal(upgrades.getStats().levels.hull, 0);
});

test('ShipUpgrades.upgrade deducts alloy, persists to storage, and updates getStats', () => {
  const storage = createMemoryStorage();
  const upgrades = new ShipUpgrades({ storage });
  const homeBase = createMockHomeBase(1000);

  // Initial level-0 stats
  assert.deepEqual(upgrades.getStats(), {
    maxHp: 100,
    weaponDamage: 1,
    fireCooldownMult: 1.0,
    speedMult: 1.0,
    boostDrainMult: 1.0,
    boostRegenMult: 1.0,
    levels: { hull: 0, weapons: 0, engines: 0, boost: 0 },
  });

  const r1 = upgrades.upgrade('hull', homeBase, { dockedAtBase: true });
  assert.equal(r1.ok, true);
  assert.equal(r1.trackId, 'hull');
  assert.equal(r1.level, 1);
  assert.equal(r1.cost, 60);
  assert.equal(r1.stats.maxHp, 130);
  assert.equal(homeBase.alloy, 940);

  const r2 = upgrades.upgrade('weapons', homeBase, { nearPlanetBase: true });
  assert.equal(r2.ok, true);
  assert.equal(r2.level, 1);
  assert.equal(r2.cost, 75);
  assert.equal(r2.stats.weaponDamage, 1.35);
  assert.equal(r2.stats.fireCooldownMult, 0.88);
  assert.equal(homeBase.alloy, 865);

  const r3 = upgrades.upgrade('engines', homeBase, { nearSpaceBase: true });
  assert.equal(r3.ok, true);
  assert.equal(r3.stats.speedMult, 1.14);

  const r4 = upgrades.upgrade('boost', homeBase, { nearPlanetBase: true });
  assert.equal(r4.ok, true);
  assert.equal(r4.stats.boostDrainMult, 0.85);
  assert.equal(r4.stats.boostRegenMult, 1.2);

  // Verify persisted under the expected key and reloaded cleanly
  assert.ok(storage.getItem(SHIP_UPGRADE_STORAGE_KEY));
  const reloaded = new ShipUpgrades({ storage });
  assert.deepEqual(reloaded.getStats(), upgrades.getStats());
});

test('ShipUpgrades.upgrade stops at MAX_UPGRADE_LEVEL and getNextCost returns null', () => {
  const storage = createMemoryStorage();
  const upgrades = new ShipUpgrades({ storage });
  const homeBase = createMockHomeBase(5000);

  const expectedCosts = SHIP_UPGRADE_TRACKS.hull.costs;
  for (let i = 0; i < MAX_UPGRADE_LEVEL; i += 1) {
    assert.equal(upgrades.getNextCost('hull'), expectedCosts[i]);
    const res = upgrades.upgrade('hull', homeBase, { nearSpaceBase: true });
    assert.equal(res.ok, true);
    assert.equal(res.level, i + 1);
  }

  assert.equal(upgrades.getNextCost('hull'), null);
  assert.equal(upgrades.getStats().maxHp, 250);

  const alloyBefore = homeBase.alloy;
  const maxedRes = upgrades.upgrade('hull', homeBase, { nearSpaceBase: true });
  assert.deepEqual(maxedRes, { ok: false, reason: 'max_level' });
  assert.equal(homeBase.alloy, alloyBefore);
});

test('ShipUpgrades.serialize returns HUD-friendly snapshots for all 4 tracks', () => {
  const storage = createMemoryStorage();
  const upgrades = new ShipUpgrades({ storage });
  const homeBase = createMockHomeBase(2000);

  // Max out boost track
  for (let i = 0; i < MAX_UPGRADE_LEVEL; i += 1) {
    upgrades.upgrade('boost', homeBase, { nearSpaceBase: true });
  }

  const snapshot = upgrades.serialize();
  assert.equal(snapshot.length, 4);

  const hull = snapshot.find((t) => t.id === 'hull');
  assert.equal(hull.name, 'Hull Armor');
  assert.equal(hull.level, 0);
  assert.equal(hull.maxLevel, MAX_UPGRADE_LEVEL);
  assert.equal(hull.nextCost, 60);
  assert.equal(hull.currentLabel, '100 HP');
  assert.equal(hull.nextLabel, '130 HP');

  const boost = snapshot.find((t) => t.id === 'boost');
  assert.equal(boost.level, MAX_UPGRADE_LEVEL);
  assert.equal(boost.nextCost, null);
  assert.equal(boost.nextLabel, null);
  assert.equal(boost.currentLabel, '48% Drain · 200% Regen');
});

test('ShipUpgrades handles corrupt or unavailable storage safely', () => {
  const badStorage = {
    getItem: () => '{not-valid-json',
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  const upgrades = new ShipUpgrades({ storage: badStorage });
  assert.deepEqual(upgrades.getStats().levels, { hull: 0, weapons: 0, engines: 0, boost: 0 });

  const homeBase = createMockHomeBase(500);
  const res = upgrades.upgrade('engines', homeBase, { nearSpaceBase: true });
  assert.equal(res.ok, true);
  assert.equal(res.level, 1);
});
