import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAYER_BOOST_ACCEL,
  PLAYER_CRUISE_ACCEL,
  applyThrusterAcceleration,
  blackHoleGravityAt,
  evaluateDominantGravityWell,
  evaluateOrbitState,
  stabilizePlayerOrbit,
  starGravityAt,
} from './celestialGravity.js';
import { applyPlanetGravity } from './planets.js';

const MOCK_PLANET = {
  id: 'orunia',
  name: 'Orunia',
  radius: 22,
  atmoRadius: 27.28,
  gravityRange: 45.1,
  gravityRatio: 1.0,
  surfaceGravity: 10,
  position: { x: 0, y: 0, z: 0 },
  palette: { radar: '#38bdf8' },
};

const MOCK_STAR = {
  id: 'sys-solis',
  name: 'Solis Prime',
  sunRadius: 48,
  position: { x: 600, y: 0, z: 0 },
};

const MOCK_BH = {
  id: 'bh-core',
  name: 'Cypher Core',
  horizonRadius: 32,
  dangerRadius: 112,
  gravityRange: 200,
  pullStrength: 34,
  position: { x: -600, y: 0, z: 0 },
};

test('star gravity pull is strong near the corona and deals escalating HP heat damage', () => {
  const outer = starGravityAt(MOCK_STAR, { x: 600 + 160, y: 0, z: 0 });
  assert.equal(outer.inGravity, true);
  assert.equal(outer.overheating, false);
  assert.equal(outer.heatDamageRate, 0);
  assert.ok(outer.pullG > 0.5, `expected noticeable outer star gravity, got ${outer.pullG}g`);

  const hot = starGravityAt(MOCK_STAR, { x: 600 + 62, y: 0, z: 0 });
  assert.equal(hot.inGravity, true);
  assert.equal(hot.overheating, true);
  assert.ok(hot.heatDamageRate >= 20, `expected intense star heat damage near surface, got ${hot.heatDamageRate}`);
  assert.ok(
    hot.strength > PLAYER_CRUISE_ACCEL,
    `deep star pull (${hot.strength}) should overpower normal cruise thrust (${PLAYER_CRUISE_ACCEL})`
  );
  assert.ok(
    hot.strength < PLAYER_BOOST_ACCEL,
    `boost thrust (${PLAYER_BOOST_ACCEL}) should still allow desperate escape from star corona`
  );
});

test('black hole gravity pull intensifies near event horizon and overpowers normal thrust', () => {
  const outer = blackHoleGravityAt(MOCK_BH, { x: -600 + 160, y: 0, z: 0 });
  assert.equal(outer.inGravity, true);
  assert.ok(outer.pullG > 0.55, `expected > 0.55g at 160u from Cypher Core, got ${outer.pullG}g`);

  const deep = blackHoleGravityAt(MOCK_BH, { x: -600 + 44, y: 0, z: 0 });
  assert.equal(deep.inGravity, true);
  assert.equal(deep.overheating, true);
  assert.ok(deep.strength > PLAYER_CRUISE_ACCEL * 2.2, `deep black hole pull should be intense (${deep.strength})`);
  assert.ok(deep.pullG > 5.5, `expected > 5.5g near event horizon, got ${deep.pullG}g`);
});

test('player can hold a stable hands-off orbit around a planet, star, or black hole', () => {
  // 1) Planet orbit at r = 36u (clear of atmoRadius 27.28)
  const pPos = { x: 36, y: 0, z: 0 };
  const pWell = evaluateDominantGravityWell(pPos, { planets: [MOCK_PLANET] });
  assert.equal(pWell.type, 'planet');
  const pVel = { x: 0, y: 0, z: pWell.orbitalSpeed };
  assert.equal(evaluateOrbitState(pVel, pWell).inOrbit, true);

  for (let i = 0; i < 300; i += 1) {
    const dt = 1 / 60;
    const well = evaluateDominantGravityWell(pPos, { planets: [MOCK_PLANET] });
    applyPlanetGravity(pPos, pVel, MOCK_PLANET, dt);
    stabilizePlayerOrbit(pVel, well, dt);
    pPos.x += pVel.x * dt;
    pPos.y += pVel.y * dt;
    pPos.z += pVel.z * dt;
  }
  const pDistEnd = Math.hypot(pPos.x, pPos.y, pPos.z);
  assert.ok(
    Math.abs(pDistEnd - 36) < 2.5,
    `planet orbit should remain near r=36 after 5s (got ${pDistEnd.toFixed(2)})`
  );

  // 2) Star orbit at r = 140u (outside heat zone 124.8)
  const sPos = { x: 600 + 140, y: 0, z: 0 };
  const sWell = starGravityAt(MOCK_STAR, sPos);
  const sVel = { x: 0, y: 0, z: sWell.orbitalSpeed };
  assert.equal(evaluateOrbitState(sVel, sWell).inOrbit, true);
  for (let i = 0; i < 300; i += 1) {
    const dt = 1 / 60;
    const w = starGravityAt(MOCK_STAR, sPos);
    sVel.x -= w.up.x * w.strength * dt;
    sVel.y -= w.up.y * w.strength * dt;
    sVel.z -= w.up.z * w.strength * dt;
    stabilizePlayerOrbit(sVel, w, dt);
    sPos.x += sVel.x * dt;
    sPos.y += sVel.y * dt;
    sPos.z += sVel.z * dt;
  }
  const sDistEnd = Math.hypot(sPos.x - 600, sPos.y, sPos.z);
  assert.ok(
    Math.abs(sDistEnd - 140) < 4.5,
    `star orbit should remain near r=140 after 5s (got ${sDistEnd.toFixed(2)})`
  );

  // 3) Black hole orbit at r = 135u (outside dangerRadius 112)
  const bPos = { x: -600 + 135, y: 0, z: 0 };
  const bWell = blackHoleGravityAt(MOCK_BH, bPos);
  const bVel = { x: 0, y: 0, z: bWell.orbitalSpeed };
  assert.equal(evaluateOrbitState(bVel, bWell).inOrbit, true);
  for (let i = 0; i < 300; i += 1) {
    const dt = 1 / 60;
    const w = blackHoleGravityAt(MOCK_BH, bPos);
    bVel.x -= w.up.x * w.strength * dt;
    bVel.y -= w.up.y * w.strength * dt;
    bVel.z -= w.up.z * w.strength * dt;
    stabilizePlayerOrbit(bVel, w, dt);
    bPos.x += bVel.x * dt;
    bPos.y += bVel.y * dt;
    bPos.z += bVel.z * dt;
  }
  const bDistEnd = Math.hypot(bPos.x + 600, bPos.y, bPos.z);
  assert.ok(
    Math.abs(bDistEnd - 135) < 4.5,
    `black hole orbit should remain near r=135 after 5s (got ${bDistEnd.toFixed(2)})`
  );
});

test('stabilizePlayerOrbit maintains orbit tightly around a moving planet without drifting away', () => {
  const planet = {
    ...MOCK_PLANET,
    id: 'moving_world',
    position: { x: 1000, y: 400, z: 0 },
    sunPosition: { x: 0, y: 400, z: 0 },
    orbitRadius: 1000,
    orbitAngle: 0,
    orbitSpeed: 0.01,
    orbitY: 0,
    spinAngle: 0,
    spinSpeed: 0.05,
    gravityRange: 140,
    surfaceGravity: 20,
  };
  const orbitR = 64;
  const pos = { x: planet.position.x + orbitR, y: planet.position.y, z: planet.position.z };
  let well = evaluateDominantGravityWell(pos, { planets: [planet], stars: [], blackHoles: [] });
  const vel = {
    x: well.bodyVel.x,
    y: well.bodyVel.y,
    z: well.bodyVel.z + well.orbitalSpeed,
  };

  const dt = 1 / 60;
  for (let i = 0; i < 600; i += 1) {
    well = evaluateDominantGravityWell(pos, { planets: [planet], stars: [], blackHoles: [] });
    const state = stabilizePlayerOrbit(vel, well, dt, well.bodyVel, pos, orbitR);
    assert.equal(state.inOrbit, true, `dropped out of orbit at step ${i}`);
    // Advance ship (simulating Ammo.js) and moving planet
    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;
    planet.orbitAngle += planet.orbitSpeed * dt;
    planet.position.x = planet.sunPosition.x + Math.cos(planet.orbitAngle) * planet.orbitRadius;
    planet.position.z = planet.sunPosition.z + Math.sin(planet.orbitAngle) * planet.orbitRadius;
  }

  const finalDist = Math.hypot(
    pos.x - planet.position.x,
    pos.y - planet.position.y,
    pos.z - planet.position.z
  );
  assert.ok(
    Math.abs(finalDist - orbitR) < 1.5,
    `expected stable orbit near ${orbitR}u around moving planet, got ${finalDist.toFixed(2)}u`
  );
});

test('acceleration-limited thrusters cannot overpower deep black hole pull without boost', () => {
  const vel = { x: 0, y: 0, z: 0 };
  const desiredOutward = { x: 24, y: 0, z: 0 };
  const deepBh = blackHoleGravityAt(MOCK_BH, { x: -600 + 54, y: 0, z: 0 });
  const dt = 0.05;

  // Normal cruise thrust outward vs black hole pull inward
  applyThrusterAcceleration(vel, desiredOutward, PLAYER_CRUISE_ACCEL, dt);
  vel.x -= deepBh.up.x * deepBh.strength * dt;
  assert.ok(vel.x < 0, `normal thrust should lose ground against deep black hole (${vel.x})`);

  // Boost thrust outward overcomes gravity
  const velBoost = { x: 0, y: 0, z: 0 };
  applyThrusterAcceleration(velBoost, { x: 72, y: 0, z: 0 }, PLAYER_BOOST_ACCEL, dt);
  velBoost.x -= deepBh.up.x * deepBh.strength * dt;
  assert.ok(velBoost.x > 0, `boost thrust should gain ground against deep black hole (${velBoost.x})`);
});
