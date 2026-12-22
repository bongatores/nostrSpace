// Run with: node --test "src/game/*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLANET_DEFS,
  applyPlanetGravity,
  glideOnSphere,
  gravityAt,
  planetGround,
  planetHeight,
  planetSurfaceRadius,
  resolvePlanetCollision,
  tangentOnSphere,
  anyTangent,
  rng,
  unitOnSphere,
} from './planets.js';

test('all three planets exist with distinct positions, palettes, and mountain relief', () => {
  assert.equal(PLANET_DEFS.length, 3);
  const ids = new Set(PLANET_DEFS.map((p) => p.id));
  assert.equal(ids.size, 3);

  for (const def of PLANET_DEFS) {
    const r = rng(def.seed + 99);
    let minH = Infinity;
    let maxH = -Infinity;
    for (let i = 0; i < 400; i += 1) {
      const dir = unitOnSphere(r);
      const h = planetHeight(def, dir);
      assert.ok(Number.isFinite(h));
      minH = Math.min(minH, h);
      maxH = Math.max(maxH, h);
      assert.ok(planetGround(def, dir) >= def.water - 0.35 - 1e-6);
    }
    assert.ok(maxH - minH > 3.5, `${def.name} should have clear mountains and valleys`);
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
    glideOnSphere(p, f, 0.5, 36);
    tangentOnSphere(p, f);
  }
  const pLen = Math.hypot(p.x, p.y, p.z);
  const fLen = Math.hypot(f.x, f.y, f.z);
  const dot = p.x * f.x + p.y * f.y + p.z * f.z;
  assert.ok(Math.abs(pLen - 1) < 1e-6);
  assert.ok(Math.abs(fLen - 1) < 1e-6);
  assert.ok(Math.abs(dot) < 1e-6);
});
