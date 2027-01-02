import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BIOME_ALIEN_SPECIES,
  createAlienCreatureVisual,
  getBiomeAlienSpec,
  normalizeAlienBiomeName,
} from './AlienWildlife.js';
import { BIOME_WILDLIFE, PlanetWildlifeManager, classifyNostrWildlife } from './PlanetWildlife.js';
import { clearMaterialCache, setGraphicsTier } from './gfx/index.js';

const EXPECTED_SPECIES_MAP = {
  Meadow: { passive: 'lumen-strider', hostile: 'thorn-stalker' },
  Rust: { passive: 'carapace-drifter', hostile: 'slag-ravager' },
  Glacier: { passive: 'cryo-stag', hostile: 'rime-wraith' },
  Volcanic: { passive: 'magma-shellback', hostile: 'pyro-hound' },
  Amethyst: { passive: 'prism-hopper', hostile: 'void-mantis' },
  Oceanic: { passive: 'tide-manta', hostile: 'abyssal-lurker' },
  Desert: { passive: 'dune-skitterer', hostile: 'sand-wyrm' },
};

function assertValidMeshes(root, label) {
  let meshCount = 0;
  const roles = new Set();
  root.updateMatrixWorld(true);

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    meshCount += 1;
    const geo = obj.geometry;
    assert.ok(geo && geo.isBufferGeometry, `${label}: missing BufferGeometry`);

    const pos = geo.getAttribute('position');
    assert.ok(pos && pos.count > 0, `${label}: empty position attribute`);

    for (const attrName of ['position', 'normal', 'uv', 'color']) {
      const attr = geo.getAttribute(attrName);
      if (!attr) continue;
      const arr = attr.array;
      for (let i = 0; i < arr.length; i += 1) {
        assert.ok(
          Number.isFinite(arr[i]),
          `${label}: non-finite ${attrName}[${i}] = ${arr[i]} on "${obj.name || 'mesh'}"`
        );
      }
    }

    const det = obj.matrixWorld.determinant();
    assert.ok(
      Number.isFinite(det) && det > 0,
      `${label}: expected positive winding determinant on "${obj.name || 'mesh'}", got ${det}`
    );

    if (obj.material) {
      if (obj.material.vertexColors) {
        assert.ok(
          geo.getAttribute('color'),
          `${label}: material has vertexColors=true but geometry lacks color attribute`
        );
      }
      if (obj.material.userData?.gfxRole) {
        roles.add(obj.material.userData.gfxRole);
      }
    }
  });

  assert.ok(meshCount > 0, `${label}: expected at least 1 mesh`);
  return { meshCount, roles };
}

function snapshotTransforms(root) {
  const snap = new Map();
  root.traverse((obj) => {
    snap.set(obj, {
      rx: obj.rotation.x,
      ry: obj.rotation.y,
      rz: obj.rotation.z,
      px: obj.position.x,
      py: obj.position.y,
      pz: obj.position.z,
    });
  });
  return snap;
}

function maxTransformDelta(root, baseline) {
  let maxDelta = 0;
  root.traverse((obj) => {
    const prev = baseline.get(obj);
    if (!prev) return;
    const d = Math.max(
      Math.abs(obj.rotation.x - prev.rx),
      Math.abs(obj.rotation.y - prev.ry),
      Math.abs(obj.rotation.z - prev.rz),
      Math.abs(obj.position.x - prev.px),
      Math.abs(obj.position.y - prev.py),
      Math.abs(obj.position.z - prev.pz)
    );
    if (d > maxDelta) maxDelta = d;
  });
  return maxDelta;
}

describe('AlienWildlife', () => {
  it('covers all 7 canonical biomes plus Dune alias with 14 distinct alien species', () => {
    const biomes = Object.keys(BIOME_WILDLIFE);
    assert.deepEqual(Object.keys(BIOME_ALIEN_SPECIES).sort(), biomes.sort());
    assert.equal(biomes.length, 7);

    const seen = new Set();
    for (const biome of biomes) {
      for (const role of ['passive', 'hostile']) {
        const spec = getBiomeAlienSpec(biome, role);
        assert.equal(spec.species, EXPECTED_SPECIES_MAP[biome][role]);
        assert.equal(typeof spec.name, 'string');
        assert.ok(spec.name.length > 0);
        seen.add(spec.species);
      }
    }
    assert.equal(seen.size, 14, 'Expected 14 unique alien species');

    assert.equal(normalizeAlienBiomeName('Dune'), 'Desert');
    assert.equal(getBiomeAlienSpec('Dune', 'passive').species, 'dune-skitterer');
    assert.equal(getBiomeAlienSpec('Dune', 'hostile').species, 'sand-wyrm');
    assert.equal(normalizeAlienBiomeName('UnknownBiome'), 'Meadow');
  });

  it('builds valid zero-NaN PBR meshes, grounds feet cleanly at y=0, and marks fliers accurately', () => {
    clearMaterialCache();
    setGraphicsTier({ isMobile: false });
    const allGfxRoles = new Set();

    for (const biome of Object.keys(BIOME_ALIEN_SPECIES)) {
      for (const role of ['passive', 'hostile']) {
        const visual = createAlienCreatureVisual(biome, role, { rare: false, scale: 1, phase: 0 });
        assert.equal(visual.pack, 'alien');
        assert.equal(visual.species, EXPECTED_SPECIES_MAP[biome][role]);
        assert.ok(
          visual.materials.length <= 2,
          `${visual.species}: expected <= 2 cloned per-creature materials, got ${visual.materials.length}`
        );

        const { roles } = assertValidMeshes(visual.mesh, `${biome}.${role}(${visual.species})`);
        for (const r of roles) allGfxRoles.add(r);

        visual.mesh.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(visual.mesh);
        const height = box.max.y - box.min.y;

        if (visual.species === 'tide-manta' || visual.species === 'void-mantis') {
          assert.equal(visual.isFlying, true, `${visual.species} should be marked isFlying`);
          assert.ok(
            box.min.y > 0.12 && box.max.y <= 1.25,
            `${visual.species} hover bounds out of range: [${box.min.y.toFixed(3)}, ${box.max.y.toFixed(3)}]`
          );
        } else {
          assert.equal(visual.isFlying, false, `${visual.species} should be grounded`);
          assert.ok(
            Math.abs(box.min.y) < 0.035,
            `${visual.species} feet not grounded near y=0 (minY=${box.min.y.toFixed(4)})`
          );
          assert.ok(
            height >= 0.52 && height <= 1.08,
            `${visual.species} height ${height.toFixed(3)} outside expected [0.52, 1.08]`
          );
        }

        visual.dispose();
      }
    }

    for (const expectedRole of ['ceramicHull', 'paintedMetal', 'carbon', 'plastic', 'crystal', 'emissive']) {
      assert.ok(allGfxRoles.has(expectedRole), `Expected gfx material role "${expectedRole}" across alien roster`);
    }
  });

  it('genuinely animates joints (> 0.1 delta) across walk and chase states and pulses bioluminescence for all 14 species', () => {
    for (const biome of Object.keys(BIOME_ALIEN_SPECIES)) {
      for (const role of ['passive', 'hostile']) {
        const visual = createAlienCreatureVisual(biome, role, { rare: false, scale: 1, phase: 0 });
        const glowMat = visual.materials[1];
        assert.ok(glowMat?.emissive, `${visual.species}: expected pulsing emissive material`);

        // Walk state animation sweep
        const walkStart = snapshotTransforms(visual.mesh);
        let walkPeakDelta = 0;
        let minGlow = Infinity;
        let maxGlow = -Infinity;
        for (let step = 0; step < 30; step += 1) {
          visual.update(0.05, { speed: 2.0, chasing: false, hitFlash: false });
          walkPeakDelta = Math.max(walkPeakDelta, maxTransformDelta(visual.mesh, walkStart));
          minGlow = Math.min(minGlow, glowMat.emissiveIntensity);
          maxGlow = Math.max(maxGlow, glowMat.emissiveIntensity);
        }
        assert.ok(
          walkPeakDelta > 0.15,
          `${visual.species}: walk animation delta ${walkPeakDelta.toFixed(3)} <= 0.15`
        );
        assert.ok(
          maxGlow - minGlow > 0.08,
          `${visual.species}: bioluminescent pulse span ${(maxGlow - minGlow).toFixed(3)} too small`
        );

        // Chase state animation sweep
        const chaseStart = snapshotTransforms(visual.mesh);
        let chasePeakDelta = 0;
        for (let step = 0; step < 30; step += 1) {
          visual.update(0.05, { speed: 4.5, chasing: true, hitFlash: false });
          chasePeakDelta = Math.max(chasePeakDelta, maxTransformDelta(visual.mesh, chaseStart));
        }
        assert.ok(
          chasePeakDelta > 0.2,
          `${visual.species}: chase animation delta ${chasePeakDelta.toFixed(3)} <= 0.2`
        );

        visual.dispose();
      }
    }
  });

  it('applies metallic golden carapace + radiant aura for rare Zap creatures, toggles hit flash cleanly, and disposes safely', () => {
    const rareVisual = createAlienCreatureVisual('Meadow', 'passive', { rare: true, scale: 1.05, phase: 0 });
    const bodyMat = rareVisual.materials[0];
    assert.equal(bodyMat.color.getHex(), 0xffd54f);
    assert.ok(bodyMat.metalness >= 0.65, 'Golden zap carapace should be metallic');
    assert.ok(bodyMat.emissiveIntensity >= 0.3, 'Golden zap carapace should have warm sheen');

    const auraNode = rareVisual.mesh.getObjectByName('golden-zap-aura');
    assert.ok(auraNode, 'Golden zap creature should include radiant crystal aura');
    const auraRot0 = auraNode.rotation.y;
    rareVisual.update(0.05, { speed: 2.0, chasing: false, hitFlash: false });
    assert.ok(auraNode.rotation.y > auraRot0, 'Golden aura should orbit smoothly during update');

    // Hit flash on a normal hostile creature must not corrupt a sibling creature of the same species
    const hostileA = createAlienCreatureVisual('Volcanic', 'hostile', { rare: false, scale: 1, phase: 0 });
    const hostileB = createAlienCreatureVisual('Volcanic', 'hostile', { rare: false, scale: 1, phase: 0 });

    const origBodyHexA = hostileA.materials[0].emissive.getHex();
    const origBodyIntA = hostileA.materials[0].emissiveIntensity;

    hostileA.update(0.016, { speed: 3.5, chasing: true, hitFlash: true });
    assert.ok(hostileA.materials[0].emissiveIntensity > 1.2, 'Hit flash should flare body emissive');
    assert.equal(
      hostileB.materials[0].emissiveIntensity,
      origBodyIntA,
      'Sibling creature must not flash when only hostileA is hit'
    );

    hostileA.update(0.016, { speed: 3.5, chasing: true, hitFlash: false });
    assert.equal(hostileA.materials[0].emissive.getHex(), origBodyHexA, 'Hit flash should restore emissive color');
    assert.equal(hostileA.materials[0].emissiveIntensity, origBodyIntA, 'Hit flash should restore emissive intensity');

    // Dispose cleans owned materials & detaches mesh; sibling remains intact & valid
    const parent = new THREE.Group();
    parent.add(hostileA.mesh);
    hostileA.dispose();
    assert.equal(hostileA.materials.length, 0);
    assert.equal(parent.children.length, 0);
    // Repeated dispose & post-dispose update are safe no-ops
    hostileA.update(0.016, { speed: 2.0, chasing: true, hitFlash: true });
    hostileA.dispose();

    // Sibling still animates and validates cleanly with shared geometries intact
    hostileB.update(0.05, { speed: 3.0, chasing: true, hitFlash: false });
    assertValidMeshes(hostileB.mesh, 'hostileB-after-sibling-dispose');

    rareVisual.dispose();
    hostileB.dispose();
  });

  it('integrates synchronously with PlanetWildlifeManager across all biomes, Dune alias, Zap events, combat, and clear', () => {
    const biomesToTest = [...Object.keys(BIOME_ALIEN_SPECIES), 'Dune'];

    for (const biomeName of biomesToTest) {
      const scene = new THREE.Scene();
      const mgr = new PlanetWildlifeManager(scene);
      const planetDef = {
        id: `planet-${biomeName.toLowerCase()}`,
        radius: 24,
        seed: 77,
        spinAngle: 0,
        amp: 1.4,
        freq: 2.0,
        sea: -0.35,
        position: new THREE.Vector3(0, 0, 0),
        palette: { name: biomeName },
      };

      const zapEvent = { kind: 9735, id: `zap-${biomeName}` };
      const reportEvent = { kind: 1984, id: `report-${biomeName}` };
      assert.equal(classifyNostrWildlife(zapEvent).rare, true);
      assert.equal(classifyNostrWildlife(reportEvent).hostile, true);

      mgr.setActivePlanet(planetDef, [zapEvent, reportEvent], { x: 0, y: 1, z: 0 });
      assert.equal(mgr.creatures.length, 4, `${biomeName}: expected 4 seeded alien creatures`);

      const canonical = normalizeAlienBiomeName(biomeName);
      const expectedPassive = EXPECTED_SPECIES_MAP[canonical].passive;
      const expectedHostile = EXPECTED_SPECIES_MAP[canonical].hostile;

      for (const c of mgr.creatures) {
        assert.ok(c.alienVisual, `${biomeName}: expected synchronous alienVisual`);
        assert.equal(c.alienVisual.pack, 'alien');
        assert.equal(c.parts.bodyGroup.visible, false);
        assert.equal(
          c.species,
          c.hostile ? expectedHostile : expectedPassive,
          `${biomeName}: unexpected species ${c.species}`
        );
      }

      // Advance simulation + verify combat hit flash & kill reward
      mgr.update(0.05, 1000, { playerPos: new THREE.Vector3(0, 25, 0), playerAlive: true });
      const target = mgr.creatures.find((c) => c.hostile) || mgr.creatures[0];
      const hit1 = mgr.damageCreature(target, 1, 1050);
      assert.equal(hit1.killed, false);
      assert.equal(target.flashing, true);

      const killRes = mgr.damageCreature(target, target.hp, 1100);
      assert.equal(killRes.killed, true);
      assert.ok(killRes.alloy > 0 && killRes.score > 0);
      assert.equal(mgr.creatures.length, 3);

      mgr.clear();
      assert.equal(mgr.creatures.length, 0);
      assert.equal(scene.children.length, 0);
    }
  });
});
