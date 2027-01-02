import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createRockyPlanetMaterial,
  createEnergyShieldMaterial,
} from './SurfaceShaders.js';

function createStandardShaderPayload() {
  return {
    uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
}

test('createRockyPlanetMaterial preserves MeshStandardMaterial PBR properties and uniforms', () => {
  const normalMap = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  const roughnessMap = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  const aoMap = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const normalScale = new THREE.Vector2(0.62, 0.62);
  const timeUniform = { value: 4.25 };

  const mat = createRockyPlanetMaterial(
    {
      vertexColors: true,
      flatShading: true,
      roughness: 0.96,
      metalness: 0.05,
      envMapIntensity: 0.55,
      normalMap,
      normalScale,
      roughnessMap,
      aoMap,
      aoMapIntensity: 0.52,
    },
    {
      cliffColor: 0x6b4232,
      strataColor: 0x9c6b52,
      strataScale: 2.1,
      lavaGlow: 0,
      timeUniform,
    }
  );

  assert.equal(mat.isMeshStandardMaterial, true);
  assert.equal(mat.type, 'MeshStandardMaterial');
  assert.equal(mat.vertexColors, true);
  assert.equal(mat.flatShading, true);
  assert.equal(mat.roughness, 0.96);
  assert.equal(mat.metalness, 0.05);
  assert.equal(mat.envMapIntensity, 0.55);
  assert.equal(mat.normalMap, normalMap);
  assert.equal(mat.roughnessMap, roughnessMap);
  assert.equal(mat.aoMap, aoMap);
  assert.equal(mat.aoMapIntensity, 0.52);

  assert.equal(mat.uniforms.uTime, timeUniform, 'must bind provided timeUniform by reference');
  assert.equal(mat.uniforms.uStrataScale.value, 2.1);
  assert.equal(mat.uniforms.uLavaGlow.value, 0);
  assert.equal(mat.uniforms.uCliffColor.value.getHex(), 0x6b4232);
  assert.equal(mat.uniforms.uStrataColor.value.getHex(), 0x9c6b52);

  mat.dispose();
  normalMap.dispose();
  roughnessMap.dispose();
  aoMap.dispose();
});

test('createRockyPlanetMaterial supports lavaGlow = 0 vs lavaGlow > 0 and patches THREE.ShaderLib.standard cleanly', () => {
  const calmMat = createRockyPlanetMaterial();
  const volcanicMat = createRockyPlanetMaterial(
    { flatShading: true },
    { lavaGlow: 0.85, strataScale: 1.9 }
  );

  assert.equal(calmMat.vertexColors, true, 'defaults to vertexColors: true');
  assert.equal(calmMat.uniforms.uLavaGlow.value, 0);
  assert.equal(volcanicMat.uniforms.uLavaGlow.value, 0.85);
  assert.equal(
    calmMat.customProgramCacheKey(),
    volcanicMat.customProgramCacheKey(),
    'shares compiled program cache key across rocky planets via uLavaGlow uniform'
  );

  const shader = createStandardShaderPayload();
  volcanicMat.onBeforeCompile(shader, null);

  assert.equal(shader.uniforms.uLavaGlow.value, 0.85);
  assert.equal(shader.uniforms.uStrataScale.value, 1.9);

  // Vertex shader varyings and preserved begin_vertex for downstream hooks
  assert.ok(shader.vertexShader.includes('varying vec3 vRockObjPos;'));
  assert.ok(shader.vertexShader.includes('varying vec3 vRockObjNormal;'));
  assert.ok(shader.vertexShader.includes('vRockObjPos = position;'));
  assert.ok(shader.vertexShader.includes('vRockObjNormal = normal;'));
  assert.ok(shader.vertexShader.includes('#include <begin_vertex>'));

  // Fragment shader CSM patches for diffuse, roughness, emissive + vertex color & roughnessMap preservation
  assert.ok(shader.fragmentShader.includes('diffuseColor = csm_DiffuseColor;'));
  assert.ok(shader.fragmentShader.includes('roughnessFactor = csm_Roughness;'));
  assert.ok(shader.fragmentShader.includes('vec3 totalEmissiveRadiance = csm_Emissive;'));
  assert.ok(shader.fragmentShader.includes('csm_DiffuseColor *= vColor;'));
  assert.ok(shader.fragmentShader.includes('texture2D( roughnessMap, vRoughnessMapUv ).g'));
  assert.ok(shader.fragmentShader.includes('if (uLavaGlow > 0.001)'));
  assert.ok(shader.fragmentShader.includes('#include <tonemapping_fragment>'));

  calmMat.dispose();
  volcanicMat.dispose();
});

test('createEnergyShieldMaterial configures additive PBR transparency, uImpact, and hex/Fresnel/scanline GLSL', () => {
  const timeUniform = { value: 9.5 };
  const shield = createEnergyShieldMaterial({
    color: 0x38e8ff,
    opacity: 0.34,
    timeUniform,
  });

  assert.equal(shield.isMeshStandardMaterial, true);
  assert.equal(shield.type, 'MeshStandardMaterial');
  assert.equal(shield.transparent, true);
  assert.equal(shield.depthWrite, false);
  assert.equal(shield.side, THREE.DoubleSide);
  assert.equal(shield.blending, THREE.AdditiveBlending);
  assert.equal(shield.opacity, 0.34);
  assert.equal(shield.color.getHex(), 0x38e8ff);

  assert.equal(shield.uniforms.uTime, timeUniform, 'must bind provided timeUniform by reference');
  assert.equal(shield.uniforms.uOpacity.value, 0.34);
  assert.equal(shield.uniforms.uShieldColor.value.getHex(), 0x38e8ff);
  assert.equal(shield.uniforms.uImpact.value, 0);

  shield.uniforms.uImpact.value = 0.9;
  assert.equal(shield.uniforms.uImpact.value, 0.9);

  const shader = createStandardShaderPayload();
  shield.onBeforeCompile(shader, null);

  assert.equal(shader.uniforms.uImpact.value, 0.9);
  assert.equal(shader.uniforms.uTime, timeUniform);
  assert.ok(shader.vertexShader.includes('varying vec3 vShieldObjPos;'));
  assert.ok(shader.vertexShader.includes('varying vec3 vShieldViewNormal;'));
  assert.ok(shader.fragmentShader.includes('_shieldHexGrid'));
  assert.ok(shader.fragmentShader.includes('fresnel'));
  assert.ok(shader.fragmentShader.includes('scanLines'));
  assert.ok(shader.fragmentShader.includes('uImpact'));
  assert.ok(shader.fragmentShader.includes('diffuseColor = csm_DiffuseColor;'));
  assert.ok(shader.fragmentShader.includes('vec3 totalEmissiveRadiance = csm_Emissive;'));
  assert.ok(shader.fragmentShader.includes('roughnessFactor = csm_Roughness;'));

  const cloned = shield.clone();
  assert.equal(cloned.isMeshStandardMaterial, true);
  assert.equal(cloned.transparent, true);
  assert.equal(cloned.blending, THREE.AdditiveBlending);

  cloned.dispose();
  shield.dispose();
});
