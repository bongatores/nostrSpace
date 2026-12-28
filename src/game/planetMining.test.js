import assert from 'node:assert/strict';
import test from 'node:test';
import { PLANET_DEFS, planetLocalToWorldDir } from './planets.js';
import {
  getMiningNodeWorldPos,
  getPlanetMiningProfile,
  hitMiningNode,
  resolveSurfacePropCollisions,
} from './planetMining.js';

function arcDistanceOnSphere(a, b, radius) {
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  return Math.acos(dot) * radius;
}

test('getPlanetMiningProfile is deterministic and respects biome yield tiers', () => {
  const meadow = PLANET_DEFS.find((p) => p.palette.name === 'Meadow');
  const oceanic = PLANET_DEFS.find((p) => p.palette.name === 'Oceanic');
  const desert = PLANET_DEFS.find((p) => p.palette.name === 'Desert');
  const glacier = PLANET_DEFS.find((p) => p.palette.name === 'Glacier');
  const amethyst = PLANET_DEFS.find((p) => p.palette.name === 'Amethyst');
  const volcanic = PLANET_DEFS.find((p) => p.palette.name === 'Volcanic' && p.id !== 'brimstone');
  const brimstone = PLANET_DEFS.find((p) => p.id === 'brimstone');

  assert.ok(meadow && oceanic && desert && glacier && amethyst && volcanic && brimstone);

  const p1 = getPlanetMiningProfile(meadow);
  const p2 = getPlanetMiningProfile(meadow);
  assert.deepEqual(p1, p2);

  assert.ok(p1.alloyPerNode >= 12 && p1.alloyPerNode <= 18, `Meadow yield ${p1.alloyPerNode}`);
  const pOcean = getPlanetMiningProfile(oceanic);
  assert.ok(pOcean.alloyPerNode >= 12 && pOcean.alloyPerNode <= 18, `Oceanic yield ${pOcean.alloyPerNode}`);

  const pDesert = getPlanetMiningProfile(desert);
  assert.ok(pDesert.alloyPerNode >= 22 && pDesert.alloyPerNode <= 32, `Desert yield ${pDesert.alloyPerNode}`);

  const pGlacier = getPlanetMiningProfile(glacier);
  assert.ok(pGlacier.alloyPerNode >= 22 && pGlacier.alloyPerNode <= 32, `Glacier yield ${pGlacier.alloyPerNode}`);

  const pAmethyst = getPlanetMiningProfile(amethyst);
  assert.ok(pAmethyst.alloyPerNode >= 22 && pAmethyst.alloyPerNode <= 32, `Amethyst yield ${pAmethyst.alloyPerNode}`);

  const pVolcanic = getPlanetMiningProfile(volcanic);
  assert.ok(pVolcanic.alloyPerNode >= 30 && pVolcanic.alloyPerNode <= 42, `Volcanic yield ${pVolcanic.alloyPerNode}`);

  const pBrim = getPlanetMiningProfile(brimstone);
  assert.equal(pBrim.alloyPerNode, 55);
  assert.equal(pBrim.tier, 5);

  // Brimstone must be strictly the richest planet in the galaxy
  const allYields = new Set();
  for (const def of PLANET_DEFS) {
    const prof = getPlanetMiningProfile(def);
    assert.ok(prof.oreName.length > 0);
    assert.ok(prof.nodeHp >= 3);
    assert.ok(prof.respawnSec >= 30);
    allYields.add(prof.alloyPerNode);
    if (def.id !== 'brimstone') {
      assert.ok(
        prof.alloyPerNode < pBrim.alloyPerNode,
        `${def.id} (${prof.alloyPerNode}) should be less than Brimstone (${pBrim.alloyPerNode})`
      );
    }
  }
  assert.ok(allYields.size >= 10, `Expected varied yields across 56 planets, got ${allYields.size}`);
});

test('resolveSurfacePropCollisions pushes overlapping player outside stone/tree without NaN', () => {
  const planet = PLANET_DEFS[0];
  const R = planet.radius;
  const props = [
    {
      dir: { x: 0, y: 1, z: 0 },
      radius: 0.72,
      height: 0.78,
      kind: 'rock',
      baseH: R,
    },
  ];

  // Slightly overlapping the rock on the unit sphere
  const angleOffset = 0.3 / R;
  const localDir = { x: Math.sin(angleOffset), y: Math.cos(angleOffset), z: 0 };
  const playerRadius = 0.45;
  const res = resolveSurfacePropCollisions(localDir, 0, planet, props, playerRadius);

  assert.equal(res.collided, true);
  assert.ok(!Number.isNaN(localDir.x) && !Number.isNaN(localDir.y) && !Number.isNaN(localDir.z));
  const norm = Math.hypot(localDir.x, localDir.y, localDir.z);
  assert.ok(Math.abs(norm - 1) < 1e-6, `Expected unit vector, got length ${norm}`);

  const finalDist = arcDistanceOnSphere(localDir, props[0].dir, R);
  assert.ok(
    finalDist >= props[0].radius + playerRadius - 1e-3,
    `Expected arc distance >= ${props[0].radius + playerRadius}, got ${finalDist}`
  );

  // Exact center overlap should still resolve cleanly with no NaN
  const centered = { x: 0, y: 1, z: 0 };
  const resCenter = resolveSurfacePropCollisions(centered, 0, planet, props, playerRadius);
  assert.equal(resCenter.collided, true);
  assert.ok(!Number.isNaN(centered.x) && !Number.isNaN(centered.y) && !Number.isNaN(centered.z));
  assert.ok(Math.abs(Math.hypot(centered.x, centered.y, centered.z) - 1) < 1e-6);
  assert.ok(arcDistanceOnSphere(centered, props[0].dir, R) >= props[0].radius + playerRadius - 1e-3);
});

test('resolveSurfacePropCollisions allows jumping over low stones and ignores depleted crystals', () => {
  const planet = PLANET_DEFS[0];
  const R = planet.radius;
  const now = 100_000;
  const lowStone = {
    dir: { x: 0, y: 1, z: 0 },
    radius: 0.72,
    height: 0.78,
    kind: 'rock',
    baseH: R,
  };
  const depletedCrystal = {
    dir: { x: 1, y: 0, z: 0 },
    radius: 0.62,
    height: 1.75,
    kind: 'crystal',
    baseH: R,
    depletedUntil: now + 30_000,
  };

  // Jumping above lowStone.height (altitude 1.1 > 0.78) should not collide
  const aboveDir = { x: 0, y: 1, z: 0 };
  const jumpRes = resolveSurfacePropCollisions(aboveDir, 1.1, planet, [lowStone], 0.45, now);
  assert.equal(jumpRes.collided, false);
  assert.deepEqual(aboveDir, { x: 0, y: 1, z: 0 });

  // Walking through a depleted crystal vein should not collide
  const crystalDir = { x: 1, y: 0, z: 0 };
  const depRes = resolveSurfacePropCollisions(crystalDir, 0, planet, [depletedCrystal], 0.45, now);
  assert.equal(depRes.collided, false);
});

test('hitMiningNode damages, breaks, awards planet alloy, depletes, and respawns a crystal vein', () => {
  const brimstone = PLANET_DEFS.find((p) => p.id === 'brimstone');
  assert.ok(brimstone);
  const testPlanet = {
    ...brimstone,
    position: { x: 100, y: 20, z: -50 },
    spinAngle: 0.65,
  };
  const profile = getPlanetMiningProfile(testPlanet);

  const node = {
    id: 'brimstone-crystal-0',
    planetId: testPlanet.id,
    dir: { x: 0, y: 0, z: 1 },
    radius: 0.62,
    height: 1.75,
    kind: 'crystal',
    baseH: testPlanet.radius + 1.5,
    scale: 1.0,
    index: 0,
    hp: profile.nodeHp,
    maxHp: profile.nodeHp,
    depletedUntil: 0,
  };

  // Compute world position accounting for spinAngle
  const wDir = planetLocalToWorldDir(testPlanet, node.dir);
  const expectedPos = getMiningNodeWorldPos(node, testPlanet);
  assert.ok(Math.abs(expectedPos.x - (testPlanet.position.x + wDir.x * (node.baseH + node.height * 0.45))) < 1e-6);

  // Aim ray straight at the crystal from 8 units away
  const rayOrigin = {
    x: expectedPos.x + wDir.x * 8,
    y: expectedPos.y + wDir.y * 8,
    z: expectedPos.z + wDir.z * 8,
  };
  const rayDir = { x: -wDir.x, y: -wDir.y, z: -wDir.z };
  const t0 = 500_000;

  // Damage without breaking
  const firstHit = hitMiningNode([node], rayOrigin, rayDir, testPlanet, 24, 2, t0);
  assert.equal(firstHit.hit, true);
  assert.equal(firstHit.broken, false);
  assert.equal(firstHit.hpLeft, profile.nodeHp - 2);
  assert.equal(firstHit.maxHp, profile.nodeHp);
  assert.ok(firstHit.worldPos);

  // Final hit breaks the vein and awards Brimstone's unique alloyPerNode
  const breakHit = hitMiningNode([node], rayOrigin, rayDir, testPlanet, 24, profile.nodeHp, t0 + 500);
  assert.equal(breakHit.hit, true);
  assert.equal(breakHit.broken, true);
  assert.equal(breakHit.alloyEarned, profile.alloyPerNode);
  assert.equal(breakHit.oreName, profile.oreName);
  assert.equal(node.hp, 0);
  assert.equal(node.depletedUntil, t0 + 500 + profile.respawnSec * 1000);

  // Depleted vein cannot be hit before respawn
  const missWhileDepleted = hitMiningNode([node], rayOrigin, rayDir, testPlanet, 24, 1, t0 + 5000);
  assert.equal(missWhileDepleted.hit, false);

  // After respawn time elapses, the vein is minable again
  const afterRespawn = hitMiningNode(
    [node],
    rayOrigin,
    rayDir,
    testPlanet,
    24,
    1,
    node.depletedUntil + 100
  );
  assert.equal(afterRespawn.hit, true);
  assert.equal(afterRespawn.broken, false);
  assert.equal(afterRespawn.hpLeft, profile.nodeHp - 1);
});
