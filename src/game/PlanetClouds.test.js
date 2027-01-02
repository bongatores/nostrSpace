import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BIOME_CLOUD_PROFILES,
  getBiomeCloudProfile,
  generateCloudNoiseBytes,
  getSharedCloudNoiseTexture,
  createPlanetCloudShell,
} from './PlanetClouds.js';

test('BIOME_CLOUD_PROFILES covers all 7 biomes with valid physical ranges', () => {
  const biomes = ['Meadow', 'Ocean', 'Glacier', 'Coral', 'Dune', 'Rust', 'Volcanic'];
  for (const name of biomes) {
    const p = getBiomeCloudProfile(name);
    assert.ok(p.coverage > 0 && p.coverage < 1, `${name} coverage in (0,1)`);
    assert.ok(p.density > 0.5 && p.density <= 2.5, `${name} density valid`);
    assert.ok(p.altMaxFrac > p.altMinFrac, `${name} outer cloud altitude > inner`);
    assert.ok(p.windSpeed > 0, `${name} windSpeed positive`);
  }
  assert.equal(getBiomeCloudProfile('UnknownBiome'), BIOME_CLOUD_PROFILES.Meadow);
});

test('generateCloudNoiseBytes produces deterministic varied 3D RG8 volume data', () => {
  const a = generateCloudNoiseBytes(12);
  const b = generateCloudNoiseBytes(12);
  assert.equal(a.length, 12 * 12 * 12 * 2);
  assert.deepEqual(a, b);
  let minR = 255;
  let maxR = 0;
  let minG = 255;
  let maxG = 0;
  for (let i = 0; i < a.length; i += 2) {
    if (a[i] < minR) minR = a[i];
    if (a[i] > maxR) maxR = a[i];
    if (a[i + 1] < minG) minG = a[i + 1];
    if (a[i + 1] > maxG) maxG = a[i + 1];
  }
  assert.ok(maxR - minR > 40, 'Worley lobe channel has healthy contrast');
  assert.ok(maxG - minG > 40, 'Perlin billow channel has healthy contrast');
});

test('getSharedCloudNoiseTexture returns cached 3D Data3DTexture with RepeatWrapping', () => {
  const t1 = getSharedCloudNoiseTexture(16);
  const t2 = getSharedCloudNoiseTexture(16);
  assert.strictEqual(t1, t2);
  assert.ok(t1 instanceof THREE.Data3DTexture);
  assert.equal(t1.format, THREE.RGFormat);
  assert.equal(t1.wrapS, THREE.RepeatWrapping);
  assert.equal(t1.wrapT, THREE.RepeatWrapping);
  assert.equal(t1.wrapR, THREE.RepeatWrapping);
});

test('createPlanetCloudShell builds a BackSide volumetric shell and rotates sunDir into planet-local space', () => {
  const sunUniform = { value: new THREE.Vector3(1, 0, 0) };
  const timeUniform = { value: 0 };
  const def = {
    radius: 30,
    water: 0.4,
    seed: 42,
    palette: { name: 'Volcanic', horizon: 0xff6a3d },
  };
  const shell = createPlanetCloudShell(def, sunUniform, timeUniform);
  assert.ok(shell.mesh instanceof THREE.Mesh);
  assert.equal(shell.material.side, THREE.BackSide);
  assert.equal(shell.material.transparent, true);
  assert.equal(shell.material.depthWrite, false);
  assert.ok(shell.outerRadius > shell.innerRadius);
  assert.ok(shell.material.uniforms.uEmberGlow.value > 0);
  assert.strictEqual(shell.material.uniforms.uTime, timeUniform);

  // Rotate sunDir by +PI/2 spinAngle around Y: local sun should point along +Z
  shell.syncSun(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const localSun = shell.material.uniforms.uSunDir.value;
  assert.ok(Math.abs(localSun.x) < 1e-5);
  assert.ok(Math.abs(localSun.z - 1) < 1e-5);
});
