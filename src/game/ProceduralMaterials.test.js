import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fbm2D,
  generateHeightField,
  blurHeightField,
  initSpaceEnvironment,
  getTerrainPBRMaps,
  getHullPBRMaps,
  getCitadelFacadeMaps,
  applyFresnelRim,
  applySubsurfaceScattering,
} from './ProceduralMaterials.js';

test('fbm2D is deterministic, bounded in [0, 1], varied, and strictly tileable', () => {
  const samples = [];
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      const u = x / 16;
      const v = y / 16;
      const a = fbm2D(u, v, { octaves: 4, period: 8, seed: 42 });
      const b = fbm2D(u, v, { octaves: 4, period: 8, seed: 42 });
      assert.equal(a, b, 'fbm2D must be deterministic');
      assert.ok(Number.isFinite(a) && a >= 0 && a <= 1, `out of bounds: ${a}`);
      samples.push(a);

      // Periodic wraparound across +1 and -1 boundaries
      assert.ok(Math.abs(fbm2D(u + 1, v, { octaves: 4, period: 8, seed: 42 }) - a) < 1e-6);
      assert.ok(Math.abs(fbm2D(u, v + 1, { octaves: 4, period: 8, seed: 42 }) - a) < 1e-6);
      assert.ok(Math.abs(fbm2D(u - 1, v - 1, { octaves: 4, period: 8, seed: 42 }) - a) < 1e-6);
    }
  }

  const min = Math.min(...samples);
  const max = Math.max(...samples);
  assert.ok(max - min > 0.15, `expected non-trivial spatial contrast, got span ${max - min}`);
});

test('generateHeightField returns deterministic Float32Array in [0, 1] and varies by seed', () => {
  const a = generateHeightField(32, { octaves: 4, period: 6, seed: 11 });
  const b = generateHeightField(32, { octaves: 4, period: 6, seed: 11 });
  const c = generateHeightField(32, { octaves: 4, period: 6, seed: 99 });

  assert.ok(a instanceof Float32Array);
  assert.equal(a.length, 32 * 32);

  let diffFromOtherSeed = 0;
  for (let i = 0; i < a.length; i += 1) {
    assert.equal(a[i], b[i]);
    assert.ok(Number.isFinite(a[i]) && a[i] >= 0 && a[i] <= 1);
    diffFromOtherSeed += Math.abs(a[i] - c[i]);
  }
  assert.ok(diffFromOtherSeed > 10, 'different seeds should produce distinct heightfields');
});

test('blurHeightField applies tileable 3x3 box blur, preserves mean, smooths spikes, and does not mutate input', () => {
  const size = 8;
  const src = new Float32Array(size * size);
  // Single corner impulse at (0, 0) to verify tileable wraparound on all 4 corners
  src[0] = 1.0;

  const blurred = blurHeightField(src, size, size, 1);
  assert.equal(src[0], 1.0, 'input heightfield must not be mutated');
  assert.equal(src[1], 0.0, 'input heightfield must not be mutated');

  // Corner (0,0) and all 8 wrapped neighbors should equal 1/9
  const expected = 1 / 9;
  const neighbors = [
    [0, 0],
    [1, 0],
    [size - 1, 0],
    [0, 1],
    [1, 1],
    [size - 1, 1],
    [0, size - 1],
    [1, size - 1],
    [size - 1, size - 1],
  ];
  for (const [nx, ny] of neighbors) {
    assert.ok(
      Math.abs(blurred[ny * size + nx] - expected) < 1e-6,
      `wrapped neighbor (${nx},${ny}) expected ${expected}, got ${blurred[ny * size + nx]}`
    );
  }

  // Mean energy is strictly conserved across periodic passes, and variance strictly decreases
  const noisy = generateHeightField(16, { octaves: 4, period: 8, seed: 7 });
  const pass1 = blurHeightField(noisy, 16, 16, 1);
  const pass2 = blurHeightField(noisy, 16, 16, 2);

  const stats = (arr) => {
    let mean = 0;
    for (let i = 0; i < arr.length; i += 1) mean += arr[i];
    mean /= arr.length;
    let variance = 0;
    for (let i = 0; i < arr.length; i += 1) variance += (arr[i] - mean) ** 2;
    return { mean, variance: variance / arr.length };
  };

  const s0 = stats(noisy);
  const s1 = stats(pass1);
  const s2 = stats(pass2);
  assert.ok(Math.abs(s0.mean - s1.mean) < 1e-5);
  assert.ok(Math.abs(s0.mean - s2.mean) < 1e-5);
  assert.ok(s1.variance < s0.variance, 'blur pass 1 should reduce high-frequency variance');
  assert.ok(s2.variance < s1.variance, 'blur pass 2 should further smooth variance');
});

test('PBR map getters and initSpaceEnvironment return null-safe values in Node without DOM', () => {
  assert.deepEqual(getTerrainPBRMaps(), {
    normalMap: null,
    roughnessMap: null,
    aoMap: null,
  });

  assert.deepEqual(getHullPBRMaps(), {
    map: null,
    normalMap: null,
    roughnessMap: null,
    aoMap: null,
  });

  assert.deepEqual(getCitadelFacadeMaps(), {
    map: null,
    emissiveMap: null,
    normalMap: null,
    roughnessMap: null,
  });

  assert.equal(initSpaceEnvironment(null, null), null);
  assert.equal(initSpaceEnvironment({}, {}), null);
});

test('applyFresnelRim and applySubsurfaceScattering chain cleanly with existing onBeforeCompile and cache keys', () => {
  assert.equal(applyFresnelRim(null), null);
  assert.equal(applySubsurfaceScattering(null, null), null);

  const calls = [];
  const mat = {
    needsUpdate: false,
    customProgramCacheKey() {
      return 'baseKey';
    },
    onBeforeCompile(shader) {
      calls.push('base');
      shader.uniforms.uBase = { value: 1 };
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        '#include <common>\nuniform float uBase;'
      );
    },
  };

  const sunUniform = { value: { x: 0.4, y: 0.8, z: 0.2 } };
  applyFresnelRim(mat, { color: 0x93c5fd, intensity: 0.48, power: 3.2 });
  applySubsurfaceScattering(mat, sunUniform, { color: 0x7df9ff, intensity: 0.7, power: 2.6 });

  assert.equal(mat.needsUpdate, true);

  const cacheKey = mat.customProgramCacheKey();
  assert.ok(cacheKey.startsWith('baseKey_'), `expected baseKey preserved, got ${cacheKey}`);
  assert.ok(cacheKey.includes('fresnelRim_93c5fd_0.48_3.2'));
  assert.ok(cacheKey.includes('sss_7df9ff_0.7_2.6'));

  const fakeShader = {
    uniforms: {},
    fragmentShader: '#include <common>\nvoid main() {\nvec3 outgoingLight = vec3(0.0);\n#include <opaque_fragment>\n}',
  };

  mat.onBeforeCompile(fakeShader, {});

  assert.deepEqual(calls, ['base']);
  assert.equal(fakeShader.uniforms.uBase.value, 1);
  assert.equal(fakeShader.uniforms.uRimIntensity.value, 0.48);
  assert.equal(fakeShader.uniforms.uRimPower.value, 3.2);
  assert.ok(fakeShader.uniforms.uRimColor.value);
  assert.equal(fakeShader.uniforms.uSssIntensity.value, 0.7);
  assert.equal(fakeShader.uniforms.uSssPower.value, 2.6);
  assert.strictEqual(fakeShader.uniforms.uSssSunDir, sunUniform, 'live sunUniform reference must be shared');

  // Verify both injected linear HDR outgoingLight contributions before #include <opaque_fragment>
  const opaqueIdx = fakeShader.fragmentShader.indexOf('#include <opaque_fragment>');
  const rimIdx = fakeShader.fragmentShader.indexOf('outgoingLight += uRimColor');
  const sssIdx = fakeShader.fragmentShader.indexOf('outgoingLight += uSssColor');
  assert.ok(opaqueIdx > 0);
  assert.ok(rimIdx > 0 && rimIdx < opaqueIdx, 'Fresnel rim must modify outgoingLight before opaque_fragment');
  assert.ok(sssIdx > 0 && sssIdx < opaqueIdx, 'SSS must modify outgoingLight before opaque_fragment');
});
