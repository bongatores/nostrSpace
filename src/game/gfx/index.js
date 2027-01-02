export { chainShader, injectVaryingVec3, injectTurnBasis } from './shaderChain.js';
export { applySurfaceDetail, SURFACE_DETAIL_PRESETS } from './surfaceDetail.js';
export {
  MATERIAL_ROLES,
  getMaterial,
  setGraphicsTier,
  getGraphicsTier,
  clearMaterialCache,
  getMaterialStats,
} from './materialFactory.js';
export { LIGHTING_PRESETS, computeLightingState, LightingRig } from './lightingRig.js';
export {
  createBeveledSlab,
  createBeveledPrism,
  makePiece,
  mergeNormalizedGeometries,
  bakeGroundedVertexAO,
  mergeStaticMeshesByMaterial,
  createCrystalClusterGeometry,
} from './geometryKit.js';
export { PostPipeline } from './PostPipeline.js';
export { QUALITY_TIERS, snapDirectionalShadow, AdaptiveQuality } from './adaptiveQuality.js';
