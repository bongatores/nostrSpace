// Run with: node --test "src/game/*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import { GALAXY_LAYOUT, PLAYER_SPAWN } from './galaxy.js';
import {
  PLANET_DEFS,
  PLANET_PALETTES,
  applyPlanetGravity,
  getPlanetOrbitTime,
  glideOnSphere,
  gravityAt,
  planetGround,
  planetHeight,
  planetLocalToWorldDir,
  planetSurfaceRadius,
  resolvePlanetCollision,
  syncPlanetOrbitsToTime,
  tangentOnSphere,
  anyTangent,
  rng,
  unitOnSphere,
  updatePlanetOrbits,
  worldDirToPlanetLocal,
} from './planets.js';

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

test('56 walkable planets across 7 biomes orbit the 14 star systems with proportional relief', () => {
  assert.ok(PLANET_DEFS.length >= 50);
  assert.equal(PLANET_DEFS.length, 56);
  assert.equal(Object.keys(PLANET_PALETTES).length, 7);

  const ids = new Set(PLANET_DEFS.map((p) => p.id));
  const names = new Set(PLANET_DEFS.map((p) => p.name));
  assert.equal(ids.size, 56);
  assert.equal(names.size, 56);

  assert.equal(PLANET_DEFS[0].name, 'Orunia');
  assert.equal(PLANET_DEFS[0].systemId, 'sys-solis');
  assert.equal(PLANET_DEFS[0].radius, 25.0);
  assert.equal(PLANET_DEFS[1].name, 'Veldor');
  assert.equal(PLANET_DEFS[1].systemId, 'sys-solis');
  assert.equal(PLANET_DEFS[1].radius, 28.0);
  assert.equal(PLANET_DEFS[2].name, 'Lumwen');
  assert.equal(PLANET_DEFS[2].systemId, 'sys-solis');
  assert.equal(PLANET_DEFS[2].radius, 22.5);

  const systemById = new Map(GALAXY_LAYOUT.systems.map((s) => [s.id, s]));
  const ringedCount = PLANET_DEFS.filter((p) => Boolean(p.ring)).length;
  assert.ok(ringedCount >= 10 && ringedCount <= 20, `Expected ~25% ringed planets, got ${ringedCount}`);

  for (let i = 0; i < PLANET_DEFS.length; i += 1) {
    const def = PLANET_DEFS[i];
    const parent = systemById.get(def.systemId);
    assert.ok(parent, `Missing parent system ${def.systemId}`);
    assert.ok(def.radius >= 16 && def.radius <= 29, `${def.name} radius out of range: ${def.radius}`);
    assert.ok(def.radius >= 16.0 && def.radius <= 28.5, `${def.name} radius out of target range: ${def.radius}`);
    assert.ok(
      def.gravityRange >= 36 && def.gravityRange <= 60,
      `${def.name} gravityRange out of range: ${def.gravityRange}`
    );
    assert.ok(
      def.radius < parent.sunRadius,
      `${def.name} radius ${def.radius} must be < star radius ${parent.sunRadius}`
    );
    assert.ok(
      def.radius <= parent.sunRadius * 0.56 + 1e-9,
      `${def.name} radius ${def.radius} exceeds 0.56 * star radius ${parent.sunRadius}`
    );

    for (const s of GALAXY_LAYOUT.systems) {
      assert.ok(
        dist3(def.position, s.position) > s.sunRadius * 2.35 + def.radius + 10,
        `${def.name} inside heat zone of star ${s.id}`
      );
    }
    assert.ok(
      dist3(def.position, PLAYER_SPAWN) > def.gravityRange + 20,
      `${def.name} too close to PLAYER_SPAWN`
    );
    for (const bh of GALAXY_LAYOUT.blackHoles) {
      assert.ok(
        dist3(def.position, bh.position) > bh.gravityRange + def.gravityRange + 10,
        `${def.name} inside gravity well of black hole ${bh.id}`
      );
    }
    for (let j = i + 1; j < PLANET_DEFS.length; j += 1) {
      const other = PLANET_DEFS[j];
      const d = dist3(def.position, other.position);
      assert.ok(
        d > def.gravityRange + other.gravityRange + 6,
        `${def.name} and ${other.name} gravity wells overlap (${d} <= ${def.gravityRange + other.gravityRange + 6})`
      );
    }

    const r = rng(def.seed + 99);
    let minH = Infinity;
    let maxH = -Infinity;
    for (let i = 0; i < 400; i += 1) {
      const dir = unitOnSphere(r);
      const h = planetHeight(def, dir);
      assert.ok(Number.isFinite(h));
      minH = Math.min(minH, h);
      maxH = Math.max(maxH, h);
      assert.ok(planetGround(def, dir) >= def.water - 0.35 * (def.radius / 26) - 1e-6);
    }
    assert.ok(
      maxH - minH > def.radius * 0.10,
      `${def.name} should have clear proportional mountains and valleys (relief=${maxH - minH}, radius=${def.radius})`
    );
  }
});

test('gravity pulls strictly radially inward and tapers to zero outside range', () => {
  const def = PLANET_DEFS[0];
  const near = { x: def.position.x + def.radius + 2, y: def.position.y, z: def.position.z };
  const far = { x: def.position.x + def.gravityRange + 5, y: def.position.y, z: def.position.z };

  const nearInfo = gravityAt(def, near);
  assert.ok(nearInfo.inGravity);
  assert.ok(nearInfo.inAtmosphere);
  assert.ok(nearInfo.strength > 10);

  const vel = { x: 0, y: 0, z: 0 };
  applyPlanetGravity(near, vel, def, 0.5);
  assert.ok(vel.x < 0, 'gravity should accelerate toward planet center');
  assert.ok(Math.abs(vel.y) < 1e-6 && Math.abs(vel.z) < 1e-6);

  const farInfo = gravityAt(def, far);
  assert.equal(farInfo.inGravity, false);
  assert.equal(farInfo.strength, 0);
});

test('resolvePlanetCollision keeps ships above mountains and oceans', () => {
  const def = PLANET_DEFS[1];
  const dir = { x: 0, y: 1, z: 0 };
  const surfaceR = planetSurfaceRadius(def, dir);
  const pos = { x: def.position.x, y: def.position.y + surfaceR - 3, z: def.position.z };
  const vel = { x: 0, y: -15, z: 4 };

  const hit = resolvePlanetCollision(pos, vel, 1.4, def, 0.25);
  assert.ok(hit?.hit);
  const d = Math.hypot(pos.x - def.position.x, pos.y - def.position.y, pos.z - def.position.z);
  assert.ok(Math.abs(d - (surfaceR + 1.4)) < 1e-5);
  assert.ok(vel.y > 0, 'inward speed should bounce back out');
  assert.ok(hit.impactSpeed >= 14.9);
});

test('spherical walking glide stays on the unit sphere and keeps tangent orthogonal', () => {
  const p = { x: 0, y: 1, z: 0 };
  const f = anyTangent(p);
  for (let i = 0; i < 120; i += 1) {
    glideOnSphere(p, f, 0.5, PLANET_DEFS[0].radius);
    tangentOnSphere(p, f);
  }
  const pLen = Math.hypot(p.x, p.y, p.z);
  const fLen = Math.hypot(f.x, f.y, f.z);
  const dot = p.x * f.x + p.y * f.y + p.z * f.z;
  assert.ok(Math.abs(pLen - 1) < 1e-6);
  assert.ok(Math.abs(fLen - 1) < 1e-6);
  assert.ok(Math.abs(dot) < 1e-6);
});

test('worldDirToPlanetLocal and planetLocalToWorldDir are exact inverses', () => {
  const r = rng(12345);
  const angles = [0, 0.37, -1.25, Math.PI / 2, Math.PI, 4.91];
  for (const spinAngle of angles) {
    const def = { spinAngle };
    for (let i = 0; i < 20; i += 1) {
      const dir = unitOnSphere(r);
      const local = worldDirToPlanetLocal(def, dir);
      const back = planetLocalToWorldDir(def, local);
      assert.ok(Math.abs(back.x - dir.x) < 1e-12);
      assert.ok(Math.abs(back.y - dir.y) < 1e-12);
      assert.ok(Math.abs(back.z - dir.z) < 1e-12);

      const world = planetLocalToWorldDir(def, dir);
      const backLocal = worldDirToPlanetLocal(def, world);
      assert.ok(Math.abs(backLocal.x - dir.x) < 1e-12);
      assert.ok(Math.abs(backLocal.y - dir.y) < 1e-12);
      assert.ok(Math.abs(backLocal.z - dir.z) < 1e-12);
    }
  }
});

test('updatePlanetOrbits preserves orbitRadius around sunPosition and advances unique spinAngles', () => {
  const saved = PLANET_DEFS.map((def) => ({
    orbitAngle: def.orbitAngle,
    spinAngle: def.spinAngle,
    x: def.position.x,
    y: def.position.y,
    z: def.position.z,
  }));

  try {
    updatePlanetOrbits(12.5);
    updatePlanetOrbits(7.5);
    const totalDt = 20;

    const spinAngles = new Set();
    for (let i = 0; i < PLANET_DEFS.length; i += 1) {
      const def = PLANET_DEFS[i];
      const orig = saved[i];
      const planarRadius = Math.hypot(
        def.position.x - def.sunPosition.x,
        def.position.z - def.sunPosition.z
      );
      assert.ok(
        Math.abs(planarRadius - def.orbitRadius) < 1e-9,
        `${def.name} planar radius ${planarRadius} != orbitRadius ${def.orbitRadius}`
      );
      assert.ok(Math.abs(def.position.y - (def.sunPosition.y + def.orbitY)) < 1e-9);
      assert.ok(Math.abs(def.orbitAngle - (orig.orbitAngle + def.orbitSpeed * totalDt)) < 1e-12);
      assert.ok(Math.abs(def.spinAngle - (orig.spinAngle + def.spinSpeed * totalDt)) < 1e-12);
      assert.ok(def.spinAngle !== 0);
      spinAngles.add(def.spinAngle);
    }
    assert.equal(spinAngles.size, PLANET_DEFS.length);
  } finally {
    for (let i = 0; i < PLANET_DEFS.length; i += 1) {
      const def = PLANET_DEFS[i];
      const orig = saved[i];
      def.orbitAngle = orig.orbitAngle;
      def.spinAngle = orig.spinAngle;
      def.position.x = orig.x;
      def.position.y = orig.y;
      def.position.z = orig.z;
    }
    syncPlanetOrbitsToTime(0);
  }
});

test('gravityAt and resolvePlanetCollision sample terrain in the rotating planet-local frame', () => {
  const def = PLANET_DEFS[0];
  const origSpin = def.spinAngle;
  try {
    def.spinAngle = 1.15;
    const worldDir = { x: 1, y: 0, z: 0 };
    const localDir = worldDirToPlanetLocal(def, worldDir);
    const expectedR = planetSurfaceRadius(def, localDir);

    const probe = {
      x: def.position.x + expectedR + 2,
      y: def.position.y,
      z: def.position.z,
    };
    const gInfo = gravityAt(def, probe);
    assert.ok(Math.abs(gInfo.altitude - 2) < 1e-9);

    const pos = {
      x: def.position.x + expectedR - 0.5,
      y: def.position.y,
      z: def.position.z,
    };
    const vel = { x: -5, y: 0, z: 0 };
    const hit = resolvePlanetCollision(pos, vel, 0.38, def, 0.2);
    assert.ok(hit?.hit);
    const d = Math.hypot(pos.x - def.position.x, pos.y - def.position.y, pos.z - def.position.z);
    assert.ok(Math.abs(d - (expectedR + 0.38)) < 1e-6);
  } finally {
    def.spinAngle = origSpin;
  }
});

test('syncPlanetOrbitsToTime deterministically computes identical planet positions and spinAngles regardless of step size', () => {
  try {
    syncPlanetOrbitsToTime(0);
    assert.equal(getPlanetOrbitTime(), 0);

    // Direct jump to t = 123.45
    syncPlanetOrbitsToTime(123.45);
    assert.equal(getPlanetOrbitTime(), 123.45);
    const directSnapshot = PLANET_DEFS.map((def) => ({
      orbitAngle: def.orbitAngle,
      spinAngle: def.spinAngle,
      x: def.position.x,
      y: def.position.y,
      z: def.position.z,
    }));

    // Step in coarse increments (3 * 41.15 = 123.45)
    syncPlanetOrbitsToTime(0);
    for (let i = 0; i < 3; i += 1) {
      updatePlanetOrbits(41.15);
    }
    assert.ok(Math.abs(getPlanetOrbitTime() - 123.45) < 1e-12);
    for (let i = 0; i < PLANET_DEFS.length; i += 1) {
      const def = PLANET_DEFS[i];
      const expected = directSnapshot[i];
      assert.ok(Math.abs(def.orbitAngle - expected.orbitAngle) < 1e-12);
      assert.ok(Math.abs(def.spinAngle - expected.spinAngle) < 1e-12);
      assert.ok(Math.abs(def.position.x - expected.x) < 1e-10);
      assert.ok(Math.abs(def.position.y - expected.y) < 1e-10);
      assert.ok(Math.abs(def.position.z - expected.z) < 1e-10);
    }

    // Step in fine increments (12345 * 0.01 = 123.45)
    syncPlanetOrbitsToTime(0);
    for (let i = 0; i < 12345; i += 1) {
      updatePlanetOrbits(0.01);
    }
    assert.ok(Math.abs(getPlanetOrbitTime() - 123.45) < 1e-10);
    for (let i = 0; i < PLANET_DEFS.length; i += 1) {
      const def = PLANET_DEFS[i];
      const expected = directSnapshot[i];
      assert.ok(Math.abs(def.orbitAngle - expected.orbitAngle) < 1e-10);
      assert.ok(Math.abs(def.spinAngle - expected.spinAngle) < 1e-10);
      assert.ok(Math.abs(def.position.x - expected.x) < 1e-8);
      assert.ok(Math.abs(def.position.y - expected.y) < 1e-8);
      assert.ok(Math.abs(def.position.z - expected.z) < 1e-8);
    }

    // Jumping directly from a completely different time still yields the exact same state
    syncPlanetOrbitsToTime(9876.5);
    syncPlanetOrbitsToTime(123.45);
    assert.equal(getPlanetOrbitTime(), 123.45);
    for (let i = 0; i < PLANET_DEFS.length; i += 1) {
      const def = PLANET_DEFS[i];
      const expected = directSnapshot[i];
      assert.equal(def.orbitAngle, expected.orbitAngle);
      assert.equal(def.spinAngle, expected.spinAngle);
      assert.equal(def.position.x, expected.x);
      assert.equal(def.position.y, expected.y);
      assert.equal(def.position.z, expected.z);
    }
  } finally {
    syncPlanetOrbitsToTime(0);
  }
});
