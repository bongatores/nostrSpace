// Run with: node --test "src/game/*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import { GAME_CONSTANTS } from './constants.js';
import { WORLD_CENTER } from './world.js';
import {
  GALAXY_ARMS,
  GALAXY_LAYOUT,
  GALAXY_RADIUS,
  PLAYER_SPAWN,
  STAR_CLASSES,
  buildGalaxyLayout,
} from './galaxy.js';

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

test('buildGalaxyLayout is deterministic and matches default GALAXY_LAYOUT', () => {
  const first = buildGalaxyLayout(202604);
  const second = buildGalaxyLayout(202604);

  assert.deepEqual(first, second);
  assert.deepEqual(GALAXY_LAYOUT, first);
  assert.equal(GALAXY_RADIUS, GAME_CONSTANTS.WORLD_RADIUS);
  assert.equal(GALAXY_RADIUS, 2100);
  assert.equal(GALAXY_ARMS, 3);
  assert.deepEqual(first.center, WORLD_CENTER);
  assert.equal(first.radius, GALAXY_RADIUS);
  assert.equal(first.arms, GALAXY_ARMS);
});

test('black holes include 1 core at WORLD_CENTER and 3 minor black holes clear of spawn', () => {
  const { blackHoles } = GALAXY_LAYOUT;
  assert.equal(blackHoles.length, 4);

  const core = blackHoles.filter((bh) => bh.isCore);
  const minor = blackHoles.filter((bh) => !bh.isCore);
  assert.equal(core.length, 1);
  assert.equal(minor.length, 3);

  assert.equal(core[0].id, 'bh-core');
  assert.equal(core[0].name, 'Cypher Core');
  assert.deepEqual(core[0].position, WORLD_CENTER);
  assert.equal(core[0].horizonRadius, 32);
  assert.equal(core[0].dangerRadius, 112);
  assert.equal(core[0].gravityRange, GAME_CONSTANTS.BLACKHOLE_GRAVITY_RANGE);
  assert.equal(core[0].pullStrength, GAME_CONSTANTS.BLACKHOLE_PULL_STRENGTH);
  assert.equal(core[0].orbitSwirl, GAME_CONSTANTS.BLACKHOLE_ORBIT_SWIRL);
  assert.equal(core[0].tilt, 0.22);
  assert.equal(core[0].accentHex, 0xf59e0b);

  assert.deepEqual(
    minor.map((b) => b.id),
    ['bh-erebus', 'bh-vesper', 'bh-relay']
  );

  for (const bh of blackHoles) {
    const dCenter = dist3(bh.position, WORLD_CENTER);
    assert.ok(
      dCenter <= GALAXY_RADIUS * 0.76,
      `${bh.id} should be within GALAXY_RADIUS * 0.76 (got ${dCenter})`
    );

    const dSpawn = dist3(bh.position, PLAYER_SPAWN);
    assert.ok(
      dSpawn > bh.gravityRange + 35,
      `${bh.id} should be clear of PLAYER_SPAWN (${dSpawn} <= ${bh.gravityRange + 35})`
    );

    if (!bh.isCore) {
      assert.ok(
        dCenter >= 670 && dCenter <= GALAXY_RADIUS * 0.76,
        `${bh.id} expected in outer-gap sector (got ${dCenter})`
      );
      assert.ok(Math.abs(bh.position.y - WORLD_CENTER.y) <= 55);
      assert.ok(bh.horizonRadius >= 20.0 && bh.horizonRadius <= 21.5);
      assert.ok(bh.dangerRadius >= 84 && bh.dangerRadius <= 92);
      assert.ok(bh.gravityRange >= 168 && bh.gravityRange <= 180);
      assert.equal(bh.pullStrength, 28);
      assert.equal(bh.orbitSwirl, 21);
      assert.ok(bh.tilt >= 0.28 && bh.tilt <= 0.48);
    }
  }
});

test('all 14 star systems sit inside galaxy bounds and clear of black holes, each other, and spawn', () => {
  const { systems, blackHoles } = GALAXY_LAYOUT;
  assert.equal(systems.length, 14);

  const ids = new Set(systems.map((s) => s.id));
  assert.equal(ids.size, 14);

  const expectedRadii = { O: 64, B: 55, G: 50, P: 46, K: 42, M: 36 };
  for (const [key, rad] of Object.entries(expectedRadii)) {
    assert.ok(STAR_CLASSES[key]);
    assert.equal(STAR_CLASSES[key].radius, rad);
    assert.ok(STAR_CLASSES[key].radius >= 36 && STAR_CLASSES[key].radius <= 64);
  }

  for (let i = 0; i < systems.length; i += 1) {
    const sys = systems[i];
    const spec = STAR_CLASSES[sys.starClass];
    assert.ok(spec, `Unknown starClass ${sys.starClass}`);
    assert.equal(sys.sunRadius, spec.radius);
    assert.equal(sys.coreColor, spec.core);
    assert.equal(sys.coronaColor, spec.corona);
    assert.ok(sys.arm >= 0 && sys.arm < GALAXY_ARMS);
    assert.ok(Array.isArray(sys.orbitRadii) && sys.orbitRadii.length === 4);
    const expectedInner = Math.ceil(sys.sunRadius * 2.55 + 32);
    assert.deepEqual(sys.orbitRadii, [
      expectedInner,
      expectedInner + 76,
      expectedInner + 156,
      expectedInner + 238,
    ]);
    assert.ok(sys.orbitRadii.every((r) => r > sys.sunRadius * 2.35));

    const maxReach = sys.orbitRadii[3] + 56;
    const dCenter = dist3(sys.position, WORLD_CENTER);
    assert.ok(
      dCenter < GALAXY_RADIUS * 0.85,
      `${sys.id} outside bounds: ${dCenter} >= ${GALAXY_RADIUS * 0.85}`
    );
    assert.ok(
      dCenter + sys.orbitRadii[3] < GALAXY_RADIUS * 0.95,
      `${sys.id} outer orbit outside bounds: ${dCenter + sys.orbitRadii[3]} >= ${GALAXY_RADIUS * 0.95}`
    );

    const dSpawn = dist3(sys.position, PLAYER_SPAWN);
    assert.ok(
      dSpawn > sys.sunRadius * 2.6 + 24,
      `${sys.id} too close to PLAYER_SPAWN: ${dSpawn} <= ${sys.sunRadius * 2.6 + 24}`
    );

    for (const bh of blackHoles) {
      const dBh = dist3(sys.position, bh.position);
      assert.ok(
        dBh > maxReach + bh.gravityRange + 36,
        `${sys.id} orbital reach overlaps ${bh.id}: ${dBh} <= ${maxReach + bh.gravityRange + 36}`
      );
    }

    for (let j = i + 1; j < systems.length; j += 1) {
      const other = systems[j];
      const otherReach = other.orbitRadii[3] + 56;
      const dSys = dist3(sys.position, other.position);
      assert.ok(
        dSys > maxReach + otherReach + 40,
        `${sys.id} orbital reach overlaps ${other.id}: ${dSys} <= ${maxReach + otherReach + 40}`
      );
    }
  }

  const solis = systems.find((s) => s.id === 'sys-solis');
  assert.ok(solis);
  const dSolisSpawn = dist3(solis.position, PLAYER_SPAWN);
  assert.ok(
    dSolisSpawn >= 250 && dSolisSpawn <= 490,
    `sys-solis should sit near PLAYER_SPAWN (250..490), got ${dSolisSpawn}`
  );
});

test('distantGalaxies has >= 20 entries with unit dir vectors, valid types, and >= 3 hero galaxies', () => {
  const { distantGalaxies } = GALAXY_LAYOUT;
  assert.ok(distantGalaxies.length >= 20);
  assert.equal(distantGalaxies.length, 24);

  const heroes = [];
  for (const g of distantGalaxies) {
    const dirLen = Math.hypot(g.dir.x, g.dir.y, g.dir.z);
    assert.ok(Math.abs(dirLen - 1) < 1e-6, `Expected unit dir vector, got length ${dirLen}`);
    assert.ok(g.distance >= 4800 && g.distance <= 5500);
    assert.ok(g.size >= 280 && g.size <= 980);
    assert.ok([0, 1, 2, 3].includes(g.type));
    assert.ok(g.brightness >= 0.45 && g.brightness <= 1.0);
    assert.ok(g.arms >= 2 && g.arms <= 4 && Number.isInteger(g.arms));
    assert.equal(typeof g.tilt, 'number');
    assert.equal(typeof g.roll, 'number');
    assert.equal(typeof g.coreColor, 'number');
    assert.equal(typeof g.armColor, 'number');
    assert.equal(typeof g.knotColor, 'number');

    if (g.size >= 400 && g.brightness >= 0.85) {
      heroes.push(g);
    }
  }

  assert.ok(heroes.length >= 3, `Expected at least 3 hero galaxies, got ${heroes.length}`);
  for (let i = 0; i < heroes.length; i += 1) {
    for (let j = i + 1; j < heroes.length; j += 1) {
      const dot =
        heroes[i].dir.x * heroes[j].dir.x +
        heroes[i].dir.y * heroes[j].dir.y +
        heroes[i].dir.z * heroes[j].dir.z;
      assert.ok(dot < 0.25, `Hero galaxies ${i} and ${j} should be well-spaced (dot=${dot})`);
    }
  }
});
