// Run with: node --test "src/game/*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import { hitSphere, resolveSpherePair, resolveSphereStatic } from './physics.js';
import { GAME_CONSTANTS as G } from './constants.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

test('player flying into a base is pushed outside and bounces back', () => {
  const basePos = { x: 0, y: 0, z: 0 };
  const playerPos = { x: 4, y: 0, z: 0 };
  const playerVel = { x: -20, y: 0, z: 0 };

  const hit = resolveSphereStatic(playerPos, playerVel, G.PLAYER_RADIUS, basePos, G.BASE_RADIUS, 0.35);

  assert.ok(hit?.hit);
  assert.ok(Math.abs(dist(playerPos, basePos) - (G.BASE_RADIUS + G.PLAYER_RADIUS)) < 1e-6);
  assert.ok(playerVel.x > 0, 'inward velocity should reflect outward');
  assert.equal(hit.impactSpeed, 20);
});

test('sliding tangentially against a base preserves sideways speed', () => {
  const basePos = { x: 0, y: 0, z: 0 };
  const pos = { x: G.BASE_RADIUS + G.PLAYER_RADIUS - 0.5, y: 0, z: 0 };
  const vel = { x: -10, y: 0, z: 15 };

  const hit = resolveSphereStatic(pos, vel, G.PLAYER_RADIUS, basePos, G.BASE_RADIUS, 0.2);

  assert.ok(hit?.hit);
  assert.ok(Math.abs(dist(pos, basePos) - (G.BASE_RADIUS + G.PLAYER_RADIUS)) < 1e-6);
  assert.equal(vel.z, 15, 'tangential velocity must be preserved');
  assert.ok(vel.x > 0);
});

test('exact center overlap resolves cleanly without NaN', () => {
  const basePos = { x: 10, y: 20, z: 30 };
  const pos = { x: 10, y: 20, z: 30 };
  const vel = { x: 0, y: -5, z: 0 };

  const hit = resolveSphereStatic(pos, vel, 1.4, basePos, 6.4, 0.3);

  assert.ok(hit?.hit);
  assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z));
  assert.ok(Math.abs(dist(pos, basePos) - 7.8) < 1e-6);
  assert.ok(vel.y > 0);
});

test('player and enemy collisions separate both bodies and exchange impulse', () => {
  const aPos = { x: 0, y: 0, z: 0 };
  const aVel = { x: 14, y: 0, z: 0 };
  const bPos = { x: (G.PLAYER_RADIUS + G.ENEMY_RADIUS) * 0.65, y: 0, z: 0 };
  const bVel = { x: -15, y: 0, z: 0 };

  const hit = resolveSpherePair(aPos, aVel, G.PLAYER_RADIUS, 1, bPos, bVel, G.ENEMY_RADIUS, 1.5, 0.5);

  assert.ok(hit?.hit);
  assert.ok(dist(aPos, bPos) >= G.PLAYER_RADIUS + G.ENEMY_RADIUS - 1e-6);
  assert.ok(aVel.x < 14, 'player should be knocked back');
  assert.ok(bVel.x > -15, 'enemy should be knocked away');
});

test('enemy-to-enemy overlap separates them', () => {
  const aPos = { x: 0, y: 0, z: 0 };
  const aVel = { x: 2, y: 0, z: 0 };
  const bPos = { x: 1, y: 0, z: 0 };
  const bVel = { x: -2, y: 0, z: 0 };

  const hit = resolveSpherePair(aPos, aVel, G.ENEMY_RADIUS, 1, bPos, bVel, G.ENEMY_RADIUS, 1, 0.35);

  assert.ok(hit?.hit);
  assert.ok(Math.abs(dist(aPos, bPos) - G.ENEMY_RADIUS * 2) < 1e-6);
  assert.ok(aVel.x < 0);
  assert.ok(bVel.x > 0);
});

test('hitSphere detects base hits and ignores the firing base', () => {
  const baseA = { position: { x: 0, y: 0, z: 0 } };
  const baseB = { position: { x: 20, y: 0, z: 0 } };
  const bases = [baseA, baseB];

  assert.equal(hitSphere({ x: 3, y: 0, z: 0 }, bases, G.BASE_RADIUS, 0.3), baseA);
  assert.equal(hitSphere({ x: 3, y: 0, z: 0 }, bases, G.BASE_RADIUS, 0.3, baseA), null);
  assert.equal(hitSphere({ x: 10, y: 0, z: 0 }, bases, G.BASE_RADIUS, 0.3), null);
});
