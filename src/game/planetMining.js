/*
 * Per-planet mining profiles, spherical surface prop collision resolution,
 * and world-space ray intersection for minable planetary crystal veins.
 * Pure JS (no Three.js dependency) so it runs identically in Node tests and the browser.
 */
import {
  anyTangent,
  glideOnSphere,
  hash,
  planetHeight,
  planetLocalToWorldDir,
  rng,
} from './planets.js';

const BIOME_MINING_CONFIG = {
  meadow: {
    minAlloy: 12,
    maxAlloy: 18,
    nodeHp: 3,
    respawnSec: 38,
    tier: 1,
    ores: ['Verdant Quartz', 'Sylvan Beryl', 'Moss Agate'],
  },
  lush: {
    minAlloy: 12,
    maxAlloy: 18,
    nodeHp: 3,
    respawnSec: 38,
    tier: 1,
    ores: ['Verdant Quartz', 'Sylvan Beryl', 'Canopy Jade'],
  },
  oceanic: {
    minAlloy: 13,
    maxAlloy: 18,
    nodeHp: 3,
    respawnSec: 40,
    tier: 1,
    ores: ['Tidal Aquamarine', 'Pelagic Pearl', 'Abyssal Coralite'],
  },
  ocean: {
    minAlloy: 13,
    maxAlloy: 18,
    nodeHp: 3,
    respawnSec: 40,
    tier: 1,
    ores: ['Tidal Aquamarine', 'Pelagic Pearl', 'Abyssal Coralite'],
  },
  desert: {
    minAlloy: 22,
    maxAlloy: 28,
    nodeHp: 3,
    respawnSec: 44,
    tier: 2,
    ores: ['Sunstone Amber', 'Dune Topaz', 'Sirocco Citrine'],
  },
  rust: {
    minAlloy: 23,
    maxAlloy: 30,
    nodeHp: 4,
    respawnSec: 45,
    tier: 2,
    ores: ['Ferrite Core', 'Ochre Hematite', 'Red-Iron Shard'],
  },
  glacier: {
    minAlloy: 24,
    maxAlloy: 31,
    nodeHp: 4,
    respawnSec: 46,
    tier: 3,
    ores: ['Cryo-Diamond', 'Rime Sapphire', 'Permafrost Prism'],
  },
  ice: {
    minAlloy: 24,
    maxAlloy: 31,
    nodeHp: 4,
    respawnSec: 46,
    tier: 3,
    ores: ['Cryo-Diamond', 'Rime Sapphire', 'Permafrost Prism'],
  },
  amethyst: {
    minAlloy: 25,
    maxAlloy: 32,
    nodeHp: 4,
    respawnSec: 48,
    tier: 3,
    ores: ['Void Amethyst', 'Aether Crystal', 'Resonant Geode'],
  },
  crystalline: {
    minAlloy: 25,
    maxAlloy: 32,
    nodeHp: 4,
    respawnSec: 48,
    tier: 3,
    ores: ['Void Amethyst', 'Aether Crystal', 'Resonant Geode'],
  },
  toxic: {
    minAlloy: 26,
    maxAlloy: 32,
    nodeHp: 4,
    respawnSec: 48,
    tier: 3,
    ores: ['Venom Jade', 'Blight Emerald', 'Isotope Shard'],
  },
  volcanic: {
    minAlloy: 30,
    maxAlloy: 42,
    nodeHp: 5,
    respawnSec: 52,
    tier: 4,
    ores: ['Magma Obsidian', 'Cinder Pyrite', 'Caldera Ruby'],
  },
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function normalizeUnit(v) {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len > 1e-8) {
    v.x /= len;
    v.y /= len;
    v.z /= len;
  } else {
    v.x = 0;
    v.y = 1;
    v.z = 0;
  }
  return v;
}

/**
 * Deterministically computes a planet's unique mining profile from its seed,
 * biome palette name, gravityRatio, and whether it is Brimstone (Enemy Main Base).
 */
export function getPlanetMiningProfile(def) {
  if (!def) {
    return {
      oreName: 'Silicate Ore',
      alloyPerNode: 14,
      nodeHp: 3,
      respawnSec: 42,
      tier: 1,
    };
  }

  if (def.id === 'brimstone') {
    return {
      oreName: 'Brimstone Core Alloy',
      alloyPerNode: 55,
      nodeHp: 6,
      respawnSec: 55,
      tier: 5,
    };
  }

  const biomeKey = String(def.palette?.name || 'meadow').toLowerCase();
  const cfg = BIOME_MINING_CONFIG[biomeKey] || BIOME_MINING_CONFIG.desert;
  const seed = Number.isFinite(def.seed) ? def.seed : hash(`mining-${def.id || def.name || biomeKey}`);
  const r = rng((seed ^ 0x9e3779b9) >>> 0);
  const seedFrac = r();
  const oreRoll = r();

  const gravRatio = Number.isFinite(def.gravityRatio) ? def.gravityRatio : 1.0;
  const gravT = clamp((gravRatio - 0.7) / 0.65, 0, 1);
  const blend = clamp(seedFrac * 0.65 + gravT * 0.35, 0, 1);

  const alloyPerNode = Math.round(cfg.minAlloy + blend * (cfg.maxAlloy - cfg.minAlloy));
  const oreName = cfg.ores[Math.floor(oreRoll * cfg.ores.length) % cfg.ores.length];
  const respawnSec = Math.round(cfg.respawnSec + (seedFrac - 0.5) * 6);

  return {
    oreName,
    alloyPerNode,
    nodeHp: cfg.nodeHp,
    respawnSec,
    tier: cfg.tier,
  };
}

/**
 * Smoothly pushes an astronaut's planet-local unit vector `localDir` tangentially outside
 * any overlapping tree, rock/stone, or active crystal vein on the planet's unit sphere.
 * Ignores props the astronaut has jumped over (`altitude >= prop.height`) and depleted veins.
 * Mutates `localDir` in place while keeping it normalized on the unit sphere.
 */
export function resolveSurfacePropCollisions(
  localDir,
  altitude,
  planetDef,
  props,
  playerRadius = 0.45,
  now = Date.now()
) {
  if (!localDir) return { collided: false, pushCount: 0, localDir };
  normalizeUnit(localDir);
  if (!planetDef || !Array.isArray(props) || props.length === 0) {
    return { collided: false, pushCount: 0, localDir };
  }

  const alt = Number.isFinite(altitude) ? altitude : 0;
  const pRad = Math.max(0.05, Number.isFinite(playerRadius) ? playerRadius : 0.45);
  const defaultR = Math.max(1, planetDef.radius || 24);

  let collided = false;
  let pushCount = 0;

  // Two short relaxation passes prevent wedging between adjacent props
  for (let pass = 0; pass < 2; pass += 1) {
    let passMoved = false;

    for (let i = 0; i < props.length; i += 1) {
      const prop = props[i];
      if (!prop || !prop.dir) continue;
      if (prop._clearedBySite) continue;
      if (prop.depletedUntil && prop.depletedUntil > now) continue;

      const propHeight = Number.isFinite(prop.height) ? prop.height : 1.5;
      if (alt >= propHeight) continue;

      const propRadius = Number.isFinite(prop.radius) ? prop.radius : 0.5;
      const minDist = propRadius + pRad;
      const R = prop.baseH > 1 ? prop.baseH : defaultR;
      const minAngle = Math.min(Math.PI * 0.5, minDist / R);

      const pd = prop.dir;
      const dot = clamp(localDir.x * pd.x + localDir.y * pd.y + localDir.z * pd.z, -1, 1);
      if (dot <= Math.cos(minAngle)) continue;

      const angle = Math.acos(dot);
      const arcDist = angle * R;
      if (arcDist >= minDist) continue;

      // Tangent push direction from prop center toward the astronaut on the sphere
      let tx = localDir.x - pd.x * dot;
      let ty = localDir.y - pd.y * dot;
      let tz = localDir.z - pd.z * dot;
      const tLen = Math.hypot(tx, ty, tz);

      if (tLen < 1e-6) {
        const fallback = anyTangent(pd);
        tx = fallback.x;
        ty = fallback.y;
        tz = fallback.z;
      } else {
        tx /= tLen;
        ty /= tLen;
        tz /= tLen;
      }

      const pushDist = minDist - arcDist + 1e-4;
      glideOnSphere(localDir, { x: tx, y: ty, z: tz }, pushDist, R);
      collided = true;
      passMoved = true;
      pushCount += 1;
    }

    if (!passMoved) break;
  }

  normalizeUnit(localDir);
  return { collided, pushCount, localDir };
}

/**
 * Computes the current world-space center of a planetary mining node, accounting
 * for planet orbital position and axial spin.
 */
export function getMiningNodeWorldPos(node, planetDef) {
  const wDir = planetLocalToWorldDir(planetDef, node.dir);
  const baseR =
    Number.isFinite(node.baseH) && node.baseH > 0
      ? node.baseH
      : planetDef.radius + planetHeight(planetDef, node.dir);
  const centerOffset = Number.isFinite(node.height)
    ? node.height * 0.45
    : 0.75 * (node.scale || 1);
  const rad = baseR + centerOffset;
  return {
    x: planetDef.position.x + wDir.x * rad,
    y: planetDef.position.y + wDir.y * rad,
    z: planetDef.position.z + wDir.z * rad,
  };
}

/**
 * Casts a world-space ray against active (non-depleted) crystal/ore veins on `planetDef`.
 * Decrements the hit node's HP; when HP reaches 0, marks it depleted until respawn and
 * awards the planet's unique `alloyPerNode`.
 */
export function hitMiningNode(
  nodes,
  rayOrigin,
  rayDir,
  planetDef,
  maxRange = 24,
  damage = 1,
  now = Date.now()
) {
  if (!Array.isArray(nodes) || nodes.length === 0 || !rayOrigin || !rayDir || !planetDef) {
    return { hit: false };
  }

  const rLen = Math.hypot(rayDir.x, rayDir.y, rayDir.z);
  if (rLen < 1e-8) return { hit: false };
  const dx = rayDir.x / rLen;
  const dy = rayDir.y / rLen;
  const dz = rayDir.z / rLen;

  const profile = getPlanetMiningProfile(planetDef);
  let bestNode = null;
  let bestDist = Infinity;
  let bestWorldPos = null;

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (!node || !node.dir) continue;

    // Lazily restore node if its respawn timer has elapsed
    if (node.depletedUntil && node.depletedUntil > 0) {
      if (now < node.depletedUntil) continue;
      node.depletedUntil = 0;
      node.maxHp = node.maxHp || profile.nodeHp;
      node.hp = node.maxHp;
    }

    const worldPos = getMiningNodeWorldPos(node, planetDef);
    const ocx = worldPos.x - rayOrigin.x;
    const ocy = worldPos.y - rayOrigin.y;
    const ocz = worldPos.z - rayOrigin.z;

    const proj = ocx * dx + ocy * dy + ocz * dz;
    const hitRadius = Math.max(
      0.55,
      (Number.isFinite(node.radius) ? node.radius : 0.62) * 1.35,
      (Number.isFinite(node.height) ? node.height : 1.2) * 0.55
    );

    if (proj < -hitRadius || proj > maxRange + hitRadius) continue;

    const ocLenSq = ocx * ocx + ocy * ocy + ocz * ocz;
    const perpSq = ocLenSq - proj * proj;
    const rSq = hitRadius * hitRadius;
    if (perpSq > rSq) continue;

    const hitDist = Math.max(0, proj - Math.sqrt(Math.max(0, rSq - perpSq)));
    if (hitDist <= maxRange && hitDist < bestDist) {
      bestDist = hitDist;
      bestNode = node;
      bestWorldPos = worldPos;
    }
  }

  if (!bestNode) return { hit: false };

  const dmg = Math.max(0, Number.isFinite(damage) ? damage : 1);
  bestNode.maxHp = Number.isFinite(bestNode.maxHp) && bestNode.maxHp > 0 ? bestNode.maxHp : profile.nodeHp;
  bestNode.hp = Number.isFinite(bestNode.hp) ? bestNode.hp : bestNode.maxHp;
  bestNode.hp = Math.max(0, bestNode.hp - dmg);

  if (bestNode.hp <= 0) {
    bestNode.depletedUntil = now + profile.respawnSec * 1000;
    return {
      hit: true,
      broken: true,
      node: bestNode,
      alloyEarned: profile.alloyPerNode,
      oreName: profile.oreName,
      tier: profile.tier,
      worldPos: bestWorldPos,
      distance: bestDist,
    };
  }

  return {
    hit: true,
    broken: false,
    node: bestNode,
    hpLeft: bestNode.hp,
    maxHp: bestNode.maxHp,
    oreName: profile.oreName,
    tier: profile.tier,
    worldPos: bestWorldPos,
    distance: bestDist,
  };
}
