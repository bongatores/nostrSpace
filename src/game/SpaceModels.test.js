import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildPlayerShipModel,
  buildEnemyShipModel,
  buildSpaceStationModel,
} from './SpaceModels.js';

function assertNoNaNGeometry(root, label) {
  let meshCount = 0;
  let vertexCount = 0;
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    meshCount += 1;
    const geo = obj.geometry;
    assert.ok(geo && geo.isBufferGeometry, `${label}: mesh missing BufferGeometry`);
    assert.ok(
      obj.material?.userData?.gfxRole,
      `${label}: mesh "${obj.name || 'unnamed'}" material should come from gfx/materialFactory`
    );

    const posAttr = geo.getAttribute('position');
    assert.ok(posAttr && posAttr.count > 0, `${label}: mesh missing position attribute`);
    vertexCount += posAttr.count;

    if (obj.material.vertexColors) {
      assert.ok(
        geo.getAttribute('color'),
        `${label}: mesh "${obj.name || 'unnamed'}" uses vertexColors without a color attribute`
      );
    }

    for (const attrName of ['position', 'normal', 'uv', 'color']) {
      const attr = geo.getAttribute(attrName);
      if (!attr) continue;
      const arr = attr.array;
      for (let i = 0; i < arr.length; i += 1) {
        assert.ok(
          Number.isFinite(arr[i]),
          `${label}: non-finite ${attrName} value (${arr[i]}) on mesh "${obj.name || 'unnamed'}" at index ${i}`
        );
      }
    }
  });
  assert.ok(meshCount > 0, `${label}: expected at least one mesh`);
  return { meshCount, vertexCount };
}

function measureBounds(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  return { box, size };
}

test('buildPlayerShipModel builds Valkyrie-class interceptor with PBR canopy, hooks, batched draw calls, and zero NaNs', () => {
  const ship = buildPlayerShipModel({ accentHex: 0x38bdf8, withLandingGear: true });
  assert.equal(ship.group.name, 'player_starship');
  assert.equal(typeof ship.setLandingGear, 'function');
  assert.equal(ship.gearValue, 0);

  const { meshCount, vertexCount } = assertNoNaNGeometry(ship.group, 'player_starship');
  assert.ok(
    meshCount <= 35,
    `Expected batched Valkyrie draw-call budget <= 35 meshes, got ${meshCount}`
  );
  assert.ok(
    vertexCount >= 10000,
    `Expected rich multi-part Valkyrie geometry after static batching, got ${vertexCount} vertices`
  );

  // Check userData hooks
  const ud = ship.group.userData;
  assert.equal(ud.shipClass, 'valkyrie');
  assert.deepEqual(ud.forwardAxis.toArray(), [0, 0, 1]);
  assert.ok(ud.canopyMesh && ud.canopyMesh.isMesh, 'canopyMesh should be a Mesh');
  assert.ok(
    ud.canopyMesh.material instanceof THREE.MeshPhysicalMaterial,
    'canopyGlass should use MeshPhysicalMaterial'
  );
  assert.equal(ud.canopyMesh.material.clearcoat, 1.0);
  assert.ok(ud.canopyMesh.material.roughness <= 0.12);
  assert.equal(ud.weaponMuzzles.length, 4, 'Expected 4 wingtip twin laser cannon muzzles');
  assert.equal(ud.thrusterNozzles.length, 2, 'Expected 2 gimbaled ion engine nozzles');
  assert.ok(ud.navLights.port && ud.navLights.starboard);
  assert.ok(ud.navLights.strobes.length >= 3);

  // Verify engine nozzles align closely with MainScene.js plumeOffsets (±0.28, -0.28, -0.95)
  ship.group.updateMatrixWorld(true);
  const nozzlePositions = ud.thrusterNozzles.map((m) => {
    const v = new THREE.Vector3();
    m.getWorldPosition(v);
    return v;
  });
  nozzlePositions.sort((a, b) => a.x - b.x);
  assert.ok(Math.abs(nozzlePositions[0].x - -0.28) < 0.03);
  assert.ok(Math.abs(nozzlePositions[1].x - 0.28) < 0.03);
  assert.ok(Math.abs(nozzlePositions[0].y - -0.26) < 0.04);
  assert.ok(Math.abs(nozzlePositions[0].z - -0.93) < 0.06);

  // Check retracted bounding box (gear hidden at 0)
  const gearGroup = ship.group.getObjectByName('landing_gear');
  assert.ok(gearGroup, 'landing_gear child should exist');
  assert.equal(gearGroup.visible, false);

  const retracted = measureBounds(ship.group);
  assert.ok(retracted.size.x >= 2.2 && retracted.size.x <= 2.8, `Player wingspan out of range: ${retracted.size.x}`);
  assert.ok(retracted.size.z >= 2.4 && retracted.size.z <= 2.9, `Player length out of range: ${retracted.size.z}`);
  assert.ok(retracted.size.y >= 0.5 && retracted.size.y <= 1.0, `Player height out of range: ${retracted.size.y}`);

  // Animate landing gear smoothly from 0 -> 0.5 -> 1
  ship.setLandingGear(0.5);
  assert.equal(ship.gearValue, 0.5);
  assert.equal(gearGroup.visible, true);

  ship.setLandingGear(1.0);
  assert.equal(ship.gearValue, 1.0);
  assert.equal(gearGroup.visible, true);
  const extended = measureBounds(ship.group);
  assert.ok(
    Math.abs(extended.box.min.y - -0.68) < 0.02,
    `Extended landing gear pad bottom should sit at y ≈ -0.68, got ${extended.box.min.y}`
  );

  // Clamp invalid/out-of-range inputs safely
  ship.setLandingGear(NaN);
  assert.equal(ship.gearValue, 0);
  assert.equal(gearGroup.visible, false);
});

test('buildPlayerShipModel supports withLandingGear: false and custom accentHex', () => {
  const remote = buildPlayerShipModel({ accentHex: 0xf472b6, withLandingGear: false });
  assert.equal(remote.group.getObjectByName('landing_gear'), undefined);
  assert.equal(typeof remote.setLandingGear, 'function');
  remote.setLandingGear(1);
  const { meshCount } = assertNoNaNGeometry(remote.group, 'remote_player_starship');
  assert.ok(
    meshCount <= 22,
    `Expected gearless Valkyrie draw-call budget <= 22 meshes, got ${meshCount}`
  );
});

test('buildEnemyShipModel builds Wraith-class twin-boom obsidian raider with batched draw calls and zero NaNs', () => {
  const enemy = buildEnemyShipModel();
  assert.equal(enemy.group.name, 'enemy_interceptor');

  const { meshCount, vertexCount } = assertNoNaNGeometry(enemy.group, 'enemy_interceptor');
  assert.ok(
    meshCount <= 14,
    `Expected batched Wraith draw-call budget <= 14 meshes, got ${meshCount}`
  );
  assert.ok(
    vertexCount >= 4000,
    `Expected detailed Wraith twin-boom geometry after static batching, got ${vertexCount} vertices`
  );

  const ud = enemy.group.userData;
  assert.equal(ud.shipClass, 'wraith');
  assert.deepEqual(ud.forwardAxis.toArray(), [0, 0, 1]);
  assert.ok(ud.visorMesh && ud.visorMesh.isMesh, 'visorMesh should be present');
  assert.equal(ud.weaponMuzzles.length, 2, 'Expected 2 under-slung plasma autocannon muzzles');
  assert.equal(ud.thrusterNozzles.length, 2, 'Expected 2 twin-boom crimson-orange ion thrusters');

  assert.ok(enemy.group.getObjectByName('stealth_boom_port'), 'Port stealth boom missing');
  assert.ok(enemy.group.getObjectByName('stealth_boom_starboard'), 'Starboard stealth boom missing');

  const { size } = measureBounds(enemy.group);
  assert.ok(size.x >= 2.3 && size.x <= 2.9, `Enemy wingspan out of range: ${size.x}`);
  assert.ok(size.z >= 2.4 && size.z <= 2.9, `Enemy length out of range: ${size.z}`);
  assert.ok(size.y >= 0.45 && size.y <= 1.0, `Enemy height out of range: ${size.y}`);
});

test('buildSpaceStationModel remains intact, batched within budget, and NaN-free', () => {
  const station = buildSpaceStationModel();
  assert.equal(station.group.name, 'orbital_space_station');
  assert.ok(station.ringGroup);
  assert.equal(station.ringGroup.name, 'station_habitation_ring');
  assert.ok(station.group.userData.beaconMesh && station.group.userData.beaconMesh.isMesh);

  const { meshCount, vertexCount } = assertNoNaNGeometry(station.group, 'orbital_space_station');
  assert.ok(
    meshCount <= 40,
    `Expected batched space station draw-call budget <= 40 meshes, got ${meshCount}`
  );
  assert.ok(
    vertexCount >= 20000,
    `Expected detailed orbital station geometry after static batching, got ${vertexCount} vertices`
  );

  const { meshCount: ringMeshes } = assertNoNaNGeometry(station.ringGroup, 'station_habitation_ring');
  assert.ok(
    ringMeshes > 0 && ringMeshes <= 12,
    `Expected independently batched rotating ring (1..12 meshes), got ${ringMeshes}`
  );

  const { size } = measureBounds(station.group);
  assert.ok(size.x >= 9.5 && size.x <= 11.2, `Station width out of range: ${size.x}`);
  assert.ok(size.y >= 5.5 && size.y <= 6.5, `Station height out of range: ${size.y}`);

  // Verify rotating habitation ring rotates independently from static hub
  station.ringGroup.rotation.y = 0.75;
  assert.equal(station.ringGroup.rotation.y, 0.75);
  assert.equal(station.group.rotation.y, 0);
});
