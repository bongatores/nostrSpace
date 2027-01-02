import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  DEFAULT_ASTRONAUT_HEIGHT,
  buildDetailedProceduralAstronaut,
  buildPlasmaCarbineRifle,
  buildPlanetaryTrooper,
  createAstronautAnimationController,
} from './AstronautModel.js';
import { buildAstronaut, createAstronautMesh } from './BaseView.js';
import { PlanetWalk } from './PlanetWalk.js';
import { PlanetBaseView } from './PlanetBaseView.js';
import { EnemyCityView } from './EnemyCityView.js';
import { PLANET_DEFS } from './planets.js';

test('buildDetailedProceduralAstronaut builds articulated 2-segment EVA suit grounded at y=0 facing +Z', () => {
  const astro = buildDetailedProceduralAstronaut({
    suitColor: 0xf4f7fc,
    accentColor: 0x22d3ee,
    visorColor: 0xeab308,
  });

  assert.equal(DEFAULT_ASTRONAUT_HEIGHT, 1.08);
  assert.ok(astro.root instanceof THREE.Group);
  assert.equal(astro.root.userData.isProceduralAstronaut, true);

  // 2-segment legs & arms hierarchy
  assert.equal(astro.legs.length, 2);
  assert.equal(astro.knees.length, 2);
  assert.equal(astro.ankles.length, 2);
  assert.equal(astro.arms.length, 2);
  assert.equal(astro.elbows.length, 2);
  assert.equal(astro.hands.length, 2);

  assert.strictEqual(astro.leftKnee.parent, astro.leftHip);
  assert.strictEqual(astro.rightKnee.parent, astro.rightHip);
  assert.strictEqual(astro.leftAnkle.parent, astro.leftKnee);
  assert.strictEqual(astro.rightAnkle.parent, astro.rightKnee);
  assert.strictEqual(astro.leftElbow.parent, astro.leftShoulder);
  assert.strictEqual(astro.rightElbow.parent, astro.rightShoulder);
  assert.strictEqual(astro.leftHand.parent, astro.leftElbow);
  assert.strictEqual(astro.rightHand.parent, astro.rightElbow);

  // gunMount lives directly inside the right gloved hand palm
  assert.ok(astro.gunMount instanceof THREE.Group);
  assert.strictEqual(astro.gunMount.parent, astro.rightHand);

  // Reflective gold clearcoat physical visor
  assert.ok(astro.visor instanceof THREE.Mesh);
  assert.ok(astro.visor.material instanceof THREE.MeshPhysicalMaterial);
  assert.ok(astro.visor.material.clearcoat >= 0.8);

  // Grounded at y = 0, helmet top near y = 1.08
  astro.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(astro.root);
  assert.ok(Math.abs(box.min.y) < 0.02, `expected feet near y=0, got ${box.min.y}`);
  assert.ok(box.max.y >= 1.0 && box.max.y <= 1.25, `expected EVA suit height ~1.08, got ${box.max.y}`);

  // Visor faces +Z and PLSS backpack sits behind at -Z
  const visorPos = new THREE.Vector3();
  const packPos = new THREE.Vector3();
  astro.visor.getWorldPosition(visorPos);
  astro.backpack.getWorldPosition(packPos);
  assert.ok(visorPos.z > 0, `visor should face +Z, got z=${visorPos.z}`);
  assert.ok(packPos.z < 0, `backpack should sit on -Z, got z=${packPos.z}`);

  // Verify key NASA EVA components and shadows
  const names = new Set();
  let meshCount = 0;
  astro.root.traverse((obj) => {
    if (obj.name) names.add(obj.name);
    if (obj.isMesh) {
      meshCount += 1;
      assert.equal(obj.castShadow, true, `${obj.name} should castShadow`);
      assert.equal(obj.receiveShadow, true, `${obj.name} should receiveShadow`);
    }
  });
  assert.ok(meshCount >= 30, `expected rich procedural geometry, got ${meshCount} meshes`);
  for (const required of [
    'chest-dcm',
    'plss-backpack',
    'o2-tank-l',
    'o2-tank-r',
    'o2-valve-l',
    'o2-valve-r',
    'plss-antenna',
    'helmet-visor',
    'helmet-lamp-l',
    'helmet-lamp-r',
    'boot-sole',
    'astronaut-gun-mount',
  ]) {
    assert.ok(names.has(required), `missing EVA detail part: ${required}`);
  }
});

test('running animation drives opposite-phase hips, real knee bend, torso lean, and unarmed arm swing', () => {
  const parts = buildDetailedProceduralAstronaut();
  const ctrl = createAstronautAnimationController(parts);

  let maxHipSpread = 0;
  let maxKneeBend = 0;
  let maxArmSpread = 0;
  let maxElbowBend = 0;
  let maxTorsoLean = 0;

  for (let i = 0; i < 30; i += 1) {
    ctrl.animate(0.05, 5.5, false);
    const hipSpread = Math.abs(parts.leftHip.rotation.x - parts.rightHip.rotation.x);
    const kneeBend = Math.max(parts.leftKnee.rotation.x, parts.rightKnee.rotation.x);
    const armSpread = Math.abs(parts.leftShoulder.rotation.x - parts.rightShoulder.rotation.x);
    const elbowBend = Math.max(-parts.leftElbow.rotation.x, -parts.rightElbow.rotation.x);

    maxHipSpread = Math.max(maxHipSpread, hipSpread);
    maxKneeBend = Math.max(maxKneeBend, kneeBend);
    maxArmSpread = Math.max(maxArmSpread, armSpread);
    maxElbowBend = Math.max(maxElbowBend, elbowBend);
    maxTorsoLean = Math.max(maxTorsoLean, parts.torso.rotation.x);
  }

  assert.ok(maxHipSpread > 0.7, `expected clear opposite-phase hip swing, got ${maxHipSpread}`);
  assert.ok(maxKneeBend > 0.55, `expected clear knee bend while running, got ${maxKneeBend}`);
  assert.ok(maxArmSpread > 0.65, `expected unarmed arm swing, got ${maxArmSpread}`);
  assert.ok(maxElbowBend > 0.45, `expected unarmed elbow flexion, got ${maxElbowBend}`);
  assert.ok(maxTorsoLean > 0.12, `expected forward sprint torso lean, got ${maxTorsoLean}`);

  // Airborne jump tucks both knees and lifts thighs
  for (let i = 0; i < 15; i += 1) {
    ctrl.animate(0.05, 0, true);
  }
  assert.ok(parts.leftHip.rotation.x < -0.35, `expected tucked left hip in air, got ${parts.leftHip.rotation.x}`);
  assert.ok(parts.leftKnee.rotation.x > 0.55, `expected tucked left knee in air, got ${parts.leftKnee.rotation.x}`);
  assert.ok(parts.rightKnee.rotation.x > 0.45, `expected tucked right knee in air, got ${parts.rightKnee.rotation.x}`);
});

test('armed stance poses both arms in two-handed rifle grip aimed +Z and responds to recoil', () => {
  const parts = buildDetailedProceduralAstronaut();
  const ctrl = createAstronautAnimationController(parts);
  ctrl.setArmed(true);
  assert.equal(ctrl.isArmed(), true);

  for (let i = 0; i < 30; i += 1) {
    ctrl.animate(0.05, 0, false, { armed: true, recoil: 0, pitch: 0 });
  }
  parts.root.updateMatrixWorld(true);

  // Both shoulders & elbows raised forward
  assert.ok(parts.rightShoulder.rotation.x < -0.25, 'right shoulder should raise forward');
  assert.ok(parts.rightElbow.rotation.x < -0.8, 'right elbow should bend to aim rifle');
  assert.ok(parts.leftShoulder.rotation.x < -0.6, 'left shoulder should reach forward');
  assert.ok(parts.leftElbow.rotation.x < -0.15, 'left elbow should flex to support foregrip');

  // gunMount aims cleanly forward (+Z) and left hand stays close to the rifle foregrip
  const gunPos = new THREE.Vector3();
  const gunQuat = new THREE.Quaternion();
  parts.gunMount.getWorldPosition(gunPos);
  parts.gunMount.getWorldQuaternion(gunQuat);
  const gunFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(gunQuat).normalize();
  assert.ok(gunFwd.z > 0.95, `expected rifle barrel pointing forward +Z, got ${gunFwd.toArray()}`);

  const leftHandPos = new THREE.Vector3();
  parts.leftHand.getWorldPosition(leftHandPos);
  const foregripTarget = gunPos.clone().addScaledVector(gunFwd, 0.16);
  const handToForegrip = leftHandPos.distanceTo(foregripTarget);
  assert.ok(handToForegrip < 0.16, `expected left hand cradling foregrip, dist=${handToForegrip}`);

  // Firing recoil kicks arms & torso, then recovers smoothly
  const preRightShX = parts.rightShoulder.rotation.x;
  const preTorsoX = parts.torso.rotation.x;
  for (let i = 0; i < 3; i += 1) {
    ctrl.animate(0.04, 0, false, { armed: true, recoil: 1.0, pitch: 0 });
  }
  assert.ok(parts.rightShoulder.rotation.x < preRightShX - 0.08, 'recoil should kick right arm upward');
  assert.ok(parts.torso.rotation.x < preTorsoX - 0.03, 'recoil should kick torso slightly back');

  for (let i = 0; i < 25; i += 1) {
    ctrl.animate(0.05, 0, false, { armed: true, recoil: 0, pitch: 0 });
  }
  assert.ok(
    Math.abs(parts.rightShoulder.rotation.x - preRightShX) < 0.04,
    'armed pose should recover smoothly after recoil'
  );
});

test('BaseView buildAstronaut & PlanetWalk mount rifle in gunMount and drive armed animation', () => {
  assert.strictEqual(createAstronautMesh, buildAstronaut);

  const astro = buildAstronaut(0.55);
  assert.ok(astro.root instanceof THREE.Group);
  assert.equal(typeof astro.animate, 'function');
  assert.equal(typeof astro.setArmed, 'function');
  assert.equal(astro.legs.length, 2);
  assert.equal(astro.arms.length, 2);
  assert.ok(astro.gunMount instanceof THREE.Group);
  assert.ok(astro.userData);

  // Unarmed walk inside base
  astro.animate(0.1, 4.0, false);
  assert.notEqual(astro.legs[0].rotation.x, 0);
  assert.notEqual(astro.arms[0].rotation.x, 0);

  // PlanetWalk mounts plasma carbine directly inside body.gunMount & aims from muzzle world pos
  const scene = new THREE.Scene();
  const walk = new PlanetWalk();
  const planet = PLANET_DEFS[0];
  walk.enter(
    planet,
    new THREE.Vector3(planet.position.x, planet.position.y + planet.radius + 1, planet.position.z),
    0.45,
    scene
  );

  assert.ok(walk.body);
  assert.ok(walk.blaster);
  assert.ok(walk.muzzle);
  assert.strictEqual(walk.blaster.parent, walk.body.gunMount, 'rifle must be mounted inside gunMount');

  // Running on planet surface drives articulated legs while holding rifle in armed stance
  for (let i = 0; i < 10; i += 1) {
    walk.update(0.05, { x: 0, z: 1, run: true, jump: false });
  }
  assert.ok(
    Math.abs(walk.body.legs[0].rotation.x) > 0.1 || Math.abs(walk.body.legs[1].rotation.x) > 0.1,
    'planet walk should animate astronaut legs'
  );
  assert.ok(walk.body.arms[1].rotation.x < -0.2, 'planet walk should hold rifle in armed stance');

  // getShootData returns muzzle world position
  const camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 1000);
  walk.updateCamera(camera);
  const { origin, direction } = walk.getShootData(camera);
  const muzzleWorld = new THREE.Vector3();
  walk.body.root.updateMatrixWorld(true);
  walk.muzzle.getWorldPosition(muzzleWorld);
  assert.ok(origin.distanceTo(muzzleWorld) < 1e-4, 'shoot origin should match muzzle world position');
  assert.ok(Math.abs(direction.length() - 1) < 1e-4, 'shoot direction should be normalized');

  walk.leave(scene);
});

test('buildPlasmaCarbineRifle and buildPlanetaryTrooper build batched PBR articulated troops holding rifles in both hands', () => {
  const rifle = buildPlasmaCarbineRifle({ railColor: 0x38f9d7, batchStatic: true });
  assert.equal(rifle.group.name, 'plasma-carbine-rifle');
  assert.equal(rifle.muzzle.name, 'rifle-muzzle');
  assert.strictEqual(rifle.muzzle.parent, rifle.group);
  let rifleMeshes = 0;
  rifle.group.traverse((o) => {
    if (o.isMesh) rifleMeshes += 1;
  });
  assert.ok(rifleMeshes <= 7, `batched plasma carbine should stay <= 7 meshes, got ${rifleMeshes}`);

  const trooper = buildPlanetaryTrooper({
    suitColor: 0xdbe6f2,
    secondaryColor: 0x3b4d66,
    accentColor: 0x34d399,
    visorColor: 0x38bdf8,
    scale: 0.58,
  });

  assert.equal(trooper.root.userData.isPlanetaryTrooper, true);
  assert.strictEqual(trooper.blaster.parent, trooper.parts.gunMount);
  assert.strictEqual(trooper.parts.gunMount.parent, trooper.parts.rightHand);
  assert.ok(trooper.parts.visor.material instanceof THREE.MeshPhysicalMaterial);
  assert.ok(trooper.armorMeshes.length >= 2, 'armorMeshes must be populated for hit flash');

  // Grounded at y=0 and human-scaled matching the player (~0.60-0.75u tall at scale 0.58)
  trooper.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(trooper.root);
  assert.ok(Math.abs(box.min.y) < 0.03, `trooper boots must sit near y=0, got ${box.min.y}`);
  assert.ok(
    box.max.y >= 0.55 && box.max.y <= 0.85,
    `trooper height must match player scale (~0.63u), got ${box.max.y}`
  );

  // Per-bone batching keeps articulated trooper mesh count lean
  let meshCount = 0;
  trooper.root.traverse((o) => {
    if (o.isMesh) meshCount += 1;
  });
  assert.ok(meshCount <= 36, `expected bone-batched trooper <= 36 meshes, got ${meshCount}`);

  // Frame-1 pre-settled two-handed stance holds plasma carbine aimed forward +Z
  const gunQuat = new THREE.Quaternion();
  trooper.parts.gunMount.getWorldQuaternion(gunQuat);
  const gunFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(gunQuat).normalize();
  assert.ok(gunFwd.z > 0.9, `expected trooper rifle aimed forward +Z, got ${gunFwd.toArray()}`);

  // Patrol stride animates articulated knees & hips while firing kicks recoil
  const prevKnee = trooper.parts.leftKnee.rotation.x;
  for (let i = 0; i < 12; i += 1) {
    trooper.animate(0.05, 3.2, false, { armed: true, recoil: i === 6 ? 1 : 0, pitch: 0.25 });
  }
  assert.notEqual(trooper.parts.leftKnee.rotation.x, prevKnee, 'trooper knees must animate while patrolling');
  trooper.dispose();
});

test('PlanetBaseView guards and EnemyCityView Citadel troopers hold plasma rifles and fire from rifle muzzle', () => {
  const planet = PLANET_DEFS[0];
  const baseView = new PlanetBaseView({
    pubkey: 'pilot-guard-test',
    ownerName: 'Nova',
    planetDef: planet,
    localDir: { x: 0, y: 1, z: 0 },
    bays: [1, 0, 0, 0, 0, 0],
    garrison: 2,
    isOwn: true,
    isMobile: false,
  });

  assert.equal(baseView.guards.length, 2);
  const guard = baseView.guards[0];
  assert.ok(guard.trooper && guard.trooper.blaster && guard.trooper.muzzle);
  assert.strictEqual(guard.trooper.blaster.parent, guard.parts.gunMount);

  // Fire at a nearby hostile target and verify shot originates at rifle muzzle
  baseView.syncToPlanet();
  baseView.group.updateMatrixWorld(true);
  const guardWorld = guard.root.position.clone().applyMatrix4(baseView.group.matrixWorld);
  const targetPos = guardWorld.clone().add(new THREE.Vector3(6, 1.5, 0));
  guard.fireCooldown = 0;
  let fired = null;
  for (let i = 0; i < 20 && !fired; i += 1) {
    baseView.updateGarrison(0.05, 1000 + i * 50, {
      wildlifeHostiles: [{ worldPos: targetPos, worldUp: new THREE.Vector3(0, 1, 0) }],
      onFireBolt: (origin, dir) => {
        fired = { origin, dir };
      },
    });
  }
  assert.ok(fired, 'friendly guard should acquire and fire at nearby hostile');
  const muzzlePos = guard.trooper.muzzle.getWorldPosition(new THREE.Vector3());
  assert.ok(
    fired.origin.distanceTo(muzzlePos) < 0.25,
    `guard bolt must originate at rifle muzzle, dist=${fired.origin.distanceTo(muzzlePos)}`
  );
  baseView.dispose();

  // Enemy Citadel troopers on Brimstone
  const brimstone = PLANET_DEFS.find((p) => p.id === 'brimstone') || PLANET_DEFS[0];
  const scene = new THREE.Scene();
  const city = new EnemyCityView(brimstone, scene, { isMobile: false, seed: 77 });
  assert.ok(city.troopers.length >= 4, 'Citadel should spawn articulated troopers');
  const ct = city.troopers[0];
  assert.ok(ct.trooper && ct.trooper.blaster && ct.trooper.muzzle);
  assert.strictEqual(ct.trooper.blaster.parent, ct.parts.gunMount);

  // Hit-flash toggles cleanly and restores original PBR materials
  const origMats = ct.parts.bodyMeshes.map((m) => m.material);
  city._applyTrooperFlash(ct, true);
  assert.equal(ct.parts.bodyMeshes[0].material, city._hitFlashMat);
  city._applyTrooperFlash(ct, false);
  ct.parts.bodyMeshes.forEach((m, i) => assert.strictEqual(m.material, origMats[i]));

  city.dispose();
});
