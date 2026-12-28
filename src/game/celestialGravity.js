/*
 * Unified 3D gravity wells, stellar/accretion heat, and player orbital mechanics
 * for planets, stars, and black holes.
 *
 * Calibrated so 1.00g = 20 u/s² (matching PLANET_SURFACE_GRAVITY in planets.js).
 */
import { gravityAt, getPlanetVelocity, PLANET_SURFACE_GRAVITY } from './planets.js';

export const ONE_G = PLANET_SURFACE_GRAVITY; // 20 u/s²
export const PLAYER_CRUISE_ACCEL = 42; // 4.2g normal engine thrust
export const PLAYER_BOOST_ACCEL = 115; // 11.5g boost engine thrust

function smooth(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

/**
 * Computes radial gravitational pull and stellar heat for a star system at `pos`.
 */
export function starGravityAt(sys, pos) {
  const dx = pos.x - sys.position.x;
  const dy = pos.y - sys.position.y;
  const dz = pos.z - sys.position.z;
  const dist = Math.hypot(dx, dy, dz) || 0.001;
  const up = { x: dx / dist, y: dy / dist, z: dz / dist };

  const sunRadius = Number(sys.sunRadius) || 42;
  const gravRange = sunRadius * 4.5;
  const heatRange = sunRadius * 2.6;
  const altitude = Math.max(0, dist - sunRadius);

  if (dist >= gravRange) {
    return {
      type: 'star',
      id: sys.id,
      name: sys.name,
      inGravity: false,
      overheating: false,
      heatDamageRate: 0,
      dist,
      altitude,
      surfaceRadius: sunRadius,
      gravRange,
      heatRange,
      strength: 0,
      pullG: 0,
      orbitalSpeed: 0,
      escapeSpeed: 0,
      up,
      center: sys.position,
    };
  }

  const ratio = sunRadius / Math.max(dist, sunRadius);
  const fade = smooth((gravRange - dist) / (gravRange * 0.25));
  // Strong stellar pull: ~1g at outer well, rising to ~7.8g near the photosphere
  const strength = 78 * Math.pow(ratio, 1.65) * fade;

  const overheating = dist < heatRange;
  let heatDamageRate = 0;
  if (overheating) {
    const heatFactor = Math.pow(
      Math.max(0, 1 - (dist - sunRadius) / Math.max(1, heatRange - sunRadius)),
      1.3
    );
    heatDamageRate = 7.5 + 24.5 * heatFactor; // 7.5 HP/s at outer corona -> 32 HP/s at surface
  }

  const orbitalSpeed = Math.sqrt(Math.max(0, strength * dist));
  return {
    type: 'star',
    id: sys.id,
    name: sys.name,
    inGravity: true,
    overheating,
    heatDamageRate,
    dist,
    altitude,
    surfaceRadius: sunRadius,
    gravRange,
    heatRange,
    strength,
    pullG: strength / ONE_G,
    orbitalSpeed,
    escapeSpeed: orbitalSpeed * Math.SQRT2,
    up,
    center: sys.position,
  };
}

/**
 * Computes radial gravitational pull and accretion heat for a black hole at `pos`.
 */
export function blackHoleGravityAt(bh, pos) {
  const c = bh.position || bh.mesh?.position;
  const dx = pos.x - c.x;
  const dy = pos.y - c.y;
  const dz = pos.z - c.z;
  const dist = Math.hypot(dx, dy, dz) || 0.001;
  const up = { x: dx / dist, y: dy / dist, z: dz / dist };

  const horizon = Number(bh.horizonRadius ?? bh.radius) || 24;
  const baseRange = Number(bh.gravityRange) || 200;
  const gravRange = Math.max(baseRange, horizon * 7.5);
  const heatRange = Math.max(Number(bh.dangerRadius) || 0, horizon * 3.1);
  const pullBase = Number(bh.pullStrength) || 34;
  const altitude = Math.max(0, dist - horizon);

  if (dist >= Math.max(gravRange, heatRange)) {
    return {
      type: 'blackhole',
      id: bh.id || bh.name || 'blackhole',
      name: bh.name || 'Black Hole',
      inGravity: false,
      overheating: false,
      heatDamageRate: 0,
      dist,
      altitude,
      surfaceRadius: horizon,
      gravRange,
      heatRange,
      strength: 0,
      pullG: 0,
      orbitalSpeed: 0,
      escapeSpeed: 0,
      up,
      center: c,
    };
  }

  const ratio = horizon / Math.max(dist, horizon);
  const fade = smooth((gravRange - dist) / (gravRange * 0.22));
  const nearBoost = 1 + 0.75 * ratio * ratio;
  // Intense singularity pull: ~0.65g in outer well, spiking to 6g-10g+ near the event horizon
  const strength = dist < gravRange ? pullBase * 3.8 * Math.pow(ratio, 1.45) * nearBoost * fade : 0;

  const overheating = dist < heatRange;
  let heatDamageRate = 0;
  if (overheating) {
    const heatFactor = Math.pow(
      Math.max(0, 1 - (dist - horizon) / Math.max(1, heatRange - horizon)),
      1.35
    );
    heatDamageRate = 5.0 + 18.0 * heatFactor;
  }

  const orbitalSpeed = Math.sqrt(Math.max(0, strength * dist));
  return {
    type: 'blackhole',
    id: bh.id || bh.name || 'blackhole',
    name: bh.name || 'Black Hole',
    inGravity: strength > 0.05,
    overheating,
    heatDamageRate,
    dist,
    altitude,
    surfaceRadius: horizon,
    gravRange,
    heatRange,
    strength,
    pullG: strength / ONE_G,
    orbitalSpeed,
    escapeSpeed: orbitalSpeed * Math.SQRT2,
    up,
    center: c,
  };
}

/**
 * Finds the dominant active gravity well (planet, star, or black hole) acting on `pos`.
 */
export function evaluateDominantGravityWell(pos, { planets = [], stars = [], blackHoles = [] }) {
  let dominant = null;

  for (const def of planets) {
    const g = gravityAt(def, pos);
    if (!g.inGravity) continue;
    const orbitalSpeed = Math.sqrt(Math.max(0, g.strength * g.dist));
    const cand = {
      type: 'planet',
      id: def.id,
      name: def.name,
      inGravity: true,
      inAtmosphere: g.inAtmosphere,
      overheating: false,
      heatDamageRate: 0,
      dist: g.dist,
      altitude: g.altitude,
      surfaceRadius: def.radius,
      strength: g.strength,
      pullG: g.strength / ONE_G,
      surfaceGravityG: def.gravityRatio,
      orbitalSpeed,
      escapeSpeed: orbitalSpeed * Math.SQRT2,
      up: g.up,
      center: def.position,
      bodyVel: getPlanetVelocity(def),
      color: def.palette?.radar,
    };
    if (!dominant || cand.strength > dominant.strength) {
      dominant = cand;
    }
  }

  for (const sys of stars) {
    const cand = starGravityAt(sys, pos);
    if (!cand.inGravity && !cand.overheating) continue;
    if (!dominant || cand.strength > dominant.strength) {
      dominant = cand;
    }
  }

  for (const bh of blackHoles) {
    const cand = blackHoleGravityAt(bh, pos);
    if (!cand.inGravity && !cand.overheating) continue;
    if (!dominant || cand.strength > dominant.strength) {
      dominant = cand;
    }
  }

  return dominant;
}

/**
 * Classifies whether a ship at `pos` with velocity `vel` is in orbit around `well`
 * based on its distance and tangential/radial velocity.
 */
export function evaluateOrbitState(vel, well, bodyVel = null) {
  if (!well || !well.inGravity || well.strength <= 0.05) {
    return { inOrbit: false, orbitingCoast: false, vTan: 0, vRadial: 0, vCircular: 0 };
  }
  const bv = bodyVel || well.bodyVel || null;
  const bx = bv ? bv.x : 0;
  const by = bv ? bv.y : 0;
  const bz = bv ? bv.z : 0;
  const rx = vel.x - bx;
  const ry = vel.y - by;
  const rz = vel.z - bz;

  const { up, orbitalSpeed: vCircular } = well;
  const vRadial = rx * up.x + ry * up.y + rz * up.z;
  const tx = rx - up.x * vRadial;
  const ty = ry - up.y * vRadial;
  const tz = rz - up.z * vRadial;
  const vTan = Math.hypot(tx, ty, tz);

  // Planets only allow sustained orbit outside their atmosphere drag layer
  const clearOfAtmo = well.type !== 'planet' || !well.inAtmosphere;
  const inOrbit =
    clearOfAtmo &&
    vCircular > 0.5 &&
    vTan >= vCircular * 0.62 &&
    vTan <= vCircular * 1.38 &&
    Math.abs(vRadial) <= vCircular * 0.45;

  // Preserve vacuum momentum (no artificial space drag) whenever coasting tangentially in a gravity well
  const orbitingCoast =
    clearOfAtmo &&
    vCircular > 0.5 &&
    vTan >= vCircular * 0.4 &&
    Math.abs(vRadial) <= vTan * 0.85;

  return { inOrbit, orbitingCoast, vTan, vRadial, vCircular };
}

/**
 * Applies realistic thruster acceleration toward `desiredVel`, clamped by `maxAccel * dt`.
 * Because thrust is acceleration-limited rather than an unbounded lerp, deep stellar and
 * black-hole gravity wells (> 4.2g) genuinely overpower normal cruise thrust and require
 * boost (11.5g) or a tangential orbital slingshot to escape.
 */
export function applyThrusterAcceleration(vel, desiredVel, maxAccel, dt) {
  const safeDt = Math.max(0, Math.min(dt, 0.1));
  const dvx = desiredVel.x - vel.x;
  const dvy = desiredVel.y - vel.y;
  const dvz = desiredVel.z - vel.z;
  const dvLen = Math.hypot(dvx, dvy, dvz);
  const maxStep = maxAccel * safeDt;
  if (dvLen <= maxStep || dvLen < 1e-6) {
    vel.x = desiredVel.x;
    vel.y = desiredVel.y;
    vel.z = desiredVel.z;
    return;
  }
  const scale = maxStep / dvLen;
  vel.x += dvx * scale;
  vel.y += dvy * scale;
  vel.z += dvz * scale;
}

/**
 * Stabilizes a hands-off coasting orbit around `well` so discrete timestep integration
 * keeps the ship smoothly in orbit rather than drifting outward or spiraling in due to
 * Euler integration error.
 */
export function stabilizePlayerOrbit(vel, well, dt, bodyVel = null, pos = null, targetRadius = null) {
  const safeDt = Math.max(0, Math.min(dt, 0.1));
  const bv = bodyVel || well?.bodyVel || null;
  const state = evaluateOrbitState(vel, well, bv);
  if (!state.inOrbit) return state;

  const bx = bv ? bv.x : 0;
  const by = bv ? bv.y : 0;
  const bz = bv ? bv.z : 0;
  const rx = vel.x - bx;
  const ry = vel.y - by;
  const rz = vel.z - bz;

  const { up, center } = well;
  const vRadial = rx * up.x + ry * up.y + rz * up.z;
  const tx = rx - up.x * vRadial;
  const ty = ry - up.y * vRadial;
  const tz = rz - up.z * vRadial;
  const vTan = Math.hypot(tx, ty, tz) || 0.001;

  // Damp radial drift & converge tangential speed to exact circular orbital speed
  const dampedRadial = vRadial * Math.pow(0.12, safeDt);
  const targetTan = vTan + (well.orbitalSpeed - vTan) * Math.min(1, safeDt * 2.2);
  const tanScale = targetTan / vTan;

  // Cancel discrete Euler outward bulge by projecting position back onto the locked orbital radius
  if (pos && center && Number.isFinite(targetRadius) && targetRadius > 0) {
    const rNow = well.dist || targetRadius;
    const rCorr = rNow + (targetRadius - rNow) * Math.min(1, safeDt * 8);
    pos.x = center.x + up.x * rCorr;
    pos.y = center.y + up.y * rCorr;
    pos.z = center.z + up.z * rCorr;
  }

  vel.x = bx + tx * tanScale + up.x * dampedRadial;
  vel.y = by + ty * tanScale + up.y * dampedRadial;
  vel.z = bz + tz * tanScale + up.z * dampedRadial;

  return { ...state, vTan: targetTan, vRadial: dampedRadial };
}
