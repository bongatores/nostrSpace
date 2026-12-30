// Run with: node --test "src/game/*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from './base.js';
import { HomeBase } from './HomeBase.js';

test('turret bays survive the trip through Nostr', () => {
  const bays = [3, 0, 1, 2, 0, 0];
  assert.deepEqual(B.parseTurrets(B.serializeTurrets(bays)), bays);
});

test('claims from strangers cannot break the rules', () => {
  for (const bad of ['', 'null', '[]', '{"t":5}', '{"t":[9,-1,"3",1.5,null]}', undefined]) {
    assert.deepEqual(B.parseTurrets(bad), B.emptyBays());
  }
  assert.equal(B.parseTurrets(JSON.stringify({ t: Array(500).fill(3) })).length, B.BAYS);
});

test('turrets built in the first version are kept', () => {
  const old = '{"v":1,"d":2,"m":[[0,2,-4,3,6],[1,2,6,-3,3],[0,1,7,4,3]]}';
  assert.deepEqual(B.parseTurrets(old), [2, 1, 0, 0, 0, 0]);
});

test('a new pilot can afford a turret, and levels always help', () => {
  assert.ok(B.STARTING_ALLOY >= B.nextCost(0));
  assert.equal(B.nextCost(B.MAX_LEVEL), null);
  assert.ok(B.fireInterval(3) < B.fireInterval(2) && B.fireInterval(2) < B.fireInterval(1));
});

test('HomeBase stores space base and planetary base independently and persists both', () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };

  try {
    const home = new HomeBase();
    home.open('pubkey-abc');
    home.place = { x: 10, y: 20, z: 30 };
    home.collect(200);

    // Upgrade space base bay 0 to level 1
    assert.equal(home.upgrade(0), null);
    assert.deepEqual(home.bays, [1, 0, 0, 0, 0, 0]);
    assert.equal(home.planetBase, null);
    assert.equal(home.nextPlanetUpgrade(), null);

    // Establish planetary base with default bays -> [1, 0, 0, 0, 0, 0]
    home.setPlanetBase('orunia', { x: 0, y: 1, z: 0 });
    assert.deepEqual(home.planetBase, {
      planetId: 'orunia',
      dir: { x: 0, y: 1, z: 0 },
      bays: [1, 0, 0, 0, 0, 0],
      garrison: 0,
      createdAt: 0,
      unpublished: true,
    });
    // Space base remained untouched
    assert.deepEqual(home.bays, [1, 0, 0, 0, 0, 0]);
    assert.deepEqual(home.place, { x: 10, y: 20, z: 30 });

    // Upgrade planetary turret -> bay 1 goes 0 -> 1 (cost 20)
    const alloyBefore = home.alloy;
    const res = home.upgradePlanetTurret();
    assert.deepEqual(res, { ok: true, bay: 1, level: 1, cost: B.TURRET_COST[0] });
    assert.equal(home.alloy, alloyBefore - B.TURRET_COST[0]);
    assert.deepEqual(home.planetBase.bays, [1, 1, 0, 0, 0, 0]);
    assert.equal(home.planetBase.unpublished, true);
    // Space base bays still untouched
    assert.deepEqual(home.bays, [1, 0, 0, 0, 0, 0]);

    // Updating planet location with bays = null preserves existing planet bays
    home.setPlanetBase('veldor', { x: 1, y: 0, z: 0 }, null, 1700000000, false);
    assert.deepEqual(home.planetBase.bays, [1, 1, 0, 0, 0, 0]);
    assert.equal(home.planetBase.planetId, 'veldor');
    assert.equal(home.planetBase.unpublished, false);

    // Reload from localStorage into a fresh HomeBase instance
    const reloaded = new HomeBase();
    reloaded.open('pubkey-abc');
    assert.deepEqual(reloaded.bays, [1, 0, 0, 0, 0, 0]);
    assert.deepEqual(reloaded.place, { x: 10, y: 20, z: 30 });
    assert.deepEqual(reloaded.planetBase, {
      planetId: 'veldor',
      dir: { x: 1, y: 0, z: 0 },
      bays: [1, 1, 0, 0, 0, 0],
      garrison: 0,
      createdAt: 1700000000,
      unpublished: false,
    });
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = prevStorage;
    }
  }
});

test('upgradePlanetTurret checks alloy and max level cleanly', () => {
  const home = new HomeBase();
  home.alloy = 10;
  home.setPlanetBase('orunia', { x: 0, y: 0, z: 1 });

  // Needs 20 alloy to upgrade bay 1 from 0 -> 1, has 10
  const poor = home.upgradePlanetTurret();
  assert.equal(poor.ok, false);
  assert.match(poor.reason, /Need 10 more alloy/);
  assert.deepEqual(home.planetBase.bays, [1, 0, 0, 0, 0, 0]);

  // Max out all 6 bays at level 3
  home.alloy = 500;
  home.setPlanetBase('orunia', { x: 0, y: 0, z: 1 }, [3, 3, 3, 3, 3, 3]);
  assert.equal(home.nextPlanetUpgrade(), null);
  const maxed = home.upgradePlanetTurret();
  assert.deepEqual(maxed, { ok: false, reason: 'All planetary turrets are at max level' });
});

test('base construction costs are 100 for space and 300 for planetary', () => {
  assert.equal(B.SPACE_BASE_COST, 100);
  assert.equal(B.PLANET_BASE_COST, 300);
});

test('HomeBase.spend rejects insufficient alloy and deducts & persists when sufficient', () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };

  try {
    const home = new HomeBase();
    home.open('pubkey-spend');
    home.alloy = 90;
    home.save();

    // Insufficient alloy for a space base (100)
    assert.equal(home.spend(B.SPACE_BASE_COST), false);
    assert.equal(home.alloy, 90);

    // Collect more alloy and spend for a space base (100)
    home.collect(250); // now 340
    assert.equal(home.spend(B.SPACE_BASE_COST), true);
    assert.equal(home.alloy, 240);

    // Insufficient alloy for a planetary base (300)
    assert.equal(home.spend(B.PLANET_BASE_COST), false);
    assert.equal(home.alloy, 240);

    // Collect 60 more (now 300) and spend for a planetary base
    home.collect(60);
    assert.equal(home.spend(B.PLANET_BASE_COST), true);
    assert.equal(home.alloy, 0);

    // Verify persistence across reload
    const reloaded = new HomeBase();
    reloaded.open('pubkey-spend');
    assert.equal(reloaded.alloy, 0);

    // Reward alloy collected in main menu (before open) is added to saved alloy and persisted
    const menuSession = new HomeBase();
    menuSession.collect(150);
    menuSession.open('pubkey-spend');
    assert.equal(menuSession.alloy, 150);

    const afterReload = new HomeBase();
    afterReload.open('pubkey-spend');
    assert.equal(afterReload.alloy, 150);
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = prevStorage;
    }
  }
});

test('clampGarrison sanitizes values to [0, PLANET_GARRISON_MAX]', () => {
  assert.equal(B.PLANET_GARRISON_MAX, 6);
  assert.equal(B.PLANET_GARRISON_COST, 50);
  assert.equal(B.clampGarrison(undefined), 0);
  assert.equal(B.clampGarrison('bad'), 0);
  assert.equal(B.clampGarrison(-4), 0);
  assert.equal(B.clampGarrison('3'), 3);
  assert.equal(B.clampGarrison(4.9), 4);
  assert.equal(B.clampGarrison(99), B.PLANET_GARRISON_MAX);
});

test('HomeBase.recruitPlanetGarrison deducts alloy, enforces cap, and persists across reload', () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };

  try {
    const home = new HomeBase();
    home.open('pubkey-garrison');

    // Cannot recruit before claiming a planetary base
    const noBase = home.recruitPlanetGarrison();
    assert.equal(noBase.ok, false);
    assert.match(noBase.reason, /Build a planetary base first/);

    home.setPlanetBase('orunia', { x: 0, y: 1, z: 0 });
    home.alloy = 30;
    const poor = home.recruitPlanetGarrison();
    assert.equal(poor.ok, false);
    assert.match(poor.reason, /Need 20 more alloy/);
    assert.equal(home.planetBase.garrison, 0);

    // Fund and recruit up to max capacity (6 * 50 = 300)
    home.alloy = 350;
    for (let i = 1; i <= B.PLANET_GARRISON_MAX; i += 1) {
      const res = home.recruitPlanetGarrison();
      assert.deepEqual(res, {
        ok: true,
        count: i,
        max: B.PLANET_GARRISON_MAX,
        cost: B.PLANET_GARRISON_COST,
      });
    }
    assert.equal(home.alloy, 50);
    assert.equal(home.planetBase.garrison, B.PLANET_GARRISON_MAX);
    assert.equal(home.planetBase.unpublished, true);

    // Further recruitment is rejected at max capacity
    const full = home.recruitPlanetGarrison();
    assert.equal(full.ok, false);
    assert.match(full.reason, /max capacity/);
    assert.equal(home.alloy, 50);

    // Relocating planetary base with garrison omitted preserves the squad
    home.setPlanetBase('brimstone', { x: 0, y: 0, z: 1 }, null, 1700000500, false);
    assert.equal(home.planetBase.garrison, B.PLANET_GARRISON_MAX);

    // Reload from storage verifies garrison persistence
    const reloaded = new HomeBase();
    reloaded.open('pubkey-garrison');
    assert.equal(reloaded.planetBase.planetId, 'brimstone');
    assert.equal(reloaded.planetBase.garrison, B.PLANET_GARRISON_MAX);
    assert.equal(reloaded.alloy, 50);
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = prevStorage;
    }
  }
});
