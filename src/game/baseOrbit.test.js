import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bodyOrbitRadii,
  buildOrbitalBasis,
  computeBaseOrbitPosition,
  createBaseOrbitState,
  findGoverningBody,
  stepBaseOrbit,
} from './baseOrbit.js';

const MOCK_BODIES = {
  planets: [
    {
      id: 'orunia',
      name: 'Orunia',
      radius: 20,
      atmoRadius: 24.8,
      position: { x: 100, y: 0, z: 0 },
    },
  ],
  stars: [
    {
      id: 'solis',
      name: 'Solis Prime',
      sunRadius: 48,
      position: { x: -300, y: 0, z: 0 },
    },
  ],
  blackHoles: [
    {
      id: 'cypher',
      name: 'Cypher Core',
      horizonRadius: 32,
      dangerRadius: 112,
      position: { x: 0, y: 0, z: -600 },
    },
  ],
};

test('base placed at safe altitude near a planet enters a stable orbit around that planet', () => {
  const pos = { x: 145, y: 6, z: 0 }; // 45.4u from Orunia (minSafe = 30.8)
  const gov = findGoverningBody(pos, MOCK_BODIES);
  assert.equal(gov.type, 'planet');
  assert.equal(gov.ref.id, 'orunia');
  assert.equal(gov.decaying, false);

  const orbit = createBaseOrbitState(pos, gov);
  const start = computeBaseOrbitPosition(orbit);
  assert.ok(Math.abs(start.x - pos.x) < 1e-9);
  assert.ok(Math.abs(start.y - pos.y) < 1e-9);
  assert.ok(Math.abs(start.z - pos.z) < 1e-9);

  const initialRadius = orbit.orbitRadius;
  for (let i = 0; i < 120; i += 1) {
    const res = stepBaseOrbit(orbit, 0.05);
    assert.equal(res.crashed, false);
    assert.equal(res.decaying, false);
  }
  assert.equal(orbit.orbitRadius, initialRadius);
  assert.ok(orbit.orbitAngle > 0.3, 'base should visibly advance along its orbit');

  // Constant distance from the planet center throughout orbit
  const after = computeBaseOrbitPosition(orbit);
  const distAfter = Math.hypot(
    after.x - MOCK_BODIES.planets[0].position.x,
    after.y - MOCK_BODIES.planets[0].position.y,
    after.z - MOCK_BODIES.planets[0].position.z
  );
  assert.ok(Math.abs(distAfter - initialRadius) < 1e-6);
});

test('base placed directly over a planet pole orbits cleanly in a polar plane', () => {
  const pos = { x: 100, y: 50, z: 0 }; // straight up +Y over Orunia
  const gov = findGoverningBody(pos, MOCK_BODIES);
  assert.equal(gov.type, 'planet');
  assert.equal(gov.decaying, false);

  const orbit = createBaseOrbitState(pos, gov);
  const { basisU, basisV } = buildOrbitalBasis(0, 50, 0);
  const dot = basisU.x * basisV.x + basisU.y * basisV.y + basisU.z * basisV.z;
  assert.ok(Math.abs(dot) < 1e-9, 'basis vectors must be orthogonal');

  stepBaseOrbit(orbit, 0.1);
  const moved = computeBaseOrbitPosition(orbit);
  const movedDist = Math.hypot(moved.x - pos.x, moved.y - pos.y, moved.z - pos.z);
  assert.ok(movedDist > 0.05, 'polar base must actually move along its orbit');
});

test('base placed anywhere in deep space orbits the nearest massive gravitational body', () => {
  const deepSpaceNearStar = { x: -550, y: 80, z: 120 };
  const govStar = findGoverningBody(deepSpaceNearStar, MOCK_BODIES);
  assert.equal(govStar.type, 'star');
  assert.equal(govStar.ref.id, 'solis');
  assert.equal(govStar.decaying, false);

  const deepSpaceNearBh = { x: 40, y: -30, z: -1100 };
  const govBh = findGoverningBody(deepSpaceNearBh, MOCK_BODIES);
  assert.equal(govBh.type, 'blackhole');
  assert.equal(govBh.ref.id, 'cypher');
  assert.equal(govBh.decaying, false);
});

test('base placed too close to a planet falls into it and crashes', () => {
  const planet = MOCK_BODIES.planets[0];
  const { minSafeOrbit, crashRadius } = bodyOrbitRadii('planet', planet);
  const pos = { x: planet.position.x + minSafeOrbit - 3, y: 0, z: 0 };

  const gov = findGoverningBody(pos, MOCK_BODIES);
  assert.equal(gov.type, 'planet');
  assert.equal(gov.decaying, true);

  const orbit = createBaseOrbitState(pos, gov);
  let crashed = false;
  for (let i = 0; i < 200; i += 1) {
    const res = stepBaseOrbit(orbit, 0.05);
    if (res.crashed) {
      crashed = true;
      break;
    }
  }
  assert.equal(crashed, true, 'base placed inside planet unsafe margin must crash');
  assert.ok(orbit.orbitRadius <= crashRadius + 1e-6);
});

test('base placed too close to a star falls into it and crashes', () => {
  const star = MOCK_BODIES.stars[0];
  const { minSafeOrbit, crashRadius } = bodyOrbitRadii('star', star);
  const pos = { x: star.position.x + minSafeOrbit - 12, y: 0, z: 0 };

  const gov = findGoverningBody(pos, MOCK_BODIES);
  assert.equal(gov.type, 'star');
  assert.equal(gov.decaying, true);

  const orbit = createBaseOrbitState(pos, gov);
  let crashed = false;
  for (let i = 0; i < 300; i += 1) {
    const res = stepBaseOrbit(orbit, 0.05);
    if (res.crashed) {
      crashed = true;
      break;
    }
  }
  assert.equal(crashed, true, 'base placed inside star heat zone must fall and crash');
  assert.ok(orbit.orbitRadius <= crashRadius + 1e-6);
});

test('base placed too close to a black hole falls into the event horizon and crashes', () => {
  const bh = MOCK_BODIES.blackHoles[0];
  const { minSafeOrbit, crashRadius } = bodyOrbitRadii('blackhole', bh);
  const pos = { x: bh.position.x, y: 0, z: bh.position.z + minSafeOrbit - 15 };

  const gov = findGoverningBody(pos, MOCK_BODIES);
  assert.equal(gov.type, 'blackhole');
  assert.equal(gov.decaying, true);

  const orbit = createBaseOrbitState(pos, gov);
  let crashed = false;
  for (let i = 0; i < 300; i += 1) {
    const res = stepBaseOrbit(orbit, 0.05);
    if (res.crashed) {
      crashed = true;
      break;
    }
  }
  assert.equal(crashed, true, 'base placed inside black hole danger zone must fall and crash');
  assert.ok(orbit.orbitRadius <= crashRadius + 1e-6);
});

test('orbiting base tracks its parent planet as the planet moves', () => {
  const movingPlanet = {
    id: 'mover',
    name: 'Mover',
    radius: 20,
    atmoRadius: 24.8,
    position: { x: 200, y: 0, z: 0 },
  };
  const pos = { x: 250, y: 0, z: 0 };
  const gov = findGoverningBody(pos, { planets: [movingPlanet] });
  const orbit = createBaseOrbitState(pos, gov);

  movingPlanet.position.x = 320;
  movingPlanet.position.z = 90;
  stepBaseOrbit(orbit, 0.05);
  const p = computeBaseOrbitPosition(orbit);
  const distToMovedPlanet = Math.hypot(
    p.x - movingPlanet.position.x,
    p.y - movingPlanet.position.y,
    p.z - movingPlanet.position.z
  );
  assert.ok(Math.abs(distToMovedPlanet - 50) < 1e-6);
});
