import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { animalLibrary, animalPackFiles, animalSpecies } from 'animajs';
import {
  BIOME_ANIMA_SPECIES,
  clearAnimaWildlifeCache,
  createAnimaCreatureVisual,
  getBiomeAnimaSpec,
  getBiomeRequiredPacks,
  isBiomeWildlifeReady,
  normalizeBiomeName,
  preloadBiomeWildlifePack,
  registerAnimalPackLibrary,
} from './AnimaWildlife.js';
import { BIOME_WILDLIFE, PlanetWildlifeManager } from './PlanetWildlife.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ANIMALS_DIR = path.resolve(__dirname, '../../public/animals');

async function loadLocalPack(pack) {
  const { far } = animalPackFiles(pack);
  const filePath = path.join(ANIMALS_DIR, far);
  const buf = fs.readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(ab, '');
  return animalLibrary(gltf);
}

describe('AnimaWildlife', () => {
  beforeEach(() => {
    clearAnimaWildlifeCache();
  });

  it('covers all 7 biomes with valid, distinct animajs species and packs', () => {
    const expectedBiomes = Object.keys(BIOME_WILDLIFE);
    assert.deepEqual(Object.keys(BIOME_ANIMA_SPECIES).sort(), expectedBiomes.sort());
    assert.equal(expectedBiomes.length, 7);

    const seenSpecies = new Set();
    for (const biome of expectedBiomes) {
      for (const role of ['passive', 'hostile']) {
        const spec = BIOME_ANIMA_SPECIES[biome][role];
        assert.ok(spec, `Missing ${biome}.${role}`);
        assert.ok(Object.hasOwn(animalSpecies, spec.species), `Unknown species ${spec.species}`);
        assert.equal(animalSpecies[spec.species].pack, spec.pack, `Pack mismatch for ${spec.species}`);
        assert.ok(spec.scale > 0 && Number.isFinite(spec.scale), `Invalid scale for ${spec.species}`);
        assert.equal(typeof spec.baseActivity, 'string');
        assert.equal(typeof spec.chaseActivity, 'string');
        assert.equal(typeof spec.tint, 'number');
        seenSpecies.add(spec.species);
      }
    }
    assert.equal(seenSpecies.size, 14, 'Expected 14 distinct species across 7 biomes');
    assert.equal(normalizeBiomeName('Dune'), 'Desert');
    assert.equal(getBiomeAnimaSpec('Dune', 'passive').species, BIOME_ANIMA_SPECIES.Desert.passive.species);
  });

  it('ships all required compact far GLB packs in public/animals under 5 MB total', () => {
    const requiredPacks = new Set();
    for (const biome of Object.keys(BIOME_ANIMA_SPECIES)) {
      for (const pack of getBiomeRequiredPacks(biome)) {
        requiredPacks.add(pack);
      }
    }

    let totalBytes = 0;
    for (const pack of requiredPacks) {
      const { far } = animalPackFiles(pack);
      const filePath = path.join(ANIMALS_DIR, far);
      assert.ok(fs.existsSync(filePath), `Missing GLB file: ${filePath}`);
      const stat = fs.statSync(filePath);
      assert.ok(stat.size > 10_000, `Unexpectedly tiny GLB: ${far}`);
      totalBytes += stat.size;
    }
    assert.ok(totalBytes < 5 * 1024 * 1024, `Total public/animals size ${totalBytes} exceeds 5 MB`);
  });

  it('is a safe no-op in DOM-free Node environments before packs are registered', async () => {
    const result = await preloadBiomeWildlifePack('Meadow');
    assert.ok(Array.isArray(result));
    assert.equal(isBiomeWildlifeReady('Meadow'), false);
    assert.equal(createAnimaCreatureVisual('Meadow', 'passive'), null);
  });

  it('creates, animates, flashes, tints golden, and disposes all 14 biome species', async () => {
    const loadedPacks = new Set();
    for (const biome of Object.keys(BIOME_ANIMA_SPECIES)) {
      for (const pack of getBiomeRequiredPacks(biome)) {
        if (!loadedPacks.has(pack)) {
          const lib = await loadLocalPack(pack);
          registerAnimalPackLibrary(pack, lib);
          loadedPacks.add(pack);
        }
      }
      assert.equal(isBiomeWildlifeReady(biome), true);

      for (const role of ['passive', 'hostile']) {
        const parent = new THREE.Group();
        parent.position.set(12, 24, -8);
        parent.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.9);

        const visual = createAnimaCreatureVisual(biome, role, { rare: false, scale: 1 });
        assert.ok(visual, `Expected visual for ${biome}.${role}`);
        parent.add(visual.mesh);

        // Normal walk/trot/swim/flight update
        visual.update(0.016, { speed: 1.5, chasing: false, hitFlash: false });
        assert.ok(visual.mesh.children.length > 0);

        // Chase + hit flash update
        visual.update(0.016, { speed: 4.4, chasing: true, hitFlash: true });
        for (const mat of visual.materials) {
          if (mat.emissive) {
            assert.ok(mat.emissiveIntensity > 1.0, `Expected hit flash on ${biome}.${role}`);
          }
        }

        // Flash cleared
        visual.update(0.016, { speed: 1.5, chasing: false, hitFlash: false });
        for (const mat of visual.materials) {
          if (mat.emissive) {
            assert.equal(mat.emissive.getHex(), 0x000000, `Expected flash restored on ${biome}.${role}`);
          }
        }

        visual.dispose();
        assert.equal(visual.materials.length, 0);
      }
    }

    // Rare golden zap creature gets golden sheen
    const golden = createAnimaCreatureVisual('Meadow', 'passive', { rare: true, scale: 1.1 });
    assert.ok(golden);
    assert.equal(golden.materials[0].color.getHex(), 0xffd54f);
    assert.ok(golden.materials[0].emissiveIntensity > 0.2);
    golden.dispose();
  });

  it('integrates seamlessly with PlanetWildlifeManager spawn, update, hit, and clear', async () => {
    registerAnimalPackLibrary('deer', await loadLocalPack('deer'));
    registerAnimalPackLibrary('carnivores', await loadLocalPack('carnivores'));

    const scene = new THREE.Scene();
    const mgr = new PlanetWildlifeManager(scene);
    const planetDef = {
      id: 'planet-meadow-test',
      radius: 24,
      seed: 42,
      spinAngle: 0,
      amp: 1.6,
      freq: 2.1,
      sea: -0.38,
      position: new THREE.Vector3(0, 0, 0),
      palette: { name: 'Meadow' },
    };

    mgr.setActivePlanet(planetDef, [], { x: 0, y: 1, z: 0 });
    assert.equal(mgr.creatures.length, 4);
    for (const c of mgr.creatures) {
      assert.ok(c.animaVisual, `Expected animaVisual attached to ${c.name}`);
      assert.equal(c.parts.bodyGroup.visible, false);
    }

    mgr.update(0.016, 1000, { playerPos: new THREE.Vector3(0, 25, 0), playerAlive: true });
    const first = mgr.creatures[0];
    const hitRes = mgr.damageCreature(first, 1, 1050);
    assert.equal(hitRes.killed, false);
    assert.equal(first.flashing, true);

    mgr.clear();
    assert.equal(mgr.creatures.length, 0);
    assert.equal(scene.children.length, 0);
  });
});
