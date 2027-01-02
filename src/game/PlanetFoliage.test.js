import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  getBiomeTreeGeometries,
  getBiomeWeedGeometries,
  createWeedMaterial,
  getFracturedRockGeometries,
} from './PlanetFoliage.js';

function assertFiniteBuffer(attr, label) {
  assert.ok(attr && attr.count > 0, `${label} must have vertices`);
  for (let i = 0; i < attr.array.length; i += 1) {
    assert.ok(Number.isFinite(attr.array[i]), `${label}[${i}] must be finite`);
  }
}

test('getBiomeTreeGeometries generates cached, normalized, low-vert trees per biome archetype', () => {
  const pine = getBiomeTreeGeometries('Glacier');
  const pineMoss = getBiomeTreeGeometries('Moss');
  const oak = getBiomeTreeGeometries('Meadow');
  const oakBloom = getBiomeTreeGeometries('Bloom');
  const scrub = getBiomeTreeGeometries('Rust');
  const scrubCoral = getBiomeTreeGeometries('Coral');

  // Caching across equivalent archetypes
  assert.strictEqual(pine, pineMoss, 'Glacier and Moss should share cached Pine template');
  assert.strictEqual(oak, oakBloom, 'Meadow and Bloom should share cached Oak template');
  assert.strictEqual(scrub, scrubCoral, 'Rust and Coral should share cached Scrub template');

  // Archetypes are distinct
  assert.notStrictEqual(pine, oak);
  assert.notStrictEqual(oak, scrub);
  assert.notStrictEqual(pine, scrub);

  for (const [name, pair] of [
    ['Pine', pine],
    ['Oak', oak],
    ['Scrub', scrub],
  ]) {
    assert.ok(pair.trunkGeo instanceof THREE.BufferGeometry, `${name} trunkGeo`);
    assert.ok(pair.leafGeo instanceof THREE.BufferGeometry, `${name} leafGeo`);

    assertFiniteBuffer(pair.trunkGeo.attributes.position, `${name} trunk position`);
    assertFiniteBuffer(pair.trunkGeo.attributes.normal, `${name} trunk normal`);
    assertFiniteBuffer(pair.trunkGeo.attributes.color, `${name} trunk color`);

    assertFiniteBuffer(pair.leafGeo.attributes.position, `${name} leaf position`);
    assertFiniteBuffer(pair.leafGeo.attributes.normal, `${name} leaf normal`);
    assertFiniteBuffer(pair.leafGeo.attributes.color, `${name} leaf color`);

    const totalVerts =
      pair.trunkGeo.attributes.position.count + pair.leafGeo.attributes.position.count;
    assert.ok(
      totalVerts <= 2500,
      `${name} total vertex count (${totalVerts}) must be <= 2500 for instancing`
    );

    pair.trunkGeo.computeBoundingBox();
    pair.leafGeo.computeBoundingBox();
    const combined = new THREE.Box3()
      .union(pair.trunkGeo.boundingBox)
      .union(pair.leafGeo.boundingBox);

    assert.ok(
      Math.abs(combined.min.y) < 1e-3,
      `${name} base must sit at y=0, got ${combined.min.y}`
    );
    const height = combined.max.y - combined.min.y;
    assert.ok(
      height >= 2.6 && height <= 3.0,
      `${name} height must be normalized near 2.8u, got ${height}`
    );
  }
});

test('getBiomeWeedGeometries returns cached, normalized, vertex-colored weeds for lush biomes only', () => {
  for (const biome of ['Meadow', 'Moss', 'Bloom', 'Coral']) {
    const weeds = getBiomeWeedGeometries(biome);
    assert.strictEqual(weeds, getBiomeWeedGeometries(biome.toLowerCase()), `${biome} must be cached`);
    assert.ok(
      Array.isArray(weeds) && weeds.length >= 2 && weeds.length <= 3,
      `${biome} should provide 2-3 weed templates, got ${weeds.length}`
    );

    for (let i = 0; i < weeds.length; i += 1) {
      const geo = weeds[i];
      assert.ok(geo instanceof THREE.BufferGeometry, `${biome}[${i}] BufferGeometry`);
      assertFiniteBuffer(geo.attributes.position, `${biome}[${i}] position`);
      assertFiniteBuffer(geo.attributes.normal, `${biome}[${i}] normal`);
      assertFiniteBuffer(geo.attributes.color, `${biome}[${i}] color`);

      geo.computeBoundingBox();
      const minY = geo.boundingBox.min.y;
      const height = geo.boundingBox.max.y - minY;
      assert.ok(Math.abs(minY) < 1e-3, `${biome}[${i}] base must sit at y=0, got ${minY}`);
      assert.ok(
        height >= 0.44 && height <= 0.86,
        `${biome}[${i}] height must be in [0.45, 0.85], got ${height}`
      );
    }
  }

  for (const barren of ['Volcanic', 'Glacier', 'Desert', 'Rust']) {
    const weeds = getBiomeWeedGeometries(barren);
    assert.deepEqual(weeds, [], `${barren} should return no weeds`);
  }
});

test('createWeedMaterial returns double-sided vertex-colored standard material with wind sway hook', () => {
  const sunUniform = { value: new THREE.Vector3(0, 1, 0) };
  const timeUniform = { value: 1.25 };
  const mat = createWeedMaterial(sunUniform, timeUniform);

  assert.ok(mat instanceof THREE.MeshStandardMaterial);
  assert.equal(mat.vertexColors, true);
  assert.equal(mat.side, THREE.DoubleSide);
  assert.equal(mat.roughness, 0.85);
  assert.equal(typeof mat.onBeforeCompile, 'function');
  assert.equal(typeof mat.customProgramCacheKey, 'function');
  assert.ok(mat.customProgramCacheKey().includes('weed-sway'));

  const mockShader = {
    uniforms: {},
    vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}',
    fragmentShader: '#include <common>\nvoid main() {}',
  };
  mat.onBeforeCompile(mockShader, null);
  assert.strictEqual(mockShader.uniforms.uWeedTime, timeUniform);
  assert.strictEqual(mockShader.uniforms.uWeedSunDir, sunUniform);
  assert.ok(mockShader.vertexShader.includes('uniform float uWeedTime;'));
  assert.ok(mockShader.vertexShader.includes('_wGust'));
});

test('getFracturedRockGeometries returns 3 cached, distinct, unit-radius fractured rocks', () => {
  const rocks = getFracturedRockGeometries();
  assert.strictEqual(rocks, getFracturedRockGeometries(), 'rock geometries must be cached');
  assert.equal(rocks.length, 3);

  const signatures = new Set();
  for (let i = 0; i < rocks.length; i += 1) {
    const geo = rocks[i];
    assert.ok(geo instanceof THREE.BufferGeometry, `rock[${i}] must be BufferGeometry`);
    assertFiniteBuffer(geo.attributes.position, `rock[${i}] position`);
    assertFiniteBuffer(geo.attributes.normal, `rock[${i}] normal`);
    assert.ok(geo.index && geo.index.count >= 36, `rock[${i}] must have valid triangle index`);

    geo.computeBoundingBox();
    const center = new THREE.Vector3();
    geo.boundingBox.getCenter(center);
    assert.ok(center.length() < 0.05, `rock[${i}] must be centered near origin, got ${center.length()}`);

    const pos = geo.attributes.position;
    let maxR = 0;
    for (let v = 0; v < pos.count; v += 1) {
      const r = Math.hypot(pos.getX(v), pos.getY(v), pos.getZ(v));
      if (r > maxR) maxR = r;
    }
    assert.ok(
      Math.abs(maxR - 1.0) < 1e-3,
      `rock[${i}] max radius must be normalized to ~1.0, got ${maxR}`
    );

    signatures.add(`${pos.count}:${pos.getX(0).toFixed(4)}:${pos.getY(1).toFixed(4)}`);
  }

  assert.equal(signatures.size, 3, 'all 3 rock variants must be distinct');
});
