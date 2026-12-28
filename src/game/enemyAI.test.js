// Run with: node --test "src/game/*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBrain,
  notifyHit,
  notifyShotNearby,
  pickDarkSidePlanetSpawn,
  pickSpawnPoint,
  stepEnemy,
} from './enemyAI.js';
import { WORLD_CENTER as C, distanceFromCenter, edgeAmount, limitOutwardVelocity } from './world.js';
import { GAME_CONSTANTS as G } from './constants.js';

function rng(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}
const at = (x, y = 0, z = 0) => ({ x: C.x + x, y: C.y + y, z: C.z + z });
const pilot = (id, p) => ({ id, position: p, velocity: { x: 0, y: 0, z: 0 }, alive: true });
const makeEnemy = (p, random) => ({
  position: p, velocity: { x: 0, y: 0, z: 0 }, hp: 3, radius: 3.1, brain: createBrain(random),
});
const makeWorld = (seed, extra = {}) => ({
  players: [], enemies: [], blackHoles: [], bases: [], random: rng(seed), ...extra,
});
function run(enemy, world, seconds, startMs = 0, each = () => {}) {
  const dt = 1 / 60;
  let now = startMs;
  for (let i = 0; i < seconds * 60; i += 1) {
    now += dt * 1000;
    each(stepEnemy(enemy, world, dt, now), now);
  }
  return now;
}

test('the first pilot in range keeps the lock when a second one gets closer', () => {
  const w = makeWorld(1);
  const a = pilot('a', at(60));
  const b = pilot('b', at(400));
  w.players = [a, b];
  const e = makeEnemy(at(0), w.random);
  let now = run(e, w, 2);
  assert.equal(e.brain.targetId, 'a');
  b.position = { x: e.position.x + 8, y: e.position.y, z: e.position.z };
  now = run(e, w, 3, now);
  assert.equal(e.brain.targetId, 'a');
  a.alive = false;
  run(e, w, 0.1, now);
  assert.equal(e.brain.targetId, 'b');
});

test('a pilot who gets away is searched for, then the enemy patrols again', () => {
  const w = makeWorld(2);
  const a = pilot('a', at(50));
  w.players = [a];
  const e = makeEnemy(at(0), w.random);
  let now = run(e, w, 1);
  a.position = at(-450);
  now = run(e, w, 3, now);
  assert.equal(e.brain.state, 'search');
  a.alive = false;
  run(e, w, 9, now);
  assert.equal(e.brain.state, 'patrol');
});

test('patrols cover the map, never stall, and stay inside it', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const w = makeWorld(seed, {
      blackHoles: [{ position: at(-150, -100, -150), range: G.BLACKHOLE_GRAVITY_RANGE }],
      bases: [{ position: at(-200, -120, -120) }, { position: at(200, 50, 100) }],
    });
    const e = makeEnemy(pickSpawnPoint(w), w.random);
    const cells = new Set();
    let last = { ...e.position };
    let t = 0;
    run(e, w, 180, 0, () => {
      t += 1;
      assert.ok(distanceFromCenter(e.position) < G.WORLD_RADIUS);
      if (t % 600 === 0) {
        const moved = Math.hypot(e.position.x - last.x, e.position.y - last.y, e.position.z - last.z);
        assert.ok(moved > 15, `seed ${seed} moved only ${moved.toFixed(1)} in 10 s`);
        last = { ...e.position };
        cells.add(`${Math.round(e.position.x / 80)},${Math.round(e.position.z / 80)}`);
      }
    });
    assert.ok(cells.size >= 6, `seed ${seed} visited ${cells.size} sectors`);
  }
});

test('chasing enemies close in, keep their distance and fire', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const w = makeWorld(seed);
    w.players = [pilot('a', at(85))];
    const e = makeEnemy(at(0), w.random);
    let shots = 0;
    run(e, w, 30, 0, (dir) => { if (dir) shots += 1; });
    const d = Math.hypot(e.position.x - C.x - 85, e.position.y - C.y, e.position.z - C.z);
    assert.ok(d < 60, `seed ${seed} ended ${d.toFixed(0)} away`);
    assert.ok(shots >= 6, `seed ${seed} fired ${shots}`);
  }
});

test('shooting a roaming enemy draws it; shooting a busy one does not', () => {
  const random = rng(3);
  const e = makeEnemy(at(0), random);
  notifyHit(e, pilot('a', at(200)), 0);
  assert.equal(e.brain.targetId, 'a');
  notifyHit(e, pilot('b', at(20)), 0);
  assert.equal(e.brain.targetId, 'a');
});

test('the rim is approached but never crossed, and turning back is free', () => {
  const p = at(300);
  let edge = 0;
  for (let i = 0; i < 60 * 120; i += 1) {
    const v = { x: 29, y: 0, z: 0 };
    edge = limitOutwardVelocity(v, p, 29);
    p.x += v.x / 60;
  }
  assert.ok(distanceFromCenter(p) < G.WORLD_RADIUS);
  assert.ok(edge > 0.9);
  const back = { x: -14, y: 0, z: 0 };
  limitOutwardVelocity(back, p, 14);
  assert.equal(back.x, -14);
  assert.equal(edgeAmount(at(0)), 0);
});

test('enemies chasing a grounded pilot stay above the planet orbit floor and shoot down', () => {
  const planet = { position: at(0), radius: 36 };
  const w = makeWorld(4, { planets: [planet] });
  // Pilot stands right on the planet's north pole
  w.players = [pilot('a', at(0, 36, 0))];
  const e = makeEnemy(at(0, 72, 10), w.random);
  let shots = 0;
  run(e, w, 12, 0, (dir) => {
    if (dir) shots += 1;
    const d = Math.hypot(
      e.position.x - planet.position.x,
      e.position.y - planet.position.y,
      e.position.z - planet.position.z
    );
    assert.ok(d >= planet.radius + 22 - 1e-5, `enemy dipped to ${d.toFixed(1)} above core`);
  });
  assert.ok(shots >= 1, 'enemy orbiting above planet should shoot down at the pilot');
});

test('pickDarkSidePlanetSpawn always places enemy ships strictly on the dark side of the planet', () => {
  const planet = {
    id: 'orunia',
    radius: 24,
    position: { x: 400, y: 20, z: 150 },
    sunPosition: { x: 100, y: 20, z: 150 },
  };
  const toSun = { x: -1, y: 0, z: 0 };
  const rand = rng(99);
  for (let i = 0; i < 60; i += 1) {
    const p = pickDarkSidePlanetSpawn(planet, rand);
    const dx = p.x - planet.position.x;
    const dy = p.y - planet.position.y;
    const dz = p.z - planet.position.z;
    const dist = Math.hypot(dx, dy, dz);
    assert.ok(dist >= planet.radius + 27 && dist <= planet.radius + 47, `unexpected altitude ${dist}`);
    const sunDot = (dx * toSun.x + dy * toSun.y + dz * toSun.z) / dist;
    assert.ok(sunDot <= -0.34, `spawn must be on dark side (sunDot=${sunDot})`);
  }
});

test('shooting in the direction of a far-away enemy makes it search toward the shot source', () => {
  const rand = rng(12);
  const farEnemy = {
    position: { x: 220, y: 8, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    radius: 1.5,
    hp: 3,
    brain: createBrain(rand),
  };
  const origin = { x: 0, y: 0, z: 0 };

  // Shooting away from the enemy does not alert it
  assert.equal(notifyShotNearby(farEnemy, origin, { x: -1, y: 0, z: 0 }, 1000), false);
  assert.equal(farEnemy.brain.state, 'patrol');

  // Shooting in the enemy's direction from 220u away sends it searching back toward the origin
  assert.equal(notifyShotNearby(farEnemy, origin, { x: 1, y: 0, z: 0 }, 1000), true);
  assert.equal(farEnemy.brain.state, 'search');
  assert.deepEqual(farEnemy.brain.lastKnown, origin);

  const world = {
    players: [],
    enemies: [farEnemy],
    blackHoles: [],
    bases: [],
    planets: [],
    rocks: [],
    random: rand,
  };
  const startX = farEnemy.position.x;
  for (let i = 0; i < 60; i += 1) {
    stepEnemy(farEnemy, world, 0.05, 1000 + i * 50);
  }
  assert.ok(
    farEnemy.position.x < startX - 15,
    `searching enemy should fly back toward shot origin (start=${startX}, now=${farEnemy.position.x})`
  );
});

test('pickSpawnPoint always spawns enemies at the designated Enemy Main Base planet', () => {
  const planets = [
    { id: 'veridia', position: at(200, 0, 200), radius: 30, atmoRadius: 42 },
    { id: 'brimstone', position: at(-600, -50, -600), radius: 36, atmoRadius: 50 },
  ];
  const w = makeWorld(42, {
    players: [pilot('p', at(0, 0, 0))],
    planets,
  });
  for (let i = 0; i < 12; i += 1) {
    const sp = pickSpawnPoint(w);
    const dHome = Math.hypot(
      sp.x - planets[1].position.x,
      sp.y - planets[1].position.y,
      sp.z - planets[1].position.z
    );
    assert.ok(
      dHome >= planets[1].atmoRadius + 8 && dHome <= planets[1].atmoRadius + 35,
      `expected spawn at Enemy Main Base planet (brimstone), got dist ${dHome.toFixed(1)}`
    );
  }
});

test('enemies near an armed base circle and shoot at its turrets', () => {
  const rand = rng(42);
  const basePos = { x: 0, y: 0, z: 0 };
  const enemy = {
    position: { x: 60, y: 5, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    radius: 1.5,
    hp: 3,
    brain: createBrain(rand),
  };
  enemy.brain.fireCooldown = 0.05;
  const world = {
    players: [],
    enemies: [enemy],
    blackHoles: [],
    bases: [{ position: basePos }],
    armedBases: [{ position: basePos, velocity: { x: 0, y: 0, z: 0 } }],
    planets: [],
    rocks: [],
    random: rand,
  };
  let shots = 0;
  for (let i = 0; i < 80; i += 1) {
    const shot = stepEnemy(enemy, world, 0.05, 1000 + i * 50);
    if (shot) {
      shots += 1;
      // Shot must point generally toward the base
      const toBaseX = basePos.x - enemy.position.x;
      const toBaseY = basePos.y - enemy.position.y;
      const toBaseZ = basePos.z - enemy.position.z;
      const len = Math.hypot(toBaseX, toBaseY, toBaseZ) || 1;
      const dot = (shot.x * toBaseX + shot.y * toBaseY + shot.z * toBaseZ) / len;
      assert.ok(dot > 0.85, `enemy shot should aim at armed base (dot=${dot})`);
    }
  }
  assert.ok(shots >= 1, 'enemy near armed base should fire at its turrets');
});

test('enemies patrolling near an unarmed base in targetBases lock onto it and fire', () => {
  const rand = rng(77);
  const basePos = { x: 0, y: 0, z: 0 };
  const enemy = {
    position: { x: 110, y: 10, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    radius: 1.5,
    hp: 3,
    brain: createBrain(rand),
  };
  enemy.brain.fireCooldown = 0.05;
  const world = {
    players: [],
    enemies: [enemy],
    blackHoles: [],
    bases: [{ position: basePos }],
    targetBases: [{ position: basePos, velocity: { x: 0, y: 0, z: 0 }, armed: false }],
    planets: [],
    rocks: [],
    random: rand,
  };
  let shots = 0;
  for (let i = 0; i < 160; i += 1) {
    const shot = stepEnemy(enemy, world, 0.05, 1000 + i * 50);
    if (shot) {
      shots += 1;
      const toBaseX = basePos.x - enemy.position.x;
      const toBaseY = basePos.y - enemy.position.y;
      const toBaseZ = basePos.z - enemy.position.z;
      const len = Math.hypot(toBaseX, toBaseY, toBaseZ) || 1;
      const dot = (shot.x * toBaseX + shot.y * toBaseY + shot.z * toBaseZ) / len;
      assert.ok(dot > 0.85, `enemy shot should aim at unarmed base (dot=${dot})`);
    }
  }
  assert.ok(shots >= 1, 'enemy near unarmed base in targetBases should close in and fire');
});
