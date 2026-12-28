import { GAME_CONSTANTS as G } from './constants.js';
import { WORLD_CENTER, clampToWorld, distanceFromCenter, limitOutwardVelocity } from './world.js';
import { resolveSphereStatic } from './physics.js';

/*
 * Enemy behaviour. Pure logic with no rendering or networking, run only by the
 * peer that has authority over enemies (the host, or a solo pilot).
 *
 *   patrol -> roams waypoints across the map, keeping clear of bases and black holes
 *   chase  -> locked on the first pilot that came within sensor range
 *   evade  -> badly damaged, breaks away for a moment, then comes back
 *   search -> lost its pilot, checks the last known position before resuming patrol
 *
 * A locked enemy never swaps to another pilot who merely gets closer. It lets go
 * only when its pilot dies, leaves, or stays out of range for a while.
 */
export const ENEMY_STATES = ['patrol', 'chase', 'evade', 'search'];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function randomUnit(random) {
  const y = random() * 2 - 1;
  const a = random() * Math.PI * 2;
  const s = Math.sqrt(1 - y * y);
  return { x: Math.cos(a) * s, y, z: Math.sin(a) * s };
}

function offsetFrom(origin, min, max, random) {
  const d = randomUnit(random);
  const r = min + random() * (max - min);
  return { x: origin.x + d.x * r, y: origin.y + d.y * r * 0.6, z: origin.z + d.z * r };
}

function isSafeSpot(p, world) {
  return (
    distanceFromCenter(p) < G.WORLD_RADIUS * 0.8 &&
    world.blackHoles.every((h) => dist(h.position, p) > h.range + 10) &&
    world.bases.every((b) => dist(b.position, p) > G.BASE_DEFENSE_RANGE + 15) &&
    (world.planets || []).every((pl) => dist(pl.position, p) > pl.radius + 26)
  );
}

function pickSafe(candidate, world, tries = 14) {
  let p = null;
  for (let i = 0; i < tries; i += 1) {
    p = candidate();
    if (isSafeSpot(p, world)) return p;
  }
  return clampToWorld(p, 0.8);
}

/**
 * Picks a spawn point strictly on the dark (night) side of `planetDef`, opposite its star,
 * at low orbital altitude clear of mountains so enemy ships emerge from the planet's shadow.
 */
export function pickDarkSidePlanetSpawn(planetDef, random = Math.random) {
  const pos = planetDef.position;
  const sun = planetDef.sunPosition || WORLD_CENTER;
  let ax = pos.x - sun.x;
  let ay = pos.y - sun.y;
  let az = pos.z - sun.z;
  const aLen = Math.hypot(ax, ay, az);
  if (aLen < 1e-4) {
    ax = 1;
    ay = 0;
    az = 0;
  } else {
    ax /= aLen;
    ay /= aLen;
    az /= aLen;
  }

  // Build orthonormal tangent frame around away-from-sun axis
  const refX = Math.abs(ay) < 0.9 ? 0 : 1;
  const refY = Math.abs(ay) < 0.9 ? 1 : 0;
  const refZ = 0;
  let t1x = ay * refZ - az * refY;
  let t1y = az * refX - ax * refZ;
  let t1z = ax * refY - ay * refX;
  const t1Len = Math.hypot(t1x, t1y, t1z) || 1;
  t1x /= t1Len;
  t1y /= t1Len;
  t1z /= t1Len;
  const t2x = ay * t1z - az * t1y;
  const t2y = az * t1x - ax * t1z;
  const t2z = ax * t1y - ay * t1x;

  // Sample strictly inside the dark hemisphere: cos(theta) in [0.35, 0.98] -> dot(dir, toSun) <= -0.35
  const cosTheta = 0.35 + random() * 0.63;
  const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
  const phi = random() * Math.PI * 2;
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);

  const dx = ax * cosTheta + (t1x * cp + t2x * sp) * sinTheta;
  const dy = ay * cosTheta + (t1y * cp + t2y * sp) * sinTheta;
  const dz = az * cosTheta + (t1z * cp + t2z * sp) * sinTheta;
  const alt = (planetDef.radius || 22) + 28 + random() * 18;

  return clampToWorld(
    {
      x: pos.x + dx * alt,
      y: pos.y + dy * alt,
      z: pos.z + dz * alt,
    },
    0.88
  );
}

/**
 * Spawn enemies near a planet (just outside its atmosphere) so they emerge from worlds
 * and travel across deep space, rather than popping in around the player.
 * Falls back to anchor-offset spawning only if `world.planets` is empty.
 */
export function pickSpawnPoint(world, near = null) {
  const { random } = world;
  const alive = world.players.filter((p) => p.alive);
  const planets = world.planets || [];

  if (planets.length > 0) {
    // Prefer planets outside immediate player sensor range so enemies don't pop in on top of a pilot
    const clearPlanets = planets.filter((pl) =>
      alive.every((p) => dist(p.position, pl.position) > (pl.atmoRadius || pl.radius + 10) + 45)
    );
    const pool = clearPlanets.length > 0 ? clearPlanets : planets;

    let chosen;
    if (near) {
      // Pick randomly among the 6 closest planets to the requested sector
      const sorted = [...pool].sort((a, b) => dist(a.position, near) - dist(b.position, near));
      const slice = sorted.slice(0, Math.min(6, sorted.length));
      chosen = slice[Math.floor(random() * slice.length)];
    } else {
      // Pick any planet in the galaxy (55% weighted toward the 10 nearest planets to a pilot
      // so deep-space traffic eventually reaches explored systems, 45% anywhere in the galaxy)
      if (alive.length > 0 && random() < 0.55) {
        const pilot = alive[Math.floor(random() * alive.length)];
        const sorted = [...pool].sort(
          (a, b) => dist(a.position, pilot.position) - dist(b.position, pilot.position)
        );
        const slice = sorted.slice(0, Math.min(10, sorted.length));
        chosen = slice[Math.floor(random() * slice.length)];
      } else {
        chosen = pool[Math.floor(random() * pool.length)];
      }
    }

    const baseR = (chosen.atmoRadius || chosen.radius + 12) + 14;
    return pickSafe(() => {
      let p;
      for (let i = 0; i < 8; i += 1) {
        const dir = randomUnit(random);
        const r = baseR + random() * 34;
        p = {
          x: chosen.position.x + dir.x * r,
          y: chosen.position.y + dir.y * r,
          z: chosen.position.z + dir.z * r,
        };
        const spot = p;
        if (alive.every((pl) => dist(pl.position, spot) > G.ENEMY_DETECT_RANGE)) break;
      }
      return p;
    }, world);
  }

  const anchor =
    near || alive[Math.floor(random() * alive.length)]?.position || WORLD_CENTER;
  return pickSafe(() => {
    let p;
    for (let i = 0; i < 8; i += 1) {
      p = offsetFrom(anchor, G.ENEMY_SPAWN_MIN_DIST, G.ENEMY_SPAWN_MAX_DIST, random);
      const spot = p;
      if (alive.every((pl) => dist(pl.position, spot) > G.ENEMY_DETECT_RANGE)) break;
    }
    return p;
  }, world);
}

function pickWaypoint(enemy, world) {
  const { random } = world;
  const alive = world.players.filter((p) => p.alive);
  const planets = world.planets || [];
  return pickSafe(() => {
    // 45% travel from planet to planet across space
    if (planets.length > 0 && random() < 0.45) {
      const targetPlanet = planets[Math.floor(random() * planets.length)];
      const dir = randomUnit(random);
      const r = (targetPlanet.atmoRadius || targetPlanet.radius + 12) + 25 + random() * 60;
      return {
        x: targetPlanet.position.x + dir.x * r,
        y: targetPlanet.position.y + dir.y * r,
        z: targetPlanet.position.z + dir.z * r,
      };
    }
    // 25% cross sectors pilots are in, 30% roam open deep space
    if (alive.length > 0 && random() < 0.35) {
      const pilot = alive[Math.floor(random() * alive.length)];
      return offsetFrom(pilot.position, 60, 190, random);
    }
    const d = randomUnit(random);
    const r = G.WORLD_RADIUS * 0.8 * Math.cbrt(random());
    return {
      x: WORLD_CENTER.x + d.x * r,
      y: WORLD_CENTER.y + d.y * r * 0.6,
      z: WORLD_CENTER.z + d.z * r,
    };
  }, world);
}

export function createBrain(random = Math.random) {
  const axis = randomUnit(random);
  return {
    state: 'patrol',
    targetId: null,
    waypoint: null,
    waypointUntil: 0,
    lastKnown: null,
    lostSince: 0,
    evadeUntil: 0,
    hasEvaded: false,
    searchUntil: 0,
    attackRun: false,
    phaseUntil: 0,
    fireCooldown: 1,
    orbitDist: 18 + random() * 14,
    // Tilted orbit planes make a group surround a pilot instead of stacking up
    orbitAxis: { x: axis.x * 0.7, y: 1, z: axis.z * 0.7 },
    orbitDir: random() > 0.5 ? 1 : -1,
    skill: 0.35 + random() * 0.55,
  };
}

function lockOn(brain, pilot, now) {
  brain.state = 'chase';
  brain.targetId = pilot.id;
  brain.lastKnown = { x: pilot.position.x, y: pilot.position.y, z: pilot.position.z };
  brain.lostSince = 0;
  brain.attackRun = false;
  brain.phaseUntil = now + 3000;
  brain.fireCooldown = Math.max(brain.fireCooldown, 1.1); // time to notice the warning
}

/** Being shot draws the attention of an enemy that has no target yet. */
export function notifyHit(enemy, shooter, now) {
  const { brain } = enemy;
  if (brain.targetId === null && shooter?.alive) lockOn(brain, shooter, now);
  if (enemy.hp <= 1 && !brain.hasEvaded && brain.targetId !== null) {
    brain.hasEvaded = true;
    brain.state = 'evade';
    brain.evadeUntil = now + 2600;
  }
}

/**
 * Alerts a patrolling enemy when a shot is fired in its direction from far away,
 * sending it into `search` mode back along the shot vector toward the shooter's origin.
 */
export function notifyShotNearby(
  enemy,
  shotOrigin,
  shotDir,
  now,
  maxRange = 360,
  corridorRadius = 38
) {
  const { brain } = enemy;
  if (brain.targetId !== null) return false;
  const dx = enemy.position.x - shotOrigin.x;
  const dy = enemy.position.y - shotOrigin.y;
  const dz = enemy.position.z - shotOrigin.z;
  const dLen = Math.hypot(shotDir.x, shotDir.y, shotDir.z);
  if (dLen < 1e-6) return false;
  const nx = shotDir.x / dLen;
  const ny = shotDir.y / dLen;
  const nz = shotDir.z / dLen;

  const proj = dx * nx + dy * ny + dz * nz;
  if (proj <= 8 || proj > maxRange) return false;

  const distSq = dx * dx + dy * dy + dz * dz;
  const perpSq = Math.max(0, distSq - proj * proj);
  if (perpSq > corridorRadius * corridorRadius) return false;

  brain.state = 'search';
  brain.lastKnown = { x: shotOrigin.x, y: shotOrigin.y, z: shotOrigin.z };
  brain.searchUntil = now + 22000;
  return true;
}

function updateTarget(enemy, world, now) {
  const { brain } = enemy;

  if (brain.targetId !== null) {
    const pilot = world.players.find((p) => p.id === brain.targetId);
    let lost = !pilot || !pilot.alive;
    if (!lost) {
      if (dist(pilot.position, enemy.position) > G.ENEMY_LOSE_RANGE) {
        if (!brain.lostSince) brain.lostSince = now;
        lost = now - brain.lostSince > G.ENEMY_LOSE_MS;
      } else {
        brain.lostSince = 0;
        Object.assign(brain.lastKnown, {
          x: pilot.position.x,
          y: pilot.position.y,
          z: pilot.position.z,
        });
      }
    }
    if (!lost) return pilot;
    brain.targetId = null;
    brain.state = 'search';
    brain.searchUntil = now + 7000;
  }

  // Free to engage: whoever is inside sensor range first gets the lock
  let first = null;
  let best = G.ENEMY_DETECT_RANGE;
  for (const p of world.players) {
    if (!p.alive) continue;
    const d = dist(p.position, enemy.position);
    if (d < best) {
      best = d;
      first = p;
    }
  }
  if (first) lockOn(brain, first, now);
  return first;
}

/**
 * Advances one enemy. Mutates enemy.position, enemy.velocity and enemy.brain.
 * Returns a normalised direction when the enemy fires this step, otherwise null.
 */
export function stepEnemy(enemy, world, dt, now) {
  const { brain, position: pos, velocity: vel } = enemy;
  const { random } = world;
  const pilot = updateTarget(enemy, world, now);

  let dx = 0;
  let dy = 0;
  let dz = 0;
  let speed = G.ENEMY_PATROL_SPEED;
  let pilotDist = Infinity;
  let targetBase = null;
  let baseDist = Infinity;
  const steerTo = (p, weight = 1) => {
    const d = dist(p, pos) || 1;
    dx += ((p.x - pos.x) / d) * weight;
    dy += ((p.y - pos.y) / d) * weight;
    dz += ((p.z - pos.z) / d) * weight;
  };

  if (!pilot && Array.isArray(world.armedBases) && world.armedBases.length > 0) {
    let bestD = G.BASE_DEFENSE_RANGE + 20;
    for (const ab of world.armedBases) {
      const d = dist(ab.position, pos);
      if (d < bestD) {
        bestD = d;
        targetBase = ab;
      }
    }
    if (targetBase) baseDist = bestD;
  }

  if (pilot) {
    pilotDist = dist(pilot.position, pos) || 0.001;
    const tx = (pilot.position.x - pos.x) / pilotDist;
    const ty = (pilot.position.y - pos.y) / pilotDist;
    const tz = (pilot.position.z - pos.z) / pilotDist;

    // Sideways direction: circles the pilot in this enemy's own tilted plane
    const a = brain.orbitAxis;
    let sx = ty * a.z - tz * a.y;
    let sy = tz * a.x - tx * a.z;
    let sz = tx * a.y - ty * a.x;
    const sl = (Math.hypot(sx, sy, sz) || 1) * brain.orbitDir;
    sx /= sl;
    sy /= sl;
    sz /= sl;

    if (brain.state === 'evade' && now > brain.evadeUntil) brain.state = 'chase';

    let toward;
    let side;
    speed = G.ENEMY_SPEED;
    if (brain.state === 'evade') {
      toward = -1;
      side = Math.sin(now / 260) * 1.1; // jink while running
      speed *= 1.25;
    } else if (pilotDist > brain.orbitDist + 25) {
      toward = 1;
      side = 0.3;
      speed *= 1.12;
    } else {
      if (now > brain.phaseUntil || (brain.attackRun && pilotDist < 11)) {
        brain.attackRun = !brain.attackRun && pilotDist >= 11;
        brain.phaseUntil = now + (brain.attackRun ? 2600 : 3500 + random() * 3500);
        if (!brain.attackRun && random() < 0.5) brain.orbitDir *= -1;
      }
      if (brain.attackRun) {
        toward = 1;
        side = 0.25;
        speed *= 1.2;
      } else {
        toward = Math.max(-1, Math.min(1, (pilotDist - brain.orbitDist) / 8));
        side = 1;
      }
    }
    dx = tx * toward + sx * side;
    dy = ty * toward + sy * side;
    dz = tz * toward + sz * side;
  } else if (targetBase) {
    // Engage armed base turrets: orbit at standoff distance and return fire
    const tx = (targetBase.position.x - pos.x) / Math.max(baseDist, 0.001);
    const ty = (targetBase.position.y - pos.y) / Math.max(baseDist, 0.001);
    const tz = (targetBase.position.z - pos.z) / Math.max(baseDist, 0.001);
    const a = brain.orbitAxis;
    let sx = ty * a.z - tz * a.y;
    let sy = tz * a.x - tx * a.z;
    let sz = tx * a.y - ty * a.x;
    const sl = (Math.hypot(sx, sy, sz) || 1) * brain.orbitDir;
    sx /= sl;
    sy /= sl;
    sz /= sl;
    const standoff = 44;
    const toward = Math.max(-1, Math.min(1, (baseDist - standoff) / 14));
    dx = tx * toward + sx;
    dy = ty * toward + sy;
    dz = tz * toward + sz;
    speed = G.ENEMY_SPEED;
  } else {
    if (brain.state === 'search') {
      if (now > brain.searchUntil || dist(brain.lastKnown, pos) < 12) {
        brain.state = 'patrol';
        brain.waypoint = null;
      } else {
        steerTo(brain.lastKnown);
        speed = G.ENEMY_SPEED;
      }
    }
    if (brain.state !== 'search') {
      brain.state = 'patrol';
      if (!brain.waypoint || now > brain.waypointUntil || dist(brain.waypoint, pos) < 14) {
        brain.waypoint = pickWaypoint(enemy, world);
        brain.waypointUntil = now + 45000;
      }
      steerTo(brain.waypoint);
    }
  }

  const len = Math.hypot(dx, dy, dz) || 1;
  dx /= len;
  dy /= len;
  dz /= len;

  // --- Avoidance, blended on top of the goal ---
  const avoid = (p, range, weight) => {
    const d = dist(p, pos) || 0.001;
    if (d >= range) return;
    const w = weight * (1 - d / range);
    dx += ((pos.x - p.x) / d) * w;
    dy += ((pos.y - p.y) / d) * w;
    dz += ((pos.z - p.z) / d) * w;
  };
  for (const other of world.enemies) {
    if (other !== enemy) avoid(other.position, 13, 2);
  }
  // A pilot can still bait a chasing enemy closer to danger than it would roam by itself
  for (const h of world.blackHoles) avoid(h.position, h.range * (pilot ? 0.95 : 1.3), 5);
  for (const b of world.bases) {
    // Always steer clear of the solid hull; patrols give the whole defence zone wide berth unless attacking turrets
    const attackingThis = targetBase && dist(b.position, targetBase.position) < 2;
    avoid(
      b.position,
      pilot || attackingThis ? G.BASE_RADIUS + 12 : G.BASE_DEFENSE_RANGE + 20,
      pilot || attackingThis ? 5 : 3
    );
  }
  for (const k of world.rocks || []) avoid(k.position, k.radius + 12, 4);
  for (const pl of world.planets || []) {
    // Keep ships clear of the terrain so they orbit above mountains and fire downward
    avoid(pl.position, pl.radius + 32, 7);
  }
  const r = distanceFromCenter(pos);
  if (r > G.WORLD_RADIUS * 0.85) steerTo(WORLD_CENTER, (r / G.WORLD_RADIUS - 0.85) * 12);

  const dl = Math.hypot(dx, dy, dz) || 1;
  const turn = Math.min(1, dt * (pilot ? 2.6 : 1.1));
  vel.x += ((dx / dl) * speed - vel.x) * turn;
  vel.y += ((dy / dl) * speed - vel.y) * turn;
  vel.z += ((dz / dl) * speed - vel.z) * turn;
  limitOutwardVelocity(vel, pos, speed);
  pos.x += vel.x * dt;
  pos.y += vel.y * dt;
  pos.z += vel.z * dt;

  // Hard physical collision with bases so enemies can never pass through stations
  for (const b of world.bases) {
    resolveSphereStatic(pos, vel, enemy.radius, b.position, G.BASE_RADIUS, 0.35);
  }
  // Keep enemies perched safely in orbit above every planet so they shoot down instead of crashing
  for (const pl of world.planets || []) {
    const orbitFloor = pl.radius + 22;
    const dx = pos.x - pl.position.x;
    const dy = pos.y - pl.position.y;
    const dz = pos.z - pl.position.z;
    const d = Math.hypot(dx, dy, dz) || 0.0001;
    if (d < orbitFloor) {
      const nx = dx / d;
      const ny = dy / d;
      const nz = dz / d;
      pos.x = pl.position.x + nx * orbitFloor;
      pos.y = pl.position.y + ny * orbitFloor;
      pos.z = pl.position.z + nz * orbitFloor;
      const vn = vel.x * nx + vel.y * ny + vel.z * nz;
      if (vn < 0) {
        vel.x -= nx * vn * 1.15;
        vel.y -= ny * vn * 1.15;
        vel.z -= nz * vn * 1.15;
      }
    }
  }

  // --- Weapons: lead the pilot's movement, or fire at an armed base's turrets ---
  brain.fireCooldown -= dt;
  if (brain.fireCooldown > 0) return null;

  if (pilot && brain.state === 'chase' && pilotDist <= G.ENEMY_FIRE_RANGE) {
    brain.fireCooldown = (brain.attackRun ? 1.1 : 2.1) + random() * 1.5;
    const lead = (pilotDist / G.ENEMY_BULLET_SPEED) * brain.skill;
    const spread = 0.07;
    const ax =
      (pilot.position.x + pilot.velocity.x * lead - pos.x) / pilotDist + (random() - 0.5) * spread;
    const ay =
      (pilot.position.y + pilot.velocity.y * lead - pos.y) / pilotDist + (random() - 0.5) * spread;
    const az =
      (pilot.position.z + pilot.velocity.z * lead - pos.z) / pilotDist + (random() - 0.5) * spread;
    const al = Math.hypot(ax, ay, az) || 1;
    return { x: ax / al, y: ay / al, z: az / al };
  }

  if (targetBase && baseDist <= G.ENEMY_FIRE_RANGE + 15) {
    brain.fireCooldown = 1.6 + random() * 1.4;
    const bVel = targetBase.velocity || { x: 0, y: 0, z: 0 };
    const lead = (baseDist / G.ENEMY_BULLET_SPEED) * 0.7;
    const spread = 0.04;
    const ax =
      (targetBase.position.x + bVel.x * lead - pos.x) / baseDist + (random() - 0.5) * spread;
    const ay =
      (targetBase.position.y + bVel.y * lead - pos.y) / baseDist + (random() - 0.5) * spread;
    const az =
      (targetBase.position.z + bVel.z * lead - pos.z) / baseDist + (random() - 0.5) * spread;
    const al = Math.hypot(ax, ay, az) || 1;
    return { x: ax / al, y: ay / al, z: az / al };
  }

  return null;
}
