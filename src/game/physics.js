/*
 * Solid collision math shared by bases, enemies, the player ship, and projectiles.
 * Pure functions on { x, y, z } vectors so they work identically with Three.js Vector3
 * objects and plain objects in tests.
 */

const MIN_DIST_SQ = 1e-8;

function safeNormal(ax, ay, az, bx, by, bz) {
  const dx = ax - bx;
  const dy = ay - by;
  const dz = az - bz;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq < MIN_DIST_SQ) {
    return { nx: 0, ny: 1, nz: 0, dist: 0 };
  }
  const dist = Math.sqrt(distSq);
  return { nx: dx / dist, ny: dy / dist, nz: dz / dist, dist };
}

/**
 * Separates a moving sphere from a solid static sphere (such as a base or asteroid)
 * and bounces/slides its velocity along the surface normal.
 * Mutates `pos` and `vel` in place when overlapping.
 */
export function resolveSphereStatic(pos, vel, radius, obstaclePos, obstacleRadius, restitution = 0.35) {
  const minDist = radius + obstacleRadius;
  const dx = pos.x - obstaclePos.x;
  const dy = pos.y - obstaclePos.y;
  const dz = pos.z - obstaclePos.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq >= minDist * minDist) return null;

  const { nx, ny, nz, dist } = safeNormal(
    pos.x,
    pos.y,
    pos.z,
    obstaclePos.x,
    obstaclePos.y,
    obstaclePos.z
  );
  const depth = minDist - dist;

  pos.x += nx * depth;
  pos.y += ny * depth;
  pos.z += nz * depth;

  const vn = vel.x * nx + vel.y * ny + vel.z * nz;
  const impactSpeed = vn < 0 ? -vn : 0;
  if (vn < 0) {
    const bounce = -(1 + restitution) * vn;
    vel.x += nx * bounce;
    vel.y += ny * bounce;
    vel.z += nz * bounce;
  }

  return {
    hit: true,
    normal: { x: nx, y: ny, z: nz },
    depth,
    impactSpeed,
    contact: {
      x: obstaclePos.x + nx * obstacleRadius,
      y: obstaclePos.y + ny * obstacleRadius,
      z: obstaclePos.z + nz * obstacleRadius,
    },
  };
}

/**
 * Resolves a physical collision between two moving spheres (e.g. player vs enemy,
 * or enemy vs enemy) using inverse-mass positional separation and velocity impulse.
 * Mutates both positions and velocities when overlapping.
 */
export function resolveSpherePair(
  aPos,
  aVel,
  aRadius,
  aMass,
  bPos,
  bVel,
  bRadius,
  bMass,
  restitution = 0.45
) {
  const minDist = aRadius + bRadius;
  const dx = aPos.x - bPos.x;
  const dy = aPos.y - bPos.y;
  const dz = aPos.z - bPos.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq >= minDist * minDist) return null;

  const invA = aMass > 0 ? 1 / aMass : 0;
  const invB = bMass > 0 ? 1 / bMass : 0;
  const invSum = invA + invB;
  if (invSum === 0) return null;

  const { nx, ny, nz, dist } = safeNormal(aPos.x, aPos.y, aPos.z, bPos.x, bPos.y, bPos.z);
  const depth = minDist - dist;

  const shareA = invA / invSum;
  const shareB = invB / invSum;
  aPos.x += nx * depth * shareA;
  aPos.y += ny * depth * shareA;
  aPos.z += nz * depth * shareA;
  bPos.x -= nx * depth * shareB;
  bPos.y -= ny * depth * shareB;
  bPos.z -= nz * depth * shareB;

  const rvx = aVel.x - bVel.x;
  const rvy = aVel.y - bVel.y;
  const rvz = aVel.z - bVel.z;
  const relNormal = rvx * nx + rvy * ny + rvz * nz;
  const impactSpeed = relNormal < 0 ? -relNormal : 0;

  if (relNormal < 0) {
    const j = (-(1 + restitution) * relNormal) / invSum;
    aVel.x += nx * j * invA;
    aVel.y += ny * j * invA;
    aVel.z += nz * j * invA;
    bVel.x -= nx * j * invB;
    bVel.y -= ny * j * invB;
    bVel.z -= nz * j * invB;
  }

  return {
    hit: true,
    normal: { x: nx, y: ny, z: nz },
    depth,
    impactSpeed,
    contact: {
      x: bPos.x + nx * bRadius,
      y: bPos.y + ny * bRadius,
      z: bPos.z + nz * bRadius,
    },
  };
}

/**
 * Returns the first sphere containing `point` within `radius + extraRadius`, or null.
 */
export function hitSphere(point, spheres, radius, extraRadius = 0, skip = null) {
  const reachSq = (radius + extraRadius) ** 2;
  for (const s of spheres) {
    if (!s || s === skip) continue;
    const dx = point.x - s.position.x;
    const dy = point.y - s.position.y;
    const dz = point.z - s.position.z;
    if (dx * dx + dy * dy + dz * dz <= reachSq) return s;
  }
  return null;
}
