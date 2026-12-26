/*
 * Pure 3D orbital mechanics and gravitational decay/crash rules for space bases.
 *
 * Every space base orbits the nearest massive gravitational body (planet, star, or
 * black hole). When placed at a safe altitude it enters a stable 3D orbit passing
 * through its exact placement point. When placed too close (inside a planet's
 * atmosphere margin, a star's corona/heat zone, or a black hole's danger ring),
 * gravity captures it into a decaying inspiral until it crashes into the body.
 */

import { blackHoleGravityAt, starGravityAt } from './celestialGravity.js';
import { gravityAt } from './planets.js';

export const BASE_CRASH_MARGIN = {
  planet: 2.2,
  star: 2.6,
  blackhole: 3.0,
};

/**
 * Returns the surface/horizon radius, impact crash radius, and minimum safe orbit
 * radius for a massive celestial body descriptor.
 *
 * @param {'planet'|'star'|'blackhole'} type
 * @param {object} ref
 */
export function bodyOrbitRadii(type, ref) {
  if (type === 'planet') {
    const surfaceRadius = Number(ref.radius) || 18;
    const atmoRadius = Number(ref.atmoRadius) || surfaceRadius * 1.24;
    return {
      surfaceRadius,
      crashRadius: surfaceRadius + BASE_CRASH_MARGIN.planet,
      minSafeOrbit: atmoRadius + 6,
      gravityAccel: 7.5,
    };
  }
  if (type === 'star') {
    const surfaceRadius = Number(ref.sunRadius ?? ref.radius) || 40;
    return {
      surfaceRadius,
      crashRadius: surfaceRadius + BASE_CRASH_MARGIN.star,
      minSafeOrbit: surfaceRadius * 2.35,
      gravityAccel: 14.0,
    };
  }
  // blackhole
  const surfaceRadius = Number(ref.horizonRadius ?? ref.radius) || 24;
  const dangerRadius = Number(ref.dangerRadius) || surfaceRadius * 3.1;
  return {
    surfaceRadius,
    crashRadius: surfaceRadius + BASE_CRASH_MARGIN.blackhole,
    minSafeOrbit: Math.max(dangerRadius, surfaceRadius * 3.1) + 8,
    gravityAccel: 22.0,
  };
}

/**
 * Computes Keplerian-inspired angular velocity (rad/s) for a space base at `orbitRadius`.
 * Produces a clearly visible orbital glide while remaining easy for a 24 u/s ship to dock with.
 */
export function computeBaseOrbitSpeed(orbitRadius) {
  const r = Math.max(10, orbitRadius);
  const tangentialSpeed = Math.max(1.4, Math.min(8.0, 28 / Math.pow(r, 0.45)));
  return tangentialSpeed / r;
}

/**
 * Finds the massive body that governs a space base at `pos`.
 *
 * Priority:
 * 1) If `pos` is inside any body's unstable/too-close zone (`dist < minSafeOrbit`),
 *    the body with the deepest intrusion (smallest `dist - minSafeOrbit`) immediately
 *    captures the base into a decaying crash trajectory.
 * 2) Otherwise, returns the nearest massive body by surface clearance (`dist - surfaceRadius`).
 *
 * @param {{ x: number, y: number, z: number }} pos
 * @param {{ planets?: object[], stars?: object[], blackHoles?: object[] }} bodies
 */
export function findGoverningBody(pos, { planets = [], stars = [], blackHoles = [] }) {
  let bestUnstable = null;
  let bestUnstableScore = Infinity;

  let bestSafe = null;
  let bestSafeClearance = Infinity;

  const inspect = (type, ref) => {
    const c = ref?.position;
    if (!c) return;
    const dx = pos.x - c.x;
    const dy = pos.y - c.y;
    const dz = pos.z - c.z;
    const dist = Math.hypot(dx, dy, dz);
    const radii = bodyOrbitRadii(type, ref);

    if (dist < radii.minSafeOrbit) {
      const score = dist - radii.minSafeOrbit; // more negative = deeper inside danger zone
      if (score < bestUnstableScore) {
        bestUnstableScore = score;
        bestUnstable = { type, ref, dist, ...radii };
      }
      return;
    }

    const clearance = Math.max(0, dist - radii.surfaceRadius);
    if (clearance < bestSafeClearance) {
      bestSafeClearance = clearance;
      bestSafe = { type, ref, dist, ...radii };
    }
  };

  for (const p of planets) inspect('planet', p);
  for (const s of stars) inspect('star', s);
  for (const bh of blackHoles) inspect('blackhole', bh);

  if (bestUnstable) {
    return { ...bestUnstable, decaying: true };
  }
  if (bestSafe) {
    return { ...bestSafe, decaying: false };
  }
  return null;
}

/**
 * Builds an orthonormal 3D orbital basis `(basisU, basisV)` anchored at the offset vector
 * from the body's center to the base's placement position.
 * At `orbitAngle = 0`, `center + basisU * orbitRadius` equals the exact placement point.
 */
export function buildOrbitalBasis(dx, dy, dz) {
  const len = Math.hypot(dx, dy, dz);
  let ux = 1;
  let uy = 0;
  let uz = 0;
  if (len > 1e-6) {
    ux = dx / len;
    uy = dy / len;
    uz = dz / len;
  }

  // Prefer prograde orbit around +Y; fall back to +X for polar placements
  // cross((0, 1, 0), u) = (uz, 0, -ux)
  let vx = uz;
  let vy = 0;
  let vz = -ux;
  let vLen = Math.hypot(vx, vy, vz);
  if (vLen < 1e-3) {
    // cross((1, 0, 0), u) = (0, -uz, uy)
    vx = 0;
    vy = -uz;
    vz = uy;
    vLen = Math.hypot(vx, vy, vz);
  }
  vx /= vLen;
  vy /= vLen;
  vz /= vLen;

  return {
    basisU: { x: ux, y: uy, z: uz },
    basisV: { x: vx, y: vy, z: vz },
  };
}

/**
 * Creates an orbit state object for a base placed at `pos` around `governing`
 * (as returned by `findGoverningBody`).
 */
export function createBaseOrbitState(pos, governing) {
  const center = governing.ref.position;
  const dx = pos.x - center.x;
  const dy = pos.y - center.y;
  const dz = pos.z - center.z;
  const orbitRadius = Math.hypot(dx, dy, dz);
  const { basisU, basisV } = buildOrbitalBasis(dx, dy, dz);
  const orbitSpeed = computeBaseOrbitSpeed(Math.max(orbitRadius, governing.surfaceRadius));

  return {
    bodyType: governing.type,
    bodyRef: governing.ref,
    bodyName: governing.ref.name || governing.type,
    orbitRadius,
    orbitAngle: 0,
    orbitSpeed,
    basisU,
    basisV,
    decaying: Boolean(governing.decaying),
    fallSpeed: governing.decaying ? 3.5 : 0,
    crashRadius: governing.crashRadius,
    minSafeOrbit: governing.minSafeOrbit,
    gravityAccel: governing.gravityAccel,
    surfaceRadius: governing.surfaceRadius,
  };
}

/**
 * Evaluates the current 3D world position of an orbit state.
 */
export function computeBaseOrbitPosition(orbit, out = { x: 0, y: 0, z: 0 }) {
  const c = orbit.bodyRef.position;
  const cos = Math.cos(orbit.orbitAngle);
  const sin = Math.sin(orbit.orbitAngle);
  const r = orbit.orbitRadius;
  out.x = c.x + (orbit.basisU.x * cos + orbit.basisV.x * sin) * r;
  out.y = c.y + (orbit.basisU.y * cos + orbit.basisV.y * sin) * r;
  out.z = c.z + (orbit.basisU.z * cos + orbit.basisV.z * sin) * r;
  return out;
}

/**
 * Advances a space base orbit by `dt` seconds.
 * If `orbit.decaying` is true, gravity accelerates the base inward in a tightening spiral
 * until `orbit.orbitRadius <= orbit.crashRadius`, returning `{ crashed: true }`.
 */
export function stepBaseOrbit(orbit, dt) {
  const safeDt = Math.max(0, Math.min(dt, 0.1));
  if (!orbit || !orbit.bodyRef) return { crashed: false, decaying: false };

  if (orbit.decaying) {
    // Immediate crash if already at or below impact radius
    if (orbit.orbitRadius <= orbit.crashRadius) {
      return { crashed: true, decaying: true };
    }
    const proximity = Math.max(
      0,
      Math.min(
        1,
        1 - (orbit.orbitRadius - orbit.crashRadius) / Math.max(1, orbit.minSafeOrbit - orbit.crashRadius)
      )
    );
    // Use the exact same celestial gravity pull curve felt by the player and enemies
    const c = orbit.bodyRef.position;
    const probePos = { x: c.x + orbit.orbitRadius, y: c.y, z: c.z };
    let realPull = orbit.gravityAccel;
    if (orbit.bodyType === 'planet') {
      const g = gravityAt(orbit.bodyRef, probePos);
      realPull = Math.max(orbit.gravityAccel, g.strength || 0);
    } else if (orbit.bodyType === 'star') {
      const g = starGravityAt(orbit.bodyRef, probePos);
      realPull = Math.max(orbit.gravityAccel, g.strength || 0);
    } else if (orbit.bodyType === 'blackhole') {
      const g = blackHoleGravityAt(orbit.bodyRef, probePos);
      realPull = Math.max(orbit.gravityAccel, g.strength || 0);
    }
    const accel = realPull * (0.65 + proximity * 0.85);
    orbit.fallSpeed += accel * safeDt;
    orbit.orbitRadius = Math.max(0, orbit.orbitRadius - orbit.fallSpeed * safeDt);
    // Conservation-of-angular-momentum feel: spin faster as it spirals inward
    const spinBoost = 1 + proximity * 2.4;
    orbit.orbitAngle += orbit.orbitSpeed * spinBoost * safeDt;

    if (orbit.orbitRadius <= orbit.crashRadius) {
      orbit.orbitRadius = orbit.crashRadius;
      return { crashed: true, decaying: true };
    }
    return { crashed: false, decaying: true };
  }

  orbit.orbitAngle += orbit.orbitSpeed * safeDt;
  return { crashed: false, decaying: false };
}
