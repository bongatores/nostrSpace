import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlanetTurret } from './PlanetTurret.js';
import { BaseView } from './BaseView.js';
import { PlanetBaseView } from './PlanetBaseView.js';
import { EnemyCityView } from './EnemyCityView.js';
import { Asteroids } from './Asteroids.js';
import { PLANET_DEFS, anyTangent, computeNaturalPlanetHeight, glideOnSphere, planetHeight } from './planets.js';
import { buildPlanetObject } from './PlanetView.js';
import { PlanetWalk } from './PlanetWalk.js';
import { resolveSphereStatic } from './physics.js';
import { clearMaterialCache, setGraphicsTier } from './gfx/index.js';

function assertNoNaNGeometry(root, label) {
  let meshCount = 0;
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    meshCount += 1;
    const geo = obj.geometry;
    assert.ok(geo && geo.isBufferGeometry, `${label}: mesh missing BufferGeometry`);
    const pos = geo.getAttribute('position');
    assert.ok(pos && pos.count > 0, `${label}: mesh "${obj.name || 'unnamed'}" has empty position buffer`);

    for (const attrName of ['position', 'normal', 'uv']) {
      const attr = geo.getAttribute(attrName);
      if (!attr) continue;
      const arr = attr.array;
      for (let i = 0; i < arr.length; i += 1) {
        assert.ok(
          Number.isFinite(arr[i]),
          `${label}: non-finite ${attrName} (${arr[i]}) on "${obj.name || 'unnamed'}" at ${i}`
        );
      }
    }
  });
  assert.ok(meshCount > 0, `${label}: expected at least one mesh`);
  return meshCount;
}

function collectGfxRoles(root) {
  const roles = new Set();
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (m?.userData?.gfxRole) roles.add(m.userData.gfxRole);
    }
  });
  return roles;
}

function countMeshes(root) {
  let count = 0;
  root.traverse((obj) => {
    if (obj.isMesh) count += 1;
  });
  return count;
}

function getTestPlanet(preferredId = null) {
  if (preferredId) {
    const found = PLANET_DEFS.find((p) => p.id === preferredId);
    if (found) return found;
  }
  return PLANET_DEFS[0];
}

test('PlanetTurret builds merged gfx PBR viewmodel, keeps animated barrels/flashes, and has zero NaNs', () => {
  clearMaterialCache();
  setGraphicsTier({ isMobile: false });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.05, 500);
  const planetDef = getTestPlanet();

  const mockBase = {
    isSpaceBase: false,
    isOwn: true,
    ownerName: 'Tester',
    planetDef,
    localDir: { x: 0, y: 1, z: 0 },
    localTangent: { x: 0, y: 0, z: 1 },
    group: new THREE.Group(),
    cupolaGun: new THREE.Group(),
  };

  const turret = new PlanetTurret();
  turret.enter(mockBase, camera, scene);

  assert.equal(turret.active, true);
  assert.equal(mockBase.cupolaGun.visible, false);
  assert.ok(turret.gunRig && turret.gunBody);
  assert.ok(turret.barrelL && turret.barrelR);
  assert.ok(turret.barrelClusterL && turret.barrelClusterR);
  assert.ok(turret.flashMeshL && turret.flashMeshR);

  const totalMeshes = assertNoNaNGeometry(turret.gunRig, 'PlanetTurret');
  // Before Phase 3B: 43 meshes (27 static receiver + 16 barrel parts).
  // After static merging: ~7 receiver/sight meshes + 2 * (4 shroud/brake + 3 cluster + 1 flash) = ~23 max.
  assert.ok(
    totalMeshes <= 24,
    `Expected merged PlanetTurret draw count <= 24, got ${totalMeshes}`
  );

  const roles = collectGfxRoles(turret.gunRig);
  for (const required of ['paintedMetal', 'brushedSteel', 'carbon', 'emissive']) {
    assert.ok(roles.has(required), `PlanetTurret missing gfx material role "${required}"`);
  }

  // Firing and updating should drive recoil, spin, and flash opacity cleanly
  const shot1 = turret.fire(camera);
  assert.ok(shot1.origin.isVector3 && shot1.direction.isVector3);
  assert.ok(Number.isFinite(shot1.direction.length()) && Math.abs(shot1.direction.length() - 1) < 1e-4);
  turret.update(0.016, camera);
  assert.ok(turret.barrelSpin > 0, 'barrelCluster spin should advance after firing');
  assert.ok(
    turret.flashMeshL.material.opacity > 0 || turret.flashMeshR.material.opacity > 0,
    'active muzzle flash should become visible'
  );

  turret.leave(scene);
  assert.equal(turret.active, false);
  assert.equal(mockBase.cupolaGun.visible, true);

  // Re-entering verifies cached gfx materials were not disposed by leave()
  turret.enter(mockBase, camera, scene);
  assertNoNaNGeometry(turret.gunRig, 'PlanetTurret_reenter');
  turret.leave(scene);
});

test('BaseView builds merged gfx orbital turrets & interior room while keeping dynamic head and pips', () => {
  clearMaterialCache();
  setGraphicsTier({ isMobile: false });

  const baseGroup = new THREE.Group();
  const exterior = new THREE.Group();
  baseGroup.add(exterior);

  const view = new BaseView(baseGroup, exterior);
  view.setBays([3, 2, 1, 0, 0, 0]);
  assert.equal(view.turrets.length, 3);

  const turretRoles = collectGfxRoles(view.turretRoot);
  for (const required of ['ceramicHull', 'paintedMetal', 'brushedSteel', 'carbon', 'emissive']) {
    assert.ok(turretRoles.has(required), `BaseView turret missing gfx role "${required}"`);
  }

  for (const t of view.turrets) {
    assert.ok(t.root && t.head && t.head.isGroup, 'turret head must remain a rotating Group');
    const perTurretMeshes = assertNoNaNGeometry(t.root, 'BaseView.turret');
    assert.ok(
      perTurretMeshes <= 10,
      `Expected merged orbital turret <= 10 meshes, got ${perTurretMeshes}`
    );
  }

  // Verify aiming rotates turret heads cleanly
  const prevQuat = view.turrets[0].head.quaternion.clone();
  view.aimAt(new THREE.Vector3(25, 12, -18));
  assert.ok(!view.turrets[0].head.quaternion.equals(prevQuat), 'aimAt should rotate turret head');

  // Verify interior room merges static meshes while keeping 18 dynamic console pips
  view.openRoom();
  assert.ok(view.room);
  assert.equal(exterior.visible, false);
  const roomMeshes = assertNoNaNGeometry(view.room, 'BaseView.room');
  // Before Phase 3B: 96 meshes (78 static + 18 pips). After merge: ~9 static + 18 pips = ~27.
  assert.ok(
    roomMeshes <= 32,
    `Expected merged BaseView room <= 32 meshes (including 18 pips), got ${roomMeshes}`
  );
  const roomRoles = collectGfxRoles(view.room);
  assert.ok(roomRoles.has('glass'), 'BaseView room windows should use gfx glass role');
  assert.ok(roomRoles.has('ceramicHull'));

  // Updating bays should swap pip materials cleanly
  const offMat = view.pips[5][0].material;
  view.setBays([3, 3, 3, 3, 3, 3]);
  assert.notEqual(view.pips[5][0].material, offMat, 'pip material should update when bay upgraded');

  view.closeRoom();
  assert.equal(view.room, null);
  assert.equal(exterior.visible, true);
});

test('PlanetBaseView builds merged gfx surface outpost in DOM-free Node with zero NaNs', () => {
  clearMaterialCache();
  setGraphicsTier({ isMobile: false });

  const planetDef = getTestPlanet();
  const baseView = new PlanetBaseView({
    pubkey: 'pilot-pubkey-1',
    ownerName: 'Nova',
    planetDef,
    localDir: { x: 0.2, y: 0.9, z: 0.35 },
    bays: [3, 2, 1, 0, 0, 0],
    garrison: 2,
    isOwn: true,
    isMobile: false,
  });

  assert.ok(baseView.cupolaGun && baseView.cupolaGun.isGroup);
  assert.equal(baseView.activeTurretCount(), 3);
  assert.equal(baseView.totalFirepower(), 6);
  assert.equal(baseView.guards.length, 2);

  assertNoNaNGeometry(baseView.group, 'PlanetBaseView');

  // Count static structural meshes directly under baseView.group (excluding cupola, turrets, guards)
  let staticOutpostMeshes = 0;
  for (const child of baseView.group.children) {
    if (
      child === baseView.cupolaGun ||
      child === baseView.turretGroup ||
      child === baseView.garrisonGroup
    ) {
      continue;
    }
    staticOutpostMeshes += countMeshes(child);
  }
  assert.ok(
    staticOutpostMeshes <= 8,
    `Expected merged PlanetBaseView static structure <= 8 meshes, got ${staticOutpostMeshes}`
  );

  const cupolaMeshes = countMeshes(baseView.cupolaGun);
  assert.ok(cupolaMeshes <= 6, `Expected merged cupolaGun <= 6 meshes, got ${cupolaMeshes}`);

  const roles = collectGfxRoles(baseView.group);
  for (const required of [
    'ceramicHull',
    'paintedMetal',
    'brushedSteel',
    'carbon',
    'emissive',
    'solar',
  ]) {
    assert.ok(roles.has(required), `PlanetBaseView missing gfx material role "${required}"`);
  }

  // Cupola visibility toggle + garrison patrol step
  baseView.cupolaGun.visible = false;
  assert.equal(baseView.cupolaGun.visible, false);
  baseView.updateGarrison(0.03, 1000, {});
  const spawn = baseView.getSpawnSpot();
  assert.ok(Number.isFinite(spawn.x) && Number.isFinite(spawn.y) && Number.isFinite(spawn.z));

  baseView.dispose();
});

test('planetary bases mold terrain into a flat construction site, clear props, support walkable decks, and collide physically', () => {
  clearMaterialCache();
  setGraphicsTier({ isMobile: false });

  // Pick a mountainous planet (Veldor / Rust) and locate a genuinely steep hillside
  const def = PLANET_DEFS.find((p) => p.id === 'veldor') || PLANET_DEFS[1];
  const siteDir = new THREE.Vector3(0.42, 0.78, 0.46).normalize();
  const tObj = anyTangent(siteDir);
  const tan = new THREE.Vector3(tObj.x, tObj.y, tObj.z).normalize();

  const edgeA = siteDir.clone();
  const edgeB = siteDir.clone();
  glideOnSphere(edgeA, tan, 3.0, def.radius);
  glideOnSphere(edgeB, tan, -3.0, def.radius);
  const naturalCenterH = computeNaturalPlanetHeight(def, siteDir);

  const sunDir = new THREE.Vector3(0.4, 0.8, 0.4).normalize();
  const planetObj = buildPlanetObject(def, sunDir);
  planetObj.ensureDetails();
  planetObj.update(0.016, def.radius + 2); // build hi-res detail-32 terrain too

  const baseView = new PlanetBaseView({
    pubkey: 'builder-pubkey-test',
    ownerName: 'Builder',
    planetDef: def,
    localDir: siteDir,
    bays: [2, 1, 0, 0, 0, 0],
    garrison: 2,
    isOwn: true,
    isMobile: false,
  });
  planetObj.rebuildTerrain();

  try {
    // 1) Entire inner pad (r <= 3.75u) is flattened to one exact level terrace above water
    const hCenter = planetHeight(def, siteDir);
    const hEdgeA = planetHeight(def, edgeA);
    const hEdgeB = planetHeight(def, edgeB);
    assert.ok(hCenter > def.water + 0.3, 'graded construction site must sit cleanly above waterline');
    assert.ok(Math.abs(hEdgeA - hCenter) < 1e-4, `pad edge A must be level (${hEdgeA} vs ${hCenter})`);
    assert.ok(Math.abs(hEdgeB - hCenter) < 1e-4, `pad edge B must be level (${hEdgeB} vs ${hCenter})`);

    // Far outside outerRadius (10u away) remains natural untouched mountain height
    const farDir = siteDir.clone();
    glideOnSphere(farDir, tan, 10.0, def.radius);
    assert.ok(
      Math.abs(planetHeight(def, farDir) - computeNaturalPlanetHeight(def, farDir)) < 1e-4,
      'terrain beyond outerRadius must remain natural'
    );

    // 2) Both orbital and hi-res terrain meshes updated to match graded height with zero NaNs
    assertNoNaNGeometry(planetObj.group, 'molded-planet-terrain');
    const hiRes = planetObj.spinGroup.getObjectByName('planet-ground-hires');
    assert.ok(hiRes && hiRes.isMesh, 'expected hi-res detail-32 mesh');

    // 3) Solid surface colliders cover dome + airlock + 2 solar wings + 2 active turrets = 6
    const cols = baseView.getSurfaceColliders();
    assert.equal(cols.length, 6, `expected 6 base colliders (dome, airlock, 2 solar, 2 turrets), got ${cols.length}`);
    assert.ok(cols.some((c) => c.kind === 'base-dome' && c.radius >= 1.5));
    assert.equal(cols.filter((c) => c.kind === 'base-turret').length, 2);

    // 4) Walkable deck elevation raises boots cleanly on deck and returns 0 off-site
    const onDeckDir = siteDir.clone();
    glideOnSphere(onDeckDir, tan, 2.2, def.radius);
    const deckH = baseView.getDeckHeightAt(onDeckDir);
    assert.ok(deckH >= 0.25 && deckH <= 0.6, `expected walkable deck height in [0.25, 0.6], got ${deckH}`);
    assert.equal(baseView.getDeckHeightAt(farDir), 0, 'deck elevation must be 0 outside base pad');

    // 5) Astronaut walking straight into the habitat dome is physically blocked and lifted onto the deck
    const scene = new THREE.Scene();
    const walk = new PlanetWalk();
    walk.enterAtSpot(def, onDeckDir, farDir, 0.45, scene);
    // Aim straight at dome center and walk forward into it
    const toDome = siteDir.clone().sub(walk.up);
    toDome.addScaledVector(walk.up, -toDome.dot(walk.up)).normalize();
    walk.forward.copy(toDome);

    const deckFn = (d) => baseView.getDeckHeightAt(d);
    for (let i = 0; i < 25; i += 1) {
      walk.update(0.05, { x: 0, z: 1, run: true, jump: false }, cols, deckFn);
    }
    const finalArcDist =
      Math.acos(THREE.MathUtils.clamp(walk.up.dot(siteDir), -1, 1)) * baseView._baseSurfaceR;
    assert.ok(
      finalArcDist >= 1.95,
      `astronaut must be physically blocked outside habitat dome (>= 1.95u), got ${finalArcDist.toFixed(3)}`
    );
    assert.ok(
      walk.deckOffset > 0.15,
      `astronaut standing on base deck must have positive deckOffset, got ${walk.deckOffset}`
    );
    walk.leave(scene);

    // 6) Flying ship physically bounces off the planetary base collision sphere
    baseView.syncToPlanet();
    const shipSphere = baseView.getShipCollisionSphere(new THREE.Vector3());
    const shipPos = shipSphere.center.clone().add(new THREE.Vector3(0, 1.2, 0));
    const shipVel = { x: 0, y: -12, z: 0 };
    const hit = resolveSphereStatic(shipPos, shipVel, 1.2, shipSphere.center, shipSphere.radius, 0.32);
    assert.ok(hit && hit.hit, 'incoming ship must collide physically with planetary base');
    assert.ok(shipVel.y > 0, 'ship velocity must bounce back off planetary base');
  } finally {
    baseView.dispose();
    planetObj.rebuildTerrain();
  }

  // After base removal, planet terrain cleanly restores to exact natural height
  assert.ok(
    Math.abs(planetHeight(def, siteDir) - naturalCenterH) < 1e-5,
    'disposing planetary base must restore original planetHeight'
  );
});

test('EnemyCityView merges per-building static meshes, uses gfx materials, and supports independent destruction', () => {
  clearMaterialCache();
  setGraphicsTier({ isMobile: false });

  const brimstone = getTestPlanet('brimstone');
  const scene = new THREE.Scene();
  const city = new EnemyCityView(brimstone, scene, { isMobile: false, seed: 77 });

  assert.equal(city._structureViews.length, 15);
  assert.ok(city._coreCrown && city._coreShieldDome);

  assertNoNaNGeometry(city.group, 'EnemyCityView');

  const roles = collectGfxRoles(city.group);
  for (const required of ['paintedMetal', 'brushedSteel', 'carbon', 'emissive', 'solar']) {
    assert.ok(roles.has(required), `EnemyCityView missing gfx role "${required}"`);
  }

  // Verify every destructible building collapsed its static structural meshes down to <= 4
  let totalStructureMeshes = 0;
  for (const view of city._structureViews) {
    assert.ok(
      view.structuralMeshes.length >= 1 && view.structuralMeshes.length <= 4,
      `Expected ${view.structure.id} merged structuralMeshes in [1..4], got ${view.structuralMeshes.length}`
    );
    totalStructureMeshes += countMeshes(view.root);
    if (view.structure.type === 'generator') {
      assert.ok(view.crystal, 'generator crystal must stay animated/separate');
    }
    if (view.structure.type === 'turret') {
      assert.ok(view.turretHead && view.turretBarrels, 'turret head & barrels must stay animated');
    }
  }
  // Original unmerged count across the 15 buildings was 119 (excluding 4 beams & troopers)
  assert.ok(
    totalStructureMeshes <= 110,
    `Expected merged citadel structure mesh count <= 110 across 15 buildings, got ${totalStructureMeshes}`
  );

  // Advance update loop to verify crown rotation, crystal bobbing, shield shader, and turret tracking
  const playerPos = city.getCenterWorldPos().add(new THREE.Vector3(20, 15, 20));
  const crownRotBefore = city._coreCrown.rotation.y;
  city.update(0.05, 1000, { playerPos, playerAlive: true });
  assert.ok(city._coreCrown.rotation.y > crownRotBefore, 'core crown should rotate in update()');

  // Independently destroy a single turret via _markStructureDestroyed and verify neighbors stay intact
  const turretView = city._structureViews.find((v) => v.structure.type === 'turret');
  const hangarView = city._structureViews.find((v) => v.structure.type === 'hangar');
  assert.ok(turretView && hangarView);

  turretView.structure.alive = false;
  city._markStructureDestroyed(turretView);
  assert.equal(turretView.destroyedVisual, true);
  assert.ok(turretView.root.scale.y < 0.3, 'destroyed building should collapse vertically');
  assert.equal(turretView.structuralMeshes[0].material, city._rubbleMat);
  assert.equal(hangarView.destroyedVisual, false, 'neighboring building must remain intact');
  assert.equal(hangarView.root.scale.y, 1, 'neighboring building scale must remain untouched');

  city.dispose();
});

test('Asteroids creates 3 distinct gfx InstancedMesh classes sharing unified rocks array & physics', () => {
  clearMaterialCache();
  setGraphicsTier({ isMobile: false });

  const scene = new THREE.Scene();
  const asteroids = new Asteroids(scene);

  assert.equal(asteroids.meshes.length, 3, 'Expected exactly 3 distinct InstancedMesh classes');
  assert.strictEqual(asteroids.mesh, asteroids.meshes[0]);
  assert.equal(asteroids.rocks.length, 108);

  const [silicate, metallic, cryo] = asteroids.meshes;
  assert.equal(silicate.name, 'asteroids_silicate');
  assert.equal(metallic.name, 'asteroids_metallic');
  assert.equal(cryo.name, 'asteroids_cryo');

  // Distinct materials & distinct GeoloJS geometries
  assert.notStrictEqual(silicate.material, metallic.material);
  assert.notStrictEqual(metallic.material, cryo.material);
  assert.notStrictEqual(silicate.material, cryo.material);
  assert.notStrictEqual(silicate.geometry, metallic.geometry);
  assert.notStrictEqual(metallic.geometry, cryo.geometry);

  // Verify gfx PBR material roles & properties
  assert.equal(silicate.material.userData.gfxRole, 'rock');
  assert.equal(silicate.material.flatShading, true);
  assert.equal(metallic.material.userData.gfxRole, 'paintedMetal');
  assert.ok(metallic.material.metalness >= 0.75, 'Iron-Nickel metallic asteroids must be metallic');
  assert.equal(metallic.material.flatShading, true);
  assert.equal(cryo.material.userData.gfxRole, 'rock');
  assert.ok(cryo.material.emissiveIntensity > 0.1, 'Cryo-vein asteroids must have subtle emissive');
  assert.equal(cryo.material.flatShading, true);

  // Verify total instance counts equal rocks.length and all geometries have zero NaNs
  const totalInstances = asteroids.meshes.reduce((acc, m) => acc + m.count, 0);
  assert.equal(totalInstances, asteroids.rocks.length);
  assertNoNaNGeometry(scene, 'Asteroids');

  // Verify hit detection, mining, destroy / destroyRock, and orbital update
  const target = asteroids.rocks[1]; // metallic asteroid
  assert.equal(target.asteroidClass, 'metallic');
  assert.strictEqual(asteroids.at(target.position), target);

  const alloy = asteroids.mine(target, 1000);
  assert.ok(alloy >= 2);
  asteroids.destroyRock(target, 2000);
  assert.equal(target.hp, 0);
  assert.equal(asteroids.at(target.position), undefined);

  const beforePos = asteroids.rocks[0].position.clone();
  asteroids.update(0.05, 2050, new THREE.Vector3(0, 0, 0), [], {});
  assert.ok(
    asteroids.rocks[0].position.distanceTo(beforePos) > 0,
    'live asteroid should advance along its orbit in update()'
  );
});
