import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildPlanetObject, PlanetSystem } from './PlanetView.js';
import { PLANET_DEFS, noise3D, planetHeight } from './planets.js';
import { getBiomeFloraProfile, getFracturedRockGeometries } from './PlanetFoliage.js';

function createStandardShaderPayload() {
  return {
    uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
}

function assertFiniteGeometry(geo, label) {
  assert.ok(geo && geo.isBufferGeometry, `${label}: expected BufferGeometry`);
  const pos = geo.getAttribute('position');
  assert.ok(pos && pos.count > 0, `${label}: missing positions`);
  for (const attrName of ['position', 'normal', 'uv', 'color']) {
    const attr = geo.getAttribute(attrName);
    if (!attr) continue;
    for (let i = 0; i < attr.array.length; i += 1) {
      assert.ok(
        Number.isFinite(attr.array[i]),
        `${label}: non-finite ${attrName}[${i}] = ${attr.array[i]}`
      );
    }
  }
}

function assertFiniteInstancedMatrices(mesh, label) {
  const count = mesh.userData.fullCount ?? mesh.count;
  const mat = new THREE.Matrix4();
  for (let i = 0; i < count; i += 1) {
    mesh.getMatrixAt(i, mat);
    for (let k = 0; k < 16; k += 1) {
      assert.ok(
        Number.isFinite(mat.elements[k]),
        `${label}: non-finite matrix[${i}][${k}] = ${mat.elements[k]}`
      );
    }
  }
}

function assertZeroNaNsInObject(root, label) {
  let meshCount = 0;
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    meshCount += 1;
    assertFiniteGeometry(obj.geometry, `${label}/${obj.name || 'mesh'}`);
    if (obj.isInstancedMesh) {
      assertFiniteInstancedMatrices(obj, `${label}/${obj.name || 'instanced'}`);
    }
  });
  assert.ok(meshCount > 0, `${label}: expected at least one mesh`);
}

test('buildPlanetObject builds smooth sculpted detail-12 orbital terrain with exact planetHeight positions and lazy detail-32 swap', () => {
  const meadowDef = PLANET_DEFS.find((d) => d.palette.name === 'Meadow');
  assert.ok(meadowDef, 'expected a Meadow planet in PLANET_DEFS');

  const sunDir = new THREE.Vector3(0.4, 0.8, 0.4).normalize();
  const planet = buildPlanetObject(meadowDef, sunDir);

  const ground = planet.ground;
  assert.ok(ground && ground.isMesh, 'expected orbital ground mesh');
  assert.equal(ground.userData.detail, 12, 'orbital terrain LOD must be upgraded to detail 12');
  assert.equal(ground.material.flatShading, false, 'terrain material must use smooth shading (flatShading: false)');
  assert.equal(ground.material.vertexColors, true, 'terrain material must keep vertexColors enabled');
  assert.equal(ground.castShadow, false, 'planet terrain must not cast extra shadows');

  const geo = ground.geometry;
  assertFiniteGeometry(geo, 'meadow orbital ground');
  assert.ok(geo.index && geo.index.count === 10140, `detail-12 icosahedron must have 10140 indices (3380 tris), got ${geo.index?.count}`);

  // Verify exact planetHeight() vertex positions (critical constraint for walking/gravity/collision)
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const col = geo.getAttribute('color');
  assert.ok(norm && col, 'terrain geometry must have normal and color attributes');

  const dir = new THREE.Vector3();
  const vN = new THREE.Vector3();
  const triN = new THREE.Vector3();
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();

  for (let i = 0; i < pos.count; i += 1) {
    dir.fromBufferAttribute(pos, i);
    const actualR = dir.length();
    dir.normalize();
    const expectedR = meadowDef.radius + planetHeight(meadowDef, dir);
    assert.ok(
      Math.abs(actualR - expectedR) < 1e-4,
      `vertex ${i} radius (${actualR}) drifted from planetHeight (${expectedR})`
    );

    vN.fromBufferAttribute(norm, i);
    assert.ok(Math.abs(vN.length() - 1) < 1e-3, `vertex ${i} normal must be unit length`);

    for (let c = 0; c < 3; c += 1) {
      const cv = col.array[i * 3 + c];
      assert.ok(cv >= 0 && cv <= 1, `vertex color channel ${cv} must stay in [0, 1]`);
    }
  }

  // Confirm vertex normals are genuinely smooth (differ from flat face normals across non-flat terrain)
  let smoothDifferCount = 0;
  const idx = geo.index;
  for (let t = 0; t < idx.count; t += 3) {
    const i0 = idx.getX(t);
    const i1 = idx.getX(t + 1);
    const i2 = idx.getX(t + 2);
    p0.fromBufferAttribute(pos, i0);
    p1.fromBufferAttribute(pos, i1);
    p2.fromBufferAttribute(pos, i2);
    e1.subVectors(p1, p0);
    e2.subVectors(p2, p0);
    triN.crossVectors(e1, e2).normalize();
    vN.fromBufferAttribute(norm, i0);
    if (vN.dot(triN) < 0.999) smoothDifferCount += 1;
  }
  assert.ok(
    smoothDifferCount > 500,
    `expected welded smooth vertex normals across mountains, only ${smoothDifferCount} triangles differed from flat face normal`
  );

  // Confirm lazy detail-32 hi-res terrain swap triggers on close approach
  planet.update(0.016, meadowDef.atmoRadius * 3.0);
  assert.equal(ground.visible, true, 'orbital detail-12 ground should be visible from orbit');

  planet.update(0.016, meadowDef.atmoRadius * 1.1);
  const hiRes = planet.spinGroup.getObjectByName('planet-ground-hires');
  assert.ok(hiRes && hiRes.isMesh, 'hi-res detail-32 ground mesh must lazily build on approach');
  assert.equal(hiRes.userData.detail, 32);
  assert.equal(hiRes.visible, true);
  assert.equal(ground.visible, false);
  assertFiniteGeometry(hiRes.geometry, 'meadow hires ground');
  assert.equal(hiRes.geometry.index.count, 65340, 'detail-32 icosahedron must have 65340 indices');
});

test('applyPlanetDayNight injects cheap moving cloud shadow dapple and chains cleanly across Meadow, Volcanic, and Glacier', () => {
  const meadowDef = PLANET_DEFS.find((d) => d.palette.name === 'Meadow');
  const volcanicDef = PLANET_DEFS.find((d) => d.palette.name === 'Volcanic');
  const glacierDef = PLANET_DEFS.find((d) => d.palette.name === 'Glacier');
  const sunDir = new THREE.Vector3(1, 0.2, 0.3).normalize();

  for (const [label, def] of [
    ['Meadow', meadowDef],
    ['Volcanic', volcanicDef],
    ['Glacier', glacierDef],
  ]) {
    const planet = buildPlanetObject(def, sunDir);
    const mat = planet.ground.material;
    assert.equal(mat.flatShading, false, `${label}: terrain must be smooth-shaded`);

    const cacheKey = mat.customProgramCacheKey();
    assert.ok(cacheKey.includes('procedural-planet-terrain-v1'), `${label}: missing terrain shader key`);
    assert.ok(cacheKey.includes('planet-daynight-v3'), `${label}: missing day/night distant+local shader key`);
    if (label === 'Glacier') {
      assert.ok(cacheKey.includes('glacier-snow-v1'), 'Glacier: missing snow shader key');
    }

    const shader = createStandardShaderPayload();
    mat.onBeforeCompile(shader, null);

    assert.ok(shader.uniforms.uPlanetSunDir, `${label}: missing uPlanetSunDir uniform`);
    assert.ok(shader.uniforms.uPlanetTime, `${label}: missing uPlanetTime uniform`);
    assert.ok(shader.uniforms.uCloudDapple.value > 0, `${label}: uCloudDapple must be > 0`);
    assert.ok(shader.fragmentShader.includes('_pCloudWave'), `${label}: missing cloud dapple wave`);
    assert.ok(shader.fragmentShader.includes('_pCloudShadow'), `${label}: missing cloud shadow modulation`);
    assert.ok(
      shader.fragmentShader.includes('uCloudDapple * _pDay'),
      `${label}: cloud shadow dapple must be gated to sunlit hemisphere (_pDay)`
    );

    const tBefore = shader.uniforms.uPlanetTime.value;
    planet.update(0.05, def.radius * 4);
    assert.ok(
      shader.uniforms.uPlanetTime.value > tBefore,
      `${label}: uPlanetTime must advance during update() so cloud shadows drift`
    );
  }
});

test('ringed planets use a custom banded ShaderMaterial with Cassini gaps, real-time umbra shadow, and live uSunDir', () => {
  const ringedDef = PLANET_DEFS.find((d) => Boolean(d.ring));
  const plainDef = PLANET_DEFS.find((d) => !d.ring);
  assert.ok(ringedDef && plainDef, 'expected both ringed and non-ringed worlds in PLANET_DEFS');

  const sunDir = new THREE.Vector3(0.2, 0.9, 0.3).normalize();
  const ringedPlanet = buildPlanetObject(ringedDef, sunDir);
  const plainPlanet = buildPlanetObject(plainDef, sunDir);

  assert.equal(plainPlanet.ringMesh, null, 'non-ringed planet should not have a ringMesh');
  assert.ok(ringedPlanet.ringMesh && ringedPlanet.ringMesh.isMesh, 'ringed planet must have ringMesh');
  assert.equal(ringedPlanet.ringMesh.name, 'planet-ring');

  const ringMat = ringedPlanet.ringMesh.material;
  assert.ok(ringMat instanceof THREE.ShaderMaterial, 'ring material must be a custom ShaderMaterial');
  assert.equal(ringMat.transparent, true);
  assert.equal(ringMat.side, THREE.DoubleSide);
  assert.equal(ringMat.depthWrite, false);

  // Uniforms
  assert.ok(ringMat.uniforms.uSunDir?.value instanceof THREE.Vector3, 'ring must expose uSunDir');
  assert.equal(ringMat.uniforms.uPlanetRadius.value, ringedDef.radius);
  assert.equal(ringMat.uniforms.uInnerRadius.value, ringedDef.ring.inner);
  assert.equal(ringMat.uniforms.uOuterRadius.value, ringedDef.ring.outer);

  // GLSL checks for concentric ringlets, Cassini/Encke gaps, exact planet-body umbra shadow, and forward scatter
  const frag = ringMat.fragmentShader;
  for (const snippet of [
    'uSunDir',
    'ringlets',
    'cassiniGap',
    'enckeGap',
    'sunProj',
    'perpDist',
    'umbraShadow',
    'forwardScatter',
    'sunlitRim',
  ]) {
    assert.ok(frag.includes(snippet), `ring fragment shader missing "${snippet}"`);
  }

  // Verify uSunDir stays live when the planet's sun direction changes during update()
  const prevSun = ringMat.uniforms.uSunDir.value.clone();
  const origSunPos = { ...ringedDef.sunPosition };
  try {
    ringedDef.sunPosition = {
      x: ringedDef.position.x + 100,
      y: ringedDef.position.y + 50,
      z: ringedDef.position.z - 200,
    };
    ringedPlanet.update(0.016, ringedDef.radius * 5);
    const updatedSun = ringMat.uniforms.uSunDir.value;
    assert.ok(Math.abs(updatedSun.length() - 1) < 1e-4, 'uSunDir must stay normalized');
    assert.ok(updatedSun.distanceTo(prevSun) > 0.01, 'ring uSunDir must update in real time');
  } finally {
    ringedDef.sunPosition = origSunPos;
  }

  assertFiniteGeometry(ringedPlanet.ringMesh.geometry, 'planet-ring');
});

test('surface details feature multi-spire crystal clusters, all 3 GeoloJS rock pools, clustered scattering, and distance thinning', () => {
  const meadowDef = PLANET_DEFS.find((d) => d.palette.name === 'Meadow');
  const sunDir = new THREE.Vector3(0.5, 0.7, 0.4).normalize();
  const planet = buildPlanetObject(meadowDef, sunDir);
  planet.ensureDetails();

  assertZeroNaNsInObject(planet.group, 'Meadow full details');

  // 1) Multi-spire crystal clusters using gfx materialFactory 'crystal' + SSS + Fresnel rim
  const crystalMesh = planet.spinGroup.getObjectByName('planet-crystals');
  assert.ok(crystalMesh && crystalMesh.isInstancedMesh, 'expected planet-crystals InstancedMesh');
  assert.ok(crystalMesh.count > 0, 'expected placed crystal cluster instances');
  assert.ok(
    crystalMesh.geometry.getAttribute('position').count >= 200,
    'crystal cluster must be multi-spire geometry, not a 24-vert octahedron placeholder'
  );
  assert.ok(
    crystalMesh.geometry.getAttribute('color'),
    'crystal cluster geometry must include baked vertex colors'
  );
  assert.equal(crystalMesh.material.userData.gfxRole, 'crystal');
  assert.equal(crystalMesh.material.vertexColors, true);

  const gemShader = createStandardShaderPayload();
  crystalMesh.material.onBeforeCompile(gemShader, null);
  assert.ok(gemShader.fragmentShader.includes('_sssBacklit'), 'crystal material must keep SSS');
  assert.ok(gemShader.fragmentShader.includes('_fresnelRimFactor'), 'crystal material must keep Fresnel rim');

  // Mining node visual sync & respawn API compatibility
  assert.equal(planet.miningNodes.length, crystalMesh.count);
  const firstNode = planet.miningNodes[0];
  firstNode.depletedUntil = Date.now() + 10000;
  planet.syncMiningNodeVisual(firstNode, Date.now());
  assert.equal(firstNode._visualHidden, true);
  planet.updateMiningRespawns(firstNode.depletedUntil + 100);
  assert.equal(firstNode._visualHidden, false);
  assert.equal(firstNode.hp, firstNode.maxHp);

  // 2) All 3 GeoloJS fractured rock variants across 3 InstancedMesh pools (14-16 each)
  const rocksGroup = planet.spinGroup.getObjectByName('planet-rocks');
  assert.ok(rocksGroup, 'expected planet-rocks group');
  assert.equal(rocksGroup.children.length, 3, 'expected 3 fractured rock InstancedMesh pools');

  const fracturedTemplates = getFracturedRockGeometries();
  const seenGeos = new Set();
  const rockFullCounts = [];
  for (let i = 0; i < 3; i += 1) {
    const rMesh = rocksGroup.children[i];
    assert.ok(rMesh.isInstancedMesh, `rock pool ${i} must be InstancedMesh`);
    assert.strictEqual(rMesh.geometry, fracturedTemplates[i], `rock pool ${i} must use GeoloJS variant ${i}`);
    seenGeos.add(rMesh.geometry);
    const fullCount = rMesh.userData.fullCount;
    assert.ok(
      fullCount >= 14 && fullCount <= 16,
      `rock pool ${i} expected 14-16 instances, got ${fullCount}`
    );
    rockFullCounts.push(fullCount);

    assert.equal(rMesh.material.userData.gfxRole, 'rock');
    assert.equal(rMesh.material.flatShading, true);
  }
  assert.equal(seenGeos.size, 3, 'all 3 fractured rock geometries must be distinct');

  // Verify rockMat chains applySurfaceDetail + applyPlanetDayNight
  const rockShader = createStandardShaderPayload();
  rocksGroup.children[0].material.onBeforeCompile(rockShader, null);
  assert.ok(rockShader.fragmentShader.includes('_gfxMacroN'), 'rockMat must include gfx surface detail');
  assert.ok(rockShader.fragmentShader.includes('uPlanetSunDir'), 'rockMat must chain applyPlanetDayNight');
  assert.ok(rockShader.fragmentShader.includes('_pCloudShadow'), 'rockMat must include cloud shadow dapple');

  // Verify rocks have varied boulder scales & tilts
  const m0 = new THREE.Matrix4();
  const m1 = new THREE.Matrix4();
  const s0 = new THREE.Vector3();
  const s1 = new THREE.Vector3();
  const q0 = new THREE.Quaternion();
  const q1 = new THREE.Quaternion();
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  rocksGroup.children[0].getMatrixAt(0, m0);
  rocksGroup.children[0].getMatrixAt(1, m1);
  m0.decompose(p0, q0, s0);
  m1.decompose(p1, q1, s1);
  assert.ok(
    Math.abs(s0.x - s0.y) > 1e-3 || Math.abs(s0.x - s1.x) > 1e-3,
    'boulders must have varied non-uniform scales'
  );

  // 3) 3D noise-clustered placement for trees, rocks, and weeds
  const trees = planet.surfaceProps.filter((p) => p.kind === 'tree');
  const rocks = planet.surfaceProps.filter((p) => p.kind === 'rock');
  assert.ok(trees.length >= 40, `expected healthy tree count, got ${trees.length}`);
  assert.equal(
    rocks.length,
    rockFullCounts[0] + rockFullCounts[1] + rockFullCounts[2],
    'all rock pool instances must be registered in surfaceProps for walking collision'
  );

  const meanTreeGrove =
    trees.reduce(
      (acc, p) => acc + noise3D(p.dir.x * 3.1, p.dir.y * 3.1, p.dir.z * 3.1, meadowDef.seed + 53),
      0
    ) / trees.length;
  assert.ok(
    meanTreeGrove > 0.18,
    `trees must cluster in noise3D groves (mean > 0.18), got ${meanTreeGrove.toFixed(3)}`
  );

  const meanRockScree =
    rocks.reduce((acc, p) => {
      const grove = noise3D(p.dir.x * 3.1, p.dir.y * 3.1, p.dir.z * 3.1, meadowDef.seed + 53);
      const scree =
        noise3D(p.dir.x * 3.6, p.dir.y * 3.6, p.dir.z * 3.6, meadowDef.seed + 89) - grove * 0.2;
      return acc + scree;
    }, 0) / rocks.length;
  assert.ok(
    meanRockScree > 0.18,
    `rocks must cluster in noise3D scree fields (mean > 0.18), got ${meanRockScree.toFixed(3)}`
  );

  // 4) Distance-based instanced thinning on weedsGroup and rocksGroup
  const weedsGroup = planet.spinGroup.getObjectByName('planet-weeds');
  assert.ok(weedsGroup && weedsGroup.children.length >= 2, 'Meadow planet must build weedsGroup');
  const weedFullCounts = weedsGroup.children.map((m) => m.userData.fullCount);
  assert.ok(weedFullCounts.every((c) => c > 10), 'weeds pools must be populated');

  const R = meadowDef.radius;

  // Walking on surface (< 1.9R): 100% full count, visible
  planet.update(0.016, R * 1.15);
  assert.equal(weedsGroup.visible, true);
  assert.equal(rocksGroup.visible, true);
  weedsGroup.children.forEach((m, i) => assert.equal(m.count, weedFullCounts[i]));
  rocksGroup.children.forEach((m, i) => assert.equal(m.count, rockFullCounts[i]));

  // Midpoint of medium orbit (2.7R, halfway between 1.9R and 3.5R): ~72.5%
  planet.update(0.016, R * 2.7);
  assert.equal(weedsGroup.visible, true);
  assert.equal(rocksGroup.visible, true);
  weedsGroup.children.forEach((m, i) => {
    const expected = Math.max(1, Math.round(weedFullCounts[i] * 0.725));
    assert.equal(m.count, expected, `weed pool ${i} should thin to ~72.5% at 2.7R`);
  });
  rocksGroup.children.forEach((m, i) => {
    const expected = Math.max(1, Math.round(rockFullCounts[i] * 0.725));
    assert.equal(m.count, expected, `rock pool ${i} should thin to ~72.5% at 2.7R`);
  });

  // Outer edge of medium orbit (3.49R): ~45%
  planet.update(0.016, R * 3.49);
  assert.equal(weedsGroup.visible, true);
  assert.equal(rocksGroup.visible, true);
  weedsGroup.children.forEach((m, i) => {
    const ratio = m.count / weedFullCounts[i];
    assert.ok(ratio >= 0.4 && ratio <= 0.52, `weed pool ${i} ratio at 3.49R should be ~0.45, got ${ratio}`);
  });
  rocksGroup.children.forEach((m, i) => {
    const ratio = m.count / rockFullCounts[i];
    assert.ok(ratio >= 0.4 && ratio <= 0.52, `rock pool ${i} ratio at 3.49R should be ~0.45, got ${ratio}`);
  });

  // Beyond 3.5R: hidden and count === 0
  planet.update(0.016, R * 3.6);
  assert.equal(weedsGroup.visible, false);
  assert.equal(rocksGroup.visible, false);
  weedsGroup.children.forEach((m) => assert.equal(m.count, 0));
  rocksGroup.children.forEach((m) => assert.equal(m.count, 0));

  // Returning to surface restores 100% full counts immediately
  planet.update(0.016, R * 1.1);
  assert.equal(weedsGroup.visible, true);
  assert.equal(rocksGroup.visible, true);
  weedsGroup.children.forEach((m, i) => assert.equal(m.count, weedFullCounts[i]));
  rocksGroup.children.forEach((m, i) => assert.equal(m.count, rockFullCounts[i]));
});

test('PlanetSystem builds all 56 PLANET_DEFS cleanly with zero NaNs and compatible public API', () => {
  const scene = new THREE.Scene();
  const sys = new PlanetSystem(scene);
  assert.equal(sys.defs.length, 56);
  assert.equal(sys.items.length, 56);
  assert.equal(scene.children.length, 56);

  // Spot-check props & mining APIs across diverse biomes (Meadow, Rust, Glacier, Ringed Volcanic/etc.)
  for (const idx of [0, 1, 2, 3]) {
    const def = sys.defs[idx];
    const props = sys.getSurfaceProps(def.id);
    const nodes = sys.getMiningNodes(def.id);
    assert.ok(props.length > 50, `${def.name}: expected populated surfaceProps`);
    assert.ok(nodes.length > 0, `${def.name}: expected populated miningNodes`);
    assertZeroNaNsInObject(sys.items[idx].group, def.name);
  }

  // Update tick across the entire 56-planet galaxy
  sys.update(0.016, new THREE.Vector3(0, 0, 0));
});

test('distant planets are immune to scene atmospheric fog and switch cleanly to zero-draw-call distant clouds/limb shading', () => {
  const meadowDef = PLANET_DEFS.find((d) => d.palette.name === 'Meadow');
  const volcanicDef = PLANET_DEFS.find((d) => d.palette.name === 'Volcanic');
  const sunDir = new THREE.Vector3(0.4, 0.8, 0.4).normalize();

  for (const def of [meadowDef, volcanicDef]) {
    const planet = buildPlanetObject(def, sunDir);
    assert.equal(planet.ground.material.fog, false, `${def.name}: ground must disable global scene fog`);
    assert.equal(planet.waterMat.fog, false, `${def.name}: ocean must disable global scene fog`);

    const shader = createStandardShaderPayload();
    planet.ground.material.onBeforeCompile(shader, null);
    assert.ok(shader.fragmentShader.includes('uDistantBlend'), 'terrain shader must inject distant cloud/phase blend');
    assert.ok(shader.fragmentShader.includes('uLocalFogDensity'), 'terrain shader must inject local-only aerial fog');
    assert.ok(!shader.fragmentShader.includes('_pLocalFogDensity'), 'no typo uniform name');

    // Distant view: zero local fog, full distant blend (swirling cloud belts + parent-star lighting)
    planet.update(0.016, 1200);
    assert.equal(planet.waterMat.uniforms.uLocalFogDensity.value, 0);
    assert.equal(planet.waterMat.uniforms.uDistantBlend.value, 1);

    // Standing on surface: local fog active, distant blend smoothly off (real volumetric clouds active)
    const surfPos = new THREE.Vector3(
      def.position.x,
      def.position.y + def.radius + 1.0,
      def.position.z
    );
    planet.update(0.016, def.radius + 1.0, surfPos);
    assert.ok(planet.waterMat.uniforms.uLocalFogDensity.value > 0.001);
    assert.equal(planet.waterMat.uniforms.uDistantBlend.value, 0);
  }
});

test('climate-accurate planet flora respects slope limits and matches each biome climate', () => {
  const sunDir = new THREE.Vector3(0.4, 0.8, 0.4).normalize();
  const biomes = ['Meadow', 'Rust', 'Glacier', 'Volcanic', 'Amethyst', 'Oceanic', 'Desert'];

  for (const biome of biomes) {
    const def = PLANET_DEFS.find((d) => d.palette.name === biome);
    assert.ok(def, `expected a ${biome} planet in PLANET_DEFS`);

    const profile = getBiomeFloraProfile(biome);
    const planet = buildPlanetObject(def, sunDir);
    planet.ensureDetails();

    const leafMesh = planet.spinGroup.getObjectByName('planet-tree-leaves');
    assert.ok(leafMesh && leafMesh.isInstancedMesh, `${biome}: missing planet-tree-leaves`);
    assert.equal(leafMesh.userData.floraArchetype, profile.archetype);

    const floraProps = planet.surfaceProps.filter((p) => p.kind === 'tree');
    assert.ok(floraProps.length > 0, `${biome}: expected at least some climate flora placed`);
    for (const prop of floraProps) {
      assert.ok(
        prop.slope <= profile.maxSlope + 1e-6,
        `${biome}: flora placed on too-steep slope ${prop.slope.toFixed(3)} > ${profile.maxSlope}`
      );
    }

    if (profile.emissiveIntensity > 0) {
      assert.ok(
        leafMesh.material.emissiveIntensity > 0,
        `${biome}: expected emissive glow on flora canopy`
      );
    }
    if (!profile.tintCanopyWithPalette) {
      assert.equal(
        leafMesh.material.color.getHex(),
        0xffffff,
        `${biome}: non-tinted biome flora must keep white base color for climate vertex colors`
      );
    }
  }
});
