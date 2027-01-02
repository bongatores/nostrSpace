import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createPlantGeometry, plantCatalog } from 'weedsjs/geometry';
import { piece as geoloPiece, finish as geoloFinish } from 'geolojs';
import {
  makePiece,
  mergeNormalizedGeometries,
  bakeGroundedVertexAO,
} from './gfx/geometryKit.js';

const MAX_FLORA_VERTS = 2400;

const _floraCache = new Map();
const _weedCache = new Map();
let _rockCache = null;

function normalizeBiomeKey(biomeName) {
  return String(biomeName || 'meadow')
    .trim()
    .toLowerCase();
}

/**
 * Climate-accurate flora profiles per planet biome.
 * Controls silhouette archetype, density, allowable elevation band, maximum
 * terrain slope (so plants never sprout sideways out of steep cliffs), scale
 * range, and bioluminescent/molten emissive traits.
 */
export const BIOME_FLORA_PROFILES = Object.freeze({
  meadow: Object.freeze({
    archetype: 'meadow',
    label: 'Canopy Grove Tree',
    count: 48,
    minAltOffset: 0.3,
    maxAlt: 2.35,
    maxSlope: 0.34,
    scaleMin: 0.78,
    scaleMax: 1.32,
    targetHeight: 2.8,
    tintCanopyWithPalette: true,
    useSubsurface: true,
    flatShading: false,
    emissiveHex: 0x000000,
    emissiveIntensity: 0,
    nightFloor: 0.08,
    canopyRoughness: 0.82,
    trunkRoughness: 0.92,
    collisionRadius: 0.52,
    collisionHeight: 2.4,
  }),
  oceanic: Object.freeze({
    archetype: 'oceanic',
    label: 'Coastal Frond Palm',
    count: 34,
    minAltOffset: 0.12,
    maxAlt: 1.55,
    maxSlope: 0.32,
    scaleMin: 0.8,
    scaleMax: 1.3,
    targetHeight: 2.9,
    tintCanopyWithPalette: true,
    useSubsurface: true,
    flatShading: false,
    emissiveHex: 0x000000,
    emissiveIntensity: 0,
    nightFloor: 0.08,
    canopyRoughness: 0.74,
    trunkRoughness: 0.88,
    collisionRadius: 0.42,
    collisionHeight: 2.5,
  }),
  glacier: Object.freeze({
    archetype: 'glacier',
    label: 'Alpine Frost-Pine',
    count: 24,
    minAltOffset: 0.2,
    maxAlt: 2.05,
    maxSlope: 0.28,
    scaleMin: 0.72,
    scaleMax: 1.22,
    targetHeight: 2.75,
    tintCanopyWithPalette: false,
    useSubsurface: true,
    flatShading: false,
    emissiveHex: 0x000000,
    emissiveIntensity: 0,
    nightFloor: 0.1,
    canopyRoughness: 0.68,
    trunkRoughness: 0.92,
    collisionRadius: 0.5,
    collisionHeight: 2.4,
  }),
  desert: Object.freeze({
    archetype: 'desert',
    label: 'Ribbed Saguaro Cactus',
    count: 20,
    minAltOffset: 0.18,
    maxAlt: 1.9,
    maxSlope: 0.25,
    scaleMin: 0.72,
    scaleMax: 1.2,
    targetHeight: 2.35,
    tintCanopyWithPalette: false,
    useSubsurface: false,
    flatShading: false,
    emissiveHex: 0x000000,
    emissiveIntensity: 0,
    nightFloor: 0.08,
    canopyRoughness: 0.78,
    trunkRoughness: 0.84,
    collisionRadius: 0.42,
    collisionHeight: 2.1,
  }),
  rust: Object.freeze({
    archetype: 'rust',
    label: 'Canyon Agave & Arid Ironwood',
    count: 20,
    minAltOffset: 0.18,
    maxAlt: 1.95,
    maxSlope: 0.24,
    scaleMin: 0.76,
    scaleMax: 1.28,
    targetHeight: 2.15,
    tintCanopyWithPalette: false,
    useSubsurface: false,
    flatShading: true,
    emissiveHex: 0x000000,
    emissiveIntensity: 0,
    nightFloor: 0.08,
    canopyRoughness: 0.82,
    trunkRoughness: 0.94,
    collisionRadius: 0.54,
    collisionHeight: 1.95,
  }),
  volcanic: Object.freeze({
    archetype: 'volcanic',
    label: 'Basalt Magma Fumarole',
    count: 20,
    minAltOffset: 0.12,
    maxAlt: 2.4,
    maxSlope: 0.34,
    scaleMin: 0.78,
    scaleMax: 1.35,
    targetHeight: 2.45,
    tintCanopyWithPalette: false,
    useSubsurface: false,
    flatShading: true,
    emissiveHex: 0xff5a1f,
    emissiveIntensity: 1.35,
    nightFloor: 0.82,
    canopyRoughness: 0.32,
    trunkRoughness: 0.94,
    collisionRadius: 0.62,
    collisionHeight: 2.2,
  }),
  amethyst: Object.freeze({
    archetype: 'amethyst',
    label: 'Bioluminescent Parasol Shroom',
    count: 34,
    minAltOffset: 0.22,
    maxAlt: 2.3,
    maxSlope: 0.32,
    scaleMin: 0.75,
    scaleMax: 1.3,
    targetHeight: 2.65,
    tintCanopyWithPalette: false,
    useSubsurface: true,
    flatShading: false,
    emissiveHex: 0xa855f7,
    emissiveIntensity: 0.48,
    nightFloor: 0.52,
    canopyRoughness: 0.48,
    trunkRoughness: 0.74,
    collisionRadius: 0.54,
    collisionHeight: 2.3,
  }),
});

export function classifyFloraArchetype(biomeName) {
  const key = normalizeBiomeKey(biomeName);
  if (key === 'glacier' || key === 'tundra' || key === 'boreal') return 'glacier';
  if (key === 'oceanic' || key === 'coral' || key === 'tropical') return 'oceanic';
  if (key === 'desert' || key === 'dune' || key === 'arid') return 'desert';
  if (key === 'rust' || key === 'martian' || key === 'canyon') return 'rust';
  if (key === 'volcanic' || key === 'magma' || key === 'lava') return 'volcanic';
  if (key === 'amethyst' || key === 'crystal' || key === 'void') return 'amethyst';
  return 'meadow';
}

export function getBiomeFloraProfile(biomeName) {
  const archetype = classifyFloraArchetype(biomeName);
  return BIOME_FLORA_PROFILES[archetype] || BIOME_FLORA_PROFILES.meadow;
}

function bakeVerticalVertexColors(geometry, bottomHex, topHex) {
  const pos = geometry.attributes.position;
  const count = pos ? pos.count : 0;
  const colors = new Float32Array(count * 3);
  geometry.computeBoundingBox();
  const minY = geometry.boundingBox ? geometry.boundingBox.min.y : 0;
  const maxY = geometry.boundingBox ? geometry.boundingBox.max.y : 1;
  const span = Math.max(1e-5, maxY - minY);
  const cBot = new THREE.Color(bottomHex);
  const cTop = new THREE.Color(topHex);
  const tmp = new THREE.Color();

  for (let i = 0; i < count; i += 1) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - minY) / span));
    tmp.copy(cBot).lerp(cTop, t);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function normalizeFloraPair(trunkGeo, leafGeo, targetHeight) {
  trunkGeo.computeBoundingBox();
  leafGeo.computeBoundingBox();

  const combined = new THREE.Box3();
  if (trunkGeo.boundingBox && !trunkGeo.boundingBox.isEmpty()) {
    combined.union(trunkGeo.boundingBox);
  }
  if (leafGeo.boundingBox && !leafGeo.boundingBox.isEmpty()) {
    combined.union(leafGeo.boundingBox);
  }

  const minY = Number.isFinite(combined.min.y) ? combined.min.y : 0;
  const maxY = Number.isFinite(combined.max.y) ? combined.max.y : targetHeight;
  const rawHeight = Math.max(1e-4, maxY - minY);
  const scale = targetHeight / rawHeight;

  const centerX = Number.isFinite(combined.min.x)
    ? (combined.min.x + combined.max.x) * 0.5
    : 0;
  const centerZ = Number.isFinite(combined.min.z)
    ? (combined.min.z + combined.max.z) * 0.5
    : 0;

  for (const geo of [trunkGeo, leafGeo]) {
    geo.translate(-centerX, -minY, -centerZ);
    geo.scale(scale, scale, scale);
    // Preserve smooth per-piece normals from indexed primitives; only compute if missing
    if (!geo.attributes.normal) {
      geo.computeVertexNormals();
    }
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }
}

function buildSculptedSphere(radius, detail = 1, jitter = 0.08, seed = 1) {
  const raw = new THREE.IcosahedronGeometry(radius, detail);
  const geo = mergeVertices(raw, 1e-4);
  raw.dispose();
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const n =
      Math.sin(v.x * 7.3 + v.y * 5.1 + seed) *
      Math.cos(v.z * 6.7 - v.x * 4.3 + seed * 1.7);
    const mult = 1 + n * jitter;
    pos.setXYZ(i, v.x * mult, v.y * mult, v.z * mult);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildFlutedCylinder(rTop, rBot, height, ribs = 8, ribDepth = 0.13) {
  const radialSegs = ribs * 2;
  const geo = new THREE.CylinderGeometry(rTop, rBot, height, radialSegs, 3);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 1e-4) {
      const ang = Math.atan2(z, x);
      const flute = 1 - ribDepth * 0.5 * (1 - Math.cos(ang * ribs));
      pos.setX(i, x * flute);
      pos.setZ(i, z * flute);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function buildMeadowCanopyTree() {
  const barkDark = 0x5c3e2b;
  const barkMid = 0x78523a;
  const barkLight = 0x916649;

  const trunkParts = [
    // Flared root buttresses
    makePiece(new THREE.CylinderGeometry(0.14, 0.28, 0.45, 7), {
      color: barkDark,
      pos: [0, 0.22, 0],
    }),
    // Lower trunk slightly curved
    makePiece(new THREE.CylinderGeometry(0.11, 0.16, 0.9, 7), {
      color: barkMid,
      pos: [0.03, 0.82, 0.02],
      rot: [0.06, 0, -0.07],
    }),
    // Upper stem
    makePiece(new THREE.CylinderGeometry(0.07, 0.115, 0.72, 6), {
      color: barkLight,
      pos: [0.05, 1.54, 0.01],
      rot: [-0.04, 0, 0.05],
    }),
    // Three structural boughs supporting distinct foliage lobes
    makePiece(new THREE.CylinderGeometry(0.045, 0.085, 0.78, 5), {
      color: barkMid,
      pos: [0.28, 1.58, 0.12],
      rot: [0.24, 0, -0.62],
    }),
    makePiece(new THREE.CylinderGeometry(0.042, 0.08, 0.74, 5), {
      color: barkMid,
      pos: [-0.26, 1.52, 0.14],
      rot: [0.26, 0, 0.6],
    }),
    makePiece(new THREE.CylinderGeometry(0.04, 0.075, 0.68, 5), {
      color: barkMid,
      pos: [-0.04, 1.62, -0.25],
      rot: [-0.58, 0, 0.12],
    }),
  ];

  // Layered volumetric crown lobes (neutral white-to-grey shading tinted by biome pal.leafA)
  const lobeSpecs = [
    { r: 0.78, pos: [0.04, 2.22, 0.02], scale: [1.15, 0.78, 1.12], color: 0xf4f7f2, seed: 3 },
    { r: 0.58, pos: [0.52, 1.94, 0.22], scale: [1.12, 0.72, 1.05], color: 0xe6eee4, seed: 7 },
    { r: 0.56, pos: [-0.48, 1.88, 0.24], scale: [1.08, 0.74, 1.04], color: 0xdce6da, seed: 11 },
    { r: 0.54, pos: [-0.08, 1.96, -0.46], scale: [1.08, 0.7, 1.1], color: 0xd6e1d5, seed: 17 },
    { r: 0.44, pos: [0.16, 2.58, -0.06], scale: [1.1, 0.72, 1.05], color: 0xffffff, seed: 23 },
  ];
  const leafParts = lobeSpecs.map((l) => {
    const raw = buildSculptedSphere(l.r, 1, 0.09, l.seed);
    const piece = makePiece(raw, {
      color: l.color,
      pos: l.pos,
      scale: l.scale,
      bakeVerticalAO: true,
    });
    raw.dispose();
    return piece;
  });

  const trunkGeo = mergeNormalizedGeometries(trunkParts);
  const leafGeo = mergeNormalizedGeometries(leafParts);
  trunkParts.forEach((g) => g.dispose());
  leafParts.forEach((g) => g.dispose());
  bakeGroundedVertexAO(trunkGeo, { minShade: 0.78, heightSpan: 1.5 });
  return { trunkGeo, leafGeo };
}

function buildOceanicPalmTree() {
  const trunkParts = [];
  const segs = 6;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < segs; i += 1) {
    const t = i / (segs - 1);
    const rBot = 0.16 - t * 0.08;
    const rTop = 0.14 - t * 0.075;
    const h = 0.42;
    const tiltZ = -0.22 + t * 0.34;
    const tiltX = 0.08 * Math.sin(t * Math.PI);
    const col = i % 2 === 0 ? 0x6f553c : 0x856649;
    trunkParts.push(
      makePiece(new THREE.CylinderGeometry(rTop, rBot, h + 0.04, 7), {
        color: col,
        pos: [cx, cy + h * 0.5, cz],
        rot: [tiltX, 0, tiltZ],
      })
    );
    cx -= Math.sin(tiltZ) * h * 0.85;
    cy += Math.cos(tiltZ) * h * 0.94;
    cz += Math.sin(tiltX) * h * 0.7;
  }

  // Sculpted arching coastal fronds radiating from the crown
  const leafParts = [];
  const frondCount = 7;
  for (let i = 0; i < frondCount; i += 1) {
    const yaw = (i / frondCount) * Math.PI * 2 + 0.25;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    // Inner ascending frond segment
    const inner = new THREE.BoxGeometry(0.24, 0.055, 0.78);
    leafParts.push(
      makePiece(inner, {
        color: 0xd8f0e2,
        pos: [cx + sinY * 0.36, cy + 0.12, cz + cosY * 0.36],
        rot: [-0.26, yaw, 0],
      })
    );
    inner.dispose();

    // Outer drooping tapered frond blade
    const outer = new THREE.ConeGeometry(0.16, 0.82, 4);
    outer.rotateX(Math.PI * 0.5);
    outer.scale(1.15, 0.3, 1.0);
    leafParts.push(
      makePiece(outer, {
        color: 0xf4fff8,
        pos: [cx + sinY * 0.96, cy - 0.02, cz + cosY * 0.96],
        rot: [0.42, yaw, 0],
      })
    );
    outer.dispose();
  }

  // Small crown cluster
  const crown = buildSculptedSphere(0.17, 1, 0.06, 9);
  leafParts.push(makePiece(crown, { color: 0xe9d8a6, pos: [cx, cy + 0.04, cz] }));
  crown.dispose();

  const trunkGeo = mergeNormalizedGeometries(trunkParts);
  const leafGeo = mergeNormalizedGeometries(leafParts);
  trunkParts.forEach((g) => g.dispose());
  leafParts.forEach((g) => g.dispose());
  bakeGroundedVertexAO(trunkGeo, { minShade: 0.66, heightSpan: 2.0 });
  return { trunkGeo, leafGeo };
}

function buildGlacierFrostPine() {
  const trunkParts = [
    makePiece(new THREE.CylinderGeometry(0.08, 0.18, 1.25, 7), {
      color: 0x3b4252,
      pos: [0, 0.62, 0],
    }),
    // Snow mound packed around base
    makePiece(new THREE.CylinderGeometry(0.28, 0.42, 0.2, 7), {
      color: 0xdbeafe,
      pos: [0, 0.1, 0],
    }),
  ];

  // 4 snow-laden frosted conifer tiers (deep glacial spruce-teal with frosty snow crests)
  const tiers = [
    { r: 0.92, h: 0.78, y: 1.06, color: 0x486e7d, snowR: 0.74, snowY: 1.22 },
    { r: 0.76, h: 0.74, y: 1.56, color: 0x5c8799, snowR: 0.62, snowY: 1.7 },
    { r: 0.58, h: 0.68, y: 2.04, color: 0x7aa4b8, snowR: 0.48, snowY: 2.18 },
    { r: 0.36, h: 0.62, y: 2.48, color: 0xcbe8f6, snowR: 0.28, snowY: 2.62 },
  ];

  const leafParts = [];
  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i];
    const bough = new THREE.ConeGeometry(t.r, t.h, 8);
    leafParts.push(
      makePiece(bough, {
        color: t.color,
        pos: [0, t.y, 0],
        rot: [0, i * 0.42, 0],
        bakeVerticalAO: true,
      })
    );
    bough.dispose();

    const snowCap = new THREE.ConeGeometry(t.snowR, t.h * 0.45, 8);
    leafParts.push(
      makePiece(snowCap, {
        color: 0xf0f8ff,
        pos: [0, t.snowY, 0],
        rot: [0, i * 0.42 + 0.2, 0],
      })
    );
    snowCap.dispose();
  }

  const trunkGeo = mergeNormalizedGeometries(trunkParts);
  const leafGeo = mergeNormalizedGeometries(leafParts);
  trunkParts.forEach((g) => g.dispose());
  leafParts.forEach((g) => g.dispose());
  return { trunkGeo, leafGeo };
}

function buildDesertSaguaroCactus() {
  const sageDark = 0x4d7d4f;
  const sageMid = 0x649a62;
  const sageTop = 0x7fb678;

  const mainCol = buildFlutedCylinder(0.19, 0.24, 2.05, 8, 0.15);
  const rightRise = buildFlutedCylinder(0.115, 0.13, 0.72, 6, 0.12);
  const leftRise = buildFlutedCylinder(0.1, 0.115, 0.56, 6, 0.12);

  // Main fluted alien cactus column + two asymmetrical upturned arms + basal pup
  const trunkParts = [
    makePiece(mainCol, {
      color: sageMid,
      pos: [0, 1.02, 0],
    }),
    makePiece(new THREE.SphereGeometry(0.18, 10, 6), {
      color: sageTop,
      pos: [0, 2.04, 0],
    }),
    // Right arm: horizontal elbow + vertical fluted rise
    makePiece(new THREE.CylinderGeometry(0.115, 0.13, 0.44, 7), {
      color: sageDark,
      pos: [0.27, 1.08, 0.04],
      rot: [0, 0, -Math.PI * 0.46],
    }),
    makePiece(rightRise, {
      color: sageMid,
      pos: [0.46, 1.44, 0.04],
    }),
    makePiece(new THREE.SphereGeometry(0.112, 8, 5), {
      color: sageTop,
      pos: [0.46, 1.8, 0.04],
    }),
    // Left arm: slightly lower
    makePiece(new THREE.CylinderGeometry(0.105, 0.12, 0.38, 7), {
      color: sageDark,
      pos: [-0.24, 0.84, -0.05],
      rot: [0, 0, Math.PI * 0.46],
    }),
    makePiece(leftRise, {
      color: sageMid,
      pos: [-0.41, 1.12, -0.05],
    }),
    makePiece(new THREE.SphereGeometry(0.098, 8, 5), {
      color: sageTop,
      pos: [-0.41, 1.4, -0.05],
    }),
    // Small agave rosette pup at base
    makePiece(new THREE.ConeGeometry(0.17, 0.44, 6), {
      color: sageDark,
      pos: [0.22, 0.21, -0.18],
      rot: [-0.25, 0.4, -0.25],
    }),
  ];
  mainCol.dispose();
  rightRise.dispose();
  leftRise.dispose();

  // Desert crown buds / waxy golden blooms on column & arm tips
  const leafParts = [
    makePiece(new THREE.DodecahedronGeometry(0.11, 0), {
      color: 0xf4d37e,
      pos: [0, 2.2, 0],
      scale: [1.1, 0.7, 1.1],
    }),
    makePiece(new THREE.DodecahedronGeometry(0.08, 0), {
      color: 0xf6df96,
      pos: [0.46, 1.9, 0.04],
      scale: [1.0, 0.72, 1.0],
    }),
    makePiece(new THREE.DodecahedronGeometry(0.075, 0), {
      color: 0xf2c96b,
      pos: [-0.41, 1.5, -0.05],
      scale: [1.0, 0.72, 1.0],
    }),
  ];

  const trunkGeo = mergeNormalizedGeometries(trunkParts);
  const leafGeo = mergeNormalizedGeometries(leafParts);
  trunkParts.forEach((g) => g.dispose());
  leafParts.forEach((g) => g.dispose());
  bakeGroundedVertexAO(trunkGeo, { minShade: 0.78, heightSpan: 1.6 });
  return { trunkGeo, leafGeo };
}

function buildRustHoodooAndScrub() {
  // Martian canyon arid flora: weathered red sandstone outcrop + connected gnarled dryland ironwood
  // paired with wide radiating spiky terracotta/ochre alien desert agave rosettes (ZERO Earth deciduous trees!)
  const strata = [
    { rTop: 0.42, rBot: 0.58, h: 0.34, y: 0.17, x: 0, z: 0, c: 0x6e3523 },
    { rTop: 0.31, rBot: 0.42, h: 0.32, y: 0.49, x: 0.02, z: -0.02, c: 0x8b442b },
    { rTop: 0.23, rBot: 0.32, h: 0.34, y: 0.81, x: 0.01, z: 0.02, c: 0xa65334 },
    { rTop: 0.4, rBot: 0.25, h: 0.26, y: 1.1, x: -0.02, z: 0.01, c: 0xc2673f },
    { rTop: 0.25, rBot: 0.4, h: 0.22, y: 1.34, x: -0.01, z: -0.01, c: 0xd9804e },
  ];
  const trunkParts = strata.map((s, idx) =>
    makePiece(new THREE.CylinderGeometry(s.rTop, s.rBot, s.h, 7), {
      color: s.c,
      pos: [s.x, s.y, s.z],
      rot: [0.03 * (idx % 2 ? 1 : -1), idx * 0.45, 0.03 * (idx % 3 === 0 ? 1 : -1)],
    })
  );

  // Connected sun-bleached gnarled desert ironwood bough arching seamlessly from the rock base
  trunkParts.push(
    makePiece(new THREE.CylinderGeometry(0.075, 0.135, 0.82, 6), {
      color: 0x724f40,
      pos: [0.34, 0.44, 0.12],
      rot: [0.1, 0, -0.52],
    }),
    makePiece(new THREE.CylinderGeometry(0.042, 0.076, 0.68, 5), {
      color: 0x8b6452,
      pos: [0.58, 1.04, 0.16],
      rot: [0.04, 0, -0.14],
    })
  );

  // Wide sculpted spiky Martian canyon agave / xerophyte rosettes (terracotta, burnt ochre & dusty desert-sage)
  const leafParts = [];
  const rosetteCenters = [
    { cx: -0.46, cy: 0.14, cz: 0.24, scale: 1.25, blades: 8, colA: 0xb56d3b, colB: 0xd8964e },
    { cx: 0.4, cy: 0.12, cz: -0.34, scale: 1.0, blades: 7, colA: 0x9c653f, colB: 0xc99252 },
    { cx: 0.0, cy: 1.44, cz: 0.0, scale: 0.78, blades: 6, colA: 0xc48246, colB: 0xeab062 },
  ];

  const rawBlade = new THREE.ConeGeometry(0.13, 0.78, 4);
  rawBlade.scale(1.3, 1.0, 0.4);
  for (const ros of rosetteCenters) {
    for (let i = 0; i < ros.blades; i += 1) {
      const yaw = (i / ros.blades) * Math.PI * 2 + ros.cx * 2.1;
      const tilt = 0.66 + (i % 2) * 0.22;
      const rad = 0.22 * ros.scale;
      leafParts.push(
        makePiece(rawBlade, {
          color: i % 2 === 0 ? ros.colA : ros.colB,
          pos: [
            ros.cx + Math.sin(yaw) * rad,
            ros.cy + 0.18 * ros.scale,
            ros.cz + Math.cos(yaw) * rad,
          ],
          rot: [tilt, yaw, 0],
          scale: ros.scale,
          bakeVerticalAO: true,
        })
      );
    }
  }
  rawBlade.dispose();

  // Tall desert agave flower stalk rising cleanly out of the main rosette
  const stalk = new THREE.CylinderGeometry(0.025, 0.048, 1.05, 5);
  leafParts.push(
    makePiece(stalk, {
      color: 0xdc9d54,
      pos: [-0.46, 0.64, 0.24],
      rot: [0.05, 0, 0.06],
    })
  );
  stalk.dispose();
  const pod = buildSculptedSphere(0.13, 1, 0.12, 11);
  leafParts.push(
    makePiece(pod, {
      color: 0xf0be6e,
      pos: [-0.49, 1.18, 0.26],
      scale: [1.0, 1.35, 1.0],
    })
  );
  pod.dispose();

  const trunkGeo = mergeNormalizedGeometries(trunkParts);
  const leafGeo = mergeNormalizedGeometries(leafParts);
  trunkParts.forEach((g) => g.dispose());
  leafParts.forEach((g) => g.dispose());
  bakeGroundedVertexAO(trunkGeo, { minShade: 0.72, heightSpan: 1.6 });
  return { trunkGeo, leafGeo };
}

function buildVolcanicBasaltFumarole() {
  // Clustered jagged hexagonal obsidian-basalt vent columns (ZERO foliage on lava worlds!)
  const cols = [
    { rTop: 0.24, rBot: 0.38, h: 2.15, x: 0.0, z: 0.0, rx: 0.03, rz: -0.03, c: 0x2d252a },
    { rTop: 0.17, rBot: 0.29, h: 1.58, x: 0.34, z: 0.14, rx: 0.09, rz: -0.12, c: 0x3a3036 },
    { rTop: 0.16, rBot: 0.27, h: 1.4, x: -0.32, z: 0.18, rx: 0.1, rz: 0.14, c: 0x342a30 },
    { rTop: 0.15, rBot: 0.26, h: 1.2, x: 0.08, z: -0.34, rx: -0.12, rz: 0.05, c: 0x43363c },
    { rTop: 0.13, rBot: 0.23, h: 0.88, x: -0.26, z: -0.26, rx: -0.1, rz: 0.15, c: 0x4a3b41 },
  ];
  const trunkParts = cols.map((c) =>
    makePiece(new THREE.CylinderGeometry(c.rTop, c.rBot, c.h, 6), {
      color: c.c,
      pos: [c.x, c.h * 0.5, c.z],
      rot: [c.rx, 0, c.rz],
    })
  );

  // Glowing incandescent magma throat core & 360-degree side fissures (lit via emissive canopy material)
  const leafParts = [
    makePiece(new THREE.CylinderGeometry(0.19, 0.22, 0.28, 6), {
      color: 0xffb84d,
      pos: [0, 2.1, 0],
    }),
    makePiece(new THREE.OctahedronGeometry(0.15, 0), {
      color: 0xffe066,
      pos: [0.33, 1.56, 0.13],
      scale: [0.9, 1.15, 0.9],
    }),
    makePiece(new THREE.OctahedronGeometry(0.13, 0), {
      color: 0xff9a33,
      pos: [-0.31, 1.38, 0.17],
      scale: [0.9, 1.05, 0.9],
    }),
    makePiece(new THREE.BoxGeometry(0.1, 0.92, 0.42), {
      color: 0xff701f,
      pos: [0.16, 0.82, 0.14],
      rot: [0, 0.45, -0.06],
    }),
    makePiece(new THREE.BoxGeometry(0.42, 0.78, 0.1), {
      color: 0xff621a,
      pos: [-0.14, 0.68, -0.14],
      rot: [0.06, -0.35, 0],
    }),
  ];

  const trunkGeo = mergeNormalizedGeometries(trunkParts);
  const leafGeo = mergeNormalizedGeometries(leafParts);
  trunkParts.forEach((g) => g.dispose());
  leafParts.forEach((g) => g.dispose());
  bakeGroundedVertexAO(trunkGeo, { minShade: 0.68, heightSpan: 1.9 });
  return { trunkGeo, leafGeo };
}

function buildAmethystParasolShroom() {
  const stemBot = 0x6b4b96;
  const stemTop = 0xc6adf0;

  // Seamlessly connected curved main stalk + 2 companion stalks
  const trunkParts = [
    makePiece(new THREE.CylinderGeometry(0.14, 0.24, 0.92, 10), {
      color: stemBot,
      pos: [0, 0.46, 0],
      rot: [0.04, 0, -0.06],
    }),
    makePiece(new THREE.CylinderGeometry(0.1, 0.145, 1.04, 10), {
      color: stemTop,
      pos: [0.03, 1.38, 0.02],
      rot: [-0.03, 0, 0.03],
    }),
    // Companion stalk 1
    makePiece(new THREE.CylinderGeometry(0.065, 0.115, 0.94, 8), {
      color: stemBot,
      pos: [-0.34, 0.46, 0.2],
      rot: [0.16, 0, 0.24],
    }),
    // Companion stalk 2
    makePiece(new THREE.CylinderGeometry(0.055, 0.1, 0.7, 8), {
      color: stemBot,
      pos: [0.3, 0.34, -0.22],
      rot: [-0.18, 0, -0.26],
    }),
  ];

  // Sculpted bioluminescent parasol caps + glowing turquoise under-gills peeking below the rim
  const mainCap = new THREE.SphereGeometry(0.88, 14, 7, 0, Math.PI * 2, 0, Math.PI * 0.52);
  mainCap.scale(1.08, 0.56, 1.05);
  const sideCap1 = new THREE.SphereGeometry(0.48, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.52);
  sideCap1.scale(1.05, 0.58, 1.05);
  const sideCap2 = new THREE.SphereGeometry(0.38, 10, 5, 0, Math.PI * 2, 0, Math.PI * 0.52);
  sideCap2.scale(1.05, 0.58, 1.05);

  const leafParts = [
    makePiece(mainCap, {
      color: 0xc084fc,
      pos: [0.02, 1.86, 0.01],
      bakeVerticalAO: true,
    }),
    // Glowing cyan under-gill plate & rim ring
    makePiece(new THREE.CylinderGeometry(0.86, 0.2, 0.16, 14), {
      color: 0x67e8f9,
      pos: [0.02, 1.79, 0.01],
    }),
    makePiece(sideCap1, {
      color: 0xa855f7,
      pos: [-0.46, 0.91, 0.26],
      rot: [0.16, 0, 0.24],
      bakeVerticalAO: true,
    }),
    makePiece(new THREE.CylinderGeometry(0.45, 0.12, 0.1, 12), {
      color: 0x5eead4,
      pos: [-0.46, 0.87, 0.26],
      rot: [0.16, 0, 0.24],
    }),
    makePiece(sideCap2, {
      color: 0xd8b4fe,
      pos: [0.4, 0.67, -0.28],
      rot: [-0.18, 0, -0.26],
      bakeVerticalAO: true,
    }),
  ];
  mainCap.dispose();
  sideCap1.dispose();
  sideCap2.dispose();

  const trunkGeo = mergeNormalizedGeometries(trunkParts);
  const leafGeo = mergeNormalizedGeometries(leafParts);
  trunkParts.forEach((g) => g.dispose());
  leafParts.forEach((g) => g.dispose());
  bakeGroundedVertexAO(trunkGeo, { minShade: 0.72, heightSpan: 1.8 });
  return { trunkGeo, leafGeo };
}

/**
 * Generates and caches sculpted, climate-accurate planetary flora/formation
 * geometry `{ trunkGeo, leafGeo }` for the given biome (zero external tree
 * library bloat, grounded at y = 0, vertex-colored, low-vert for instancing).
 *
 * @param {string} biomeName
 * @returns {{ trunkGeo: THREE.BufferGeometry, leafGeo: THREE.BufferGeometry, archetype: string }}
 */
export function getBiomeTreeGeometries(biomeName) {
  const profile = getBiomeFloraProfile(biomeName);
  const { archetype, targetHeight } = profile;
  if (_floraCache.has(archetype)) {
    return _floraCache.get(archetype);
  }

  let pair;
  if (archetype === 'oceanic') pair = buildOceanicPalmTree();
  else if (archetype === 'glacier') pair = buildGlacierFrostPine();
  else if (archetype === 'desert') pair = buildDesertSaguaroCactus();
  else if (archetype === 'rust') pair = buildRustHoodooAndScrub();
  else if (archetype === 'volcanic') pair = buildVolcanicBasaltFumarole();
  else if (archetype === 'amethyst') pair = buildAmethystParasolShroom();
  else pair = buildMeadowCanopyTree();

  normalizeFloraPair(pair.trunkGeo, pair.leafGeo, targetHeight);
  const totalVerts =
    (pair.trunkGeo.attributes.position?.count || 0) +
    (pair.leafGeo.attributes.position?.count || 0);
  if (totalVerts > MAX_FLORA_VERTS) {
    pair.trunkGeo.computeVertexNormals();
    pair.leafGeo.computeVertexNormals();
  }

  const entry = {
    trunkGeo: pair.trunkGeo,
    leafGeo: pair.leafGeo,
    archetype,
  };
  _floraCache.set(archetype, entry);
  return entry;
}

const LUSH_WEED_SPECS = {
  meadow: [
    { species: 'meadow', lod: 'far', height: 0.52, seed: 11 },
    { species: 'poppy', lod: 'far', height: 0.74, seed: 23 },
    { species: 'oxeyeDaisy', lod: 'stand', height: 0.62, seed: 37 },
  ],
  moss: [
    { species: 'woodFern', lod: 'stand', height: 0.76, seed: 41 },
    { species: 'wallFern', lod: 'stand', height: 0.5, seed: 53 },
    { species: 'fiddlehead', lod: 'stand', height: 0.62, seed: 67 },
  ],
  bloom: [
    { species: 'poppy', lod: 'far', height: 0.8, seed: 71 },
    { species: 'cornflower', lod: 'far', height: 0.7, seed: 83 },
    { species: 'chamomile', lod: 'far', height: 0.56, seed: 97 },
  ],
  coral: [
    { species: 'seaAnemone', lod: 'stand', height: 0.56, seed: 101 },
    { species: 'seaFan', lod: 'stand', height: 0.76, seed: 107 },
    { species: 'tableCoral', lod: 'stand', height: 0.48, seed: 113 },
  ],
  oceanic: [
    { species: 'seaAnemone', lod: 'stand', height: 0.56, seed: 101 },
    { species: 'seaFan', lod: 'stand', height: 0.76, seed: 107 },
    { species: 'tableCoral', lod: 'stand', height: 0.48, seed: 113 },
  ],
};

function normalizeWeedGeometry(rawGeo, targetHeight) {
  const geo = new THREE.BufferGeometry();
  const posAttr = rawGeo.attributes.position;
  const normAttr = rawGeo.attributes.normal;
  const colAttr = rawGeo.attributes.color;
  const uvAttr = rawGeo.attributes.uv;

  geo.setAttribute('position', posAttr.clone());
  if (normAttr) geo.setAttribute('normal', normAttr.clone());
  if (colAttr) geo.setAttribute('color', colAttr.clone());
  if (uvAttr) geo.setAttribute('uv', uvAttr.clone());
  if (rawGeo.index) geo.setIndex(rawGeo.index.clone());

  geo.computeBoundingBox();
  const box = geo.boundingBox;
  const minY = box ? box.min.y : 0;
  const maxY = box ? box.max.y : targetHeight;
  const centerX = box ? (box.min.x + box.max.x) * 0.5 : 0;
  const centerZ = box ? (box.min.z + box.max.z) * 0.5 : 0;
  const spanY = Math.max(1e-4, maxY - minY);
  const scale = targetHeight / spanY;

  geo.translate(-centerX, -minY, -centerZ);
  geo.scale(scale, scale, scale);
  if (!normAttr) geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  if (!geo.attributes.color) {
    bakeVerticalVertexColors(geo, 0x3b6e32, 0x7bc253);
  }
  return geo;
}

function createFallbackWeedGeometry(targetHeight, variantIndex) {
  const blades = 4;
  const positions = [];
  const colors = [];
  const indices = [];
  const baseCol = new THREE.Color(0x2f5f2a);
  const tipCol = new THREE.Color(variantIndex === 1 ? 0xd9a84e : 0x78be4b);
  const w = 0.08 * (targetHeight / 0.6);

  for (let i = 0; i < blades; i += 1) {
    const angle = (i / blades) * Math.PI + variantIndex * 0.4;
    const dx = Math.cos(angle) * w;
    const dz = Math.sin(angle) * w;
    const leanX = Math.sin(angle) * targetHeight * 0.22;
    const leanZ = -Math.cos(angle) * targetHeight * 0.22;
    const base = i * 3;
    positions.push(-dx, 0, -dz, dx, 0, dz, leanX, targetHeight, leanZ);
    colors.push(
      baseCol.r,
      baseCol.g,
      baseCol.b,
      baseCol.r,
      baseCol.g,
      baseCol.b,
      tipCol.r,
      tipCol.g,
      tipCol.b
    );
    indices.push(base, base + 1, base + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Generates and caches 3 compact wildflower/grass/fern geometries (height ~0.45-0.85u,
 * base at y=0, vertex colors preserved) for lush biomes (`Meadow`, `Moss`, `Bloom`, `Coral`, `Oceanic`)
 * using `weedsjs/geometry`. Returns an empty array for barren/arid biomes.
 *
 * @param {string} biomeName
 * @returns {THREE.BufferGeometry[]}
 */
export function getBiomeWeedGeometries(biomeName) {
  const key = normalizeBiomeKey(biomeName);
  const canonical = key === 'oceanic' ? 'coral' : key;
  if (_weedCache.has(canonical)) {
    return _weedCache.get(canonical);
  }

  const specs = LUSH_WEED_SPECS[canonical];
  if (!specs) {
    const empty = [];
    _weedCache.set(canonical, empty);
    return empty;
  }

  const geometries = specs.map((spec, idx) => {
    try {
      if (plantCatalog && Object.hasOwn(plantCatalog, spec.species)) {
        const info = plantCatalog[spec.species];
        const lod = spec.lod === 'stand' && !info.stand ? 'far' : spec.lod;
        const raw = createPlantGeometry(spec.species, {
          lod,
          seed: spec.seed,
          height: spec.height,
        });
        if (raw && raw.attributes.position?.count > 0) {
          const normalized = normalizeWeedGeometry(raw, spec.height);
          raw.dispose();
          return normalized;
        }
        if (raw) raw.dispose();
      }
    } catch {
      // Fall through to procedural fallback tuft
    }
    return createFallbackWeedGeometry(spec.height, idx);
  });

  _weedCache.set(canonical, geometries);
  return geometries;
}

/**
 * Creates a `MeshStandardMaterial` configured for `weedsjs` vertex-colored flora
 * with a subtle GLSL wind-sway vertex hook safe with `three@0.188.0`.
 */
export function createWeedMaterial(sunUniform = null, timeUniform = null) {
  const uWeedTime = timeUniform || { value: 0 };
  const uWeedSunDir = sunUniform || { value: new THREE.Vector3(0.4, 0.8, 0.4).normalize() };

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.85,
    metalness: 0.0,
  });

  material.userData.weedUniforms = { uWeedTime, uWeedSunDir };

  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;

  material.customProgramCacheKey = function () {
    const base = prevCacheKey ? prevCacheKey.call(this) : '';
    return `${base}_weed-sway-v1`;
  };

  material.onBeforeCompile = function (shader, renderer) {
    if (prevOnBeforeCompile) prevOnBeforeCompile.call(this, shader, renderer);

    shader.uniforms.uWeedTime = uWeedTime;
    shader.uniforms.uWeedSunDir = uWeedSunDir;

    if (!shader.vertexShader.includes('uniform float uWeedTime;')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uWeedTime;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float _wFlex = clamp(position.y, 0.0, 1.4);
          float _wPhase = 0.0;
          #ifdef USE_INSTANCING
            _wPhase = instanceMatrix[3].x * 0.71 + instanceMatrix[3].y * 0.53 + instanceMatrix[3].z * 0.89;
          #endif
          float _wGust = sin(uWeedTime * 2.1 + _wPhase) * 0.055
                       + sin(uWeedTime * 3.7 + _wPhase * 1.7 + position.x * 2.5) * 0.022;
          float _wCross = cos(uWeedTime * 1.65 + _wPhase * 1.3) * 0.032;
          transformed.x += _wGust * _wFlex * _wFlex;
          transformed.z += _wCross * _wFlex * _wFlex;`
        );
    }
  };

  return material;
}

const ROCK_VARIANT_SPECS = [
  { id: 'rock-basalt', kind: 'boulder', rock: 'basalt', seed: 101, lod: 'near', size: [1.12, 0.96, 1.06], weathering: 0.18 },
  { id: 'rock-granite', kind: 'talus', rock: 'granite', seed: 207, lod: 'near', size: [1.22, 0.88, 1.08], weathering: 0.14 },
  { id: 'rock-sandstone', kind: 'field', rock: 'sandstone', seed: 313, lod: 'near', size: [1.04, 1.08, 0.94], weathering: 0.22 },
];

function normalizeRockGeometry(geo) {
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  if (box) {
    const cx = (box.min.x + box.max.x) * 0.5;
    const cy = (box.min.y + box.max.y) * 0.5;
    const cz = (box.min.z + box.max.z) * 0.5;
    geo.translate(-cx, -cy, -cz);
  }

  const pos = geo.attributes.position;
  let maxDistSq = 0;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const d2 = x * x + y * y + z * z;
    if (d2 > maxDistSq) maxDistSq = d2;
  }
  const maxDist = Math.sqrt(maxDistSq);
  if (maxDist > 1e-5) {
    const inv = 1 / maxDist;
    geo.scale(inv, inv, inv);
  }

  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function createFallbackRockGeometry(seed) {
  let s = seed >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.attributes.position;
  const bumps = Array.from({ length: 8 }, () => [
    new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
    rand() * 0.8 - 0.4,
  ]);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 1) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 0.9 + Math.sin(v.x * 29 + v.y * 53 + v.z * 19 + seed) * 0.08;
    for (const [dir, h] of bumps) {
      r += h * Math.max(0, v.dot(dir)) ** 3;
    }
    p.setXYZ(i, v.x * r, v.y * r, v.z * r);
  }
  return normalizeRockGeometry(geo);
}

/**
 * Generates and caches 3 distinct fractured rock/boulder `BufferGeometry` templates
 * using `geolojs` headless geometry (`piece` + `finish`).
 */
export function getFracturedRockGeometries() {
  if (_rockCache) return _rockCache;

  _rockCache = ROCK_VARIANT_SPECS.map((spec) => {
    try {
      const raw = geoloPiece(spec);
      const surf = geoloFinish(raw, spec.rock, 1.0);
      if (surf && surf.positions?.length > 0 && surf.indices?.length > 0) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(surf.positions), 3));
        if (surf.colors?.length === surf.positions.length) {
          geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(surf.colors), 3));
        }
        const indexArray =
          surf.indices instanceof Uint32Array
            ? new Uint32Array(surf.indices)
            : new Uint16Array(surf.indices);
        geo.setIndex(new THREE.BufferAttribute(indexArray, 1));
        return normalizeRockGeometry(geo);
      }
    } catch {
      // Fall through to deterministic fallback rock
    }
    return createFallbackRockGeometry(spec.seed);
  });

  return _rockCache;
}
