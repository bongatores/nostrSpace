/**
 * Centralized PBR Material Factory for NostrSpace.
 *
 * Enforces cohesive hard-surface sci-fi roughness, metalness, clearcoat,
 * controlled reflections, emissive calibration, and procedural surface detail
 * across spacecraft, stations, turrets, planetary structures, asteroids, and
 * mineral props while caching shared materials to minimize shader programs
 * and GPU state changes.
 */
import * as THREE from 'three';
import { getHullPBRMaps } from '../ProceduralMaterials.js';
import { applySurfaceDetail } from './surfaceDetail.js';

let _isMobileTier = false;
const _cache = new Map();

export function setGraphicsTier({ isMobile = false } = {}) {
  const next = Boolean(isMobile);
  if (next !== _isMobileTier) {
    _isMobileTier = next;
  }
}

export function getGraphicsTier() {
  return { isMobile: _isMobileTier };
}

/**
 * Standardized physical material archetypes for NostrSpace's sci-fi identity.
 * Emissive levels are calibrated against the desktop 0.95 bloom threshold.
 */
export const MATERIAL_ROLES = Object.freeze({
  ceramicHull: Object.freeze({
    color: 0xe6eef8,
    roughness: 0.34,
    metalness: 0.14,
    envMapIntensity: 1.05,
    clearcoat: 0.28,
    clearcoatRoughness: 0.3,
    detailMode: 'ceramic',
    rimColor: 0xbae6fd,
    rimIntensity: 0.24,
    useHullMaps: true,
    normalScale: 0.38,
  }),
  paintedMetal: Object.freeze({
    color: 0x3b4d63,
    roughness: 0.38,
    metalness: 0.56,
    envMapIntensity: 1.15,
    clearcoat: 0.22,
    clearcoatRoughness: 0.34,
    detailMode: 'paintedMetal',
    rimColor: 0x93c5fd,
    rimIntensity: 0.26,
    useHullMaps: true,
    normalScale: 0.44,
  }),
  brushedSteel: Object.freeze({
    color: 0x8ea0b5,
    roughness: 0.27,
    metalness: 0.86,
    envMapIntensity: 1.35,
    clearcoat: 0.0,
    clearcoatRoughness: 0.2,
    detailMode: 'brushedMetal',
    rimColor: 0xcbe3ff,
    rimIntensity: 0.28,
    useHullMaps: false,
  }),
  carbon: Object.freeze({
    color: 0x161d29,
    roughness: 0.54,
    metalness: 0.32,
    envMapIntensity: 0.78,
    clearcoat: 0.08,
    clearcoatRoughness: 0.45,
    detailMode: 'carbon',
    rimColor: 0x64748b,
    rimIntensity: 0.2,
    useHullMaps: false,
  }),
  plastic: Object.freeze({
    color: 0xd8e2ec,
    roughness: 0.44,
    metalness: 0.06,
    envMapIntensity: 0.75,
    clearcoat: 0.14,
    clearcoatRoughness: 0.38,
    detailMode: 'polymer',
    rimColor: 0xcbd5e1,
    rimIntensity: 0.2,
    useHullMaps: false,
  }),
  glass: Object.freeze({
    color: 0x0b1a2e,
    roughness: 0.08,
    metalness: 0.2,
    envMapIntensity: 2.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    iridescence: 0.84,
    iridescenceIOR: 1.35,
    iridescenceThicknessRange: [240, 480],
    transparent: true,
    opacity: 0.78,
    detailMode: null,
    rimColor: 0xfbbf24,
    rimIntensity: 0.35,
    useHullMaps: false,
  }),
  emissive: Object.freeze({
    color: 0x38bdf8,
    emissive: 0x38bdf8,
    emissiveIntensity: 1.65,
    roughness: 0.18,
    metalness: 0.08,
    envMapIntensity: 0.5,
    clearcoat: 0.0,
    detailMode: null,
    useHullMaps: false,
  }),
  rock: Object.freeze({
    color: 0x5c6470,
    roughness: 0.9,
    metalness: 0.08,
    envMapIntensity: 0.52,
    clearcoat: 0.0,
    detailMode: 'mineral',
    rimColor: 0x94a3b8,
    rimIntensity: 0.1,
    useHullMaps: false,
  }),
  crystal: Object.freeze({
    color: 0x38f9d7,
    emissive: 0x38f9d7,
    emissiveIntensity: 0.48,
    roughness: 0.18,
    metalness: 0.36,
    envMapIntensity: 1.4,
    clearcoat: 0.82,
    clearcoatRoughness: 0.1,
    detailMode: 'mineral',
    rimColor: 0x99f6e4,
    rimIntensity: 0.42,
    useHullMaps: false,
  }),
  solar: Object.freeze({
    color: 0x0f2557,
    emissive: 0x0b1f4a,
    emissiveIntensity: 0.24,
    roughness: 0.16,
    metalness: 0.72,
    envMapIntensity: 1.75,
    clearcoat: 0.72,
    clearcoatRoughness: 0.12,
    detailMode: 'carbon',
    rimColor: 0x60a5fa,
    rimIntensity: 0.26,
    useHullMaps: false,
  }),
});

function colorHexKey(c) {
  if (c == null) return 'none';
  if (typeof c === 'number') return c.toString(16);
  if (c instanceof THREE.Color) return c.getHexString();
  return String(c);
}

function makeCacheKey(role, opts, isMobile) {
  return [
    isMobile ? 'm' : 'd',
    role,
    colorHexKey(opts.color),
    colorHexKey(opts.emissive),
    opts.emissiveIntensity ?? 'def',
    opts.roughness ?? 'def',
    opts.metalness ?? 'def',
    opts.vertexColors ? 1 : 0,
    opts.flatShading ? 1 : 0,
    opts.side ?? THREE.FrontSide,
    opts.transparent ? 1 : 0,
    opts.opacity ?? 1,
    opts.depthWrite === false ? 0 : 1,
    opts.detail === false ? 0 : 1,
    opts.hullMaps === false ? 0 : opts.hullMaps === true ? 2 : 'def',
    colorHexKey(opts.rimColor),
    opts.rimIntensity ?? 'def',
  ].join('|');
}

/**
 * Returns a cached, standardized Three.js PBR material for the requested role.
 * Desktop uses `MeshPhysicalMaterial` when clearcoat/iridescence is configured;
 * mobile gracefully drops clearcoat & micro-bump for fillrate headroom.
 */
export function getMaterial(role, options = {}) {
  const preset = MATERIAL_ROLES[role] || MATERIAL_ROLES.paintedMetal;
  const isMobile = options.isMobile != null ? Boolean(options.isMobile) : _isMobileTier;
  const useCache = options.cache !== false;
  const cacheKey = useCache ? makeCacheKey(role, options, isMobile) : null;

  if (cacheKey && _cache.has(cacheKey)) {
    return _cache.get(cacheKey);
  }

  const color = options.color !== undefined ? options.color : preset.color;
  const roughness = options.roughness !== undefined ? options.roughness : preset.roughness;
  const metalness = options.metalness !== undefined ? options.metalness : preset.metalness;
  const envMapIntensity =
    options.envMapIntensity !== undefined ? options.envMapIntensity : preset.envMapIntensity;

  const emissive =
    options.emissive !== undefined
      ? options.emissive
      : role === 'emissive'
      ? color
      : preset.emissive;
  const emissiveIntensity =
    options.emissiveIntensity !== undefined
      ? options.emissiveIntensity
      : preset.emissiveIntensity ?? 0;

  const clearcoat = !isMobile && (options.clearcoat ?? preset.clearcoat ?? 0) > 0
    ? options.clearcoat ?? preset.clearcoat
    : 0;
  const iridescence = !isMobile ? options.iridescence ?? preset.iridescence ?? 0 : 0;

  const wantHullMaps =
    options.hullMaps !== undefined ? Boolean(options.hullMaps) : Boolean(preset.useHullMaps);
  const hullMaps = wantHullMaps ? getHullPBRMaps() : null;

  const baseParams = {
    color,
    roughness,
    metalness,
    envMapIntensity,
    vertexColors: Boolean(options.vertexColors),
    flatShading: Boolean(options.flatShading),
    side: options.side ?? THREE.FrontSide,
  };

  if (emissive !== undefined && emissive !== null) {
    baseParams.emissive = emissive;
    baseParams.emissiveIntensity = emissiveIntensity;
  }
  if (options.transparent ?? preset.transparent) {
    baseParams.transparent = true;
    baseParams.opacity = options.opacity ?? preset.opacity ?? 0.8;
  }
  if (options.depthWrite !== undefined) {
    baseParams.depthWrite = options.depthWrite;
  }
  if (options.blending !== undefined) {
    baseParams.blending = options.blending;
  }
  if (hullMaps?.normalMap) {
    const ns = options.normalScale ?? preset.normalScale ?? 0.4;
    baseParams.normalMap = hullMaps.normalMap;
    baseParams.normalScale = new THREE.Vector2(ns, ns);
    if (hullMaps.roughnessMap) baseParams.roughnessMap = hullMaps.roughnessMap;
    if (hullMaps.aoMap) {
      baseParams.aoMap = hullMaps.aoMap;
      baseParams.aoMapIntensity = options.aoMapIntensity ?? 0.42;
    }
  }

  let mat;
  if (clearcoat > 0 || iridescence > 0) {
    const physParams = {
      ...baseParams,
      clearcoat,
      clearcoatRoughness: options.clearcoatRoughness ?? preset.clearcoatRoughness ?? 0.25,
    };
    if (iridescence > 0) {
      const range =
        options.iridescenceThicknessRange ?? preset.iridescenceThicknessRange ?? [240, 480];
      physParams.iridescence = iridescence;
      physParams.iridescenceIOR = options.iridescenceIOR ?? preset.iridescenceIOR ?? 1.35;
      physParams.iridescenceThicknessMinimum =
        options.iridescenceThicknessMinimum ?? range[0];
      physParams.iridescenceThicknessMaximum =
        options.iridescenceThicknessMaximum ?? range[1];
    }
    mat = new THREE.MeshPhysicalMaterial(physParams);
  } else {
    mat = new THREE.MeshStandardMaterial(baseParams);
  }

  const enableDetail = options.detail !== false && preset.detailMode != null;
  if (enableDetail) {
    applySurfaceDetail(mat, {
      mode: preset.detailMode,
      rimColor: options.rimColor ?? preset.rimColor ?? 0x93c5fd,
      rimIntensity: options.rimIntensity ?? preset.rimIntensity,
      enableBump: !isMobile,
    });
  } else if ((options.rimIntensity ?? preset.rimIntensity ?? 0) > 0 && role === 'glass') {
    applySurfaceDetail(mat, {
      mode: 'ceramic',
      rimColor: options.rimColor ?? preset.rimColor ?? 0xfbbf24,
      rimIntensity: options.rimIntensity ?? preset.rimIntensity ?? 0.35,
      albedoVar: 0,
      roughVar: 0,
      bumpStrength: 0,
      enableBump: false,
    });
  }

  mat.userData.gfxRole = role;
  if (cacheKey) {
    _cache.set(cacheKey, mat);
  }
  return mat;
}

export function clearMaterialCache() {
  for (const mat of _cache.values()) {
    mat.dispose?.();
  }
  _cache.clear();
}

export function getMaterialStats() {
  return {
    cachedCount: _cache.size,
    isMobileTier: _isMobileTier,
  };
}
