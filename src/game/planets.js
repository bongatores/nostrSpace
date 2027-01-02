/*
 * Spherical planets ported from nostrPlanet: deterministic 3D noise heightmaps with
 * mountains and oceans, realistic radial gravity, terrain collision, and great-circle
 * surface movement. Pure JS with no Three.js dependency so it runs identically in tests.
 */
import { GALAXY_LAYOUT, PLAYER_SPAWN, hash, rng } from './galaxy.js';

export { hash, rng };

export const PLANET_RADIUS = 24;
export const PLANET_WATER = -0.38;
export const PLANET_ATMO_SCALE = 1.24;
export const PLANET_GRAVITY_RANGE = 49;
export const PLANET_SURFACE_GRAVITY = 20;
export const PLANET_LAND_ALTITUDE = 9.0;
export const PLANET_WALK_SPEED = 5.4;
export const PLANET_RUN_SPEED = 8.6;
export const PLANET_JUMP_SPEED = 8.0;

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
  volcanic: {
    name: 'Volcanic',
    low: 0x262128,
    mid: 0x3b3036,
    high: 0x6b3a2e,
    peak: 0xd96b27,
    alt: 0x1b171d,
    sand: 0x52342c,
    water: 0xff6a1a,
    leafA: 0x6b2f26,
    leafB: 0xf97316,
    trunk: 0x2b1d1c,
    rock: 0x352e38,
    gem: 0xffb703,
    horizon: 0xff5e2b,
    radar: '#fb7185',
  },
  amethyst: {
    name: 'Amethyst',
    low: 0x3a245e,
    mid: 0x5b3a8c,
    high: 0x9b72cf,
    peak: 0xe9d5ff,
    alt: 0x291a4a,
    sand: 0x8268a8,
    water: 0x2b4b8c,
    leafA: 0x6d3fa3,
    leafB: 0xc084fc,
    trunk: 0x3b244e,
    rock: 0x5c4b78,
    gem: 0x38f9ff,
    horizon: 0xd946ef,
    radar: '#c084fc',
  },
  oceanic: {
    name: 'Oceanic',
    low: 0x2c8f88,
    mid: 0x45b8a4,
    high: 0x9ce0c2,
    peak: 0xf0fdf4,
    alt: 0x1e6f7a,
    sand: 0xf2dfc2,
    water: 0x145ea8,
    leafA: 0x22a38a,
    leafB: 0xf472b6,
    trunk: 0x6b4c3b,
    rock: 0x5b7c8a,
    gem: 0x5eead4,
    horizon: 0x22d3ee,
    radar: '#38bdf8',
  },
  desert: {
    name: 'Desert',
    low: 0xd99b43,
    mid: 0xe8b65c,
    high: 0xc96f3b,
    peak: 0xf5dcb0,
    alt: 0xb55933,
    sand: 0xf3cf8a,
    water: 0x2d8a8a,
    leafA: 0x85993d,
    leafB: 0xe07a38,
    trunk: 0x6e4730,
    rock: 0xa66346,
    gem: 0xfef08a,
    horizon: 0xfbbf24,
    radar: '#facc15',
  },
};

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

const PLANET_NAMES = [
  // Starting system (sys-solis): 4 worlds
  'Orunia',
  'Veldor',
  'Lumwen',
  'Pyraxis',
  // Remaining 13 systems: 52 evocative cosmic names
  'Aurelia',
  'Thalassa',
  'Caelum',
  'Vespera',
  'Nereid',
  'Satoshi-b',
  'Cypheris',
  'Damus',
  'Zephria',
  'Kestrel IV',
  'Boreal',
  'Ignis',
  'Myrrh',
  'Nostria',
  'Veridia',
  'Halcyon',
  'Obsidia',
  'Helion',
  'Solara',
  'Cinder',
  'Pelagia',
  'Vega IX',
  'Brume',
  'Ochre',
  'Silvara',
  'Lyrion',
  'Amethysta',
  'Coralis',
  'Duneward',
  'Drakora',
  'Cinderfell',
  'Glaciara',
  'Tarsis',
  'Cygnara',
  'Kaltis',
  'Verdantis',
  'Saffron',
  'Valyria',
  'Brimstone',
  'Aetheris',
  'Azurea',
  'Onyx Prime',
  'Noctis',
  'Ferria',
  'Maris',
  'Hyperia',
  'Sirocco',
  'Rime',
  'Valkor',
  'Zenithal',
  'Caldera',
  'Elysia',
];

const BIOME_KEYS = Object.keys(PLANET_PALETTES);

const STARTING_OVERRIDES = [
  { paletteKey: 'meadow', radius: 25.0, gravityRatio: 1.0, mountainScale: 1.0 },
  { paletteKey: 'rust', radius: 28.0, gravityRatio: 1.15, mountainScale: 1.35 },
  { paletteKey: 'glacier', radius: 22.5, gravityRatio: 0.78, mountainScale: 1.2 },
];

const RING_COLORS = [0xd8c7a8, 0xa5d8ff, 0xe9b8ff, 0xf6c78d, 0x99f6e4];

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function slugifyId(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function isPlanetPositionClear(pos, radius, gravityRange, existingPlanets) {
  for (const s of GALAXY_LAYOUT.systems) {
    if (dist3(pos, s.position) <= s.sunRadius * 2.35 + radius + 10) return false;
  }
  if (dist3(pos, PLAYER_SPAWN) <= gravityRange + 20) return false;
  for (const bh of GALAXY_LAYOUT.blackHoles) {
    if (dist3(pos, bh.position) <= bh.gravityRange + gravityRange + 10) return false;
  }
  for (const other of existingPlanets) {
    if (dist3(pos, other.position) <= gravityRange + other.gravityRange + 6) return false;
  }
  return true;
}

function buildPlanetDefs() {
  const r = rng(hash('nostr-space-planets-v2'));
  const planets = [];
  let nameIdx = 0;

  for (let sIdx = 0; sIdx < GALAXY_LAYOUT.systems.length; sIdx += 1) {
    const sys = GALAXY_LAYOUT.systems[sIdx];
    const orbitRadii = sys.orbitRadii;
    const baseSystemAngle = r() * Math.PI * 2;
    const maxAllowedRadius = Math.min(28.5, Math.floor(sys.sunRadius * 0.56 * 100) / 100);

    for (let j = 0; j < orbitRadii.length; j += 1) {
      const globalIdx = nameIdx;
      nameIdx += 1;
      const name = PLANET_NAMES[globalIdx] || `World-${globalIdx + 1}`;
      const id = slugifyId(name);
      const override = globalIdx < STARTING_OVERRIDES.length ? STARTING_OVERRIDES[globalIdx] : null;

      const paletteKey = override
        ? override.paletteKey
        : BIOME_KEYS[(globalIdx + Math.floor(r() * BIOME_KEYS.length)) % BIOME_KEYS.length];
      const palette = PLANET_PALETTES[paletteKey];

      const rawRadius = override
        ? override.radius
        : Number((16.0 + r() * (maxAllowedRadius - 16.0)).toFixed(2));
      const radius = Math.max(16.0, Math.min(maxAllowedRadius, rawRadius));
      const gravityRange = Math.max(36, Number((radius * 2.05).toFixed(2)));

      const gravityRatio = override
        ? override.gravityRatio
        : Number((0.72 + ((radius - 16.0) / (28.5 - 16.0)) * 0.56 + (r() - 0.5) * 0.1).toFixed(2));
      const mountainScale = override
        ? override.mountainScale
        : Number((0.85 + r() * 0.55).toFixed(2));

      const orbitRadius = orbitRadii[j];
      const baseAngle = baseSystemAngle + j * (Math.PI * 0.54) + (r() - 0.5) * 0.45;
      const yIncl = Number(((r() * 2 - 1) * 8).toFixed(2));

      let position = null;
      for (let step = 0; step < 96 && !position; step += 1) {
        const sign = step % 2 === 0 ? 1 : -1;
        const angle = baseAngle + sign * Math.floor((step + 1) / 2) * ((Math.PI * 2) / 96);
        const candidate = {
          x: Number((sys.position.x + Math.cos(angle) * orbitRadius).toFixed(3)),
          y: Number((sys.position.y + yIncl).toFixed(3)),
          z: Number((sys.position.z + Math.sin(angle) * orbitRadius).toFixed(3)),
        };
        if (isPlanetPositionClear(candidate, radius, gravityRange, planets)) {
          position = candidate;
        }
      }

      if (!position) {
        throw new Error(`Unable to place planet ${name} in system ${sys.id}`);
      }

      const hasRing = globalIdx % 4 === 3;
      const ring = hasRing
        ? {
            color: RING_COLORS[globalIdx % RING_COLORS.length],
            inner: Number((radius * 1.42).toFixed(2)),
            outer: Number((radius * 1.98).toFixed(2)),
            tilt: Number((0.18 + r() * 0.36).toFixed(3)),
          }
        : undefined;

      const orbitAngle = Math.atan2(position.z - sys.position.z, position.x - sys.position.x);
      const orbitY = position.y - sys.position.y;
      const orbitSpeed = (0.08 + r() * 0.04) / Math.pow(orbitRadius, 0.72);
      const spinSpeed = (0.045 + r() * 0.065) * (r() < 0.85 ? 1 : -1);

      const def = {
        id,
        name,
        systemId: sys.id,
        sunPosition: { ...sys.position },
        orbitRadius,
        initialOrbitAngle: orbitAngle,
        orbitAngle,
        orbitY,
        orbitSpeed,
        spinSpeed,
        spinAngle: 0,
        palette,
        seed: hash(`planet-${id}-nostr`),
        radius,
        water: Number((-0.38 * (radius / 12)).toFixed(3)),
        atmoRadius: radius * PLANET_ATMO_SCALE,
        gravityRange,
        gravityRatio,
        surfaceGravity: PLANET_SURFACE_GRAVITY * gravityRatio,
        mountainScale,
        position,
      };
      if (ring) def.ring = ring;
      planets.push(def);
    }
  }

  return planets;
}

/** 56 walkable worlds orbiting the 14 spectral star systems. */
export const PLANET_DEFS = buildPlanetDefs();

/**
 * Unmodified deterministic terrain elevation for a unit normal `dir` on `def`.
 * Combines rolling continents, secondary hills, and ridged mountain chains,
 * scaled proportionally to `def.radius`.
 */
export function computeNaturalPlanetHeight(def, dir) {
  const s = def.seed;
  const scale = def.radius / 26;
  const base =
    noise3D(dir.x * 2.1, dir.y * 2.1, dir.z * 2.1, s) * 2.4 +
    noise3D(dir.x * 5.0, dir.y * 5.0, dir.z * 5.0, s + 1) * 0.95 +
    0.35;
  // Ridged mountain chains give sharp peaks clearly visible from orbit and on foot
  const ridgeRaw = 1 - Math.abs(noise3D(dir.x * 3.4, dir.y * 3.4, dir.z * 3.4, s + 7));
  const ridge = Math.pow(ridgeRaw, 2.3) * 3.8 * (def.mountainScale || 1);
  // Keep ridges mostly on land masses so oceans stay crisp
  const landMask = Math.max(0, Math.min(1, (base - def.water / scale + 0.35) / 1.4));
  return Math.max(-1.6 * scale, (base + ridge * landMask) * scale);
}

/**
 * Registers or updates a graded construction site on `def` so the terrain smoothly
 * levels a flat pad under a planetary base and cuts/fills a natural embankment ramp
 * into surrounding slopes.
 */
export function setPlanetBaseSite(
  def,
  siteId,
  localDir,
  { innerRadius = 3.75, outerRadius = 7.9, height = null } = {}
) {
  if (!def || !siteId || !localDir) return null;
  const len = Math.hypot(localDir.x, localDir.y, localDir.z) || 1;
  const dir = { x: localDir.x / len, y: localDir.y / len, z: localDir.z / len };
  const scale = def.radius / 26;

  let targetH = height;
  if (!Number.isFinite(targetH)) {
    // Average the natural elevation at the center and a 6-point ring so cut & fill stay balanced
    const centerH = computeNaturalPlanetHeight(def, dir);
    const t1 = anyTangent(dir);
    const t2 = {
      x: dir.y * t1.z - dir.z * t1.y,
      y: dir.z * t1.x - dir.x * t1.z,
      z: dir.x * t1.y - dir.y * t1.x,
    };
    const ringStep = 2.6 / Math.max(1, def.radius);
    let ringSum = 0;
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const ca = Math.cos(a) * ringStep;
      const sa = Math.sin(a) * ringStep;
      const sx = dir.x + t1.x * ca + t2.x * sa;
      const sy = dir.y + t1.y * ca + t2.y * sa;
      const sz = dir.z + t1.z * ca + t2.z * sa;
      const inv = 1 / (Math.hypot(sx, sy, sz) || 1);
      ringSum += computeNaturalPlanetHeight(def, { x: sx * inv, y: sy * inv, z: sz * inv });
    }
    const blended = centerH * 0.55 + (ringSum / 6) * 0.45;
    // Always grade dry ground cleanly above the ocean/magma waterline
    targetH = Math.max(def.water + 0.42 * scale, blended);
  }

  const innerR = Math.max(1.5, Number(innerRadius) || 3.75);
  const outerR = Math.max(innerR + 1.0, Number(outerRadius) || 7.9);
  const site = {
    id: String(siteId),
    dir,
    height: targetH,
    innerRadius: innerR,
    outerRadius: outerR,
    cosOuter: Math.cos(Math.min(Math.PI * 0.5, outerR / Math.max(1, def.radius))),
  };

  if (!Array.isArray(def.baseSites)) {
    def.baseSites = [];
  }
  const idx = def.baseSites.findIndex((s) => s.id === site.id);
  if (idx >= 0) {
    def.baseSites[idx] = site;
  } else {
    def.baseSites.push(site);
  }
  return site;
}

/** Removes a construction site from `def`, restoring natural terrain elevation. */
export function removePlanetBaseSite(def, siteId) {
  if (!def || !Array.isArray(def.baseSites) || !siteId) return false;
  const key = String(siteId);
  const idx = def.baseSites.findIndex((s) => s.id === key);
  if (idx === -1) return false;
  def.baseSites.splice(idx, 1);
  return true;
}

/**
 * Computes construction-site grading weights at planet-local unit vector `dir`:
 * `padFactor` (1 on the flat compacted pad), `slopeFactor` (peaks along the
 * cut-and-fill embankment berm), and `blend` (total height flattening weight).
 */
export function getPlanetBaseSiteBlend(def, dir) {
  const sites = def?.baseSites;
  if (!sites || sites.length === 0) {
    return { padFactor: 0, slopeFactor: 0, blend: 0, site: null };
  }
  let maxPad = 0;
  let maxSlope = 0;
  let maxBlend = 0;
  let bestSite = null;
  const R = def.radius;

  for (let i = 0; i < sites.length; i += 1) {
    const s = sites[i];
    const dot = dir.x * s.dir.x + dir.y * s.dir.y + dir.z * s.dir.z;
    if (dot <= s.cosOuter) continue;
    const clampedDot = dot > 1 ? 1 : dot < -1 ? -1 : dot;
    const arcDist = Math.acos(clampedDot) * R;
    if (arcDist >= s.outerRadius) continue;

    let blend;
    let pad = 0;
    let slope = 0;
    if (arcDist <= s.innerRadius) {
      blend = 1;
      pad = 1;
    } else {
      const t = (arcDist - s.innerRadius) / Math.max(0.001, s.outerRadius - s.innerRadius);
      blend = 1 - smooth(t);
      pad = Math.max(0, 1 - t * 3.5);
      // Bell curve peaking across the graded cut-and-fill embankment ring
      slope = Math.sin(t * Math.PI);
    }

    if (blend > maxBlend) {
      maxBlend = blend;
      bestSite = s;
    }
    if (pad > maxPad) maxPad = pad;
    if (slope > maxSlope) maxSlope = slope;
  }

  return { padFactor: maxPad, slopeFactor: maxSlope, blend: maxBlend, site: bestSite };
}

/**
 * Deterministic terrain elevation for a unit normal `dir` on `def`.
 * Incorporates any active graded planetary base construction sites (`def.baseSites`)
 * so visual terrain, walking, ship landing, and guards all share one exact surface.
 */
export function planetHeight(def, dir) {
  let h = computeNaturalPlanetHeight(def, dir);
  const sites = def?.baseSites;
  if (!sites || sites.length === 0) return h;

  const R = def.radius;
  for (let i = 0; i < sites.length; i += 1) {
    const s = sites[i];
    const dot = dir.x * s.dir.x + dir.y * s.dir.y + dir.z * s.dir.z;
    if (dot <= s.cosOuter) continue;
    const clampedDot = dot > 1 ? 1 : dot < -1 ? -1 : dot;
    const arcDist = Math.acos(clampedDot) * R;
    if (arcDist >= s.outerRadius) continue;
    if (arcDist <= s.innerRadius) {
      h = s.height;
    } else {
      const t = (arcDist - s.innerRadius) / Math.max(0.001, s.outerRadius - s.innerRadius);
      h = lerp(h, s.height, 1 - smooth(t));
    }
  }
  return h;
}

/** Walking height: pilots wade across lakes instead of sinking to the ocean bed. */
export function planetGround(def, dir) {
  const scale = def.radius / 26;
  return Math.max(def.water - 0.35 * scale, planetHeight(def, dir));
}

export function planetWet(def, dir) {
  return planetHeight(def, dir) < def.water;
}

export function planetSurfaceRadius(def, dir) {
  return def.radius + planetGround(def, dir);
}

/**
 * Rotates a world-space unit direction vector into the planet's rotating local frame.
 * Matches the inverse of Three.js Object3D.rotation.y = +def.spinAngle.
 */
export function worldDirToPlanetLocal(def, dir) {
  const a = def?.spinAngle || 0;
  if (!a) return { x: dir.x, y: dir.y, z: dir.z };
  const cos = Math.cos(-a);
  const sin = Math.sin(-a);
  return {
    x: dir.x * cos + dir.z * sin,
    y: dir.y,
    z: -dir.x * sin + dir.z * cos,
  };
}

/**
 * Rotates a planet-local unit direction vector into world space.
 * Matches Three.js Object3D.rotation.y = +def.spinAngle.
 */
export function planetLocalToWorldDir(def, dir) {
  const a = def?.spinAngle || 0;
  if (!a) return { x: dir.x, y: dir.y, z: dir.z };
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return {
    x: dir.x * cos + dir.z * sin,
    y: dir.y,
    z: -dir.x * sin + dir.z * cos,
  };
}

let planetOrbitTime = 0;

/** Returns the current deterministic galaxy orbital clock in seconds. */
export function getPlanetOrbitTime() {
  return planetOrbitTime;
}

/**
 * Synchronizes every planet's orbital position and axial spin deterministically
 * from a single elapsed world time in seconds.
 */
export function syncPlanetOrbitsToTime(elapsedSec) {
  planetOrbitTime = Math.max(0, Number(elapsedSec) || 0);
  for (const def of PLANET_DEFS) {
    def.orbitAngle = def.initialOrbitAngle + def.orbitSpeed * planetOrbitTime;
    def.position.x = def.sunPosition.x + Math.cos(def.orbitAngle) * def.orbitRadius;
    def.position.y = def.sunPosition.y + def.orbitY;
    def.position.z = def.sunPosition.z + Math.sin(def.orbitAngle) * def.orbitRadius;
    def.spinAngle = def.spinSpeed * planetOrbitTime;
  }
}

/** Returns the planet's instantaneous orbital velocity vector around its parent star. */
export function getPlanetVelocity(def) {
  if (!def || !def.orbitRadius || !def.orbitSpeed) return { x: 0, y: 0, z: 0 };
  const speed = def.orbitRadius * def.orbitSpeed;
  return {
    x: -Math.sin(def.orbitAngle) * speed,
    y: 0,
    z: Math.cos(def.orbitAngle) * speed,
  };
}

/**
 * Advances every planet's orbital position around its parent star and its axial spin.
 */
export function updatePlanetOrbits(dt) {
  syncPlanetOrbitsToTime(planetOrbitTime + dt);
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
  const localUp = worldDirToPlanetLocal(def, up);
  const surfaceR = planetSurfaceRadius(def, localUp);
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
  const localUp = worldDirToPlanetLocal(def, up);
  const minDist = planetSurfaceRadius(def, localUp) + radius;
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
    wet: planetWet(def, localUp),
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
