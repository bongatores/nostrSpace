/**
 * Procedural Articulated Alien Biome Wildlife for Nostr Space.
 *
 * Implements 14 distinct sci-fi alien fauna & monster species (7 passive + 7 hostile)
 * tailored to every planet biome (Meadow, Rust, Glacier, Volcanic, Amethyst, Oceanic,
 * Desert + Dune alias), crafted with Phase 2/3 `gfx/` PBR materials & beveled geometry
 * kits, shared geometry/material caching, static torso batching, and smooth procedural
 * skeletal animations.
 *
 * Coordinate convention: +Y radial up, +Z forward, grounded feet resting cleanly at y = 0.
 * Compatible with classic THREE.WebGLRenderer (WebGL 2) and DOM-free Node unit tests.
 */
import * as THREE from 'three';
import { getMaterial } from './gfx/materialFactory.js';
import {
  bakeGroundedVertexAO,
  createBeveledPrism,
  createBeveledSlab,
  mergeNormalizedGeometries,
  mergeStaticMeshesByMaterial,
} from './gfx/geometryKit.js';

const GOLDEN_BODY_HEX = 0xffd54f;
const GOLDEN_TRIM_HEX = 0xfff3a1;
const GOLDEN_EMISSIVE_HEX = 0xd97706;
const GOLDEN_CRYSTAL_HEX = 0xfef08a;
const GOLDEN_AURA_HEX = 0xfacc15;
const FLASH_WHITE = new THREE.Color(0xffffff);
const FLASH_CRIMSON = new THREE.Color(0xff7a96);

/**
 * Canonical 14-species alien fauna & monster roster covering all 7 planet biomes.
 */
export const BIOME_ALIEN_SPECIES = Object.freeze({
  Meadow: Object.freeze({
    passive: Object.freeze({
      species: 'lumen-strider',
      name: 'Lumen Strider',
      isFlying: false,
      bodyRole: 'ceramicHull',
      bodyColor: 0x62cf96,
      trimRole: 'plastic',
      trimColor: 0xc2f8df,
      crystalColor: 0x5cf2ff,
      glowColor: 0x38f9ff,
      eyeColor: 0xa5f3fc,
      rimColor: 0x6ee7b7,
    }),
    hostile: Object.freeze({
      species: 'thorn-stalker',
      name: 'Thorn Stalker',
      isFlying: false,
      bodyRole: 'paintedMetal',
      bodyColor: 0x1b382a,
      trimRole: 'ceramicHull',
      trimColor: 0x9f1d42,
      crystalColor: 0xf43f5e,
      glowColor: 0xff2a55,
      eyeColor: 0xff2a55,
      rimColor: 0xfb7185,
    }),
  }),
  Rust: Object.freeze({
    passive: Object.freeze({
      species: 'carapace-drifter',
      name: 'Carapace Drifter',
      isFlying: false,
      bodyRole: 'ceramicHull',
      bodyColor: 0xcc6e3c,
      trimRole: 'paintedMetal',
      trimColor: 0x7d3b22,
      crystalColor: 0xf59e0b,
      glowColor: 0xfbbf24,
      eyeColor: 0xfde68a,
      rimColor: 0xfdba74,
    }),
    hostile: Object.freeze({
      species: 'slag-ravager',
      name: 'Slag Ravager',
      isFlying: false,
      bodyRole: 'paintedMetal',
      bodyColor: 0x3a1e1a,
      trimRole: 'ceramicHull',
      trimColor: 0xc24924,
      crystalColor: 0xff7b29,
      glowColor: 0xff5a1f,
      eyeColor: 0xff451a,
      rimColor: 0xfb923c,
    }),
  }),
  Glacier: Object.freeze({
    passive: Object.freeze({
      species: 'cryo-stag',
      name: 'Cryo Stag',
      isFlying: false,
      bodyRole: 'ceramicHull',
      bodyColor: 0xd4eef9,
      trimRole: 'paintedMetal',
      trimColor: 0x5c8db5,
      crystalColor: 0x7ee8ff,
      glowColor: 0x7dd3fc,
      eyeColor: 0xbae6fd,
      rimColor: 0x93c5fd,
    }),
    hostile: Object.freeze({
      species: 'rime-wraith',
      name: 'Rime Wraith',
      isFlying: false,
      bodyRole: 'paintedMetal',
      bodyColor: 0x2a4569,
      trimRole: 'ceramicHull',
      trimColor: 0x96cceb,
      crystalColor: 0xa5f3fc,
      glowColor: 0xf43f97,
      eyeColor: 0xff4db8,
      rimColor: 0x7dd3fc,
    }),
  }),
  Volcanic: Object.freeze({
    passive: Object.freeze({
      species: 'magma-shellback',
      name: 'Magma Shellback',
      isFlying: false,
      bodyRole: 'paintedMetal',
      bodyColor: 0x2c2228,
      trimRole: 'carbon',
      trimColor: 0x453030,
      crystalColor: 0xffaa1a,
      glowColor: 0xff6b1a,
      eyeColor: 0xfbbf24,
      rimColor: 0xf97316,
    }),
    hostile: Object.freeze({
      species: 'pyro-hound',
      name: 'Pyro Hound',
      isFlying: false,
      bodyRole: 'paintedMetal',
      bodyColor: 0x22171d,
      trimRole: 'ceramicHull',
      trimColor: 0x6b281c,
      crystalColor: 0xff8c1a,
      glowColor: 0xff4d12,
      eyeColor: 0xff3b1f,
      rimColor: 0xfb923c,
    }),
  }),
  Amethyst: Object.freeze({
    passive: Object.freeze({
      species: 'prism-hopper',
      name: 'Prism Hopper',
      isFlying: false,
      bodyRole: 'ceramicHull',
      bodyColor: 0x8f5fd8,
      trimRole: 'plastic',
      trimColor: 0xd9c3ff,
      crystalColor: 0x4ef6ff,
      glowColor: 0x38f9ff,
      eyeColor: 0xa5f3fc,
      rimColor: 0xc084fc,
    }),
    hostile: Object.freeze({
      species: 'void-mantis',
      name: 'Void Mantis',
      isFlying: true,
      bodyRole: 'paintedMetal',
      bodyColor: 0x24133d,
      trimRole: 'ceramicHull',
      trimColor: 0xb81a72,
      crystalColor: 0x8b5cf6,
      glowColor: 0xff2a85,
      eyeColor: 0xff3b9a,
      rimColor: 0xe879f9,
    }),
  }),
  Oceanic: Object.freeze({
    passive: Object.freeze({
      species: 'tide-manta',
      name: 'Tide Manta',
      isFlying: true,
      bodyRole: 'ceramicHull',
      bodyColor: 0x2ec4b6,
      trimRole: 'plastic',
      trimColor: 0xf4a3c0,
      crystalColor: 0x5eead4,
      glowColor: 0x22f5e6,
      eyeColor: 0xa5f3fc,
      rimColor: 0x5eead4,
    }),
    hostile: Object.freeze({
      species: 'abyssal-lurker',
      name: 'Abyssal Lurker',
      isFlying: false,
      bodyRole: 'paintedMetal',
      bodyColor: 0x132c45,
      trimRole: 'ceramicHull',
      trimColor: 0xd4385c,
      crystalColor: 0x22d3ee,
      glowColor: 0x38f9ff,
      eyeColor: 0xff3b6b,
      rimColor: 0x38bdf8,
    }),
  }),
  Desert: Object.freeze({
    passive: Object.freeze({
      species: 'dune-skitterer',
      name: 'Dune Skitterer',
      isFlying: false,
      bodyRole: 'ceramicHull',
      bodyColor: 0xe3b359,
      trimRole: 'paintedMetal',
      trimColor: 0xa8552a,
      crystalColor: 0xfbbf24,
      glowColor: 0xfef08a,
      eyeColor: 0xfef08a,
      rimColor: 0xfde047,
    }),
    hostile: Object.freeze({
      species: 'sand-wyrm',
      name: 'Sand Wyrm',
      isFlying: false,
      bodyRole: 'paintedMetal',
      bodyColor: 0x4b2b1a,
      trimRole: 'ceramicHull',
      trimColor: 0xc97f2e,
      crystalColor: 0xfacc15,
      glowColor: 0xff6a00,
      eyeColor: 0xff3355,
      rimColor: 0xf59e0b,
    }),
  }),
});

export function normalizeAlienBiomeName(biomeName) {
  if (biomeName === 'Dune') return 'Desert';
  if (biomeName && Object.hasOwn(BIOME_ALIEN_SPECIES, biomeName)) return biomeName;
  return 'Meadow';
}

export function getBiomeAlienSpec(biomeName, role = 'passive') {
  const canonical = normalizeAlienBiomeName(biomeName);
  const entry = BIOME_ALIEN_SPECIES[canonical] || BIOME_ALIEN_SPECIES.Meadow;
  return role === 'hostile' ? entry.hostile : entry.passive;
}

// ---------------------------------------------------------------------------
// Shared Cached Procedural Geometry Library (Allocated Once, Reused Forever)
// ---------------------------------------------------------------------------

let _sharedGeo = null;

function finalizeSharedGeo(geo, minShade = 0.8) {
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  const pos = geo.getAttribute('position');
  if (!geo.getAttribute('uv') && pos) {
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i += 1) {
      uvs[i * 2] = (pos.getX(i) + pos.getZ(i)) * 0.5;
      uvs[i * 2 + 1] = pos.getY(i) * 0.5;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  bakeGroundedVertexAO(geo, { minShade, heightSpan: 1.0 });
  geo.userData = { ...(geo.userData || {}), sharedAlienGeo: true };
  return geo;
}

function createCrystalSpireGeo() {
  const shaft = new THREE.CylinderGeometry(0.22, 0.34, 0.62, 6);
  shaft.translate(0, 0.31, 0);
  const tip = new THREE.ConeGeometry(0.22, 0.38, 6);
  tip.translate(0, 0.62 + 0.19, 0);
  const merged = mergeNormalizedGeometries([shaft, tip]);
  shaft.dispose();
  tip.dispose();
  return finalizeSharedGeo(merged, 0.62);
}

function createScytheBladeGeo() {
  // Curved swept predator scythe blade in YZ plane, extruded along X with chamfered bevel.
  // Origin at hilt (0, 0, 0); blade curves forward (+Z) and sweeps downward (-Y) to a sharp tip.
  const shape = new THREE.Shape();
  shape.moveTo(0.0, 0.06);
  shape.lineTo(0.36, 0.1);
  shape.lineTo(0.76, -0.05);
  shape.lineTo(1.0, -0.34);
  shape.lineTo(0.68, -0.18);
  shape.lineTo(0.28, -0.04);
  shape.lineTo(0.0, -0.06);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
    bevelSegments: 2,
    curveSegments: 1,
  });
  geo.translate(0, 0, -0.04);
  // Rotate so shape's +X (blade length) points along +Z and extrusion thickness is along X
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return finalizeSharedGeo(geo, 0.78);
}

function createSweptWingGeo(side) {
  // Swept hydro-aerodynamic alien wing panel extending from x=0 to x=side*1.0 in XZ plane.
  // Uses positive CCW winding in XY before rotating to XZ so both left and right wings
  // have strictly outward normals with determinant = +1.
  const shape = new THREE.Shape();
  if (side >= 0) {
    shape.moveTo(0.0, 0.36);
    shape.lineTo(0.55, 0.24);
    shape.lineTo(1.0, -0.08);
    shape.lineTo(0.84, -0.32);
    shape.lineTo(0.34, -0.34);
    shape.lineTo(0.0, -0.28);
  } else {
    shape.moveTo(0.0, -0.28);
    shape.lineTo(-0.34, -0.34);
    shape.lineTo(-0.84, -0.32);
    shape.lineTo(-1.0, -0.08);
    shape.lineTo(-0.55, 0.24);
    shape.lineTo(0.0, 0.36);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelSize: 0.018,
    bevelThickness: 0.018,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geo.translate(0, 0, -0.0275);
  // Map shape +Y -> +Z (forward), shape +X -> +X (span), extrusion -> +Y (thickness)
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return finalizeSharedGeo(geo, 0.82);
}

function getSharedGeos() {
  if (_sharedGeo) return _sharedGeo;
  _sharedGeo = {
    slab: finalizeSharedGeo(createBeveledSlab(1, 1, 1, 0.14, 2), 0.78),
    plate: finalizeSharedGeo(createBeveledSlab(1, 0.42, 1, 0.08, 2), 0.82),
    hexDome: finalizeSharedGeo(createBeveledPrism(0.5, 0.54, 6, 0.08), 0.74),
    octCore: finalizeSharedGeo(createBeveledPrism(0.5, 0.62, 8, 0.07), 0.76),
    limb: finalizeSharedGeo(new THREE.CylinderGeometry(0.38, 0.24, 1, 6), 0.8),
    tube: finalizeSharedGeo(new THREE.CylinderGeometry(0.42, 0.42, 1, 8), 0.82),
    spine: finalizeSharedGeo(new THREE.ConeGeometry(0.36, 1, 5), 0.74),
    crystalSpire: createCrystalSpireGeo(),
    scytheBlade: createScytheBladeGeo(),
    wingR: createSweptWingGeo(1),
    wingL: createSweptWingGeo(-1),
    orb: finalizeSharedGeo(new THREE.SphereGeometry(0.5, 10, 8), 0.84),
    hullPod: finalizeSharedGeo(new THREE.DodecahedronGeometry(0.5, 1), 0.78),
    claw: finalizeSharedGeo(new THREE.OctahedronGeometry(0.5, 0), 0.76),
    collar: finalizeSharedGeo(new THREE.TorusGeometry(0.5, 0.14, 6, 12), 0.82),
  };
  return _sharedGeo;
}

// ---------------------------------------------------------------------------
// Material Factory Integration (Minimal Clones, Maximum Program Reuse)
// ---------------------------------------------------------------------------

function cloneGfxMaterial(base) {
  const mat = base.clone();
  if (Object.prototype.hasOwnProperty.call(base, 'onBeforeCompile')) {
    mat.onBeforeCompile = base.onBeforeCompile;
  }
  if (Object.prototype.hasOwnProperty.call(base, 'customProgramCacheKey')) {
    mat.customProgramCacheKey = base.customProgramCacheKey;
  }
  mat.userData = { ...(base.userData || {}), ownedAlienMat: true };
  return mat;
}

function buildCreatureMaterials(spec, isHostile, rare) {
  // Primary carapace (1 cloned material per creature for per-creature hit flash)
  const baseBodyMat = rare
    ? getMaterial('paintedMetal', {
        color: GOLDEN_BODY_HEX,
        emissive: GOLDEN_EMISSIVE_HEX,
        emissiveIntensity: 0.36,
        metalness: 0.76,
        roughness: 0.22,
        clearcoat: 0.65,
        clearcoatRoughness: 0.16,
        rimColor: GOLDEN_CRYSTAL_HEX,
        rimIntensity: 0.44,
        vertexColors: true,
        hullMaps: false,
      })
    : getMaterial(spec.bodyRole, {
        color: spec.bodyColor,
        rimColor: spec.rimColor,
        rimIntensity: isHostile ? 0.34 : 0.26,
        vertexColors: true,
        hullMaps: false,
      });

  const bodyMat = cloneGfxMaterial(baseBodyMat);

  // Secondary armor / trim (shared cached material)
  const trimMat = rare
    ? getMaterial('ceramicHull', {
        color: GOLDEN_TRIM_HEX,
        emissive: GOLDEN_EMISSIVE_HEX,
        emissiveIntensity: 0.26,
        metalness: 0.56,
        roughness: 0.24,
        rimColor: GOLDEN_CRYSTAL_HEX,
        rimIntensity: 0.38,
        vertexColors: true,
        hullMaps: false,
      })
    : getMaterial(spec.trimRole, {
        color: spec.trimColor,
        rimColor: spec.rimColor,
        rimIntensity: 0.24,
        vertexColors: true,
        hullMaps: false,
      });

  // Dark articulated chitin/carbon joints & underbody (shared cached material)
  const jointMat = rare
    ? getMaterial('carbon', {
        color: 0x423012,
        emissive: 0x784c04,
        emissiveIntensity: 0.16,
        rimColor: GOLDEN_BODY_HEX,
        rimIntensity: 0.28,
        hullMaps: false,
      })
    : getMaterial('carbon', {
        color: isHostile ? 0x151923 : 0x1e2633,
        rimColor: spec.rimColor,
        rimIntensity: 0.22,
        hullMaps: false,
      });

  // Translucent iridescent crystal shards / antlers / wings (shared cached material)
  const crystalMat = rare
    ? getMaterial('crystal', {
        color: GOLDEN_CRYSTAL_HEX,
        emissive: GOLDEN_AURA_HEX,
        emissiveIntensity: 0.92,
        transparent: true,
        opacity: 0.88,
        iridescence: 0.72,
        rimColor: 0xffffff,
        rimIntensity: 0.52,
        hullMaps: false,
      })
    : getMaterial('crystal', {
        color: spec.crystalColor,
        emissive: spec.crystalColor,
        emissiveIntensity: isHostile ? 0.62 : 0.5,
        transparent: true,
        opacity: 0.84,
        iridescence: 0.65,
        rimColor: spec.glowColor,
        rimIntensity: 0.45,
        hullMaps: false,
      });

  // Bioluminescent pulsing sacs / vents / plasma edges (1 cloned material per creature)
  const baseGlowMat = rare
    ? getMaterial('emissive', {
        color: GOLDEN_TRIM_HEX,
        emissive: GOLDEN_AURA_HEX,
        emissiveIntensity: 1.8,
        hullMaps: false,
      })
    : getMaterial('emissive', {
        color: spec.glowColor,
        emissive: spec.glowColor,
        emissiveIntensity: isHostile ? 1.55 : 1.35,
        hullMaps: false,
      });

  const glowMat = cloneGfxMaterial(baseGlowMat);

  // Radiant eyes (shared cached emissive)
  const eyeMat = getMaterial('emissive', {
    color: rare ? 0xfff9c4 : spec.eyeColor,
    emissive: rare ? GOLDEN_AURA_HEX : spec.eyeColor,
    emissiveIntensity: isHostile ? 1.9 : 1.4,
    hullMaps: false,
  });

  // Shared cached hit-flash swap material for non-cloned parts
  const flashSwapMat = getMaterial('emissive', {
    color: isHostile ? 0xff9eb0 : 0xffffff,
    emissive: isHostile ? 0xff5a7a : 0xffffff,
    emissiveIntensity: 1.55,
    hullMaps: false,
  });

  return {
    bodyMat,
    trimMat,
    jointMat,
    crystalMat,
    glowMat,
    eyeMat,
    flashSwapMat,
    ownedMaterials: [bodyMat, glowMat],
    baseBodyEmissive: bodyMat.emissive ? bodyMat.emissive.clone() : new THREE.Color(0x000000),
    baseBodyEmissiveIntensity: bodyMat.emissiveIntensity ?? 0,
    baseGlowColor: glowMat.emissive ? glowMat.emissive.clone() : new THREE.Color(spec.glowColor),
    baseGlowIntensity: glowMat.emissiveIntensity ?? 1.4,
  };
}

// ---------------------------------------------------------------------------
// Rig & Part Construction Helpers
// ---------------------------------------------------------------------------

function addPart(parent, geo, mat, sx, sy, sz, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, name = '') {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.set(sx, sy, sz);
  mesh.position.set(x, y, z);
  if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (name) mesh.name = name;
  parent.add(mesh);
  return mesh;
}

function makePivot(parent, x, y, z, name = '') {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  if (name) g.name = name;
  g.userData.noMerge = true;
  parent.add(g);
  return g;
}

/**
 * Builds an articulated 2-segment quadruped/biped leg (hip -> thigh -> knee -> shin -> hoof/claw)
 * with feet reaching down cleanly to y = 0 when mounted at hipY = upperLen + lowerLen.
 */
function buildTwoSegLeg(parent, G, mats, opts) {
  const {
    x,
    y,
    z,
    upperLen,
    lowerLen,
    thick = 0.075,
    side = 1,
    pairIdx = 0,
    thighMat = mats.bodyMat,
    shinMat = mats.jointMat,
    footMat = mats.trimMat,
    hipRestX = 0,
    kneeRestX = 0,
    hipSplayZ = 0,
    footLen = 1.45,
    clawFoot = false,
  } = opts;

  const hip = makePivot(parent, x, y, z, `hip_${pairIdx}_${side > 0 ? 'r' : 'l'}`);
  hip.rotation.x = hipRestX;
  hip.rotation.z = hipSplayZ;

  // Hip socket joint
  addPart(hip, G.orb, mats.jointMat, thick * 1.35, thick * 1.25, thick * 1.35, 0, 0, 0);
  // Sculpted thigh armor + limb shaft
  addPart(hip, G.limb, thighMat, thick * 1.35, upperLen, thick * 1.45, 0, -upperLen * 0.5, 0);
  addPart(hip, G.plate, mats.trimMat, thick * 0.95, upperLen * 0.52, thick * 0.65, side * thick * 0.35, -upperLen * 0.36, thick * 0.25);

  const knee = makePivot(hip, 0, -upperLen, 0, `knee_${pairIdx}_${side > 0 ? 'r' : 'l'}`);
  knee.rotation.x = kneeRestX;
  addPart(knee, G.orb, mats.jointMat, thick * 1.05, thick * 1.05, thick * 1.05, 0, 0, 0);
  addPart(knee, G.limb, shinMat, thick * 0.95, lowerLen, thick * 1.0, 0, -lowerLen * 0.5, 0);

  // Grounded alien hoof / splayed claw pad
  const footH = thick * 0.62;
  if (clawFoot) {
    addPart(knee, G.slab, footMat, thick * 1.3, footH, thick * footLen, 0, -lowerLen + footH * 0.5, thick * 0.22);
    addPart(knee, G.spine, mats.crystalMat, thick * 0.42, thick * 0.82, thick * 0.42, -thick * 0.34, -lowerLen + footH * 0.7, thick * 0.76, Math.PI * 0.44, 0, 0);
    addPart(knee, G.spine, mats.crystalMat, thick * 0.42, thick * 0.82, thick * 0.42, thick * 0.34, -lowerLen + footH * 0.7, thick * 0.76, Math.PI * 0.44, 0, 0);
  } else {
    addPart(knee, G.slab, footMat, thick * 1.15, footH, thick * footLen, 0, -lowerLen + footH * 0.5, thick * 0.16);
  }

  return { hip, knee, side, pairIdx, hipRestX, kneeRestX, hipSplayZ };
}

/**
 * Builds an articulated hexapod insectoid leg (coxa -> angled femur -> knee -> downward tibia)
 * tailored for authentic alternating-tripod 6-legged scuttling.
 */
function buildHexLeg(parent, G, mats, opts) {
  const {
    x,
    y,
    z,
    side = 1,
    legIdx = 0, // 0 front, 1 mid, 2 rear
    femurLen = 0.22,
    tibiaLen = 0.28,
    thick = 0.055,
    baseYaw = 0,
    femurLift = 0.38,
    femurMat = mats.bodyMat,
    tibiaMat = mats.jointMat,
    tipMat = mats.trimMat,
  } = opts;

  const coxa = makePivot(parent, x, y, z, `coxa_${legIdx}_${side > 0 ? 'r' : 'l'}`);
  coxa.rotation.y = baseYaw;
  addPart(coxa, G.orb, mats.jointMat, thick * 1.35, thick * 1.2, thick * 1.35, 0, 0, 0);

  // Femur extends outward along +side*X and slightly upward (+Y)
  const fx = side * Math.cos(femurLift) * femurLen;
  const fy = Math.sin(femurLift) * femurLen;
  const femurTiltZ = side > 0 ? -(Math.PI * 0.5 - femurLift) : Math.PI * 0.5 - femurLift;
  addPart(coxa, G.limb, femurMat, thick * 1.2, femurLen, thick * 1.2, fx * 0.5, fy * 0.5, 0, 0, 0, femurTiltZ);
  addPart(coxa, G.plate, mats.trimMat, femurLen * 0.55, thick * 0.75, thick * 0.9, fx * 0.45, fy * 0.45 + thick * 0.35, 0, 0, 0, side * femurLift);

  const knee = makePivot(coxa, fx, fy, 0, `hexKnee_${legIdx}_${side > 0 ? 'r' : 'l'}`);
  addPart(knee, G.orb, mats.jointMat, thick * 1.05, thick * 1.05, thick * 1.05, 0, 0, 0);

  // Tibia angles downward and slightly outward to plant at ground
  const tibiaSplay = 0.26;
  const tx = side * Math.sin(tibiaSplay) * tibiaLen;
  const ty = -Math.cos(tibiaSplay) * tibiaLen;
  addPart(knee, G.limb, tibiaMat, thick * 0.85, tibiaLen, thick * 0.85, tx * 0.5, ty * 0.5, 0, 0, 0, side * tibiaSplay);
  addPart(knee, G.claw, tipMat, thick * 0.95, thick * 0.95, thick * 1.1, tx, ty + thick * 0.3, 0);

  // Tripod group: (L0, R1, L2) -> 0, (R0, L1, R2) -> 1
  const tripod = ((legIdx % 2) + (side > 0 ? 1 : 0)) % 2;
  return { coxa, knee, side, legIdx, baseYaw, tripod };
}

/**
 * Builds an articulated predatory scythe forelimb (shoulder -> upper arm -> elbow -> beveled scythe blade).
 */
function buildScytheArm(parent, G, mats, opts) {
  const { x, y, z, side = 1, upperLen = 0.18, bladeLen = 0.36, plasmaEdge = true } = opts;
  const shoulder = makePivot(parent, x, y, z, `scytheShoulder_${side > 0 ? 'r' : 'l'}`);
  addPart(shoulder, G.orb, mats.jointMat, 0.085, 0.085, 0.085, 0, 0, 0);
  addPart(shoulder, G.slab, mats.bodyMat, 0.065, 0.07, upperLen, side * 0.03, -0.02, upperLen * 0.45, 0.12, side * 0.16, 0);

  const elbow = makePivot(shoulder, side * 0.055, -0.03, upperLen * 0.9, `scytheElbow_${side > 0 ? 'r' : 'l'}`);
  addPart(elbow, G.orb, mats.jointMat, 0.065, 0.065, 0.065, 0, 0, 0);
  addPart(elbow, G.scytheBlade, mats.trimMat, 0.55, bladeLen * 0.85, bladeLen, 0, 0, 0, 0.15, -side * 0.14, 0);
  if (plasmaEdge) {
    addPart(elbow, G.scytheBlade, mats.glowMat, 0.24, bladeLen * 0.72, bladeLen * 0.94, 0, -0.015, 0.03, 0.15, -side * 0.14, 0);
  }
  return { shoulder, elbow, side };
}

/**
 * Builds a multi-segment articulated tail/filament chain with tapering segments.
 */
function buildTailChain(parent, G, mats, { y, z, count = 3, segLen = 0.15, radius = 0.075, tipGlow = true, curveUp = 0.06 }) {
  const segs = [];
  let cur = parent;
  let curY = y;
  let curZ = z;
  for (let i = 0; i < count; i += 1) {
    const t = i / Math.max(1, count - 1);
    const r = radius * (1 - t * 0.55);
    const seg = makePivot(cur, 0, curY, curZ, `tailSeg_${i}`);
    addPart(seg, G.slab, i % 2 === 0 ? mats.bodyMat : mats.trimMat, r * 1.4, r * 1.1, segLen, 0, curveUp * 0.3, -segLen * 0.45, curveUp, 0, 0);
    if (tipGlow && i === count - 1) {
      addPart(seg, G.crystalSpire, mats.glowMat, r * 1.8, segLen * 1.25, r * 1.8, 0, curveUp * 0.5, -segLen * 0.95, -Math.PI * 0.46, 0, 0);
    } else {
      addPart(seg, G.spine, mats.crystalMat, r * 0.9, r * 1.7, r * 1.1, 0, r * 0.7, -segLen * 0.45, -0.35, 0, 0);
    }
    segs.push(seg);
    cur = seg;
    curY = curveUp * segLen * 0.4;
    curZ = -segLen * 0.92;
  }
  return segs;
}

function buildCrystalCluster(parent, G, mat, spires) {
  for (let i = 0; i < spires.length; i += 1) {
    const [sx, sy, sz, x, y, z, rx = 0, ry = 0, rz = 0] = spires[i];
    addPart(parent, G.crystalSpire, mat, sx, sy, sz, x, y, z, rx, ry, rz);
  }
}

/**
 * Adds a delicate orbiting golden crystal aura to rare Zap (kind 9735) creatures.
 */
function buildGoldenAura(parent, G, mats, heightY = 0.55, radius = 0.36) {
  const aura = makePivot(parent, 0, heightY, 0, 'golden-zap-aura');
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2;
    addPart(
      aura,
      G.crystalSpire,
      mats.glowMat,
      0.09,
      0.16,
      0.09,
      Math.cos(a) * radius,
      Math.sin(i * 1.7) * 0.04,
      Math.sin(a) * radius,
      0.25,
      -a,
      0.2
    );
  }
  addPart(aura, G.collar, mats.crystalMat, radius * 1.65, radius * 1.65, 0.25, 0, 0, 0, Math.PI / 2, 0, 0);
  return aura;
}

/**
 * Merges direct static sub-meshes inside a group/bone by material while leaving
 * any child animated pivots untouched. Optionally re-bakes unified grounded vertex AO
 * on merged carapace geometry (for the main torso).
 */
function mergeStaticBoneGroup(group, exclude, ownedGeometries, { reBakeTorsoAO = false } = {}) {
  const beforeMeshes = new Set();
  group.traverse((o) => {
    if (o.isMesh) beforeMeshes.add(o);
  });

  mergeStaticMeshesByMaterial(group, { exclude });

  group.traverse((o) => {
    if (!o.isMesh || beforeMeshes.has(o)) return;
    const geo = o.geometry;
    if (!geo || geo.userData?.sharedAlienGeo) return;
    ownedGeometries.push(geo);

    if (reBakeTorsoAO && o.material?.vertexColors) {
      const pos = geo.getAttribute('position');
      if (pos) {
        const arr = new Float32Array(pos.count * 3);
        arr.fill(1);
        geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
        bakeGroundedVertexAO(geo, { minShade: 0.72, heightSpan: 0.52 });
      }
    }
  });
}

/**
 * Recursively batches direct static meshes within each articulated bone pivot
 * (head, limbs, wings, scythes, tail segments) while preserving every animated Group.
 */
function batchArticulatedBones(root, torsoGroup, ownedGeometries) {
  const pivots = [];
  root.traverse((obj) => {
    if (obj.isGroup && obj !== root && obj !== torsoGroup && obj.userData?.noMerge) {
      pivots.push(obj);
    }
  });

  for (let i = 0; i < pivots.length; i += 1) {
    const pivot = pivots[i];
    const directMeshes = [];
    const childPivots = [];
    for (let c = 0; c < pivot.children.length; c += 1) {
      const ch = pivot.children[c];
      if (ch.isMesh) directMeshes.push(ch);
      else if (ch.isGroup) childPivots.push(ch);
    }
    if (directMeshes.length >= 2) {
      mergeStaticBoneGroup(pivot, childPivots, ownedGeometries, { reBakeTorsoAO: false });
    }
  }
}

/**
 * Calibrates exact neutral ground offset so grounded creatures rest cleanly at y = 0.
 */
function computeGroundOffset(bodyGroup) {
  bodyGroup.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(bodyGroup);
  if (!Number.isFinite(box.min.y)) return 0;
  return -box.min.y;
}

// ---------------------------------------------------------------------------
// 14 Bespoke Alien Biome Species Builders
// ---------------------------------------------------------------------------

function buildLumenStrider(G, mats) {
  // Meadow Passive: sleek 4-legged alien grazer with long curved neck, twin sweeping
  // bioluminescent antennae/crests, pulsing cyan throat sacs, articulated hip/knee stride.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Sleek beveled chitin torso & arched dorsal carapace plates
  addPart(torso, G.hullPod, mats.bodyMat, 0.34, 0.25, 0.58, 0, 0.44, -0.02);
  addPart(torso, G.plate, mats.trimMat, 0.28, 0.14, 0.44, 0, 0.56, -0.02, -0.06, 0, 0);
  addPart(torso, G.plate, mats.bodyMat, 0.36, 0.14, 0.24, 0, 0.48, 0.16, 0.14, 0, 0);
  addPart(torso, G.slab, mats.jointMat, 0.22, 0.1, 0.44, 0, 0.34, -0.02);
  // Bioluminescent flank rib vents
  for (const side of [-1, 1]) {
    addPart(torso, G.slab, mats.glowMat, 0.035, 0.045, 0.26, side * 0.165, 0.45, -0.02);
    addPart(torso, G.crystalSpire, mats.crystalMat, 0.07, 0.16, 0.07, side * 0.12, 0.55, -0.14, -0.45, 0, side * 0.28);
  }

  // 4 tall slender articulated legs grounded at y = 0
  const legs = [
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.13, y: 0.36, z: 0.19, upperLen: 0.18, lowerLen: 0.18, thick: 0.056, side: -1, pairIdx: 0 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.13, y: 0.36, z: 0.19, upperLen: 0.18, lowerLen: 0.18, thick: 0.056, side: 1, pairIdx: 0 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.13, y: 0.36, z: -0.2, upperLen: 0.18, lowerLen: 0.18, thick: 0.058, side: -1, pairIdx: 1 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.13, y: 0.36, z: -0.2, upperLen: 0.18, lowerLen: 0.18, thick: 0.058, side: 1, pairIdx: 1 }),
  ];

  // Long curved 2-segment neck with pulsing cyan throat sacs
  const neck0 = makePivot(bodyGroup, 0, 0.45, 0.23, 'neck0');
  addPart(neck0, G.limb, mats.bodyMat, 0.105, 0.17, 0.115, 0, 0.075, 0.045, 0.38, 0, 0);
  addPart(neck0, G.orb, mats.glowMat, 0.1, 0.075, 0.09, 0, 0.055, 0.1); // throat sac 1
  addPart(neck0, G.orb, mats.glowMat, 0.088, 0.068, 0.08, 0, 0.13, 0.125); // throat sac 2

  const neck1 = makePivot(neck0, 0, 0.145, 0.08, 'neck1');
  addPart(neck1, G.limb, mats.trimMat, 0.084, 0.13, 0.09, 0, 0.06, 0.03, 0.22, 0, 0);
  addPart(neck1, G.orb, mats.glowMat, 0.076, 0.06, 0.07, 0, 0.055, 0.08); // throat sac 3

  // Sculpted alien crest head + twin sweeping bioluminescent antennae
  const head = makePivot(neck1, 0, 0.115, 0.05, 'head');
  addPart(head, G.slab, mats.bodyMat, 0.15, 0.105, 0.24, 0, 0.02, 0.08);
  addPart(head, G.plate, mats.trimMat, 0.12, 0.075, 0.16, 0, 0.075, 0.04, -0.18, 0, 0);
  addPart(head, G.orb, mats.eyeMat, 0.042, 0.036, 0.048, -0.068, 0.03, 0.15);
  addPart(head, G.orb, mats.eyeMat, 0.042, 0.036, 0.048, 0.068, 0.03, 0.15);

  const antennae = [];
  for (const side of [-1, 1]) {
    const ant = makePivot(head, side * 0.055, 0.065, 0.02, `antenna_${side > 0 ? 'r' : 'l'}`);
    addPart(ant, G.tube, mats.trimMat, 0.022, 0.15, 0.022, side * 0.045, 0.06, -0.06, -0.78, 0, -side * 0.42);
    addPart(ant, G.crystalSpire, mats.crystalMat, 0.052, 0.12, 0.052, side * 0.095, 0.11, -0.13, -0.95, 0, -side * 0.48);
    addPart(ant, G.orb, mats.glowMat, 0.045, 0.045, 0.045, side * 0.12, 0.15, -0.18);
    antennae.push(ant);
  }

  const tailSegs = buildTailChain(bodyGroup, G, mats, { y: 0.46, z: -0.29, count: 2, segLen: 0.14, radius: 0.055, tipGlow: true, curveUp: 0.04 });

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...legs.map((l) => l.hip), neck0, tailSegs[0]],
    rig: { kind: 'quadruped', legs, neck0, neck1, head, antennae, tailSegs, strideAmp: 0.52, kneeLift: 0.68, bobAmp: 0.028 },
    hoverY: 0,
  };
}

function buildThornStalker(G, mats) {
  // Meadow Hostile: 6-legged chitinous alien ambush predator with dorsal spines,
  // 3 glowing crimson eyes, snapping mandibles, and twin articulated scythe forelimbs.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Segmented predatory chitin thorax & tapered abdomen
  addPart(torso, G.slab, mats.bodyMat, 0.34, 0.2, 0.34, 0, 0.34, 0.1);
  addPart(torso, G.hullPod, mats.bodyMat, 0.32, 0.22, 0.42, 0, 0.32, -0.18);
  addPart(torso, G.plate, mats.trimMat, 0.38, 0.12, 0.26, 0, 0.43, 0.1, 0.1, 0, 0);
  // Crimson glowing lateral rib vents
  for (const side of [-1, 1]) {
    addPart(torso, G.slab, mats.glowMat, 0.03, 0.04, 0.24, side * 0.17, 0.34, -0.06);
  }
  // Swept dorsal spines along spine
  for (let i = 0; i < 5; i += 1) {
    const h = 0.24 - Math.abs(i - 1.5) * 0.035;
    addPart(torso, G.spine, mats.trimMat, 0.075, h, 0.09, 0, 0.44 + h * 0.42, 0.18 - i * 0.12, -0.32, 0, 0);
  }

  // 6 articulated scuttling insectoid legs (3 per side)
  const hexLegs = [];
  const zSpecs = [
    { z: 0.18, yaw: 0.38 },
    { z: -0.02, yaw: 0.0 },
    { z: -0.22, yaw: -0.4 },
  ];
  for (let i = 0; i < 3; i += 1) {
    hexLegs.push(
      buildHexLeg(bodyGroup, G, mats, {
        x: -0.16,
        y: 0.29,
        z: zSpecs[i].z,
        side: -1,
        legIdx: i,
        femurLen: 0.21,
        tibiaLen: 0.34,
        thick: 0.052,
        baseYaw: -zSpecs[i].yaw,
      })
    );
    hexLegs.push(
      buildHexLeg(bodyGroup, G, mats, {
        x: 0.16,
        y: 0.29,
        z: zSpecs[i].z,
        side: 1,
        legIdx: i,
        femurLen: 0.21,
        tibiaLen: 0.34,
        thick: 0.052,
        baseYaw: zSpecs[i].yaw,
      })
    );
  }

  // Twin articulated scythe forelimbs that slash aggressively when chasing
  const scythes = [
    buildScytheArm(bodyGroup, G, mats, { x: -0.19, y: 0.41, z: 0.22, side: -1, upperLen: 0.18, bladeLen: 0.38 }),
    buildScytheArm(bodyGroup, G, mats, { x: 0.19, y: 0.41, z: 0.22, side: 1, upperLen: 0.18, bladeLen: 0.38 }),
  ];

  // Predatory armored head with 3 glowing crimson eyes + snapping mandibles
  const head = makePivot(bodyGroup, 0, 0.37, 0.28, 'head');
  addPart(head, G.slab, mats.bodyMat, 0.24, 0.16, 0.22, 0, 0.02, 0.08);
  addPart(head, G.plate, mats.trimMat, 0.26, 0.09, 0.18, 0, 0.09, 0.05, 0.18, 0, 0);
  // 3-eye crimson cluster (central crown + twin lateral)
  addPart(head, G.orb, mats.eyeMat, 0.056, 0.044, 0.044, 0, 0.065, 0.19);
  addPart(head, G.orb, mats.eyeMat, 0.046, 0.042, 0.046, -0.075, 0.032, 0.18);
  addPart(head, G.orb, mats.eyeMat, 0.046, 0.042, 0.046, 0.075, 0.032, 0.18);

  const mandibles = [];
  for (const side of [-1, 1]) {
    const m = makePivot(head, side * 0.085, -0.03, 0.17, `mandible_${side > 0 ? 'r' : 'l'}`);
    addPart(m, G.spine, mats.crystalMat, 0.055, 0.17, 0.06, side * 0.02, 0, 0.07, Math.PI * 0.48, -side * 0.32, 0);
    mandibles.push({ pivot: m, side });
  }

  const tailSegs = buildTailChain(bodyGroup, G, mats, { y: 0.34, z: -0.37, count: 2, segLen: 0.14, radius: 0.065, tipGlow: true, curveUp: 0.12 });

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...hexLegs.map((l) => l.coxa), ...scythes.map((s) => s.shoulder), head, tailSegs[0]],
    rig: { kind: 'hexapod', hexLegs, scythes, head, mandibles, tailSegs, scuttleRate: 1.35, slashAmp: 0.82 },
    hoverY: 0,
  };
}

function buildCarapaceDrifter(G, mats) {
  // Rust Passive: multi-plated armored rust-beetle walker with 6 scuttling articulated legs
  // and glowing amber dorsal vents.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Overlapping multi-plated armored beetle carapace
  addPart(torso, G.hexDome, mats.bodyMat, 0.56, 0.42, 0.64, 0, 0.36, 0.0);
  addPart(torso, G.plate, mats.trimMat, 0.5, 0.16, 0.25, 0, 0.51, 0.16, 0.18, 0, 0);
  addPart(torso, G.plate, mats.bodyMat, 0.54, 0.18, 0.27, 0, 0.54, -0.02, 0.04, 0, 0);
  addPart(torso, G.plate, mats.trimMat, 0.48, 0.16, 0.25, 0, 0.49, -0.2, -0.16, 0, 0);
  addPart(torso, G.slab, mats.jointMat, 0.44, 0.12, 0.54, 0, 0.24, 0.0);

  // 4 glowing amber recessed dorsal vents along the spine
  for (let i = 0; i < 4; i += 1) {
    const vz = 0.16 - i * 0.11;
    addPart(torso, G.collar, mats.jointMat, 0.115, 0.115, 0.15, 0, 0.59 - Math.abs(i - 1.5) * 0.02, vz, Math.PI / 2, 0, 0);
    addPart(torso, G.orb, mats.glowMat, 0.08, 0.055, 0.08, 0, 0.61 - Math.abs(i - 1.5) * 0.02, vz);
  }

  // 6 stout articulated hexapod legs
  const hexLegs = [];
  const zSpecs = [
    { z: 0.2, yaw: 0.32 },
    { z: 0.0, yaw: 0.0 },
    { z: -0.2, yaw: -0.32 },
  ];
  for (let i = 0; i < 3; i += 1) {
    hexLegs.push(
      buildHexLeg(bodyGroup, G, mats, {
        x: -0.23,
        y: 0.25,
        z: zSpecs[i].z,
        side: -1,
        legIdx: i,
        femurLen: 0.19,
        tibiaLen: 0.29,
        thick: 0.062,
        baseYaw: -zSpecs[i].yaw,
      })
    );
    hexLegs.push(
      buildHexLeg(bodyGroup, G, mats, {
        x: 0.23,
        y: 0.25,
        z: zSpecs[i].z,
        side: 1,
        legIdx: i,
        femurLen: 0.19,
        tibiaLen: 0.29,
        thick: 0.062,
        baseYaw: zSpecs[i].yaw,
      })
    );
  }

  // Low armored beetle head shield + articulated copper sensor antennae
  const head = makePivot(bodyGroup, 0, 0.27, 0.31, 'head');
  addPart(head, G.slab, mats.trimMat, 0.26, 0.14, 0.18, 0, 0, 0.06);
  addPart(head, G.slab, mats.eyeMat, 0.16, 0.036, 0.04, 0, 0.02, 0.15);
  const antennae = [];
  for (const side of [-1, 1]) {
    const ant = makePivot(head, side * 0.09, 0.05, 0.12, `drifterAnt_${side > 0 ? 'r' : 'l'}`);
    addPart(ant, G.tube, mats.jointMat, 0.022, 0.16, 0.022, side * 0.04, 0.06, 0.05, 0.65, 0, -side * 0.4);
    addPart(ant, G.orb, mats.crystalMat, 0.042, 0.042, 0.042, side * 0.08, 0.12, 0.1);
    antennae.push(ant);
  }

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...hexLegs.map((l) => l.coxa), head],
    rig: { kind: 'hexapod', hexLegs, head, antennae, scuttleRate: 1.0, bodyRock: 0.06 },
    hoverY: 0,
  };
}

function buildSlagRavager(G, mats) {
  // Rust Hostile: hunched heavy 4-legged spiked alien brute with armored shoulder plates,
  // magma-glowing chest core, and thundering charge gait.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Massive hunched front-heavy armored brute torso
  addPart(torso, G.octCore, mats.bodyMat, 0.56, 0.44, 0.46, 0, 0.48, 0.1, 0.14, 0, 0);
  addPart(torso, G.hullPod, mats.bodyMat, 0.44, 0.34, 0.42, 0, 0.4, -0.18);
  // Incandescent magma-glowing recessed chest reactor core
  addPart(torso, G.collar, mats.trimMat, 0.24, 0.24, 0.18, 0, 0.44, 0.31, 0, 0, 0);
  addPart(torso, G.orb, mats.glowMat, 0.18, 0.18, 0.14, 0, 0.44, 0.32);
  // Spiked dorsal slag ridge
  for (let i = 0; i < 4; i += 1) {
    const h = 0.26 - i * 0.03;
    addPart(torso, G.crystalSpire, mats.crystalMat, 0.11, h, 0.11, 0, 0.62 - i * 0.04, 0.18 - i * 0.14, -0.25, 0, 0);
  }

  // Articulated massive armored shoulder pauldrons that heave during thundering charge
  const shoulders = [];
  for (const side of [-1, 1]) {
    const sh = makePivot(bodyGroup, side * 0.28, 0.54, 0.16, `pauldron_${side > 0 ? 'r' : 'l'}`);
    addPart(sh, G.plate, mats.trimMat, 0.24, 0.28, 0.32, side * 0.04, 0.03, 0, 0.12, 0, -side * 0.36);
    addPart(sh, G.spine, mats.crystalMat, 0.09, 0.22, 0.09, side * 0.08, 0.16, 0.02, -0.15, 0, -side * 0.48);
    addPart(sh, G.slab, mats.glowMat, 0.04, 0.16, 0.14, side * 0.11, 0.02, 0.05);
    shoulders.push({ pivot: sh, side });
  }

  // 4 heavy articulated pillar-legs (massive front, muscular hind)
  const legs = [
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.23, y: 0.36, z: 0.18, upperLen: 0.19, lowerLen: 0.17, thick: 0.105, side: -1, pairIdx: 0, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.23, y: 0.36, z: 0.18, upperLen: 0.19, lowerLen: 0.17, thick: 0.105, side: 1, pairIdx: 0, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.21, y: 0.35, z: -0.22, upperLen: 0.18, lowerLen: 0.17, thick: 0.095, side: -1, pairIdx: 1, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.21, y: 0.35, z: -0.22, upperLen: 0.18, lowerLen: 0.17, thick: 0.095, side: 1, pairIdx: 1, clawFoot: true }),
  ];

  // Low-slung armored alien bull skull + forward glowing slag tusks + roaring jaw
  const head = makePivot(bodyGroup, 0, 0.46, 0.34, 'head');
  addPart(head, G.slab, mats.bodyMat, 0.32, 0.22, 0.26, 0, 0.02, 0.08);
  addPart(head, G.plate, mats.trimMat, 0.34, 0.12, 0.22, 0, 0.12, 0.06, 0.24, 0, 0);
  addPart(head, G.slab, mats.eyeMat, 0.22, 0.044, 0.04, 0, 0.05, 0.21);
  // Twin forward tusks
  addPart(head, G.spine, mats.crystalMat, 0.07, 0.24, 0.07, -0.14, -0.02, 0.22, Math.PI * 0.4, 0, 0.22);
  addPart(head, G.spine, mats.crystalMat, 0.07, 0.24, 0.07, 0.14, -0.02, 0.22, Math.PI * 0.4, 0, -0.22);

  const jaw = makePivot(head, 0, -0.06, 0.08, 'jaw');
  addPart(jaw, G.slab, mats.jointMat, 0.24, 0.075, 0.2, 0, -0.02, 0.08);

  const tailSegs = buildTailChain(bodyGroup, G, mats, { y: 0.38, z: -0.36, count: 2, segLen: 0.15, radius: 0.085, tipGlow: true, curveUp: 0.08 });

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...legs.map((l) => l.hip), ...shoulders.map((s) => s.pivot), head, tailSegs[0]],
    rig: { kind: 'quadruped', legs, shoulders, head, jaw, tailSegs, strideAmp: 0.56, kneeLift: 0.62, bobAmp: 0.045, chargeGallop: true },
    hoverY: 0,
  };
}

function buildCryoStag(G, mats) {
  // Glacier Passive: graceful 4-legged frost-chitin alien with branching translucent
  // ice-crystal antlers (`crystal` PBR role) and frosty tail plume.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Sleek sculpted frost-chitin body
  addPart(torso, G.slab, mats.bodyMat, 0.32, 0.25, 0.56, 0, 0.46, 0.0);
  addPart(torso, G.hullPod, mats.trimMat, 0.34, 0.24, 0.28, 0, 0.49, 0.18);
  addPart(torso, G.plate, mats.bodyMat, 0.28, 0.1, 0.44, 0, 0.58, -0.02);
  // Icy-cyan bioluminescent flank runes
  for (const side of [-1, 1]) {
    addPart(torso, G.slab, mats.glowMat, 0.03, 0.045, 0.28, side * 0.165, 0.48, -0.02);
  }

  // 4 graceful slender articulated legs
  const legs = [
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.12, y: 0.36, z: 0.2, upperLen: 0.18, lowerLen: 0.18, thick: 0.056, side: -1, pairIdx: 0 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.12, y: 0.36, z: 0.2, upperLen: 0.18, lowerLen: 0.18, thick: 0.056, side: 1, pairIdx: 0 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.12, y: 0.36, z: -0.2, upperLen: 0.18, lowerLen: 0.18, thick: 0.056, side: -1, pairIdx: 1 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.12, y: 0.36, z: -0.2, upperLen: 0.18, lowerLen: 0.18, thick: 0.056, side: 1, pairIdx: 1 }),
  ];

  // Arched frost-plated neck + alien stag head with branching translucent ice-crystal antlers
  const neck0 = makePivot(bodyGroup, 0, 0.5, 0.24, 'neck0');
  addPart(neck0, G.limb, mats.bodyMat, 0.12, 0.16, 0.13, 0, 0.065, 0.04, 0.3, 0, 0);
  addPart(neck0, G.plate, mats.trimMat, 0.14, 0.12, 0.08, 0, 0.065, 0.09, 0.3, 0, 0);

  const head = makePivot(neck0, 0, 0.145, 0.075, 'head');
  addPart(head, G.slab, mats.bodyMat, 0.16, 0.13, 0.25, 0, 0.02, 0.08);
  addPart(head, G.plate, mats.trimMat, 0.14, 0.07, 0.18, 0, 0.08, 0.05, 0.12, 0, 0);
  addPart(head, G.orb, mats.eyeMat, 0.044, 0.038, 0.046, -0.075, 0.03, 0.15);
  addPart(head, G.orb, mats.eyeMat, 0.044, 0.038, 0.046, 0.075, 0.03, 0.15);

  // Branching translucent ice-crystal antlers (6 crystalline spires in 2 sweeping tiers)
  buildCrystalCluster(head, G, mats.crystalMat, [
    [0.062, 0.22, 0.062, -0.07, 0.075, 0.02, -0.26, 0, 0.48],
    [0.062, 0.22, 0.062, 0.07, 0.075, 0.02, -0.26, 0, -0.48],
    [0.052, 0.17, 0.052, -0.145, 0.19, -0.02, -0.18, 0, 0.88],
    [0.052, 0.17, 0.052, 0.145, 0.19, -0.02, -0.18, 0, -0.88],
    [0.048, 0.15, 0.048, -0.12, 0.2, 0.04, 0.26, 0, 0.34],
    [0.048, 0.15, 0.048, 0.12, 0.2, 0.04, 0.26, 0, -0.34],
  ]);

  // Frosty crystal tail plume
  const tail0 = makePivot(bodyGroup, 0, 0.49, -0.28, 'tailPlume');
  buildCrystalCluster(tail0, G, mats.crystalMat, [
    [0.08, 0.22, 0.08, 0, 0.03, -0.06, -1.15, 0, 0],
    [0.06, 0.18, 0.06, -0.05, 0.04, -0.06, -1.05, 0, 0.42],
    [0.06, 0.18, 0.06, 0.05, 0.04, -0.06, -1.05, 0, -0.42],
  ]);

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...legs.map((l) => l.hip), neck0, tail0],
    rig: { kind: 'quadruped', legs, neck0, head, tailSegs: [tail0], strideAmp: 0.54, kneeLift: 0.72, bobAmp: 0.032 },
    hoverY: 0,
  };
}

function buildRimeWraith(G, mats) {
  // Glacier Hostile: lean pale-blue stalking ice-monster with jagged glacial shoulder shards,
  // glowing icy-magenta eye cluster, and lunging predator stride.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Lean gaunt predatory ice-chitin torso with exposed pale frost ribs
  addPart(torso, G.slab, mats.bodyMat, 0.3, 0.22, 0.62, 0, 0.42, 0.0);
  addPart(torso, G.plate, mats.trimMat, 0.34, 0.15, 0.28, 0, 0.46, 0.16, 0.1, 0, 0);
  addPart(torso, G.slab, mats.glowMat, 0.05, 0.05, 0.42, 0, 0.53, -0.02); // glowing magenta dorsal fissure

  // Jagged translucent glacial shoulder shards erupting from both shoulders
  buildCrystalCluster(torso, G, mats.crystalMat, [
    [0.11, 0.32, 0.11, -0.18, 0.49, 0.16, -0.35, 0.2, 0.42],
    [0.11, 0.32, 0.11, 0.18, 0.49, 0.16, -0.35, -0.2, -0.42],
    [0.08, 0.24, 0.08, -0.15, 0.51, 0.04, -0.48, 0.15, 0.28],
    [0.08, 0.24, 0.08, 0.15, 0.51, 0.04, -0.48, -0.15, -0.28],
    [0.075, 0.22, 0.075, 0, 0.53, -0.14, -0.52, 0, 0],
  ]);

  // 4 long predatory digitigrade legs with razor frost claws
  const legs = [
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.15, y: 0.38, z: 0.22, upperLen: 0.19, lowerLen: 0.19, thick: 0.068, side: -1, pairIdx: 0, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.15, y: 0.38, z: 0.22, upperLen: 0.19, lowerLen: 0.19, thick: 0.068, side: 1, pairIdx: 0, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.15, y: 0.38, z: -0.22, upperLen: 0.19, lowerLen: 0.19, thick: 0.068, side: -1, pairIdx: 1, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.15, y: 0.38, z: -0.22, upperLen: 0.19, lowerLen: 0.19, thick: 0.068, side: 1, pairIdx: 1, clawFoot: true }),
  ];

  // Sharp angular ice-hunter head with 4-dot glowing icy-magenta eye cluster & fang jaw
  const head = makePivot(bodyGroup, 0, 0.46, 0.31, 'head');
  addPart(head, G.slab, mats.trimMat, 0.22, 0.15, 0.26, 0, 0.02, 0.09);
  addPart(head, G.crystalSpire, mats.crystalMat, 0.065, 0.2, 0.065, -0.09, 0.08, 0.02, -0.68, 0, 0.32);
  addPart(head, G.crystalSpire, mats.crystalMat, 0.065, 0.2, 0.065, 0.09, 0.08, 0.02, -0.68, 0, -0.32);
  // 4-eye glowing icy-magenta cluster
  addPart(head, G.orb, mats.eyeMat, 0.044, 0.036, 0.042, -0.065, 0.042, 0.21);
  addPart(head, G.orb, mats.eyeMat, 0.044, 0.036, 0.042, 0.065, 0.042, 0.21);
  addPart(head, G.orb, mats.eyeMat, 0.034, 0.03, 0.036, -0.03, 0.065, 0.22);
  addPart(head, G.orb, mats.eyeMat, 0.034, 0.03, 0.036, 0.03, 0.065, 0.22);

  const jaw = makePivot(head, 0, -0.045, 0.08, 'jaw');
  addPart(jaw, G.slab, mats.bodyMat, 0.17, 0.06, 0.2, 0, -0.015, 0.09);
  addPart(jaw, G.spine, mats.crystalMat, 0.032, 0.08, 0.032, -0.055, 0.03, 0.15);
  addPart(jaw, G.spine, mats.crystalMat, 0.032, 0.08, 0.032, 0.055, 0.03, 0.15);

  const tailSegs = buildTailChain(bodyGroup, G, mats, { y: 0.43, z: -0.31, count: 2, segLen: 0.16, radius: 0.062, tipGlow: true, curveUp: 0.08 });

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...legs.map((l) => l.hip), head, tailSegs[0]],
    rig: { kind: 'quadruped', legs, head, jaw, tailSegs, strideAmp: 0.62, kneeLift: 0.74, bobAmp: 0.038, chargeGallop: true },
    hoverY: 0,
  };
}

function buildMagmaShellback(G, mats) {
  // Volcanic Passive: broad obsidian-plated lava crawler with glowing incandescent
  // magma-veined hexagonal carapace dome and heavy plodding 4-leg gait.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Glowing incandescent inner magma core visible through hexagonal armor fissures
  addPart(torso, G.hexDome, mats.glowMat, 0.62, 0.34, 0.66, 0, 0.31, -0.02);
  // Tiered beveled obsidian hexagonal plates sitting slightly proud over the magma core
  addPart(torso, G.hexDome, mats.bodyMat, 0.56, 0.26, 0.6, 0, 0.37, -0.02);
  addPart(torso, G.hexDome, mats.trimMat, 0.36, 0.18, 0.38, 0, 0.48, -0.02);
  // Flanking obsidian armor skirts
  for (const side of [-1, 1]) {
    addPart(torso, G.plate, mats.bodyMat, 0.24, 0.14, 0.48, side * 0.24, 0.27, -0.02, 0, 0, -side * 0.32);
    addPart(torso, G.crystalSpire, mats.crystalMat, 0.075, 0.14, 0.075, side * 0.19, 0.42, 0.08, 0.15, 0, -side * 0.35);
    addPart(torso, G.crystalSpire, mats.crystalMat, 0.075, 0.14, 0.075, side * 0.19, 0.42, -0.14, -0.15, 0, -side * 0.35);
  }
  addPart(torso, G.slab, mats.jointMat, 0.48, 0.12, 0.52, 0, 0.18, -0.02);

  // 4 broad stocky lava-crawler legs grounded cleanly at y = 0
  const legs = [
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.26, y: 0.22, z: 0.2, upperLen: 0.11, lowerLen: 0.11, thick: 0.095, side: -1, pairIdx: 0 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.26, y: 0.22, z: 0.2, upperLen: 0.11, lowerLen: 0.11, thick: 0.095, side: 1, pairIdx: 0 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.26, y: 0.22, z: -0.22, upperLen: 0.11, lowerLen: 0.11, thick: 0.095, side: -1, pairIdx: 1 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.26, y: 0.22, z: -0.22, upperLen: 0.11, lowerLen: 0.11, thick: 0.095, side: 1, pairIdx: 1 }),
  ];

  // Armored heat-shielded alien crawler head
  const head = makePivot(bodyGroup, 0, 0.23, 0.3, 'head');
  addPart(head, G.slab, mats.bodyMat, 0.22, 0.15, 0.22, 0, 0.02, 0.09);
  addPart(head, G.plate, mats.trimMat, 0.24, 0.08, 0.16, 0, 0.09, 0.06, 0.22, 0, 0);
  addPart(head, G.orb, mats.eyeMat, 0.044, 0.036, 0.044, -0.08, 0.04, 0.18);
  addPart(head, G.orb, mats.eyeMat, 0.044, 0.036, 0.044, 0.08, 0.04, 0.18);

  const tailSegs = buildTailChain(bodyGroup, G, mats, { y: 0.21, z: -0.34, count: 2, segLen: 0.11, radius: 0.072, tipGlow: true, curveUp: 0.04 });

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...legs.map((l) => l.hip), head, tailSegs[0]],
    rig: { kind: 'quadruped', legs, head, tailSegs, strideAmp: 0.38, kneeLift: 0.44, bobAmp: 0.018, rollAmp: 0.065 },
    hoverY: 0,
  };
}

function buildPyroHound(G, mats) {
  // Volcanic Hostile: sleek charred-basalt 4-legged alien hellhound with blazing orange
  // dorsal exhaust spines, articulated tail whip, and ferocious bounding sprint!
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Aerodynamic charred-basalt predator torso
  addPart(torso, G.slab, mats.bodyMat, 0.3, 0.24, 0.62, 0, 0.39, 0.0);
  addPart(torso, G.plate, mats.trimMat, 0.34, 0.14, 0.28, 0, 0.43, 0.16, 0.12, 0, 0);
  addPart(torso, G.slab, mats.glowMat, 0.12, 0.06, 0.46, 0, 0.49, 0.02); // blazing dorsal exhaust slot
  for (const side of [-1, 1]) {
    addPart(torso, G.slab, mats.glowMat, 0.035, 0.045, 0.26, side * 0.155, 0.39, 0.04);
  }
  // 6 blazing orange swept dorsal exhaust spines
  for (let i = 0; i < 6; i += 1) {
    const h = 0.24 - Math.abs(i - 1.5) * 0.025;
    addPart(torso, G.spine, i % 2 === 0 ? mats.glowMat : mats.crystalMat, 0.068, h, 0.085, 0, 0.5 + h * 0.42, 0.23 - i * 0.095, -0.42, 0, 0);
  }

  // 4 athletic articulated sprint legs
  const legs = [
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.14, y: 0.35, z: 0.22, upperLen: 0.175, lowerLen: 0.175, thick: 0.068, side: -1, pairIdx: 0, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.14, y: 0.35, z: 0.22, upperLen: 0.175, lowerLen: 0.175, thick: 0.068, side: 1, pairIdx: 0, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.14, y: 0.35, z: -0.22, upperLen: 0.175, lowerLen: 0.175, thick: 0.068, side: -1, pairIdx: 1, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.14, y: 0.35, z: -0.22, upperLen: 0.175, lowerLen: 0.175, thick: 0.068, side: 1, pairIdx: 1, clawFoot: true }),
  ];

  // Sleek horned basalt alien hellhound head + snapping molten jaw
  const head = makePivot(bodyGroup, 0, 0.45, 0.31, 'head');
  addPart(head, G.slab, mats.bodyMat, 0.22, 0.15, 0.28, 0, 0.02, 0.1);
  addPart(head, G.spine, mats.crystalMat, 0.065, 0.22, 0.065, -0.09, 0.1, 0.0, -0.62, 0, 0.34);
  addPart(head, G.spine, mats.crystalMat, 0.065, 0.22, 0.065, 0.09, 0.1, 0.0, -0.62, 0, -0.34);
  addPart(head, G.orb, mats.eyeMat, 0.048, 0.036, 0.052, -0.08, 0.045, 0.19);
  addPart(head, G.orb, mats.eyeMat, 0.048, 0.036, 0.052, 0.08, 0.045, 0.19);

  const jaw = makePivot(head, 0, -0.045, 0.09, 'jaw');
  addPart(jaw, G.slab, mats.trimMat, 0.17, 0.058, 0.22, 0, -0.015, 0.1);
  addPart(jaw, G.slab, mats.glowMat, 0.11, 0.025, 0.15, 0, 0.01, 0.11);

  // 3-segment articulated blazing whip tail
  const tailSegs = buildTailChain(bodyGroup, G, mats, { y: 0.42, z: -0.31, count: 3, segLen: 0.14, radius: 0.058, tipGlow: true, curveUp: 0.14 });

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...legs.map((l) => l.hip), head, tailSegs[0]],
    rig: { kind: 'quadruped', legs, head, jaw, tailSegs, strideAmp: 0.68, kneeLift: 0.78, bobAmp: 0.048, chargeGallop: true },
    hoverY: 0,
  };
}

function buildPrismHopper(G, mats) {
  // Amethyst Passive: spring-legged bipedal alien crystal-jumper with radiant cyan/violet
  // dorsal crystal clusters and joyful elastic hop animation.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Compact upright sculpted alien body
  addPart(torso, G.hullPod, mats.bodyMat, 0.34, 0.36, 0.34, 0, 0.42, 0.0);
  addPart(torso, G.plate, mats.trimMat, 0.26, 0.24, 0.16, 0, 0.4, 0.12, -0.18, 0, 0);
  addPart(torso, G.orb, mats.glowMat, 0.09, 0.09, 0.06, 0, 0.43, 0.18); // radiant chest core

  // Radiant cyan/violet dorsal crystal cluster erupting from the back
  buildCrystalCluster(torso, G, mats.crystalMat, [
    [0.12, 0.34, 0.12, 0.0, 0.54, -0.12, -0.45, 0.2, 0.0],
    [0.095, 0.26, 0.095, -0.11, 0.5, -0.1, -0.4, 0.1, 0.36],
    [0.095, 0.26, 0.095, 0.11, 0.5, -0.1, -0.4, -0.1, -0.36],
    [0.075, 0.2, 0.075, 0.0, 0.44, -0.18, -0.78, 0, 0],
  ]);

  // 2 oversized spring-loaded bipedal jumping legs grounded at y = 0
  const legs = [
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.15, y: 0.34, z: -0.02, upperLen: 0.17, lowerLen: 0.17, thick: 0.076, side: -1, pairIdx: 0, footLen: 2.1 }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.15, y: 0.34, z: -0.02, upperLen: 0.17, lowerLen: 0.17, thick: 0.076, side: 1, pairIdx: 0, footLen: 2.1 }),
  ];

  // Tiny expressive waving fore-claws
  const arms = [];
  for (const side of [-1, 1]) {
    const arm = makePivot(bodyGroup, side * 0.16, 0.46, 0.12, `hopperArm_${side > 0 ? 'r' : 'l'}`);
    addPart(arm, G.limb, mats.trimMat, 0.045, 0.12, 0.045, side * 0.02, -0.04, 0.05, 0.72, 0, -side * 0.2);
    addPart(arm, G.claw, mats.crystalMat, 0.048, 0.048, 0.058, side * 0.03, -0.08, 0.11);
    arms.push({ pivot: arm, side });
  }

  // Expressive alien head + tall vibrating crystal antenna ears
  const head = makePivot(bodyGroup, 0, 0.58, 0.09, 'head');
  addPart(head, G.hullPod, mats.bodyMat, 0.24, 0.2, 0.24, 0, 0.03, 0.04);
  addPart(head, G.orb, mats.eyeMat, 0.055, 0.052, 0.05, -0.078, 0.04, 0.13);
  addPart(head, G.orb, mats.eyeMat, 0.055, 0.052, 0.05, 0.078, 0.04, 0.13);

  const antennae = [];
  for (const side of [-1, 1]) {
    const ant = makePivot(head, side * 0.085, 0.1, 0.0, `hopperEar_${side > 0 ? 'r' : 'l'}`);
    addPart(ant, G.crystalSpire, mats.crystalMat, 0.065, 0.22, 0.065, 0, 0.0, 0, -0.25, 0, -side * 0.26);
    addPart(ant, G.orb, mats.glowMat, 0.042, 0.042, 0.042, side * 0.055, 0.2, -0.05);
    antennae.push(ant);
  }

  const tailSegs = buildTailChain(bodyGroup, G, mats, { y: 0.32, z: -0.17, count: 2, segLen: 0.12, radius: 0.06, tipGlow: true, curveUp: 0.1 });

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...legs.map((l) => l.hip), ...arms.map((a) => a.pivot), head, tailSegs[0]],
    rig: { kind: 'hopper', legs, arms, head, antennae, tailSegs, hopHeight: 0.26 },
    hoverY: 0,
  };
}

function buildVoidMantis(G, mats) {
  // Amethyst Hostile (isFlying: true): hovering winged alien shadow-predator with
  // 4 fluttering iridescent crystal wings, glowing magenta visor-eyes, and twin plasma-tipped scythe claws!
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Upright hovering mantis thorax + glowing magenta core ribs
  addPart(torso, G.octCore, mats.bodyMat, 0.24, 0.34, 0.26, 0, 0.14, 0.06, 0.24, 0, 0);
  addPart(torso, G.plate, mats.trimMat, 0.26, 0.16, 0.22, 0, 0.22, 0.1, 0.22, 0, 0);
  addPart(torso, G.slab, mats.glowMat, 0.14, 0.04, 0.2, 0, 0.12, 0.16);
  // Tucked trailing landing talons beneath thorax
  for (const side of [-1, 1]) {
    addPart(torso, G.limb, mats.jointMat, 0.036, 0.22, 0.036, side * 0.1, -0.08, -0.04, -0.45, 0, -side * 0.18);
    addPart(torso, G.claw, mats.trimMat, 0.045, 0.05, 0.06, side * 0.12, -0.18, -0.1);
  }

  // Swept articulated segmented void-abdomen
  const abdomen = makePivot(bodyGroup, 0, 0.06, -0.06, 'abdomen');
  addPart(abdomen, G.hullPod, mats.bodyMat, 0.24, 0.2, 0.44, 0, -0.04, -0.18, -0.32, 0, 0);
  addPart(abdomen, G.collar, mats.glowMat, 0.18, 0.18, 0.1, 0, -0.02, -0.16, 0.3, 0, 0);
  addPart(abdomen, G.collar, mats.glowMat, 0.14, 0.14, 0.1, 0, -0.08, -0.28, 0.3, 0, 0);
  addPart(abdomen, G.spine, mats.crystalMat, 0.075, 0.22, 0.075, 0, -0.12, -0.4, -Math.PI * 0.56, 0, 0);

  // 4 fluttering iridescent crystal wings (upper pair + lower pair)
  const wings = [];
  const wingSpecs = [
    { side: -1, pair: 0, y: 0.23, z: -0.02, sx: 0.44, sz: 0.3, baseZ: 0.22 },
    { side: 1, pair: 0, y: 0.23, z: -0.02, sx: 0.44, sz: 0.3, baseZ: -0.22 },
    { side: -1, pair: 1, y: 0.14, z: -0.09, sx: 0.34, sz: 0.24, baseZ: -0.08 },
    { side: 1, pair: 1, y: 0.14, z: -0.09, sx: 0.34, sz: 0.24, baseZ: 0.08 },
  ];
  for (let i = 0; i < wingSpecs.length; i += 1) {
    const ws = wingSpecs[i];
    const wp = makePivot(bodyGroup, ws.side * 0.11, ws.y, ws.z, `mantisWing_${i}`);
    addPart(wp, ws.side > 0 ? G.wingR : G.wingL, mats.crystalMat, ws.sx, 0.55, ws.sz, 0, 0, 0);
    addPart(wp, G.slab, mats.glowMat, ws.sx * 0.72, 0.018, 0.026, ws.side * ws.sx * 0.38, 0.01, 0.02);
    wings.push({ pivot: wp, side: ws.side, pair: ws.pair, baseZ: ws.baseZ });
  }

  // Twin plasma-tipped scythe claws
  const scythes = [
    buildScytheArm(bodyGroup, G, mats, { x: -0.15, y: 0.24, z: 0.15, side: -1, upperLen: 0.19, bladeLen: 0.42, plasmaEdge: true }),
    buildScytheArm(bodyGroup, G, mats, { x: 0.15, y: 0.24, z: 0.15, side: 1, upperLen: 0.19, bladeLen: 0.42, plasmaEdge: true }),
  ];

  // Triangular alien mantis head + sweeping glowing magenta visor-eyes + twin antennae
  const head = makePivot(bodyGroup, 0, 0.34, 0.14, 'head');
  addPart(head, G.claw, mats.bodyMat, 0.24, 0.18, 0.22, 0, 0.02, 0.05);
  addPart(head, G.slab, mats.eyeMat, 0.22, 0.052, 0.05, 0, 0.035, 0.13); // sweeping magenta visor
  const antennae = [];
  for (const side of [-1, 1]) {
    const ant = makePivot(head, side * 0.06, 0.1, 0.02, `mantisAnt_${side > 0 ? 'r' : 'l'}`);
    addPart(ant, G.tube, mats.trimMat, 0.018, 0.24, 0.018, side * 0.04, 0.1, -0.05, -0.5, 0, -side * 0.32);
    antennae.push(ant);
  }

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...wings.map((w) => w.pivot), ...scythes.map((s) => s.shoulder), abdomen, head],
    rig: { kind: 'hoverMantis', wings, scythes, abdomen, head, antennae, hoverY: 0.48 },
    hoverY: 0.48,
  };
}

function buildTideManta(G, mats) {
  // Oceanic Passive (isFlying: true): sleek bioluminescent hover-manta with 2 multi-segment
  // undulating pectoral wings, glowing turquoise gill ridges, and sweeping filament tail.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Hydrodynamic diamond central body
  addPart(torso, G.hullPod, mats.bodyMat, 0.36, 0.14, 0.64, 0, 0.04, 0.0);
  addPart(torso, G.plate, mats.trimMat, 0.24, 0.09, 0.46, 0, 0.1, -0.02);
  addPart(torso, G.plate, mats.trimMat, 0.28, 0.06, 0.48, 0, -0.015, 0.0);

  // Glowing turquoise gill ridges along both flanks + dorsal bio-spots
  for (const side of [-1, 1]) {
    for (let g = 0; g < 3; g += 1) {
      addPart(torso, G.slab, mats.glowMat, 0.085, 0.024, 0.036, side * 0.14, 0.05, 0.1 - g * 0.11, 0, side * 0.28, 0);
    }
    // Forward cephalic manta horn-fins
    addPart(torso, G.spine, mats.trimMat, 0.055, 0.18, 0.045, side * 0.11, 0.03, 0.34, Math.PI * 0.48, -side * 0.2, 0);
  }
  addPart(torso, G.orb, mats.eyeMat, 0.042, 0.035, 0.044, -0.11, 0.06, 0.22);
  addPart(torso, G.orb, mats.eyeMat, 0.042, 0.035, 0.044, 0.11, 0.06, 0.22);

  // 2 multi-segment undulating pectoral wings (inner wing -> articulated outer wingtip)
  const mantaWings = [];
  for (const side of [-1, 1]) {
    const inner = makePivot(bodyGroup, side * 0.14, 0.04, 0.02, `mantaWingInner_${side > 0 ? 'r' : 'l'}`);
    addPart(inner, side > 0 ? G.wingR : G.wingL, mats.bodyMat, 0.32, 0.8, 0.54, 0, 0, 0);
    addPart(inner, G.slab, mats.glowMat, 0.26, 0.022, 0.034, side * 0.15, 0.028, 0.04, 0, -side * 0.22, 0);

    const outer = makePivot(inner, side * 0.3, 0.0, -0.04, `mantaWingOuter_${side > 0 ? 'r' : 'l'}`);
    addPart(outer, side > 0 ? G.wingR : G.wingL, mats.crystalMat, 0.28, 0.65, 0.38, 0, 0, 0);
    addPart(outer, G.slab, mats.glowMat, 0.22, 0.018, 0.024, side * 0.12, 0.02, 0.0, 0, -side * 0.18, 0);
    mantaWings.push({ inner, outer, side });
  }

  // Sweeping 3-segment bioluminescent filament tail
  const tailSegs = buildTailChain(bodyGroup, G, mats, { y: 0.03, z: -0.31, count: 3, segLen: 0.18, radius: 0.042, tipGlow: true, curveUp: 0.01 });

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...mantaWings.map((w) => w.inner), tailSegs[0]],
    rig: { kind: 'manta', mantaWings, tailSegs, hoverY: 0.48 },
    hoverY: 0.48,
  };
}

function buildAbyssalLurker(G, mats) {
  // Oceanic Hostile: amphibious spiked deep-sea alien monster with 4 sprawling stalker legs,
  // bioluminescent angler-lure crest, and articulated snapping jaw!
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Low muscular amphibious hull with dorsal fin spines
  addPart(torso, G.hullPod, mats.bodyMat, 0.44, 0.24, 0.64, 0, 0.28, 0.0);
  addPart(torso, G.plate, mats.trimMat, 0.36, 0.12, 0.48, 0, 0.39, -0.02);
  // Swept translucent-spined dorsal fin crest
  for (let i = 0; i < 4; i += 1) {
    const h = 0.24 - i * 0.025;
    addPart(torso, G.spine, i % 2 === 0 ? mats.trimMat : mats.crystalMat, 0.06, h, 0.12, 0, 0.4 + h * 0.42, 0.18 - i * 0.14, -0.35, 0, 0);
  }
  // Glowing lateral depth-pores
  for (const side of [-1, 1]) {
    for (let p = 0; p < 3; p += 1) {
      addPart(torso, G.orb, mats.glowMat, 0.042, 0.036, 0.042, side * 0.21, 0.29, 0.12 - p * 0.13);
    }
  }

  // 4 sprawling articulated stalker legs (wide-splayed stance grounded cleanly at y = 0)
  const legs = [
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.23, y: 0.25, z: 0.2, upperLen: 0.13, lowerLen: 0.13, thick: 0.075, side: -1, pairIdx: 0, hipSplayZ: 0.22, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.23, y: 0.25, z: 0.2, upperLen: 0.13, lowerLen: 0.13, thick: 0.075, side: 1, pairIdx: 0, hipSplayZ: -0.22, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: -0.23, y: 0.25, z: -0.22, upperLen: 0.13, lowerLen: 0.13, thick: 0.075, side: -1, pairIdx: 1, hipSplayZ: 0.22, clawFoot: true }),
    buildTwoSegLeg(bodyGroup, G, mats, { x: 0.23, y: 0.25, z: -0.22, upperLen: 0.13, lowerLen: 0.13, thick: 0.075, side: 1, pairIdx: 1, hipSplayZ: -0.22, clawFoot: true }),
  ];

  // Wide deep-sea armored head + snapping fang jaw + dangling bioluminescent angler-lure crest
  const head = makePivot(bodyGroup, 0, 0.3, 0.3, 'head');
  addPart(head, G.slab, mats.bodyMat, 0.32, 0.13, 0.26, 0, 0.04, 0.1);
  addPart(head, G.plate, mats.trimMat, 0.3, 0.08, 0.2, 0, 0.11, 0.07, 0.14, 0, 0);
  addPart(head, G.orb, mats.eyeMat, 0.052, 0.046, 0.052, -0.125, 0.065, 0.18);
  addPart(head, G.orb, mats.eyeMat, 0.052, 0.046, 0.052, 0.125, 0.065, 0.18);

  // Articulated snapping lower jaw with glowing abyssal fangs
  const jaw = makePivot(head, 0, -0.025, 0.05, 'jaw');
  addPart(jaw, G.slab, mats.jointMat, 0.28, 0.07, 0.24, 0, -0.02, 0.11);
  for (const fx of [-0.09, -0.03, 0.03, 0.09]) {
    addPart(jaw, G.spine, mats.crystalMat, 0.028, 0.075, 0.028, fx, 0.04, 0.2);
  }

  // Bioluminescent angler-lure stalk dangling above the snout
  const lure = makePivot(head, 0, 0.12, 0.08, 'anglerLure');
  addPart(lure, G.tube, mats.trimMat, 0.024, 0.24, 0.024, 0, 0.09, 0.08, 0.72, 0, 0);
  addPart(lure, G.orb, mats.glowMat, 0.105, 0.105, 0.105, 0, 0.17, 0.19);
  addPart(lure, G.crystalSpire, mats.crystalMat, 0.05, 0.11, 0.05, 0, 0.17, 0.22, Math.PI * 0.5, 0, 0);

  // 2-segment sweeping finned amphibian tail
  const tailSegs = buildTailChain(bodyGroup, G, mats, { y: 0.27, z: -0.32, count: 2, segLen: 0.18, radius: 0.075, tipGlow: true, curveUp: 0.02 });

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...legs.map((l) => l.hip), head, tailSegs[0]],
    rig: { kind: 'quadruped', legs, head, jaw, lure, tailSegs, strideAmp: 0.5, kneeLift: 0.55, bobAmp: 0.025, sprawling: true },
    hoverY: 0,
  };
}

function buildDuneSkitterer(G, mats) {
  // Desert / Dune Passive: 6-legged sand-chitin alien crab-strider with dual articulated
  // eyestalks and quick alternating tripod scuttle.
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Wide faceted desert-crab sand-chitin carapace
  addPart(torso, G.hexDome, mats.bodyMat, 0.54, 0.24, 0.48, 0, 0.27, 0.0);
  addPart(torso, G.plate, mats.trimMat, 0.44, 0.12, 0.36, 0, 0.38, -0.02);
  addPart(torso, G.crystalSpire, mats.crystalMat, 0.09, 0.16, 0.09, 0, 0.41, -0.06, -0.35, 0, 0);
  addPart(torso, G.slab, mats.jointMat, 0.42, 0.1, 0.4, 0, 0.19, 0.0);

  // 6 nimble articulated desert crab-strider legs (alternating tripod)
  const hexLegs = [];
  const zSpecs = [
    { z: 0.15, yaw: 0.42 },
    { z: 0.0, yaw: 0.0 },
    { z: -0.15, yaw: -0.42 },
  ];
  for (let i = 0; i < 3; i += 1) {
    hexLegs.push(
      buildHexLeg(bodyGroup, G, mats, {
        x: -0.22,
        y: 0.22,
        z: zSpecs[i].z,
        side: -1,
        legIdx: i,
        femurLen: 0.2,
        tibiaLen: 0.28,
        thick: 0.048,
        baseYaw: -zSpecs[i].yaw,
      })
    );
    hexLegs.push(
      buildHexLeg(bodyGroup, G, mats, {
        x: 0.22,
        y: 0.22,
        z: zSpecs[i].z,
        side: 1,
        legIdx: i,
        femurLen: 0.2,
        tibiaLen: 0.28,
        thick: 0.048,
        baseYaw: zSpecs[i].yaw,
      })
    );
  }

  // Dual articulated eyestalks rising cleanly above the front carapace
  const eyeStalks = [];
  for (const side of [-1, 1]) {
    const stalk = makePivot(bodyGroup, side * 0.11, 0.36, 0.18, `eyeStalk_${side > 0 ? 'r' : 'l'}`);
    addPart(stalk, G.tube, mats.trimMat, 0.028, 0.17, 0.028, side * 0.015, 0.08, 0.02, 0.18, 0, -side * 0.16);
    addPart(stalk, G.orb, mats.bodyMat, 0.068, 0.062, 0.068, side * 0.03, 0.17, 0.04);
    addPart(stalk, G.orb, mats.eyeMat, 0.05, 0.048, 0.042, side * 0.03, 0.17, 0.075);
    eyeStalks.push({ pivot: stalk, side });
  }

  // Twin quick sand-feeding pincers/feelers in front
  const mandibles = [];
  for (const side of [-1, 1]) {
    const f = makePivot(bodyGroup, side * 0.11, 0.22, 0.24, `feeler_${side > 0 ? 'r' : 'l'}`);
    addPart(f, G.slab, mats.trimMat, 0.045, 0.04, 0.15, side * 0.02, 0, 0.06, 0, -side * 0.22, 0);
    addPart(f, G.claw, mats.glowMat, 0.045, 0.045, 0.055, side * 0.03, 0, 0.14);
    mandibles.push({ pivot: f, side });
  }

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...hexLegs.map((l) => l.coxa), ...eyeStalks.map((e) => e.pivot), ...mandibles.map((m) => m.pivot)],
    rig: { kind: 'hexapod', hexLegs, eyeStalks, mandibles, scuttleRate: 1.55, bodyRock: 0.045 },
    hoverY: 0,
  };
}

function buildSandWyrm(G, mats) {
  // Desert / Dune Hostile: multi-segment undulating armored desert serpent/scorpion monster
  // with horned head crest, pincer mandibles, and arcing venomous tail stinger!
  const bodyGroup = new THREE.Group();
  const torso = new THREE.Group();
  bodyGroup.add(torso);

  // Lead armored thorax segment (seg0)
  addPart(torso, G.octCore, mats.bodyMat, 0.36, 0.24, 0.34, 0, 0.22, 0.12);
  addPart(torso, G.plate, mats.trimMat, 0.38, 0.12, 0.28, 0, 0.33, 0.12);
  addPart(torso, G.slab, mats.jointMat, 0.32, 0.1, 0.32, 0, 0.08, 0.12); // grounded ventral keel

  // Flanking front stabilizer claws resting on sand
  const hexLegs = [
    buildHexLeg(bodyGroup, G, mats, { x: -0.17, y: 0.16, z: 0.18, side: -1, legIdx: 0, femurLen: 0.14, tibiaLen: 0.19, thick: 0.046, baseYaw: -0.3 }),
    buildHexLeg(bodyGroup, G, mats, { x: 0.17, y: 0.16, z: 0.18, side: 1, legIdx: 0, femurLen: 0.14, tibiaLen: 0.19, thick: 0.046, baseYaw: 0.3 }),
    buildHexLeg(bodyGroup, G, mats, { x: -0.16, y: 0.16, z: 0.02, side: -1, legIdx: 1, femurLen: 0.14, tibiaLen: 0.19, thick: 0.046, baseYaw: 0 }),
    buildHexLeg(bodyGroup, G, mats, { x: 0.16, y: 0.16, z: 0.02, side: 1, legIdx: 1, femurLen: 0.14, tibiaLen: 0.19, thick: 0.046, baseYaw: 0 }),
  ];

  // Horned armored desert wyrm head + twin pincer mandibles
  const head = makePivot(bodyGroup, 0, 0.24, 0.28, 'head');
  addPart(head, G.slab, mats.bodyMat, 0.28, 0.17, 0.24, 0, 0.02, 0.08);
  addPart(head, G.plate, mats.trimMat, 0.3, 0.09, 0.2, 0, 0.1, 0.05, 0.2, 0, 0);
  // Swept horned desert crest
  addPart(head, G.spine, mats.trimMat, 0.07, 0.22, 0.07, -0.12, 0.14, -0.02, -0.52, 0, 0.42);
  addPart(head, G.spine, mats.trimMat, 0.07, 0.22, 0.07, 0.12, 0.14, -0.02, -0.52, 0, -0.42);
  addPart(head, G.orb, mats.eyeMat, 0.046, 0.038, 0.046, -0.085, 0.045, 0.19);
  addPart(head, G.orb, mats.eyeMat, 0.046, 0.038, 0.046, 0.085, 0.045, 0.19);

  // Twin articulated pincer mandibles
  const mandibles = [];
  for (const side of [-1, 1]) {
    const m = makePivot(head, side * 0.14, -0.01, 0.15, `wyrmPincer_${side > 0 ? 'r' : 'l'}`);
    addPart(m, G.slab, mats.trimMat, 0.075, 0.065, 0.2, side * 0.04, 0, 0.09, 0, -side * 0.28, 0);
    addPart(m, G.scytheBlade, mats.crystalMat, 0.38, 0.18, 0.22, side * 0.06, 0.01, 0.18, 0, -side * 0.55, 0);
    mandibles.push({ pivot: m, side });
  }

  // Multi-segment undulating armored serpent body chain (3 trailing body segments)
  const bodySegs = [];
  let curParent = bodyGroup;
  let curZ = -0.05;
  for (let i = 0; i < 3; i += 1) {
    const scale = 1 - i * 0.14;
    const seg = makePivot(curParent, 0, i === 0 ? 0.18 : 0, curZ, `wyrmSeg_${i}`);
    addPart(seg, G.octCore, i % 2 === 0 ? mats.bodyMat : mats.trimMat, 0.32 * scale, 0.22 * scale, 0.24, 0, 0.02, -0.1);
    addPart(seg, G.plate, mats.trimMat, 0.34 * scale, 0.09 * scale, 0.18, 0, 0.12 * scale, -0.1);
    addPart(seg, G.slab, mats.glowMat, 0.045, 0.04, 0.12, -0.15 * scale, 0.03, -0.1);
    addPart(seg, G.slab, mats.glowMat, 0.045, 0.04, 0.12, 0.15 * scale, 0.03, -0.1);
    bodySegs.push(seg);
    curParent = seg;
    curZ = -0.21;
  }

  // Arcing multi-segment venomous tail stinger curling high over the back!
  const stinger0 = makePivot(bodySegs[2], 0, 0.08, -0.18, 'stinger0');
  addPart(stinger0, G.slab, mats.bodyMat, 0.14, 0.12, 0.22, 0, 0.09, -0.06, 0.92, 0, 0);

  const stinger1 = makePivot(stinger0, 0, 0.19, -0.12, 'stinger1');
  addPart(stinger1, G.slab, mats.trimMat, 0.12, 0.11, 0.24, 0, 0.1, 0.03, 1.35, 0, 0);

  const stinger2 = makePivot(stinger1, 0, 0.21, 0.06, 'stinger2');
  addPart(stinger2, G.hullPod, mats.bodyMat, 0.14, 0.13, 0.18, 0, 0.02, 0.08);
  addPart(stinger2, G.orb, mats.glowMat, 0.11, 0.1, 0.12, 0, 0.02, 0.13);
  addPart(stinger2, G.spine, mats.crystalMat, 0.08, 0.24, 0.08, 0, -0.02, 0.24, Math.PI * 0.56, 0, 0);

  return {
    bodyGroup,
    torsoGroup: torso,
    animatedRoots: [...hexLegs.map((l) => l.coxa), head, bodySegs[0]],
    rig: { kind: 'wyrm', hexLegs, head, mandibles, bodySegs, stingers: [stinger0, stinger1, stinger2] },
    hoverY: 0,
  };
}

const SPECIES_BUILDERS = Object.freeze({
  'lumen-strider': buildLumenStrider,
  'thorn-stalker': buildThornStalker,
  'carapace-drifter': buildCarapaceDrifter,
  'slag-ravager': buildSlagRavager,
  'cryo-stag': buildCryoStag,
  'rime-wraith': buildRimeWraith,
  'magma-shellback': buildMagmaShellback,
  'pyro-hound': buildPyroHound,
  'prism-hopper': buildPrismHopper,
  'void-mantis': buildVoidMantis,
  'tide-manta': buildTideManta,
  'abyssal-lurker': buildAbyssalLurker,
  'dune-skitterer': buildDuneSkitterer,
  'sand-wyrm': buildSandWyrm,
});

// ---------------------------------------------------------------------------
// Procedural Skeletal Animation Controller
// ---------------------------------------------------------------------------

function animateRig(rig, bodyGroup, groundY, phase, { gaitScale, chasing, isHostile }) {
  const chaseBoost = chasing ? 1.38 : 1.0;

  switch (rig.kind) {
    case 'quadruped': {
      const strideAmp = (rig.strideAmp || 0.5) * gaitScale * (chasing ? 1.2 : 1.0);
      const kneeLift = (rig.kneeLift || 0.6) * gaitScale;
      const gallop = Boolean(rig.chargeGallop && chasing);

      // Body bounce (clamped >= -0.008 so grounded feet never sink into terrain)
      const bounce = Math.abs(Math.sin(phase)) * (rig.bobAmp || 0.03) * gaitScale * chaseBoost;
      bodyGroup.position.y = groundY + bounce;

      if (gallop) {
        bodyGroup.rotation.x = Math.cos(phase) * 0.14;
        bodyGroup.rotation.z = Math.sin(phase * 0.5) * 0.04;
      } else if (rig.sprawling) {
        bodyGroup.rotation.y = Math.sin(phase) * 0.11 * gaitScale;
        bodyGroup.rotation.z = Math.sin(phase) * 0.06 * gaitScale;
      } else {
        bodyGroup.rotation.x = Math.sin(phase * 2) * 0.025;
        bodyGroup.rotation.z = Math.sin(phase) * (rig.rollAmp || 0.04) * gaitScale;
      }

      for (let i = 0; i < rig.legs.length; i += 1) {
        const leg = rig.legs[i];
        let legPhase;
        if (gallop) {
          // Rotary bounding sprint: front pair synced, rear pair offset
          legPhase = phase + (leg.pairIdx === 0 ? 0 : Math.PI * 0.88) + (leg.side > 0 ? 0.22 : 0);
        } else {
          // Natural diagonal quadruped trot/walk (FL+RR vs FR+RL)
          const diag = (leg.pairIdx + (leg.side > 0 ? 1 : 0)) % 2;
          legPhase = phase + diag * Math.PI;
        }
        const swing = Math.sin(legPhase);
        const lift = Math.max(0, -Math.cos(legPhase));
        leg.hip.rotation.x = leg.hipRestX + swing * strideAmp;
        leg.knee.rotation.x = leg.kneeRestX + lift * kneeLift;
        if (rig.sprawling) {
          leg.hip.rotation.y = swing * 0.26 * gaitScale;
        }
      }

      if (rig.shoulders) {
        for (let i = 0; i < rig.shoulders.length; i += 1) {
          const s = rig.shoulders[i];
          s.pivot.rotation.z = s.side * Math.sin(phase + (s.side > 0 ? 0 : Math.PI)) * 0.12 * chaseBoost;
          s.pivot.rotation.x = chasing ? 0.16 + Math.sin(phase) * 0.12 : Math.sin(phase) * 0.06;
        }
      }
      if (rig.neck0) {
        rig.neck0.rotation.x = Math.sin(phase * 0.5) * 0.14 + (chasing ? 0.14 : 0);
        if (rig.neck1) {
          rig.neck1.rotation.x = -Math.sin(phase * 0.5 - 0.6) * 0.16;
        }
      }
      if (rig.head) {
        rig.head.rotation.x = (chasing && isHostile ? 0.18 : 0) + Math.sin(phase * 0.5 + 0.4) * 0.1;
        rig.head.rotation.y = Math.sin(phase * 0.35) * 0.09;
      }
      if (rig.antennae) {
        for (let i = 0; i < rig.antennae.length; i += 1) {
          const s = i === 0 ? -1 : 1;
          rig.antennae[i].rotation.z = s * Math.sin(phase * 0.9 + i * 0.7) * 0.14;
          rig.antennae[i].rotation.x = Math.cos(phase * 0.7) * 0.12;
        }
      }
      if (rig.jaw) {
        const snap = chasing ? 0.32 + Math.abs(Math.sin(phase * 1.8)) * 0.42 : 0.06 + Math.abs(Math.sin(phase * 0.5)) * 0.1;
        rig.jaw.rotation.x = snap;
      }
      if (rig.lure) {
        rig.lure.rotation.x = Math.sin(phase * 1.2) * 0.18;
        rig.lure.rotation.z = Math.cos(phase * 0.85) * 0.22;
      }
      if (rig.tailSegs) {
        for (let i = 0; i < rig.tailSegs.length; i += 1) {
          rig.tailSegs[i].rotation.y = Math.sin(phase * 1.15 - i * 0.75) * (0.24 + i * 0.12) * chaseBoost;
          rig.tailSegs[i].rotation.x = Math.cos(phase * 0.8 - i * 0.6) * 0.12;
        }
      }
      break;
    }

    case 'hexapod': {
      const p = phase * (rig.scuttleRate || 1.25);
      bodyGroup.position.y = groundY + Math.abs(Math.sin(p)) * 0.018 * gaitScale;
      bodyGroup.rotation.z = Math.sin(p) * (rig.bodyRock || 0.05) * gaitScale;
      bodyGroup.rotation.x = chasing ? 0.1 + Math.sin(p * 1.5) * 0.06 : Math.sin(p * 0.5) * 0.03;

      // Authentic alternating-tripod 6-leg scuttle
      for (let i = 0; i < rig.hexLegs.length; i += 1) {
        const leg = rig.hexLegs[i];
        const lp = p + leg.tripod * Math.PI;
        const sweep = Math.sin(lp) * 0.36 * gaitScale;
        const lift = Math.max(0, Math.cos(lp)) * 0.32 * gaitScale;
        leg.coxa.rotation.y = leg.baseYaw + sweep * leg.side;
        leg.coxa.rotation.z = leg.side * lift;
        leg.knee.rotation.z = -leg.side * lift * 0.85;
      }

      // Twin scythe forelimbs slash menacingly while chasing
      if (rig.scythes) {
        for (let i = 0; i < rig.scythes.length; i += 1) {
          const sc = rig.scythes[i];
          const sp = phase * (chasing ? 2.2 : 0.9) + i * Math.PI;
          const slashAmp = chasing ? rig.slashAmp || 0.78 : 0.2;
          sc.shoulder.rotation.x = (chasing ? -0.35 : -0.1) + Math.sin(sp) * slashAmp;
          sc.shoulder.rotation.y = sc.side * (0.12 + Math.cos(sp) * (chasing ? 0.3 : 0.08));
          sc.elbow.rotation.x = (chasing ? 0.28 : 0.12) + Math.cos(sp) * (chasing ? 0.52 : 0.15);
        }
      }

      if (rig.head) {
        rig.head.rotation.x = Math.sin(p * 0.5) * 0.09 + (chasing ? 0.12 : 0);
        rig.head.rotation.y = Math.sin(p * 0.35) * 0.12;
      }
      if (rig.antennae) {
        for (let i = 0; i < rig.antennae.length; i += 1) {
          rig.antennae[i].rotation.x = Math.sin(p * 0.9 + i * 1.4) * 0.24;
          rig.antennae[i].rotation.y = Math.cos(p * 0.7 + i * 1.1) * 0.22;
        }
      }
      if (rig.eyeStalks) {
        for (let i = 0; i < rig.eyeStalks.length; i += 1) {
          const es = rig.eyeStalks[i];
          es.pivot.rotation.x = Math.sin(p * 0.75 + i * 1.6) * 0.22;
          es.pivot.rotation.z = es.side * (0.12 + Math.cos(p * 0.65 + i * 1.1) * 0.2);
        }
      }
      if (rig.mandibles) {
        const snapRate = chasing ? 2.4 : 1.1;
        const snapAmp = chasing ? 0.38 : 0.16;
        for (let i = 0; i < rig.mandibles.length; i += 1) {
          const m = rig.mandibles[i];
          m.pivot.rotation.y = m.side * (0.15 + Math.abs(Math.sin(phase * snapRate)) * snapAmp);
        }
      }
      if (rig.tailSegs) {
        for (let i = 0; i < rig.tailSegs.length; i += 1) {
          rig.tailSegs[i].rotation.y = Math.sin(p * 0.85 - i * 0.7) * (0.22 + i * 0.1);
        }
      }
      break;
    }

    case 'hopper': {
      // Joyful elastic hop cycle: brief coil -> buoyant airborne jump arc -> cushioned landing
      const cycle = ((phase * 0.85) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const airSplit = Math.PI * 0.65;
      let jumpY = 0;
      let hipRot = 0;
      let kneeRot = 0;
      let bodyPitch = 0;

      if (cycle < airSplit) {
        // Grounded elastic crouch/coil phase (feet remain cleanly at y >= 0)
        const u = Math.sin((cycle / airSplit) * Math.PI);
        jumpY = 0;
        hipRot = -0.34 * u;
        kneeRot = 0.56 * u;
        bodyPitch = 0.2 * u;
      } else {
        // Airborne joyful leap arc
        const tAir = (cycle - airSplit) / (Math.PI * 2 - airSplit);
        const arc = Math.sin(tAir * Math.PI);
        jumpY = arc * (rig.hopHeight || 0.25) * gaitScale * (chasing ? 1.25 : 1.0);
        hipRot = 0.44 * arc;
        kneeRot = -0.25 * arc;
        bodyPitch = Math.cos(tAir * Math.PI) * 0.22;
      }

      bodyGroup.position.y = groundY + jumpY;
      bodyGroup.rotation.x = bodyPitch;

      for (let i = 0; i < rig.legs.length; i += 1) {
        rig.legs[i].hip.rotation.x = hipRot;
        rig.legs[i].knee.rotation.x = kneeRot;
      }
      for (let i = 0; i < rig.arms.length; i += 1) {
        const a = rig.arms[i];
        a.pivot.rotation.x = -0.25 - jumpY * 2.2 + Math.sin(phase * 1.4 + i) * 0.18;
      }
      if (rig.head) {
        rig.head.rotation.x = -bodyPitch * 0.5 + Math.sin(phase) * 0.08;
      }
      if (rig.antennae) {
        for (let i = 0; i < rig.antennae.length; i += 1) {
          const s = i === 0 ? -1 : 1;
          rig.antennae[i].rotation.z = s * (0.1 + Math.sin(phase * 2.2 + i) * 0.16);
        }
      }
      if (rig.tailSegs) {
        for (let i = 0; i < rig.tailSegs.length; i += 1) {
          rig.tailSegs[i].rotation.x = -0.2 + jumpY * 1.4 - i * 0.1;
          rig.tailSegs[i].rotation.y = Math.sin(phase * 1.1 - i * 0.6) * 0.2;
        }
      }
      break;
    }

    case 'hoverMantis': {
      // Hovering winged shadow-predator: rapid 4-wing iridescent flutter + plasma scythe slashes
      const wingFreq = chasing ? 3.8 : 2.6;
      const hoverBob = Math.sin(phase * 1.1) * 0.075;
      bodyGroup.position.y = (rig.hoverY || 0.48) + hoverBob;
      bodyGroup.rotation.x = (chasing ? 0.28 : 0.06) + Math.sin(phase * 0.9) * 0.06;
      bodyGroup.rotation.z = Math.sin(phase * 0.65) * 0.09;

      for (let i = 0; i < rig.wings.length; i += 1) {
        const w = rig.wings[i];
        const wp = phase * wingFreq + w.pair * 0.85;
        w.pivot.rotation.z = w.baseZ + w.side * Math.sin(wp) * (chasing ? 0.66 : 0.48);
        w.pivot.rotation.y = -w.side * Math.cos(wp) * 0.18;
      }

      for (let i = 0; i < rig.scythes.length; i += 1) {
        const sc = rig.scythes[i];
        const sp = phase * (chasing ? 2.4 : 0.95) + i * Math.PI;
        sc.shoulder.rotation.x = (chasing ? -0.42 : -0.14) + Math.sin(sp) * (chasing ? 0.85 : 0.22);
        sc.shoulder.rotation.y = sc.side * (0.14 + Math.cos(sp) * (chasing ? 0.34 : 0.1));
        sc.elbow.rotation.x = (chasing ? 0.32 : 0.14) + Math.cos(sp) * (chasing ? 0.56 : 0.16);
      }

      if (rig.abdomen) {
        rig.abdomen.rotation.x = -0.12 - hoverBob * 2.2 + Math.sin(phase * 1.3) * 0.14;
      }
      if (rig.head) {
        rig.head.rotation.y = Math.sin(phase * 0.7) * 0.16;
        rig.head.rotation.x = chasing ? -0.18 : 0.04;
      }
      if (rig.antennae) {
        for (let i = 0; i < rig.antennae.length; i += 1) {
          rig.antennae[i].rotation.x = Math.sin(phase * 1.8 + i) * 0.18;
        }
      }
      break;
    }

    case 'manta': {
      // Silky multi-segment undulating pectoral wings + flowing 3-segment filament tail
      const wavePhase = phase * (chasing ? 1.55 : 1.0);
      bodyGroup.position.y = (rig.hoverY || 0.48) + Math.sin(wavePhase) * 0.085;
      bodyGroup.rotation.z = Math.sin(wavePhase * 0.5) * 0.13;
      bodyGroup.rotation.x = Math.cos(wavePhase) * 0.075;

      for (let i = 0; i < rig.mantaWings.length; i += 1) {
        const w = rig.mantaWings[i];
        w.inner.rotation.z = w.side * Math.sin(wavePhase) * 0.38;
        w.outer.rotation.z = w.side * Math.sin(wavePhase - 0.95) * 0.48;
      }
      for (let i = 0; i < rig.tailSegs.length; i += 1) {
        rig.tailSegs[i].rotation.y = Math.sin(wavePhase * 1.15 - i * 0.75) * (0.24 + i * 0.1);
        rig.tailSegs[i].rotation.x = Math.cos(wavePhase - i * 0.6) * (0.1 + i * 0.05);
      }
      break;
    }

    case 'wyrm': {
      // Multi-segment undulating desert serpent/scorpion monster with arcing venomous stinger strike
      const wp = phase * (chasing ? 1.45 : 1.05);
      bodyGroup.position.y = groundY + Math.abs(Math.sin(wp)) * 0.014;
      bodyGroup.rotation.y = Math.sin(wp) * 0.14;

      for (let i = 0; i < rig.bodySegs.length; i += 1) {
        rig.bodySegs[i].rotation.y = Math.sin(wp - (i + 1) * 0.85) * (0.26 + i * 0.08);
      }
      for (let i = 0; i < rig.hexLegs.length; i += 1) {
        const leg = rig.hexLegs[i];
        const lp = wp * 1.4 + leg.tripod * Math.PI;
        leg.coxa.rotation.y = leg.baseYaw + Math.sin(lp) * 0.32 * leg.side;
        leg.coxa.rotation.z = leg.side * Math.max(0, Math.cos(lp)) * 0.25;
      }
      if (rig.head) {
        rig.head.rotation.y = -Math.sin(wp) * 0.16;
        rig.head.rotation.x = chasing ? 0.14 : Math.sin(wp * 0.6) * 0.07;
      }
      for (let i = 0; i < rig.mandibles.length; i += 1) {
        const m = rig.mandibles[i];
        m.pivot.rotation.y = m.side * (0.16 + Math.abs(Math.sin(wp * (chasing ? 1.9 : 0.9))) * (chasing ? 0.42 : 0.18));
      }
      // Arcing venomous tail stinger coils back and strikes forward when chasing!
      const strike = chasing ? 0.38 + Math.sin(wp * 1.8) * 0.34 : Math.sin(wp * 0.75) * 0.14;
      rig.stingers[0].rotation.x = strike * 0.55;
      rig.stingers[1].rotation.x = strike * 0.65;
      rig.stingers[2].rotation.x = strike * 0.75;
      rig.stingers[0].rotation.y = Math.sin(wp - 2.4) * 0.18;
      break;
    }

    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Public Creature Visual Factory
// ---------------------------------------------------------------------------

/**
 * Creates a complete, articulated, animated sci-fi alien creature visual for `(biomeName, role)`.
 * Instantaneous & synchronous (zero network delay, safe in headless/DOM-free Node tests).
 */
export function createAlienCreatureVisual(
  biomeName,
  role = 'passive',
  { rare = false, scale = 1, phase = 0 } = {}
) {
  const isHostile = role === 'hostile';
  const spec = getBiomeAlienSpec(biomeName, isHostile ? 'hostile' : 'passive');
  const G = getSharedGeos();
  const mats = buildCreatureMaterials(spec, isHostile, Boolean(rare));

  const root = new THREE.Group();
  root.name = `alien-${spec.species}`;
  const finalScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  if (finalScale !== 1) {
    root.scale.setScalar(finalScale);
  }

  const builder = SPECIES_BUILDERS[spec.species] || buildLumenStrider;
  const built = builder(G, mats);
  const { bodyGroup, torsoGroup, animatedRoots, rig, hoverY } = built;

  // Batch static torso meshes per material + bake unified grounded vertex AO,
  // and batch static sibling meshes within each articulated bone pivot to cut draw calls ~45%.
  const ownedGeometries = [];
  if (torsoGroup) {
    mergeStaticBoneGroup(torsoGroup, animatedRoots || [], ownedGeometries, { reBakeTorsoAO: true });
  }
  batchArticulatedBones(bodyGroup, torsoGroup, ownedGeometries);
  root.add(bodyGroup);

  // Calibrate exact ground offset for grounded species so feet rest cleanly at y = 0
  const groundY = spec.isFlying ? hoverY || 0.46 : computeGroundOffset(bodyGroup);
  bodyGroup.position.y = groundY;

  // Rare Zap (kind 9735) creatures receive a radiant orbiting golden crystal aura
  const goldenAura = rare ? buildGoldenAura(bodyGroup, G, mats, spec.isFlying ? 0.18 : 0.62, 0.34) : null;

  // Collect non-cloned meshes once so hit-flash swaps them cleanly with zero allocation
  const swapMeshes = [];
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (obj.material === mats.bodyMat || obj.material === mats.glowMat) return;
    swapMeshes.push({ mesh: obj, originalMat: obj.material });
  });

  let animPhase = Number.isFinite(phase) ? phase : 0;
  let glowTime = animPhase;
  let flashing = false;
  let disposed = false;

  function applyHitFlash(active) {
    if (flashing === active) return;
    flashing = active;
    if (active) {
      const flashCol = isHostile ? FLASH_CRIMSON : FLASH_WHITE;
      if (mats.bodyMat.emissive) {
        mats.bodyMat.emissive.copy(flashCol);
        mats.bodyMat.emissiveIntensity = 1.45;
      }
      if (mats.glowMat.emissive) {
        mats.glowMat.emissive.copy(flashCol);
        mats.glowMat.emissiveIntensity = 2.2;
      }
      for (let i = 0; i < swapMeshes.length; i += 1) {
        swapMeshes[i].mesh.material = mats.flashSwapMat;
      }
    } else {
      if (mats.bodyMat.emissive) {
        mats.bodyMat.emissive.copy(mats.baseBodyEmissive);
        mats.bodyMat.emissiveIntensity = mats.baseBodyEmissiveIntensity;
      }
      if (mats.glowMat.emissive) {
        mats.glowMat.emissive.copy(mats.baseGlowColor);
        mats.glowMat.emissiveIntensity = mats.baseGlowIntensity;
      }
      for (let i = 0; i < swapMeshes.length; i += 1) {
        swapMeshes[i].mesh.material = swapMeshes[i].originalMat;
      }
    }
  }

  function update(dt, { speed = 1.4, chasing = false, hitFlash = false } = {}) {
    if (disposed) return;
    const stepDt = Math.min(Math.max(dt || 0, 0), 0.1);
    const clampedSpeed = Math.max(0.2, Number.isFinite(speed) ? speed : 1.4);
    const rate = chasing ? 5.6 + clampedSpeed * 1.15 : 2.6 + clampedSpeed * 1.25;
    animPhase += stepDt * rate;
    glowTime += stepDt * (chasing ? 5.4 : 2.8);

    const gaitScale = Math.max(0.45, Math.min(1.35, clampedSpeed * 0.42 + (chasing ? 0.35 : 0.2)));
    animateRig(rig, bodyGroup, groundY, animPhase, { gaitScale, chasing: Boolean(chasing), isHostile });

    // Orbit radiant golden aura for rare Zap creatures
    if (goldenAura) {
      goldenAura.rotation.y += stepDt * 1.8;
      goldenAura.rotation.z = Math.sin(glowTime * 0.7) * 0.18;
    }

    // Hit flash takes priority over normal bioluminescent breathing pulse
    const wantFlash = Boolean(hitFlash);
    applyHitFlash(wantFlash);
    if (!wantFlash && mats.glowMat.emissive) {
      const pulse = 0.78 + 0.38 * (0.5 + 0.5 * Math.sin(glowTime));
      mats.glowMat.emissiveIntensity = mats.baseGlowIntensity * pulse * (chasing ? 1.28 : 1.0);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    applyHitFlash(false);

    for (let i = 0; i < ownedGeometries.length; i += 1) {
      ownedGeometries[i].dispose();
    }
    ownedGeometries.length = 0;

    for (let i = 0; i < mats.ownedMaterials.length; i += 1) {
      mats.ownedMaterials[i].dispose();
    }
    mats.ownedMaterials.length = 0;
    swapMeshes.length = 0;

    root.removeFromParent();
    root.clear();
  }

  // Prime initial pose on frame 0
  update(0, { speed: 1.0, chasing: false, hitFlash: false });

  return {
    mesh: root,
    materials: mats.ownedMaterials,
    species: spec.species,
    name: spec.name,
    pack: 'alien',
    isFlying: Boolean(spec.isFlying),
    joints: rig,
    update,
    dispose,
  };
}
