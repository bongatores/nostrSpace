/**
 * AnimaJS Wildlife Visuals for Nostr Space spherical planets.
 *
 * Uses animated 3D animal rigs and procedural gait/flight motion from
 * `animajs` (https://github.com/maxliebscher/animaJS, MIT License).
 * Compatible with classic THREE.WebGLRenderer (WebGL 2) and safe in
 * DOM-free Node test environments.
 */
import * as THREE from 'three';
import {
  animalPackFiles,
  animalSpecies,
  makeAnimalGroup,
  makeAnimalMotion,
  makeSurface,
} from 'animajs';
import { loadAnimalWorld } from 'animajs/loader';

const DEFAULT_BASE_URL = './animals';

const GOLDEN_COLOR = new THREE.Color(0xffd54f);
const GOLDEN_EMISSIVE = new THREE.Color(0xd97706);
const FLASH_WHITE = new THREE.Color(0xffffff);
const FLASH_CRIMSON = new THREE.Color(0xff9eb0);
const TINT_TMP = new THREE.Color();

const WORLD_POS = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3();
const WORLD_FWD = new THREE.Vector3();

/**
 * Compact 9-pack (~3.0 MB total `-far.glb`) biome-to-species mapping covering
 * all 7 Nostr Space planet biomes with 14 distinct animated species.
 */
export const BIOME_ANIMA_SPECIES = Object.freeze({
  Meadow: Object.freeze({
    passive: Object.freeze({
      pack: 'deer',
      species: 'roe-deer',
      scale: 0.78,
      baseActivity: 'walk',
      chaseActivity: 'gallop',
      tint: 0xd9f2c9,
    }),
    hostile: Object.freeze({
      pack: 'carnivores',
      species: 'red-fox',
      scale: 0.82,
      baseActivity: 'trot',
      chaseActivity: 'run',
      tint: 0xf4b6a4,
    }),
  }),
  Rust: Object.freeze({
    passive: Object.freeze({
      pack: 'highlands',
      species: 'alpine-ibex',
      scale: 0.64,
      baseActivity: 'walk',
      chaseActivity: 'gallop',
      tint: 0xf2cfa8,
    }),
    hostile: Object.freeze({
      pack: 'boars',
      species: 'wild-boar',
      scale: 0.6,
      baseActivity: 'trot',
      chaseActivity: 'gallop',
      tint: 0xd6967a,
    }),
  }),
  Glacier: Object.freeze({
    passive: Object.freeze({
      pack: 'highlands',
      species: 'reindeer',
      scale: 0.5,
      baseActivity: 'walk',
      chaseActivity: 'gallop',
      tint: 0xdcf0ff,
    }),
    hostile: Object.freeze({
      pack: 'predators',
      species: 'wolf',
      scale: 0.58,
      baseActivity: 'trot',
      chaseActivity: 'run',
      tint: 0xc4ddf5,
    }),
  }),
  Volcanic: Object.freeze({
    passive: Object.freeze({
      pack: 'amphibians',
      species: 'fire-salamander',
      scale: 3.1,
      baseActivity: 'crawl',
      chaseActivity: 'crawl',
      tint: 0xffd199,
    }),
    hostile: Object.freeze({
      pack: 'predators',
      species: 'golden-jackal',
      scale: 0.78,
      baseActivity: 'trot',
      chaseActivity: 'run',
      tint: 0xf59d78,
    }),
  }),
  Amethyst: Object.freeze({
    passive: Object.freeze({
      pack: 'amphibians',
      species: 'tree-frog',
      scale: 9.0,
      baseActivity: 'hop',
      chaseActivity: 'hop',
      tint: 0xdcc4ff,
    }),
    hostile: Object.freeze({
      pack: 'raptors',
      species: 'barn-owl',
      scale: 0.82,
      baseActivity: 'flight',
      chaseActivity: 'flight',
      tint: 0xe2c7ff,
    }),
  }),
  Oceanic: Object.freeze({
    passive: Object.freeze({
      pack: 'waterbirds',
      species: 'mallard',
      scale: 0.88,
      baseActivity: 'swim',
      chaseActivity: 'flight',
      tint: 0xc2f5ee,
    }),
    hostile: Object.freeze({
      pack: 'raptors',
      species: 'red-kite',
      scale: 0.56,
      baseActivity: 'flight',
      chaseActivity: 'flight',
      tint: 0xf5b8c8,
    }),
  }),
  Desert: Object.freeze({
    passive: Object.freeze({
      pack: 'reptiles',
      species: 'sand-lizard',
      scale: 3.2,
      baseActivity: 'scuttle',
      chaseActivity: 'scuttle',
      tint: 0xfbe5a8,
    }),
    hostile: Object.freeze({
      pack: 'reptiles',
      species: 'adder',
      scale: 1.55,
      baseActivity: 'slither',
      chaseActivity: 'slither',
      tint: 0xf2c591,
    }),
  }),
});

/** Cached loaded AnimalLibrary instances keyed by animajs pack name. */
const _packLibraries = new Map();
/** In-flight pack load Promises keyed by pack name. */
const _packPromises = new Map();

function canFetchInEnvironment() {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

export function normalizeBiomeName(biomeName) {
  if (biomeName === 'Dune') return 'Desert';
  if (biomeName && Object.hasOwn(BIOME_ANIMA_SPECIES, biomeName)) return biomeName;
  return 'Meadow';
}

export function getBiomeAnimaSpec(biomeName, role = 'passive') {
  const canonical = normalizeBiomeName(biomeName);
  const entry = BIOME_ANIMA_SPECIES[canonical] || BIOME_ANIMA_SPECIES.Meadow;
  return role === 'hostile' ? entry.hostile : entry.passive;
}

export function getBiomeRequiredPacks(biomeName) {
  const canonical = normalizeBiomeName(biomeName);
  const entry = BIOME_ANIMA_SPECIES[canonical] || BIOME_ANIMA_SPECIES.Meadow;
  const packs = [entry.passive.pack];
  if (entry.hostile.pack !== entry.passive.pack) {
    packs.push(entry.hostile.pack);
  }
  return packs;
}

/**
 * Manually register a pre-parsed AnimalLibrary for a pack (useful for tests
 * or custom asset pipelines).
 */
export function registerAnimalPackLibrary(pack, library) {
  if (!pack || !library) return;
  _packLibraries.set(pack, library);
}

/** Check whether all packs required for a biome are currently loaded. */
export function isBiomeWildlifeReady(biomeName) {
  const packs = getBiomeRequiredPacks(biomeName);
  return packs.every((pack) => _packLibraries.has(pack));
}

/** Clear cached pack references (for testing). */
export function clearAnimaWildlifeCache() {
  _packLibraries.clear();
  _packPromises.clear();
}

function loadSinglePack(pack, baseUrl = DEFAULT_BASE_URL) {
  if (_packLibraries.has(pack)) {
    return Promise.resolve(_packLibraries.get(pack));
  }
  if (_packPromises.has(pack)) {
    return _packPromises.get(pack);
  }
  if (!canFetchInEnvironment()) {
    return Promise.resolve(null);
  }

  const files = animalPackFiles(pack);
  const prefix = String(baseUrl || DEFAULT_BASE_URL).replace(/\/?$/, '/');
  const farUrl = `${prefix}${files.far}`;

  const promise = loadAnimalWorld(farUrl)
    .then((library) => {
      _packLibraries.set(pack, library);
      _packPromises.delete(pack);
      return library;
    })
    .catch((err) => {
      _packPromises.delete(pack);
      if (typeof console !== 'undefined' && console.warn) {
        console.warn(`[AnimaWildlife] Failed to load pack "${pack}" from ${farUrl}:`, err);
      }
      return null;
    });

  _packPromises.set(pack, promise);
  return promise;
}

/**
 * Lazily preloads only the pack(s) needed for `biomeName` from `./animals`.
 * Cached per pack; completely safe no-op in Node/headless environments without DOM/fetch.
 */
export function preloadBiomeWildlifePack(biomeName, baseUrl = DEFAULT_BASE_URL) {
  if (!canFetchInEnvironment()) {
    return Promise.resolve([]);
  }
  const packs = getBiomeRequiredPacks(biomeName);
  return Promise.all(packs.map((pack) => loadSinglePack(pack, baseUrl)));
}

/**
 * Shallow-clone an AnimalModel with fresh material instances so each creature
 * can apply its own biome tint, golden zap sheen, and hit flash without
 * mutating the shared cached AnimalLibrary.
 */
function cloneModelWithMaterials(model, { tint, rare }) {
  const matMap = new Map();
  const clonedMaterials = [];
  const baseEmissives = [];

  const getClonedMat = (orig) => {
    if (matMap.has(orig)) return matMap.get(orig);
    const mat = orig.clone();
    if (rare) {
      mat.color.copy(GOLDEN_COLOR);
      if (mat.emissive) {
        mat.emissive.copy(GOLDEN_EMISSIVE);
        mat.emissiveIntensity = 0.35;
      }
      if ('metalness' in mat) mat.metalness = 0.6;
      if ('roughness' in mat) mat.roughness = 0.28;
    } else if (tint != null && mat.color) {
      TINT_TMP.setHex(tint);
      mat.color.lerp(TINT_TMP, 0.24);
    }
    matMap.set(orig, mat);
    clonedMaterials.push(mat);
    baseEmissives.push(
      mat.emissive
        ? { color: mat.emissive.clone(), intensity: mat.emissiveIntensity ?? 0 }
        : null
    );
    return mat;
  };

  const parts = model.parts.map((p) => ({
    ...p,
    mat: getClonedMat(p.mat),
  }));

  return {
    model: { ...model, parts },
    materials: clonedMaterials,
    baseEmissives,
  };
}

function buildMotionForActivity(model, activity, ground, water, phase, nominalSpeed = 2.4) {
  const speciesInfo = animalSpecies[model.key];
  const speed = Math.max(0.8, Number.isFinite(nominalSpeed) ? nominalSpeed : 2.4);
  const opts = {
    model,
    ground,
    water,
    phase,
    // Drive a steady forward treadmill path so animaJS's velocity-based gait
    // solver produces full-amplitude leg/wing/spine/tail motion instead of idle stance.
    path: (t, out) => out.set(t * speed, 0),
  };
  if (speciesInfo?.kind === 'bird') {
    opts.activity = activity || speciesInfo.activity || 'flight';
  } else if (
    speciesInfo?.motion === 'hoof' ||
    speciesInfo?.motion === 'stride' ||
    speciesInfo?.motion === 'prowl' ||
    speciesInfo?.motion === 'bound' ||
    speciesInfo?.motion === 'amble' ||
    speciesInfo?.motion === 'paddle'
  ) {
    opts.activity = activity || 'walk';
  }
  return makeAnimalMotion(opts);
}

/**
 * Create an animated AnimaJS creature visual for `(biomeName, role)` if its
 * pack is already loaded in memory; returns `null` while loading or in
 * headless environments without preloaded packs.
 */
export function createAnimaCreatureVisual(
  biomeName,
  role = 'passive',
  { rare = false, scale = 1, phase = 0 } = {}
) {
  const isHostile = role === 'hostile';
  const spec = getBiomeAnimaSpec(biomeName, isHostile ? 'hostile' : 'passive');
  const library = _packLibraries.get(spec.pack);
  const sourceModel = library?.get(spec.species);
  if (!sourceModel) return null;

  const finalScale = Math.max(0.05, (spec.scale || 1) * (Number.isFinite(scale) && scale > 0 ? scale : 1));
  const { model, materials, baseEmissives } = cloneModelWithMaterials(sourceModel, {
    tint: spec.tint,
    rare,
  });

  const holder = new THREE.Group();
  holder.name = `anima-${spec.species}`;

  const group = makeAnimalGroup(holder, model, 1, { batchFar: true });
  const ground = makeSurface({
    origin: new THREE.Vector3(0, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(1, 0, 0),
  });
  const water = makeSurface({
    origin: new THREE.Vector3(0, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(1, 0, 0),
  });

  const speciesInfo = animalSpecies[spec.species];
  const isBird = speciesInfo?.kind === 'bird';
  const supportsGaitOverride =
    !isBird &&
    (speciesInfo?.motion === 'hoof' ||
      speciesInfo?.motion === 'stride' ||
      speciesInfo?.motion === 'prowl' ||
      speciesInfo?.motion === 'bound' ||
      speciesInfo?.motion === 'amble' ||
      speciesInfo?.motion === 'paddle');

  const baseSpeed = isBird ? 4.2 : 2.4;
  const chaseSpeed = isBird ? 6.5 : 4.8;
  const baseMotion = buildMotionForActivity(model, spec.baseActivity, ground, water, phase, baseSpeed);
  const chaseMotion =
    spec.chaseActivity && spec.chaseActivity !== spec.baseActivity
      ? buildMotionForActivity(model, spec.chaseActivity, ground, water, phase, chaseSpeed)
      : buildMotionForActivity(model, spec.baseActivity, ground, water, phase, chaseSpeed);

  let elapsed = phase || 0;
  let stridePhase = (phase || 0) * 0.25;
  let flashing = false;
  let disposed = false;

  const motionFrame = {
    seconds: 0,
    stridePhase: 0,
    strideSeconds: 0.9,
  };

  function applyHitFlash(active) {
    if (flashing === active) return;
    flashing = active;
    for (let i = 0; i < materials.length; i += 1) {
      const mat = materials[i];
      const base = baseEmissives[i];
      if (!mat.emissive || !base) continue;
      if (active) {
        mat.emissive.copy(isHostile ? FLASH_CRIMSON : FLASH_WHITE);
        mat.emissiveIntensity = 1.35;
      } else {
        mat.emissive.copy(base.color);
        mat.emissiveIntensity = base.intensity;
      }
    }
  }

  function update(dt, { speed = 1.4, chasing = false, hitFlash = false } = {}) {
    if (disposed) return;
    const stepDt = Math.min(Math.max(dt || 0, 0), 0.1);
    const clampedSpeed = Math.max(0.15, Number.isFinite(speed) ? speed : 1.4);

    // Advance animation clock proportionally to creature speed & chase state
    const timeRate = chasing ? 1.45 : 0.7 + Math.min(1.1, clampedSpeed * 0.22);
    elapsed += stepDt * timeRate;
    const strideHz = chasing ? 2.1 : Math.max(0.65, Math.min(1.8, clampedSpeed * 0.48));
    stridePhase += stepDt * strideHz;

    motionFrame.seconds = elapsed;
    motionFrame.stridePhase = stridePhase;
    motionFrame.strideSeconds = 1 / Math.max(0.25, strideHz);
    if (supportsGaitOverride) {
      motionFrame.gait = chasing ? spec.chaseActivity : spec.baseActivity;
    } else if ('gait' in motionFrame) {
      delete motionFrame.gait;
    }

    const activeMotion = chasing && chaseMotion ? chaseMotion : baseMotion;
    const pose = activeMotion(motionFrame);
    if (!pose) return;

    // Extract holder's world basis (+Y radial up, +Z forward) so animajs places
    // the rig cleanly in local planet-tangent space regardless of planet spin.
    holder.updateWorldMatrix(true, false);
    const det = holder.matrixWorld.determinant();
    if (!Number.isFinite(det) || det <= 0) return;

    WORLD_POS.setFromMatrixPosition(holder.matrixWorld);
    WORLD_UP.setFromMatrixColumn(holder.matrixWorld, 1).normalize();
    WORLD_FWD.setFromMatrixColumn(holder.matrixWorld, 2).normalize();

    const activeActivity = chasing ? spec.chaseActivity : spec.baseActivity;
    let localY;
    if (isBird && activeActivity === 'flight') {
      // Keep flying raptors/birds hovering at a readable, shootable altitude
      const rawY = Number.isFinite(pose.position?.y) ? pose.position.y : 0.85;
      localY = 0.38 + Math.max(0, Math.min(0.42, (rawY - 0.75) * 0.35));
    } else {
      // Grounded animals: scale pose.position.y (which is -model.foot + bob/hop)
      // by finalScale so feet stay planted right at y = 0.
      const rawY = Number.isFinite(pose.position?.y) ? pose.position.y : -model.foot;
      localY = Math.max(-model.foot * 0.8, rawY) * finalScale;
    }

    pose.position.copy(WORLD_POS).addScaledVector(WORLD_UP, localY);
    pose.up.copy(WORLD_UP);
    pose.forward.copy(WORLD_FWD);
    pose.scale = finalScale;

    group.reset();
    group.place(pose);
    group.finish();

    applyHitFlash(Boolean(hitFlash));
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.dispose();
    for (let i = 0; i < materials.length; i += 1) {
      materials[i].dispose();
    }
    materials.length = 0;
    holder.removeFromParent();
    holder.clear();
  }

  // Prime initial pose immediately so the rig is visible on frame 0
  update(0, { speed: 1.0, chasing: false, hitFlash: false });

  return {
    mesh: holder,
    materials,
    species: spec.species,
    pack: spec.pack,
    isFlying: isBird && spec.baseActivity === 'flight',
    update,
    dispose,
  };
}
