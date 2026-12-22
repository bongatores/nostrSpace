/*
 * Spherical planets ported from nostrPlanet: deterministic 3D noise heightmaps with
 * mountains and oceans, realistic radial gravity, terrain collision, and great-circle
 * surface movement. Pure JS with no Three.js dependency so it runs identically in tests.
 */
import { WORLD_CENTER } from './world.js';

export const PLANET_RADIUS = 36;
export const PLANET_WATER = -0.75;
export const PLANET_ATMO_SCALE = 1.24;
export const PLANET_GRAVITY_RANGE = 105;
export const PLANET_SURFACE_GRAVITY = 20;
export const PLANET_LAND_ALTITUDE = 11;
export const PLANET_WALK_SPEED = 8.2;
export const PLANET_RUN_SPEED = 12.6;
export const PLANET_JUMP_SPEED = 10.5;

export const PLANET_PALETTES = {
  meadow: {
    name: 'Meadow',
    low: 0x7fb24a,
    mid: 0x9cc957,
    high: 0xc9d98a,
    peak: 0xedf2f7,
    alt: 0x4f9a63,
    sand: 0xe8cf94,
    water: 0x2f9fc4,
    leafA: 0x3f8f4f,
    leafB: 0xf2a23c,
    trunk: 0x7a4f35,
    rock: 0x98a0a8,
    gem: 0x7df0ff,
    horizon: 0x7fd8ff,
    radar: '#5eead4',
  },
  rust: {
    name: 'Rust',
    low: 0xb8593a,
    mid: 0xcf7444,
    high: 0xe9a864,
    peak: 0xf5d9b8,
    alt: 0x8a3f3f,
    sand: 0xe7b878,
    water: 0x3f8f7a,
    leafA: 0x8fa03f,
    leafB: 0xd9c24a,
    trunk: 0x4d2f2a,
    rock: 0x7c5a55,
    gem: 0x8dffc2,
    horizon: 0xf7a76c,
    radar: '#fb923c',
  },
  glacier: {
    name: 'Glacier',
    low: 0xa8cfe0,
    mid: 0xd3e7ee,
    high: 0xffffff,
    peak: 0xffffff,
    alt: 0x7fb0cf,
    sand: 0xc9d4dd,
    water: 0x2d6fb5,
    leafA: 0x2f6f7f,
    leafB: 0x6fb7a8,
    trunk: 0x54505f,
    rock: 0x7d8ba0,
    gem: 0xff8fe0,
    horizon: 0x93d5ff,
    radar: '#93c5fd',
  },
};

export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  }
  return h >>> 0;
}

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function unitOnSphere(r) {
  for (;;) {
    const x = r() * 2 - 1;
    const y = r() * 2 - 1;
    const z = r() * 2 - 1;
    const l = x * x + y * y + z * z;
    if (l > 0.01 && l <= 1) {
      const inv = 1 / Math.sqrt(l);
      return { x: x * inv, y: y * inv, z: z * inv };
    }
  }
}

const lat = (x, y, z, s) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ s;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

/** 3D value noise in [-1, 1], matching nostrPlanet/src/rng.ts. */
export function noise3D(x, y, z, s) {
  const X = Math.floor(x);
  const Y = Math.floor(y);
  const Z = Math.floor(z);
  const u = smooth(x - X);
  const v = smooth(y - Y);
  const w = smooth(z - Z);
  return (
    lerp(
      lerp(
        lerp(lat(X, Y, Z, s), lat(X + 1, Y, Z, s), u),
        lerp(lat(X, Y + 1, Z, s), lat(X + 1, Y + 1, Z, s), u),
        v
      ),
      lerp(
        lerp(lat(X, Y, Z + 1, s), lat(X + 1, Y, Z + 1, s), u),
        lerp(lat(X, Y + 1, Z + 1, s), lat(X + 1, Y + 1, Z + 1, s), u),
        v
      ),
      w
    ) *
      2 -
    1
  );
}

/** Three handcrafted worlds placed around the sector so one is immediately visible from spawn. */
export const PLANET_DEFS = [
  {
    id: 'orunia',
    name: 'Orunia',
    palette: PLANET_PALETTES.meadow,
    seed: hash('planet-orunia-nostr'),
    radius: PLANET_RADIUS,
    water: PLANET_WATER,
    atmoRadius: PLANET_RADIUS * PLANET_ATMO_SCALE,
    gravityRange: PLANET_GRAVITY_RANGE,
    gravityRatio: 1.0,
    surfaceGravity: PLANET_SURFACE_GRAVITY,
    mountainScale: 1.0,
    position: { x: WORLD_CENTER.x - 125, y: WORLD_CENTER.y - 18, z: WORLD_CENTER.z + 115 },
  },
  {
    id: 'veldor',
    name: 'Veldor',
    palette: PLANET_PALETTES.rust,
    seed: hash('planet-veldor-nostr'),
    radius: 39,
    water: -0.95,
    atmoRadius: 39 * PLANET_ATMO_SCALE,
    gravityRange: 112,
    gravityRatio: 1.15,
    surfaceGravity: PLANET_SURFACE_GRAVITY * 1.15,
    mountainScale: 1.35,
    position: { x: WORLD_CENTER.x + 175, y: WORLD_CENTER.y + 52, z: WORLD_CENTER.z - 135 },
  },
  {
    id: 'lumwen',
    name: 'Lumwen',
    palette: PLANET_PALETTES.glacier,
    seed: hash('planet-lumwen-nostr'),
    radius: 32,
    water: -0.65,
    atmoRadius: 32 * PLANET_ATMO_SCALE,
    gravityRange: 96,
    gravityRatio: 0.78,
    surfaceGravity: PLANET_SURFACE_GRAVITY * 0.78,
    mountainScale: 1.2,
    position: { x: WORLD_CENTER.x - 145, y: WORLD_CENTER.y + 82, z: WORLD_CENTER.z - 185 },
  },
];

/**
 * Deterministic terrain elevation for a unit normal `dir` on `def`.
 * Combines rolling continents, secondary hills, and ridged mountain chains.
 */
export function planetHeight(def, dir) {
  const s = def.seed;
  const base =
    noise3D(dir.x * 2.1, dir.y * 2.1, dir.z * 2.1, s) * 2.4 +
    noise3D(dir.x * 5.0, dir.y * 5.0, dir.z * 5.0, s + 1) * 0.95 +
    0.35;
  // Ridged mountain chains give sharp peaks clearly visible from orbit and on foot
  const ridgeRaw = 1 - Math.abs(noise3D(dir.x * 3.4, dir.y * 3.4, dir.z * 3.4, s + 7));
  const ridge = Math.pow(ridgeRaw, 2.3) * 3.8 * (def.mountainScale || 1);
  // Keep ridges mostly on land masses so oceans stay crisp
  const landMask = Math.max(0, Math.min(1, (base - def.water + 0.35) / 1.4));
  return Math.max(-1.85, base + ridge * landMask);
}

/** Walking height: pilots wade across lakes instead of sinking to the ocean bed. */
export function planetGround(def, dir) {
  return Math.max(def.water - 0.35, planetHeight(def, dir));
}

export function planetWet(def, dir) {
  return planetHeight(def, dir) < def.water;
}

export function planetSurfaceRadius(def, dir) {
  return def.radius + planetGround(def, dir);
}

/**
 * Inverse-square radial gravity toward a planet's center, calibrated to `def.surfaceGravity`
 * at the surface and tapering cleanly to 0 at `def.gravityRange`.
 */
export function gravityAt(def, pos) {
  const dx = pos.x - def.position.x;
  const dy = pos.y - def.position.y;
  const dz = pos.z - def.position.z;
  const dist = Math.hypot(dx, dy, dz) || 0.0001;
  const up = { x: dx / dist, y: dy / dist, z: dz / dist };
  const surfaceR = planetSurfaceRadius(def, up);
  const altitude = dist - surfaceR;
  const inAtmosphere = dist <= def.atmoRadius;
  if (dist >= def.gravityRange) {
    return { inAtmosphere: false, inGravity: false, dist, altitude, strength: 0, up };
  }
  const clampedR = Math.max(dist, def.radius);
  const ratio = def.radius / clampedR;
  const fade = Math.max(0, Math.min(1, (def.gravityRange - dist) / (def.gravityRange * 0.25)));
  const strength = def.surfaceGravity * ratio * ratio * smooth(fade);
  return { inAtmosphere, inGravity: true, dist, altitude, strength, up };
}

/** Applies a planet's radial gravity pull to `vel` for timestep `dt`. */
export function applyPlanetGravity(pos, vel, def, dt) {
  const info = gravityAt(def, pos);
  if (!info.inGravity) return info;
  vel.x -= info.up.x * info.strength * dt;
  vel.y -= info.up.y * info.strength * dt;
  vel.z -= info.up.z * info.strength * dt;
  return info;
}

/**
 * Hard collision between a moving sphere and a planet's exact terrain/mountain surface.
 * Mutates `pos` and `vel` when intersecting and returns impact metadata.
 */
export function resolvePlanetCollision(pos, vel, radius, def, restitution = 0.22) {
  const dx = pos.x - def.position.x;
  const dy = pos.y - def.position.y;
  const dz = pos.z - def.position.z;
  const dist = Math.hypot(dx, dy, dz) || 0.0001;
  const up = { x: dx / dist, y: dy / dist, z: dz / dist };
  const minDist = planetSurfaceRadius(def, up) + radius;
  if (dist >= minDist) return null;

  pos.x = def.position.x + up.x * minDist;
  pos.y = def.position.y + up.y * minDist;
  pos.z = def.position.z + up.z * minDist;

  const vn = vel.x * up.x + vel.y * up.y + vel.z * up.z;
  const impactSpeed = vn < 0 ? -vn : 0;
  if (vn < 0) {
    const bounce = -(1 + restitution) * vn;
    vel.x += up.x * bounce;
    vel.y += up.y * bounce;
    vel.z += up.z * bounce;
    // Surface drag so landed ships settle naturally on hills and beaches
    vel.x *= 0.86;
    vel.y *= 0.86;
    vel.z *= 0.86;
  }

  return {
    hit: true,
    normal: up,
    impactSpeed,
    wet: planetWet(def, up),
    contact: {
      x: def.position.x + up.x * (minDist - radius),
      y: def.position.y + up.y * (minDist - radius),
      z: def.position.z + up.z * (minDist - radius),
    },
  };
}

/** Finds any unit tangent orthogonal to unit normal `a`. */
export function anyTangent(a) {
  const tx = Math.abs(a.y) < 0.9 ? 0 : 1;
  const ty = Math.abs(a.y) < 0.9 ? 1 : 0;
  const tz = 0;
  const dot = tx * a.x + ty * a.y + tz * a.z;
  const rx = tx - a.x * dot;
  const ry = ty - a.y * dot;
  const rz = tz - a.z * dot;
  const l = Math.hypot(rx, ry, rz) || 1;
  return { x: rx / l, y: ry / l, z: rz / l };
}

/** Projects vector `f` onto the tangent plane at unit normal `p` and normalizes it. */
export function tangentOnSphere(p, f) {
  const dot = p.x * f.x + p.y * f.y + p.z * f.z;
  const rx = f.x - p.x * dot;
  const ry = f.y - p.y * dot;
  const rz = f.z - p.z * dot;
  const lSq = rx * rx + ry * ry + rz * rz;
  if (lSq < 1e-8) {
    const t = anyTangent(p);
    f.x = t.x;
    f.y = t.y;
    f.z = t.z;
    return f;
  }
  const inv = 1 / Math.sqrt(lSq);
  f.x = rx * inv;
  f.y = ry * inv;
  f.z = rz * inv;
  return f;
}

/** Moves unit vector `p` along tangent direction `d` by arc length `len` on a sphere of radius `radius`. */
export function glideOnSphere(p, d, len, radius) {
  const step = len / radius;
  const rx = p.x + d.x * step;
  const ry = p.y + d.y * step;
  const rz = p.z + d.z * step;
  const inv = 1 / (Math.hypot(rx, ry, rz) || 1);
  p.x = rx * inv;
  p.y = ry * inv;
  p.z = rz * inv;
  return p;
}
