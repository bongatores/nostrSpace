import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  computeKerrIscoM,
  createBlackHoleDiskMaterial,
  createBlackHoleHaloMaterial,
  createRelativisticJetMaterial,
} from './BlackHoleShader.js';

test('createBlackHoleDiskMaterial instantiates cleanly with relativistic uniforms and HDR output', () => {
  const mat = createBlackHoleDiskMaterial({
    isCore: true,
    colorInner: 0xffe4b5,
    colorOuter: 0xff5e1a,
    spin: 0.9,
    innerRadius: 20,
    outerRadius: 60,
  });

  assert.ok(mat instanceof THREE.ShaderMaterial);
  assert.equal(mat.fog, false);
  assert.equal(mat.transparent, true);
  assert.equal(mat.depthWrite, false);
  assert.equal(mat.side, THREE.DoubleSide);
  assert.equal(mat.blending, THREE.AdditiveBlending);

  // Required uniforms
  assert.equal(mat.uniforms.uTime.value, 0);
  assert.ok(mat.uniforms.uCamPos.value instanceof THREE.Vector3);
  assert.equal(mat.uniforms.uInner.value, 20);
  assert.equal(mat.uniforms.uOuter.value, 60);
  assert.equal(mat.uniforms.uSpin.value, 0.9);
  assert.equal(mat.uniforms.uIsCore.value, 1.0);
  assert.ok(mat.uniforms.uColorInner.value instanceof THREE.Color);
  assert.ok(mat.uniforms.uColorOuter.value instanceof THREE.Color);

  // Shader features & color management includes
  assert.match(mat.fragmentShader, /uniform vec3 uCamPos;/);
  assert.match(mat.fragmentShader, /#include <tonemapping_fragment>/);
  assert.match(mat.fragmentShader, /#include <colorspace_fragment>/);
  assert.match(mat.fragmentShader, /doppler/);
  assert.match(mat.fragmentShader, /iscoCut/);

  mat.dispose();
});

test('createBlackHoleDiskMaterial applies safe defaults and clamps spin to physical Kerr range', () => {
  const defaultMat = createBlackHoleDiskMaterial();
  assert.equal(defaultMat.uniforms.uSpin.value, 0.82);
  assert.equal(defaultMat.uniforms.uIsCore.value, 0.0);
  assert.equal(defaultMat.fog, false);
  defaultMat.dispose();

  const overSpin = createBlackHoleDiskMaterial({ spin: 2.5 });
  assert.ok(overSpin.uniforms.uSpin.value <= 0.998);
  overSpin.dispose();

  const negSpin = createBlackHoleDiskMaterial({ spin: -1.0 });
  assert.equal(negSpin.uniforms.uSpin.value, 0);
  negSpin.dispose();
});

test('createBlackHoleHaloMaterial instantiates billboard Kerr photon ring + lensed arch shader', () => {
  const mat = createBlackHoleHaloMaterial({
    isCore: true,
    color: 0xff9f43,
    spin: 0.86,
  });

  assert.ok(mat instanceof THREE.ShaderMaterial);
  assert.equal(mat.fog, false);
  assert.equal(mat.transparent, true);
  assert.equal(mat.depthWrite, false);
  assert.equal(mat.side, THREE.DoubleSide);
  assert.equal(mat.blending, THREE.AdditiveBlending);

  assert.equal(mat.uniforms.uTime.value, 0);
  assert.equal(typeof mat.uniforms.uViewTilt.value, 'number');
  assert.equal(mat.uniforms.uSpin.value, 0.86);
  assert.equal(mat.uniforms.uIsCore.value, 1.0);
  assert.ok(mat.uniforms.uColor.value instanceof THREE.Color);
  assert.ok(mat.uniforms.uCamPos.value instanceof THREE.Vector3);

  assert.match(mat.fragmentShader, /uniform float uTime;/);
  assert.match(mat.fragmentShader, /uniform float uViewTilt;/);
  assert.match(mat.fragmentShader, /photonRing/);
  assert.match(mat.fragmentShader, /lensedArch/);
  assert.match(mat.fragmentShader, /#include <tonemapping_fragment>/);
  assert.match(mat.fragmentShader, /#include <colorspace_fragment>/);

  mat.dispose();
});

test('createRelativisticJetMaterial instantiates helical polar jet ShaderMaterial', () => {
  const mat = createRelativisticJetMaterial({ color: 0x7dd3fc });

  assert.ok(mat instanceof THREE.ShaderMaterial);
  assert.equal(mat.fog, false);
  assert.equal(mat.transparent, true);
  assert.equal(mat.depthWrite, false);
  assert.equal(mat.side, THREE.DoubleSide);
  assert.equal(mat.blending, THREE.AdditiveBlending);

  assert.equal(mat.uniforms.uTime.value, 0);
  assert.ok(mat.uniforms.uColor.value instanceof THREE.Color);
  assert.ok(mat.uniforms.uCamPos.value instanceof THREE.Vector3);
  assert.equal(typeof mat.uniforms.uTwist.value, 'number');
  assert.equal(typeof mat.uniforms.uIntensity.value, 'number');

  assert.match(mat.fragmentShader, /uniform float uTime;/);
  assert.match(mat.fragmentShader, /uTwist/);
  assert.match(mat.fragmentShader, /#include <tonemapping_fragment>/);
  assert.match(mat.fragmentShader, /#include <colorspace_fragment>/);

  mat.dispose();
});

test('computeKerrIscoM follows Bardeen-Press-Teukolsky limits (6M at a=0, shrinking toward 1M)', () => {
  const schwarzschild = computeKerrIscoM(0);
  const spinning = computeKerrIscoM(0.82);
  const extremal = computeKerrIscoM(0.998);

  assert.ok(Math.abs(schwarzschild - 6.0) < 1e-6, `expected 6M at a=0, got ${schwarzschild}`);
  assert.ok(spinning > 1.5 && spinning < 4.0, `expected intermediate ISCO at a=0.82, got ${spinning}`);
  assert.ok(extremal > 1.0 && extremal < 1.35, `expected near-1M ISCO at a=0.998, got ${extremal}`);
});
