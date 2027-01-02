import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applyProceduralPlanetTerrain,
  createPlanetAtmosphereMaterial,
} from './PlanetTerrainShader.js';
import { createRockyPlanetMaterial } from './SurfaceShaders.js';
import { applyGlacierSnowShader } from './PlanetSnow.js';
import { PLANET_DEFS, PLANET_PALETTES } from './planets.js';

function createStandardShaderPayload() {
  return {
    uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
}

test('applyProceduralPlanetTerrain is null-safe and preserves vertex positions while injecting 3D fractal bump, slope rock, wet sand, and snow', () => {
  assert.equal(applyProceduralPlanetTerrain(null, PLANET_DEFS[0]), null);

  const def = {
    radius: 28,
    water: -0.35,
    seed: 42,
    palette: PLANET_PALETTES.meadow,
  };
  const sunUniform = { value: new THREE.Vector3(0.3, 0.9, 0.2).normalize() };
  const timeUniform = { value: 7.5 };

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.94,
    metalness: 0.05,
  });

  const versionBefore = mat.version;
  const returned = applyProceduralPlanetTerrain(mat, def, { sunUniform, timeUniform });
  assert.equal(returned, mat);
  assert.ok(mat.version > versionBefore, 'must bump material.version via needsUpdate = true');
  assert.ok(mat.customProgramCacheKey().includes('procedural-planet-terrain-v1'));

  const shader = createStandardShaderPayload();
  mat.onBeforeCompile(shader, null);

  assert.equal(shader.uniforms.uTerrainSunDir, sunUniform, 'must bind provided sunUniform directly');
  assert.equal(shader.uniforms.uTerrainTime, timeUniform, 'must bind provided timeUniform directly');
  assert.equal(shader.uniforms.uTerrainRadius.value, 28);
  assert.equal(shader.uniforms.uTerrainWater.value, -0.35);
  assert.equal(shader.uniforms.uTerrainIsVolcanic.value, 0.0);
  assert.ok(shader.uniforms.uTerrainWetSand.value > 0.5);

  // Vertex shader must expose local coordinates and basis without displacing `transformed`
  assert.ok(shader.vertexShader.includes('varying vec3 vTerrainObjPos;'));
  assert.ok(shader.vertexShader.includes('varying vec3 vTerrainObjNormal;'));
  assert.ok(shader.vertexShader.includes('vTerrainObjPos = transformed;'));
  assert.ok(
    !shader.vertexShader.includes('transformed +='),
    'must never displace vertex positions so planetHeight() physics stay exact'
  );
  assert.ok(
    !shader.vertexShader.includes('transformed *='),
    'must never rescale vertex positions so planetHeight() physics stay exact'
  );

  // Fragment shader must include 3D fractal/ridged bump, dunes, slope cliffs, wet sand, and snow
  const frag = shader.fragmentShader;
  const requiredSnippets = [
    '_ptHash1',
    '_ptNoise3',
    '_ptTerrainBumpHeight',
    '_ptCliffMask',
    '_ptWetBand',
    '_ptSnowMask',
    '_ptBumpStrength',
    'dFdx(_ptH0)',
    '_ptSurfGrad',
  ];
  for (const snippet of requiredSnippets) {
    assert.ok(frag.includes(snippet), `missing expected terrain GLSL snippet: ${snippet}`);
  }

  // Must inject after #include <normal_fragment_maps> and before PBR lighting
  const normalMapsIdx = frag.indexOf('#include <normal_fragment_maps>');
  const bumpIdx = frag.indexOf('_ptBumpStrength');
  const lightsIdx = frag.indexOf('#include <lights_fragment_begin>');
  assert.ok(normalMapsIdx > 0 && bumpIdx > normalMapsIdx && bumpIdx < lightsIdx);

  mat.dispose();
});

test('applyProceduralPlanetTerrain chains cleanly with createRockyPlanetMaterial, day/night hooks, and applyGlacierSnowShader', () => {
  const volcanicDef = {
    radius: 30,
    water: -0.4,
    seed: 19,
    palette: PLANET_PALETTES.volcanic,
  };
  const glacierDef = {
    radius: 26,
    water: -0.38,
    seed: 7,
    palette: PLANET_PALETTES.glacier,
  };
  const sunUniform = { value: new THREE.Vector3(1, 0, 0) };
  const timeUniform = { value: 3.0 };

  // 1) Chain with CustomShaderMaterial (createRockyPlanetMaterial) + synthetic day/night hook
  const rockyMat = createRockyPlanetMaterial(
    { flatShading: true, vertexColors: true },
    {
      cliffColor: volcanicDef.palette.rock,
      strataColor: volcanicDef.palette.alt,
      strataScale: 2.1,
      lavaGlow: 0.82,
      timeUniform,
    }
  );
  applyProceduralPlanetTerrain(rockyMat, volcanicDef, { sunUniform, timeUniform });

  const rockyCacheKey = rockyMat.customProgramCacheKey();
  assert.ok(rockyCacheKey.includes('csm-rocky-planet-v1'), 'must preserve CSM cache key');
  assert.ok(rockyCacheKey.includes('procedural-planet-terrain-v1'), 'must append terrain cache key');

  const rockyShader = createStandardShaderPayload();
  rockyMat.onBeforeCompile(rockyShader, null);
  assert.equal(rockyShader.uniforms.uLavaGlow.value, 0.82, 'CSM uniforms must stay intact');
  assert.equal(rockyShader.uniforms.uTerrainIsVolcanic.value, 1.0, 'must detect volcanic biome');
  assert.equal(rockyShader.uniforms.uTerrainWetSand.value, 0.0, 'volcanic worlds skip wet sand');
  assert.ok(rockyShader.fragmentShader.includes('diffuseColor = csm_DiffuseColor;'));
  assert.ok(rockyShader.fragmentShader.includes('_ptBumpStrength'));

  // 2) Chain with applyGlacierSnowShader
  const glacierMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true });
  applyProceduralPlanetTerrain(glacierMat, glacierDef, { sunUniform, timeUniform });
  applyGlacierSnowShader(glacierMat, { sunUniform, timeUniform });

  const glacierCacheKey = glacierMat.customProgramCacheKey();
  assert.ok(glacierCacheKey.includes('procedural-planet-terrain-v1'));
  assert.ok(glacierCacheKey.includes('glacier-snow-v1'));

  const glacierShader = createStandardShaderPayload();
  glacierMat.onBeforeCompile(glacierShader, null);
  assert.ok(glacierShader.fragmentShader.includes('_ptBumpStrength'));
  assert.ok(glacierShader.fragmentShader.includes('_snowGlintTotal'));
  assert.ok(
    glacierShader.fragmentShader.indexOf('_ptBumpStrength') <
      glacierShader.fragmentShader.indexOf('_snowGlintTotal'),
    'terrain bump must run before glacier snow opaque_fragment pass'
  );

  rockyMat.dispose();
  glacierMat.dispose();
});

test('applyProceduralPlanetTerrain supports all 56 PLANET_DEFS and tunes biome profiles', () => {
  assert.equal(PLANET_DEFS.length, 56, 'expected 56 planets in PLANET_DEFS');
  const sunUniform = { value: new THREE.Vector3(0, 1, 0) };
  const timeUniform = { value: 0 };

  const desertMat = new THREE.MeshStandardMaterial({ vertexColors: true });
  applyProceduralPlanetTerrain(
    desertMat,
    { radius: 24, water: -0.38, seed: 3, palette: PLANET_PALETTES.desert },
    { sunUniform, timeUniform }
  );
  const desertShader = createStandardShaderPayload();
  desertMat.onBeforeCompile(desertShader, null);
  assert.ok(desertShader.uniforms.uTerrainDuneStrength.value > 0.7, 'Desert should have strong dune ripples');
  assert.equal(desertShader.uniforms.uTerrainSnowStrength.value, 0.0, 'Desert should have no snowline');
  desertMat.dispose();

  for (const def of PLANET_DEFS) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    applyProceduralPlanetTerrain(mat, def, { sunUniform, timeUniform });
    assert.ok(mat.customProgramCacheKey().includes('procedural-planet-terrain-v1'));
    mat.dispose();
  }
});

test('createPlanetAtmosphereMaterial builds an additive BackSide Rayleigh/Mie scattering ShaderMaterial', () => {
  const sunUniform = { value: new THREE.Vector3(0.6, 0.7, 0.3).normalize() };
  const def = {
    radius: 26,
    atmoRadius: 32.2,
    palette: PLANET_PALETTES.oceanic,
  };

  const atmoMat = createPlanetAtmosphereMaterial(def, sunUniform);
  assert.ok(atmoMat instanceof THREE.ShaderMaterial);
  assert.equal(atmoMat.side, THREE.BackSide);
  assert.equal(atmoMat.transparent, true);
  assert.equal(atmoMat.depthWrite, false);
  assert.equal(atmoMat.fog, false);
  assert.equal(atmoMat.blending, THREE.AdditiveBlending);

  // Uniform compatibility with PlanetView.js (uSun, k, c) + Rayleigh/Mie scattering uniforms
  assert.equal(atmoMat.uniforms.uSun, sunUniform, 'must bind provided sunUniform directly');
  assert.equal(atmoMat.uniforms.k.value, 1.05);
  assert.equal(atmoMat.uniforms.c.value.getHex(), PLANET_PALETTES.oceanic.horizon);
  assert.ok(atmoMat.uniforms.uSunsetColor.value instanceof THREE.Color);
  assert.ok(atmoMat.uniforms.uRayleighStrength.value > 0.5);
  assert.ok(atmoMat.uniforms.uMieStrength.value > 0.3);
  assert.ok(atmoMat.uniforms.uMieG.value > 0.5 && atmoMat.uniforms.uMieG.value < 0.99);

  // GLSL checks for Rayleigh phase, Henyey-Greenstein Mie forward scatter, twilight reddening, and crisp limb
  assert.ok(atmoMat.vertexShader.includes('vLocalDir = normalize(position);'));
  assert.ok(atmoMat.fragmentShader.includes('rayleighPhase'));
  assert.ok(atmoMat.fragmentShader.includes('miePhase'));
  assert.ok(atmoMat.fragmentShader.includes('twilightCol'));
  assert.ok(atmoMat.fragmentShader.includes('opticalDepth'));

  // Works safely with missing def / plain Vector3 sun input
  const fallbackAtmo = createPlanetAtmosphereMaterial(null, new THREE.Vector3(0, 1, 0));
  assert.ok(fallbackAtmo.uniforms.uSun.value instanceof THREE.Vector3);
  assert.equal(fallbackAtmo.uniforms.k.value, 1.05);

  atmoMat.dispose();
  fallbackAtmo.dispose();
});
