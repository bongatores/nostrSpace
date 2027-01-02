import * as THREE from 'three';
import { createPlantGeometry, plantCatalog } from 'weedsjs/geometry';
import { piece as geoloPiece, finish as geoloFinish } from 'geolojs';

// @dgreenheck/ez-tree creates a THREE.TextureLoader at module evaluation time,
// which calls document.createElementNS in headless Node environments.
// Load it once with a scoped, non-leaking stub when running outside a browser.
let _ezTreeModule = null;
try {
  if (typeof globalThis.document === 'undefined') {
    const prevDoc = globalThis.document;
    globalThis.document = {
      createElementNS: () => ({
        addEventListener() {},
        removeEventListener() {},
        src: '',
      }),
    };
    try {
      _ezTreeModule = await import('@dgreenheck/ez-tree');
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
    }
  } else {
    _ezTreeModule = await import('@dgreenheck/ez-tree');
  }
} catch {
  _ezTreeModule = null;
}

const TARGET_TREE_HEIGHT = 2.8;
const MAX_TREE_VERTS = 2500;

const _treeCache = new Map();
const _weedCache = new Map();
let _rockCache = null;

function normalizeBiomeKey(biomeName) {
  return String(biomeName || 'meadow')
    .trim()
    .toLowerCase();
}

function classifyTreeArchetype(biomeKey) {
  if (
    biomeKey === 'glacier' ||
    biomeKey === 'moss' ||
    biomeKey === 'tundra' ||
    biomeKey === 'boreal' ||
    biomeKey === 'oceanic'
  ) {
    return 'pine';
  }
  if (
    biomeKey === 'rust' ||
    biomeKey === 'coral' ||
    biomeKey === 'desert' ||
    biomeKey === 'volcanic' ||
    biomeKey === 'arid'
  ) {
    return 'scrub';
  }
  return 'oak';
}

function cloneJson(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function buildEzTreeOptions(archetype, TreePreset) {
  if (archetype === 'pine') {
    const opts = cloneJson(TreePreset['Pine Small']);
    opts.seed = 4127;
    opts.bark.textured = false;
    opts.branch.levels = 1;
    opts.branch.sections = { 0: 6, 1: 4, 2: 2, 3: 2 };
    opts.branch.segments = { 0: 5, 1: 4, 2: 3, 3: 3 };
    opts.branch.children = { 0: 14, 1: 0, 2: 0 };
    opts.leaves.count = 8;
    opts.leaves.size = 4.2;
    return opts;
  }
  if (archetype === 'scrub') {
    const opts = cloneJson(TreePreset['Ash Small']);
    opts.seed = 8319;
    opts.bark.textured = false;
    opts.branch.levels = 2;
    opts.branch.sections = { 0: 5, 1: 4, 2: 3, 3: 2 };
    opts.branch.segments = { 0: 5, 1: 4, 2: 3, 3: 3 };
    opts.branch.children = { 0: 4, 1: 3, 2: 0 };
    opts.branch.gnarliness = { 0: 0.28, 1: 0.36, 2: 0.42, 3: 0.2 };
    opts.branch.angle = { 1: 52, 2: 58, 3: 45 };
    opts.leaves.count = 5;
    opts.leaves.size = 4.0;
    return opts;
  }
  // Oak/Ash broadleaf for Meadow, Bloom, Amethyst, default
  const opts = cloneJson(TreePreset['Oak Small']);
  opts.seed = 2053;
  opts.bark.textured = false;
  opts.branch.levels = 2;
  opts.branch.sections = { 0: 5, 1: 4, 2: 3, 3: 2 };
  opts.branch.segments = { 0: 5, 1: 4, 2: 3, 3: 3 };
  opts.branch.children = { 0: 4, 1: 4, 2: 0 };
  opts.leaves.count = 6;
  opts.leaves.size = 4.8;
  return opts;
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

function normalizeTreePair(trunkGeo, leafGeo, targetHeight = TARGET_TREE_HEIGHT) {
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
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }
}

function createFallbackTreeGeometries(archetype) {
  const trunkGeo = new THREE.CylinderGeometry(
    archetype === 'pine' ? 0.06 : 0.1,
    archetype === 'scrub' ? 0.16 : 0.18,
    archetype === 'scrub' ? 1.25 : 1.45,
    6,
    2
  );
  trunkGeo.translate(0, archetype === 'scrub' ? 0.625 : 0.725, 0);

  let leafGeo;
  if (archetype === 'pine') {
    leafGeo = new THREE.ConeGeometry(0.82, 2.05, 7, 2);
    leafGeo.translate(0, 1.78, 0);
  } else if (archetype === 'scrub') {
    leafGeo = new THREE.IcosahedronGeometry(0.76, 1);
    leafGeo.scale(1.25, 0.78, 1.12);
    leafGeo.translate(0, 1.65, 0);
  } else {
    leafGeo = new THREE.IcosahedronGeometry(0.95, 1);
    leafGeo.scale(1.05, 0.92, 1.05);
    leafGeo.translate(0, 1.92, 0);
  }

  normalizeTreePair(trunkGeo, leafGeo, TARGET_TREE_HEIGHT);
  bakeVerticalVertexColors(trunkGeo, 0x4b3322, 0x7c573c);
  bakeVerticalVertexColors(leafGeo, 0xd8d8d8, 0xffffff);
  return { trunkGeo, leafGeo };
}

/**
 * Generates and caches a compact branching tree template `{ trunkGeo, leafGeo }`
 * for the given planet biome using `@dgreenheck/ez-tree`.
 * Both geometries share a common normalization (base at y=0, total height ~2.8u)
 * and carry baked vertex colors (brown bark on trunkGeo, neutral white-shaded
 * foliage on leafGeo for per-biome `pal.leafA` tinting).
 *
 * @param {string} biomeName
 * @returns {{ trunkGeo: THREE.BufferGeometry, leafGeo: THREE.BufferGeometry }}
 */
export function getBiomeTreeGeometries(biomeName) {
  const archetype = classifyTreeArchetype(normalizeBiomeKey(biomeName));
  if (_treeCache.has(archetype)) {
    return _treeCache.get(archetype);
  }

  let pair = null;
  if (_ezTreeModule && _ezTreeModule.Tree && _ezTreeModule.TreePreset) {
    try {
      const { Tree, TreePreset } = _ezTreeModule;
      const tree = new Tree();
      const opts = buildEzTreeOptions(archetype, TreePreset);
      tree.loadFromJson(opts);

      const trunkGeo = tree.branchesMesh.geometry.clone();
      const leafGeo = tree.leavesMesh.geometry.clone();

      // Dispose internal ez-tree meshes/materials we don't retain
      tree.branchesMesh.geometry.dispose();
      tree.leavesMesh.geometry.dispose();
      if (tree.branchesMesh.material?.dispose) tree.branchesMesh.material.dispose();
      if (tree.leavesMesh.material?.dispose) tree.leavesMesh.material.dispose();

      const totalVerts =
        (trunkGeo.attributes.position?.count || 0) +
        (leafGeo.attributes.position?.count || 0);

      if (
        trunkGeo.attributes.position?.count > 0 &&
        leafGeo.attributes.position?.count > 0 &&
        totalVerts <= MAX_TREE_VERTS
      ) {
        normalizeTreePair(trunkGeo, leafGeo, TARGET_TREE_HEIGHT);
        bakeVerticalVertexColors(trunkGeo, 0x4b3322, 0x7e5a3e);
        bakeVerticalVertexColors(leafGeo, 0xdadada, 0xffffff);
        pair = { trunkGeo, leafGeo };
      } else {
        trunkGeo.dispose();
        leafGeo.dispose();
      }
    } catch {
      pair = null;
    }
  }

  if (!pair) {
    pair = createFallbackTreeGeometries(archetype);
  }

  _treeCache.set(archetype, pair);
  return pair;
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
        const lod =
          spec.lod === 'stand' && !info.stand
            ? 'far'
            : spec.lod;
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
 *
 * @param {{ value: THREE.Vector3 } | null} [sunUniform]
 * @param {{ value: number } | null} [timeUniform]
 * @returns {THREE.MeshStandardMaterial}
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
 * Each rock is centered at the origin, normalized to unit radius (~1.0), and has
 * computed vertex normals.
 *
 * @returns {THREE.BufferGeometry[]}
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
