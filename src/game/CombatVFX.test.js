import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CombatVFX, createSoftGlowTexture } from './CombatVFX.js';

test('createSoftGlowTexture produces a valid radial soft-glow texture in Node', () => {
  const tex = createSoftGlowTexture(32);
  assert.ok(tex instanceof THREE.Texture);
  assert.ok(tex.image && tex.image.data instanceof Uint8Array);
  const size = tex.image.width;
  assert.equal(size, tex.image.height);
  // Center pixel should be bright opaque white; corner pixel should be transparent
  const centerIdx = (Math.floor(size / 2) * size + Math.floor(size / 2)) * 4;
  const cornerIdx = 0;
  assert.equal(tex.image.data[centerIdx], 255);
  assert.ok(tex.image.data[centerIdx + 3] > 200, 'center alpha should be bright');
  assert.equal(tex.image.data[cornerIdx + 3], 0, 'corner alpha should be transparent');
  tex.dispose();
});

test('CombatVFX instantiates BatchedRenderer and adds it to scene with mobile/desktop caps', () => {
  const scene = new THREE.Scene();
  const desktopVfx = new CombatVFX(scene, { isMobile: false });
  assert.equal(desktopVfx.maxActiveBursts, 24);
  assert.equal(desktopVfx.batchRenderer.parent, scene);
  assert.equal(desktopVfx.activeBurstCount, 0);
  desktopVfx.dispose();

  const mobileVfx = new CombatVFX(scene, { isMobile: true });
  assert.equal(mobileVfx.maxActiveBursts, 12);
  assert.equal(mobileVfx.batchRenderer.parent, scene);
  mobileVfx.dispose();
});

test('spawnExplosion spawns batched core flash + stretched sparks and cleans up after update', () => {
  const scene = new THREE.Scene();
  const vfx = new CombatVFX(scene);

  const pos = new THREE.Vector3(10, 20, -15);
  const burst = vfx.spawnExplosion(pos, 0xff9f1c, 14);
  assert.ok(burst);
  assert.equal(burst.systems.length, 2);
  assert.equal(vfx.activeBurstCount, 1);
  assert.equal(vfx.batchRenderer.systemToBatchIndex.size, 2);
  assert.ok(vfx.batchRenderer.batches.length <= 2, 'should batch into at most 2 GPU batches');

  // Step forward slightly — particles should emit and stay alive
  vfx.update(0.05);
  assert.equal(vfx.activeBurstCount, 1);
  const totalParticles = burst.systems.reduce((sum, s) => sum + s.particleNum, 0);
  assert.ok(totalParticles > 0, 'expected active emitted particles after first update');

  // Advance past maxDuration — burst should be removed and disposed cleanly
  for (let i = 0; i < 12; i += 1) {
    vfx.update(0.1);
  }
  assert.equal(vfx.activeBurstCount, 0);
  assert.equal(vfx.batchRenderer.systemToBatchIndex.size, 0);
  assert.equal(scene.children.length, 1, 'only BatchedRenderer should remain in scene');

  vfx.dispose();
});

test('spawnShipDestruction supports fiery and black-hole variants and cleans up', () => {
  const scene = new THREE.Scene();
  const vfx = new CombatVFX(scene);

  const fiery = vfx.spawnShipDestruction(new THREE.Vector3(0, 0, 0), false);
  const voidBurst = vfx.spawnShipDestruction(new THREE.Vector3(25, -5, 10), true);
  assert.equal(fiery.systems.length, 3);
  assert.equal(voidBurst.systems.length, 3);
  assert.equal(vfx.activeBurstCount, 2);
  assert.equal(vfx.batchRenderer.systemToBatchIndex.size, 6);
  // All 6 systems share 1 BillBoard batch + 1 StretchedBillBoard batch
  assert.equal(vfx.batchRenderer.batches.length, 2);

  vfx.update(0.05);
  assert.equal(vfx.activeBurstCount, 2);

  for (let i = 0; i < 15; i += 1) {
    vfx.update(0.1);
  }
  assert.equal(vfx.activeBurstCount, 0);
  assert.equal(vfx.batchRenderer.systemToBatchIndex.size, 0);

  vfx.dispose();
});

test('spawnImpactSparks and spawnThrusterPuff (normal + boosting) emit and expire cleanly', () => {
  const scene = new THREE.Scene();
  const vfx = new CombatVFX(scene);

  const sparks = vfx.spawnImpactSparks(new THREE.Vector3(1, 2, 3), 0x38f9d7, 6);
  const puffNormal = vfx.spawnThrusterPuff(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -1),
    false
  );
  const puffBoost = vfx.spawnThrusterPuff(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(1, 0, 0),
    true
  );

  assert.ok(sparks && puffNormal && puffBoost);
  assert.equal(vfx.activeBurstCount, 3);

  vfx.update(0.03);
  assert.equal(vfx.activeBurstCount, 3);

  for (let i = 0; i < 6; i += 1) {
    vfx.update(0.1);
  }
  assert.equal(vfx.activeBurstCount, 0);
  assert.equal(vfx.batchRenderer.systemToBatchIndex.size, 0);

  vfx.dispose();
});

test('maxActiveBursts cap evicts oldest bursts cleanly during heavy battles', () => {
  const scene = new THREE.Scene();
  const vfx = new CombatVFX(scene, { isMobile: true }); // cap = 12

  for (let i = 0; i < 20; i += 1) {
    vfx.spawnImpactSparks(new THREE.Vector3(i, 0, 0), 0x38f9d7, 6);
  }

  assert.equal(vfx.activeBurstCount, 12);
  // Each impact spark burst has 2 systems -> 24 active systems in BatchedRenderer
  assert.equal(vfx.batchRenderer.systemToBatchIndex.size, 24);

  vfx.dispose();
});

test('dispose removes BatchedRenderer and all emitters cleanly and is idempotent', () => {
  const scene = new THREE.Scene();
  const vfx = new CombatVFX(scene);

  vfx.spawnExplosion(new THREE.Vector3(0, 0, 0));
  vfx.spawnShipDestruction(new THREE.Vector3(5, 5, 5), true);
  vfx.update(0.016);

  vfx.dispose();
  assert.equal(vfx.disposed, true);
  assert.equal(vfx.activeBurstCount, 0);
  assert.equal(vfx.batchRenderer.systemToBatchIndex.size, 0);
  assert.equal(scene.children.length, 0);

  // Post-dispose calls should be safe no-ops
  assert.equal(vfx.spawnExplosion(new THREE.Vector3(0, 0, 0)), null);
  assert.doesNotThrow(() => vfx.update(0.016));
  assert.doesNotThrow(() => vfx.dispose());
});
