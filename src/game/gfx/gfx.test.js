import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  chainShader,
  injectVaryingVec3,
  injectTurnBasis,
  applySurfaceDetail,
  SURFACE_DETAIL_PRESETS,
  MATERIAL_ROLES,
  getMaterial,
  setGraphicsTier,
  clearMaterialCache,
  getMaterialStats,
  LIGHTING_PRESETS,
  computeLightingState,
  LightingRig,
  createBeveledSlab,
  createBeveledPrism,
  mergeStaticMeshesByMaterial,
  createCrystalClusterGeometry,
  PostPipeline,
  QUALITY_TIERS,
  snapDirectionalShadow,
  AdaptiveQuality,
} from './index.js';

function makeMockShader() {
  return {
    uniforms: {},
    vertexShader: `#include <common>\nvoid main() {\n#include <begin_vertex>\n}`,
    fragmentShader: `#include <common>\nvoid main() {\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>\n}`,
  };
}

test('chainShader composes multiple hooks and builds unique structural cache keys', () => {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const order = [];
  chainShader(mat, 'stepA', (s) => {
    order.push('A');
    s.uniforms.uA = { value: 1 };
  });
  chainShader(mat, 'stepB', (s) => {
    order.push('B');
    s.uniforms.uB = { value: 2 };
  });

  assert.equal(mat.customProgramCacheKey(), 'stepA|stepB');
  const shader = makeMockShader();
  mat.onBeforeCompile(shader, null);
  assert.deepEqual(order, ['A', 'B']);
  assert.equal(shader.uniforms.uA.value, 1);
  assert.equal(shader.uniforms.uB.value, 2);
  mat.dispose();
});

test('applySurfaceDetail shares one structural program key across different colors/modes', () => {
  const m1 = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const m2 = new THREE.MeshStandardMaterial({ color: 0x112233 });
  applySurfaceDetail(m1, { mode: 'ceramic', rimColor: 0x38bdf8 });
  applySurfaceDetail(m2, { mode: 'carbon', rimColor: 0xfb4d6d });

  assert.equal(m1.customProgramCacheKey(), 'gfxDetailBump');
  assert.equal(m2.customProgramCacheKey(), 'gfxDetailBump');

  const shader = makeMockShader();
  m1.onBeforeCompile(shader, null);
  assert.ok(shader.vertexShader.includes('varying vec3 vGfxObjPos;'));
  assert.ok(shader.vertexShader.includes('varying mat3 vGfxTurn;'));
  assert.ok(shader.fragmentShader.includes('_gfxSlope'));
  assert.ok(shader.fragmentShader.includes('uGfxRimIntensity'));
  assert.ok(Object.keys(SURFACE_DETAIL_PRESETS).length >= 6);
  m1.dispose();
  m2.dispose();
});

test('injectVaryingVec3 and injectTurnBasis are idempotent', () => {
  const shader = makeMockShader();
  injectVaryingVec3(shader, 'vFoo', 'position');
  injectVaryingVec3(shader, 'vFoo', 'position');
  injectTurnBasis(shader);
  injectTurnBasis(shader);
  assert.equal(shader.vertexShader.split('varying vec3 vFoo;').length - 1, 1);
  assert.equal(shader.vertexShader.split('varying mat3 vGfxTurn;').length - 1, 1);
});

test('materialFactory caches deterministically and downgrades clearcoat on mobile tier', () => {
  clearMaterialCache();
  setGraphicsTier({ isMobile: false });

  const hullA = getMaterial('ceramicHull', { color: 0xe8eef8 });
  const hullB = getMaterial('ceramicHull', { color: 0xe8eef8 });
  const glassDesktop = getMaterial('glass');
  assert.strictEqual(hullA, hullB);
  assert.ok(hullA instanceof THREE.MeshPhysicalMaterial);
  assert.ok(hullA.clearcoat > 0);
  assert.ok(glassDesktop instanceof THREE.MeshPhysicalMaterial);
  assert.ok(glassDesktop.iridescence > 0.5);

  setGraphicsTier({ isMobile: true });
  const hullMobile = getMaterial('ceramicHull', { color: 0xe8eef8 });
  const glassMobile = getMaterial('glass');
  assert.notStrictEqual(hullA, hullMobile);
  assert.ok(hullMobile instanceof THREE.MeshStandardMaterial);
  assert.ok(!(hullMobile instanceof THREE.MeshPhysicalMaterial));
  assert.ok(!(glassMobile instanceof THREE.MeshPhysicalMaterial));

  // Verify every documented role constructs cleanly
  for (const role of Object.keys(MATERIAL_ROLES)) {
    const m = getMaterial(role);
    assert.ok(m instanceof THREE.Material);
    assert.equal(m.userData.gfxRole, role);
  }
  assert.ok(getMaterialStats().cachedCount >= Object.keys(MATERIAL_ROLES).length);
  setGraphicsTier({ isMobile: false });
  clearMaterialCache();
});

test('LightingRig smoothly blends deep space, day/twilight/night atmosphere, and base interior', () => {
  const space = computeLightingState({ insideAtmo: 0 });
  assert.equal(space.sunIntensity, LIGHTING_PRESETS.deepSpace.sunIntensity);
  assert.equal(space.fogDensity, 0);

  const day = computeLightingState({ insideAtmo: 1, dayAmt: 1, twilightAmt: 0, horizonHex: 0x38bdf8 });
  const night = computeLightingState({ insideAtmo: 1, dayAmt: 0, twilightAmt: 0, horizonHex: 0x38bdf8 });
  const twilight = computeLightingState({ insideAtmo: 1, dayAmt: 0.35, twilightAmt: 1, horizonHex: 0xf97316 });
  assert.ok(day.sunIntensity > twilight.sunIntensity);
  assert.ok(twilight.sunIntensity > night.sunIntensity);
  assert.ok(day.fogDensity > 0);

  const dir = new THREE.DirectionalLight(0xffffff, 1);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0.5);
  const amb = new THREE.AmbientLight(0xffffff, 0.2);
  const rim = new THREE.DirectionalLight(0x4cc9f0, 0.3);
  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0x0b1730, 0);
  const bloomPass = { uniforms: { uExposure: { value: 1.0 } } };

  const rig = new LightingRig({
    directionalLight: dir,
    hemisphereLight: hemi,
    ambientLight: amb,
    rimLight: rim,
    scene,
    bloomPass,
    fog,
  });

  rig.applyImmediate({ insideAtmo: 1, dayAmt: 1, horizonHex: 0x38bdf8 });
  assert.equal(scene.fog, fog);
  assert.ok(Math.abs(dir.intensity - LIGHTING_PRESETS.atmosphereDay.sunIntensity) < 0.01);
  assert.ok(bloomPass.uniforms.uExposure.value > 1.0);

  rig.applyImmediate({ inBase: true });
  assert.equal(scene.fog, null);
  assert.ok(Math.abs(hemi.intensity - LIGHTING_PRESETS.baseInterior.hemiIntensity) < 0.01);
});

test('geometryKit creates beveled slabs/prisms, crystal clusters, and merges static meshes cleanly', () => {
  const slab = createBeveledSlab(1.2, 0.4, 0.8, 0.04);
  assert.ok(slab.getAttribute('position').count > 24);
  const prism = createBeveledPrism(1.0, 0.5, 8, 0.05);
  assert.ok(prism.getAttribute('position').count > 24);
  const cluster = createCrystalClusterGeometry();
  assert.ok(cluster.getAttribute('position').count > 100);
  assert.ok(cluster.getAttribute('color'), 'crystal cluster has baked AO vertex colors');

  const root = new THREE.Group();
  const matA = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const matB = new THREE.MeshStandardMaterial({ color: 0x223344 });
  for (let i = 0; i < 6; i += 1) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), i % 2 === 0 ? matA : matB);
    m.position.set(i, 0, 0);
    root.add(m);
  }
  const animated = new THREE.Group();
  const animMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), matA);
  animated.add(animMesh);
  root.add(animated);

  const stats = mergeStaticMeshesByMaterial(root, { exclude: [animated] });
  assert.equal(stats.before, 6);
  assert.equal(stats.after, 2);
  assert.ok(root.children.includes(animated), 'excluded animated group preserved');
  assert.equal(animated.children[0], animMesh, 'excluded child mesh untouched');

  slab.dispose();
  prism.dispose();
  cluster.dispose();
  matA.dispose();
  matB.dispose();
});

test('PostPipeline constructs HalfFloat + DepthTexture + near-field SSAO + quarter-res Kawase bloom cleanly', () => {
  const fakeRenderer = { capabilities: { isWebGL2: true } };
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 9600);
  const pipeline = new PostPipeline(fakeRenderer, scene, cam, { width: 1280, height: 720 });

  assert.equal(pipeline.sceneTarget.samples, 0);
  assert.ok(pipeline.sceneTarget.depthTexture instanceof THREE.DepthTexture);
  assert.equal(pipeline.bloomExtractTarget.width, 320);
  assert.equal(pipeline.bloomExtractTarget.height, 180);
  assert.equal(pipeline.aoTarget.width, 640);
  assert.equal(pipeline.aoTarget.height, 360);
  assert.equal(pipeline.uniforms.uAoEnabled.value, 1.0);
  assert.ok(pipeline.aoMaterial.fragmentShader.includes('uAoMaxDist'));
  assert.ok(pipeline.compositeMaterial.fragmentShader.includes('texture2D(tBloom, vUv)'));

  pipeline.setAoEnabled(false);
  assert.equal(pipeline.uniforms.uAoEnabled.value, 0.0);
  pipeline.setSize(800, 600);
  assert.equal(pipeline.bloomBlurTarget.width, 200);
  assert.equal(pipeline.aoTarget.width, 400);
  assert.equal(pipeline.aoTarget.height, 300);
  pipeline.dispose();
});

test('snapDirectionalShadow snaps target to texel grid and AdaptiveQuality steps tiers cleanly', () => {
  const dir = new THREE.DirectionalLight(0xffffff, 2.0);
  const focus = new THREE.Vector3(12.34, 5.67, -8.91);
  const sunDir = new THREE.Vector3(0.4, 0.8, 0.4).normalize();
  snapDirectionalShadow(dir, focus, sunDir, { radius: 64, distance: 220, mapSize: 1024 });
  assert.equal(dir.shadow.camera.right, 64);
  assert.ok(dir.position.distanceTo(dir.target.position) > 219);

  let aoState = true;
  const fakePipeline = { setAoEnabled: (v) => { aoState = v; } };
  const fakeRenderer = { shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false } };
  const aq = new AdaptiveQuality({ isMobile: false, locked: false, renderer: fakeRenderer, pipeline: fakePipeline });
  assert.equal(aq.tier.name, QUALITY_TIERS.high.name);

  // Sustained slow frames (~48ms) should step high -> medium -> low
  for (let i = 0; i < 120; i += 1) aq.tick(48);
  assert.equal(aq.tier.name, 'low');
  assert.equal(aoState, false);
  assert.equal(fakeRenderer.shadowMap.autoUpdate, false);

  // Locked mode (demo/benchmark) never mutates tier
  const lockedAq = new AdaptiveQuality({ isMobile: false, locked: true, renderer: fakeRenderer, pipeline: fakePipeline });
  for (let i = 0; i < 120; i += 1) lockedAq.tick(60);
  assert.equal(lockedAq.tier.name, 'high');
});
