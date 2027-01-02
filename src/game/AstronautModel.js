import * as THREE from 'three';
import { getMaterial, mergeStaticMeshesByMaterial } from './gfx/index.js';

export const DEFAULT_ASTRONAUT_HEIGHT = 1.08;

const _sharedVisorMats = new Map();
const _sharedBasicMats = new Map();

function getCachedVisorMaterial(visorColor, isMobile = false) {
  const key = `${visorColor}:${isMobile ? 1 : 0}`;
  if (_sharedVisorMats.has(key)) return _sharedVisorMats.get(key);
  const mat = new THREE.MeshPhysicalMaterial({
    color: visorColor,
    emissive: visorColor,
    emissiveIntensity: 0.16,
    roughness: 0.08,
    metalness: 0.9,
    clearcoat: isMobile ? 0.45 : 1.0,
    clearcoatRoughness: 0.06,
    reflectivity: 1.0,
  });
  mat.userData.sharedMat = true;
  _sharedVisorMats.set(key, mat);
  return mat;
}

function getCachedBasicMaterial(color, { transparent = false, opacity = 1, side = THREE.FrontSide, additive = false } = {}) {
  const key = `${color}:${transparent ? 1 : 0}:${opacity.toFixed(2)}:${side}:${additive ? 1 : 0}`;
  if (_sharedBasicMats.has(key)) return _sharedBasicMats.get(key);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent,
    opacity,
    side,
    depthWrite: !transparent,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  mat.userData.sharedMat = true;
  _sharedBasicMats.set(key, mat);
  return mat;
}

function disposeUnreferencedGeos(root, geos) {
  const live = new Set();
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry) live.add(obj.geometry);
  });
  for (let i = 0; i < geos.length; i += 1) {
    if (!live.has(geos[i])) geos[i].dispose();
  }
}

/**
 * Builds the sleek sci-fi plasma carbine rifle mounted inside an astronaut or
 * planetary trooper's right gloved hand (`gunMount`).
 *
 * Pistol grip sits at `(0, 0, 0)`, barrel aims straight along `+Z`, and `muzzle`
 * stays a dedicated child mesh at the barrel tip so projectiles spawn cleanly
 * from the weapon barrel in world space.
 */
export function buildPlasmaCarbineRifle({
  bodyColor = 0x1e293b,
  trimColor = 0x475569,
  gripColor = 0x0f172a,
  railColor = 0x38f9d7,
  railEmissive = railColor,
  muzzleColor = 0x67e8f9,
  isMobile = false,
  batchStatic = false,
} = {}) {
  const blaster = new THREE.Group();
  blaster.name = 'plasma-carbine-rifle';

  const bodyMat = getMaterial('paintedMetal', {
    color: bodyColor,
    roughness: 0.36,
    metalness: 0.68,
    hullMaps: false,
    isMobile,
  });
  const trimMat = getMaterial('brushedSteel', {
    color: trimColor,
    roughness: 0.3,
    metalness: 0.8,
    isMobile,
  });
  const gripMat = getMaterial('carbon', {
    color: gripColor,
    roughness: 0.72,
    metalness: 0.22,
    isMobile,
  });
  const railGlowMat = getMaterial('emissive', {
    color: railColor,
    emissive: railEmissive,
    emissiveIntensity: 1.45,
    isMobile,
  });
  const muzzleGlowMat = getCachedBasicMaterial(muzzleColor);
  const opticLensMat = getCachedBasicMaterial(railColor, {
    transparent: true,
    opacity: 0.55,
  });

  const tempGeos = [];
  const addRiflePart = (geo, mat, x, y, z, name) => {
    tempGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = !isMobile;
    m.receiveShadow = true;
    if (name) m.name = name;
    blaster.add(m);
    return m;
  };

  // Pistol grip seated directly inside right gloved palm at (0, 0, 0)
  const grip = addRiflePart(new THREE.BoxGeometry(0.044, 0.115, 0.056), gripMat, 0, -0.02, 0.004, 'rifle-grip');
  grip.rotation.x = 0.24;
  addRiflePart(new THREE.BoxGeometry(0.026, 0.016, 0.068), trimMat, 0, -0.01, 0.052, 'rifle-trigger-guard');

  // Contoured stock extending back toward right shoulder
  addRiflePart(new THREE.BoxGeometry(0.056, 0.072, 0.19), bodyMat, 0, 0.048, -0.14, 'rifle-stock');
  addRiflePart(new THREE.BoxGeometry(0.06, 0.105, 0.026), gripMat, 0, 0.036, -0.242, 'rifle-buttpad');

  // Main receiver + upper picatinny shroud
  addRiflePart(new THREE.BoxGeometry(0.072, 0.094, 0.31), bodyMat, 0, 0.056, 0.085, 'rifle-receiver');
  addRiflePart(new THREE.BoxGeometry(0.054, 0.024, 0.27), trimMat, 0, 0.108, 0.095, 'rifle-top-rail');

  // Angled foregrip / handguard where the left gloved hand cradles the rifle
  addRiflePart(new THREE.BoxGeometry(0.056, 0.052, 0.18), gripMat, 0, 0.006, 0.2, 'rifle-foregrip');

  // Barrel shroud + inner plasma barrel
  addRiflePart(new THREE.BoxGeometry(0.06, 0.072, 0.22), trimMat, 0, 0.06, 0.33, 'rifle-barrel-shroud');
  addRiflePart(
    new THREE.CylinderGeometry(0.02, 0.024, 0.24, 8).rotateX(Math.PI / 2),
    bodyMat,
    0,
    0.062,
    0.38,
    'rifle-barrel'
  );

  // Twin glowing plasma energy rails along receiver & shroud + power cell
  addRiflePart(new THREE.BoxGeometry(0.012, 0.016, 0.34), railGlowMat, 0.038, 0.064, 0.22, 'rifle-rail-l');
  addRiflePart(new THREE.BoxGeometry(0.012, 0.016, 0.34), railGlowMat, -0.038, 0.064, 0.22, 'rifle-rail-r');
  addRiflePart(new THREE.BoxGeometry(0.044, 0.022, 0.09), railGlowMat, 0, 0.022, 0.11, 'rifle-cell');

  // Reflex optic sight on top rail
  if (!isMobile) {
    addRiflePart(new THREE.BoxGeometry(0.046, 0.016, 0.085), trimMat, 0, 0.126, 0.055, 'rifle-sight-base');
    addRiflePart(new THREE.BoxGeometry(0.008, 0.044, 0.065), bodyMat, 0.024, 0.148, 0.055, 'rifle-sight-frame-l');
    addRiflePart(new THREE.BoxGeometry(0.008, 0.044, 0.065), bodyMat, -0.024, 0.148, 0.055, 'rifle-sight-frame-r');
    addRiflePart(new THREE.BoxGeometry(0.056, 0.008, 0.065), bodyMat, 0, 0.17, 0.055, 'rifle-sight-hood');
    if (!batchStatic) {
      addRiflePart(new THREE.BoxGeometry(0.038, 0.032, 0.006), opticLensMat, 0, 0.148, 0.062, 'rifle-sight-lens');
    }
  }

  // Glowing muzzle tip (kept unmerged so world-space bolt origin stays exact)
  const muzzle = addRiflePart(
    new THREE.SphereGeometry(0.034, 8, 8),
    muzzleGlowMat,
    0,
    0.062,
    0.51,
    'rifle-muzzle'
  );
  muzzle.castShadow = false;

  if (batchStatic) {
    mergeStaticMeshesByMaterial(blaster, { exclude: [muzzle] });
    disposeUnreferencedGeos(blaster, tempGeos);
  }

  return { group: blaster, muzzle };
}

function addPart(parent, geometry, material, x = 0, y = 0, z = 0, name = '') {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (name) mesh.name = name;
  parent.add(mesh);
  return mesh;
}

function damp(current, target, rate, dt) {
  const alpha = Math.min(1, 1 - Math.exp(-rate * Math.max(0, dt)));
  return current + (target - current) * alpha;
}

/**
 * Builds a studio-quality, fully articulated 2-segment-limb NASA-style EVA astronaut:
 * - Sculpted Hard Upper Torso (HUT) with beveled chest Display & Control Module (DCM) + glowing telemetry LEDs
 * - Waist bearing ring, articulated pelvis/hip unit, armored shoulder pads with player-hue accent stripes
 * - PLSS life-support backpack with twin O2 tanks, manifold valves, radiator, and comms whip antenna
 * - Domed EVA helmet with reflective gold MeshPhysicalMaterial clearcoat visor, sunshade brow, and temple lamps
 * - 2-segment articulated legs: leftHip/rightHip -> thigh -> leftKnee/rightKnee -> shin -> leftAnkle/rightAnkle -> treaded EVA boot
 * - 2-segment articulated arms: leftShoulder/rightShoulder -> upper arm -> leftElbow/rightElbow -> forearm -> gloved hand
 * - `gunMount` anchored directly inside the right gloved hand palm
 *
 * Feet rest at `y = 0`, top of helmet at `y ≈ 1.08`, facing `+Z`.
 */
export function buildDetailedProceduralAstronaut({
  suitColor = 0xf1f5fb,
  accentColor = 0x38bdf8,
  visorColor = 0xe5a928,
} = {}) {
  const root = new THREE.Group();
  root.name = 'procedural-astronaut';

  const suitMat = new THREE.MeshStandardMaterial({
    color: suitColor,
    roughness: 0.68,
    metalness: 0.08,
  });
  const ribMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.82,
    metalness: 0.14,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.52,
    metalness: 0.44,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.58,
    metalness: 0.28,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.28,
    metalness: 0.86,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    emissive: accentColor,
    emissiveIntensity: 0.26,
    roughness: 0.42,
    metalness: 0.25,
  });
  const visorMat = new THREE.MeshPhysicalMaterial({
    color: visorColor,
    emissive: visorColor,
    emissiveIntensity: 0.12,
    roughness: 0.08,
    metalness: 0.92,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    reflectivity: 1.0,
  });
  const ledGreenMat = new THREE.MeshStandardMaterial({
    color: 0x4ade80,
    emissive: 0x22c55e,
    emissiveIntensity: 1.25,
    roughness: 0.22,
  });
  const ledAmberMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.1,
    roughness: 0.25,
  });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    emissive: 0xbae6fd,
    emissiveIntensity: 1.1,
    roughness: 0.2,
  });

  // 1. Pelvis / Hip Unit (carries stride bounce and hip counter-twist)
  const pelvis = new THREE.Group();
  pelvis.name = 'astronaut-pelvis';
  pelvis.position.set(0, 0.42, 0);
  root.add(pelvis);

  addPart(pelvis, new THREE.CylinderGeometry(0.156, 0.142, 0.105, 14), ribMat, 0, -0.01, 0, 'pelvis-brief');
  addPart(pelvis, new THREE.BoxGeometry(0.062, 0.056, 0.048), darkMat, 0.142, 0.015, 0.058, 'belt-pouch-l');
  addPart(pelvis, new THREE.BoxGeometry(0.062, 0.056, 0.048), darkMat, -0.142, 0.015, 0.058, 'belt-pouch-r');
  addPart(pelvis, new THREE.BoxGeometry(0.09, 0.042, 0.042), metalMat, 0, 0.02, 0.135, 'belt-buckle');

  // Waist disconnect bearing ring
  const waistRing = addPart(
    pelvis,
    new THREE.TorusGeometry(0.16, 0.018, 8, 22),
    metalMat,
    0,
    0.052,
    0,
    'waist-ring'
  );
  waistRing.rotation.x = Math.PI / 2;

  // 2. Hard Upper Torso (HUT) — child of pelvis so stride bounce propagates naturally
  const torso = new THREE.Group();
  torso.name = 'astronaut-torso';
  torso.position.set(0, 0.16, 0); // world y = 0.58 at rest
  pelvis.add(torso);

  // Sculpted Hard Upper Torso shell + chest harness plates
  const hutCore = addPart(torso, new THREE.CapsuleGeometry(0.164, 0.165, 8, 16), suitMat, 0, 0.015, 0, 'hut-core');
  hutCore.scale.set(1.06, 1.0, 0.94);
  addPart(torso, new THREE.BoxGeometry(0.24, 0.16, 0.06), suitMat, 0, 0.045, 0.11, 'hut-chest-plate');
  addPart(torso, new THREE.BoxGeometry(0.255, 0.024, 0.025), accentMat, 0, 0.125, 0.125, 'hut-collar-trim');

  // Neck disconnect bearing ring
  const neckRing = addPart(
    torso,
    new THREE.TorusGeometry(0.136, 0.02, 8, 22),
    metalMat,
    0,
    0.185,
    0,
    'neck-ring'
  );
  neckRing.rotation.x = Math.PI / 2;

  // Armored shoulder scye bearings with player-hue accent stripes (+X = left, -X = right)
  for (const [side, suffix] of [
    [1, 'l'],
    [-1, 'r'],
  ]) {
    const pad = addPart(
      torso,
      new THREE.SphereGeometry(0.094, 14, 10),
      suitMat,
      side * 0.195,
      0.118,
      0,
      `shoulder-pad-${suffix}`
    );
    pad.scale.set(1.06, 0.84, 1.08);
    const band = addPart(
      torso,
      new THREE.TorusGeometry(0.084, 0.013, 8, 18),
      accentMat,
      side * 0.206,
      0.096,
      0,
      `shoulder-stripe-${suffix}`
    );
    band.rotation.y = Math.PI / 2;
  }

  // 3. Chest Life-Support Display & Control Module (DCM) with beveled housing & glowing telemetry LEDs
  const dcm = new THREE.Group();
  dcm.name = 'chest-dcm';
  dcm.position.set(0, 0.025, 0.168);
  torso.add(dcm);
  addPart(dcm, new THREE.BoxGeometry(0.178, 0.148, 0.068), suitMat, 0, 0, 0, 'dcm-housing');
  const dcmBevel = addPart(dcm, new THREE.BoxGeometry(0.162, 0.036, 0.056), ribMat, 0, 0.072, -0.008, 'dcm-bevel-top');
  dcmBevel.rotation.x = 0.28;
  addPart(dcm, new THREE.BoxGeometry(0.144, 0.095, 0.018), darkMat, 0, 0.008, 0.034, 'dcm-panel');
  addPart(dcm, new THREE.BoxGeometry(0.148, 0.018, 0.02), accentMat, 0, -0.052, 0.034, 'dcm-stripe');
  addPart(dcm, new THREE.BoxGeometry(0.024, 0.016, 0.016), ledGreenMat, -0.044, 0.024, 0.044, 'dcm-led-1');
  addPart(dcm, new THREE.BoxGeometry(0.024, 0.016, 0.016), accentMat, -0.008, 0.024, 0.044, 'dcm-led-2');
  addPart(dcm, new THREE.BoxGeometry(0.022, 0.014, 0.016), ledAmberMat, 0.024, 0.024, 0.044, 'dcm-led-3');
  addPart(
    dcm,
    new THREE.CylinderGeometry(0.013, 0.013, 0.028, 10).rotateX(Math.PI / 2),
    metalMat,
    0.05,
    -0.01,
    0.044,
    'dcm-valve'
  );

  // 4. PLSS Life-Support Backpack with Twin O2 Tanks, Valves & Comms Whip Antenna
  const backpack = new THREE.Group();
  backpack.name = 'plss-backpack';
  backpack.position.set(0, 0.045, -0.195);
  torso.add(backpack);

  addPart(backpack, new THREE.BoxGeometry(0.264, 0.342, 0.132), suitMat, 0, 0, 0, 'plss-shell');
  addPart(backpack, new THREE.BoxGeometry(0.224, 0.046, 0.118), ribMat, 0, 0.186, 0.005, 'plss-cap');
  addPart(backpack, new THREE.BoxGeometry(0.204, 0.032, 0.022), accentMat, 0, 0.112, -0.068, 'plss-accent-bar');
  addPart(backpack, new THREE.BoxGeometry(0.165, 0.078, 0.02), darkMat, 0, -0.08, -0.068, 'plss-radiator');

  // Twin oxygen tanks + top valves
  for (const [side, suffix] of [
    [1, 'l'],
    [-1, 'r'],
  ]) {
    addPart(
      backpack,
      new THREE.CylinderGeometry(0.042, 0.042, 0.252, 12),
      ribMat,
      side * 0.144,
      -0.01,
      -0.01,
      `o2-tank-${suffix}`
    );
    addPart(
      backpack,
      new THREE.SphereGeometry(0.042, 10, 8),
      metalMat,
      side * 0.144,
      0.116,
      -0.01,
      `o2-cap-${suffix}`
    );
    addPart(
      backpack,
      new THREE.CylinderGeometry(0.015, 0.018, 0.032, 8),
      darkMat,
      side * 0.144,
      0.158,
      -0.01,
      `o2-valve-${suffix}`
    );
    addPart(
      backpack,
      new THREE.CylinderGeometry(0.045, 0.045, 0.022, 12),
      accentMat,
      side * 0.144,
      0.045,
      -0.01,
      `o2-band-${suffix}`
    );
  }

  // Comms whip antenna
  addPart(backpack, new THREE.CylinderGeometry(0.005, 0.008, 0.28, 6), metalMat, 0.105, 0.31, -0.02, 'plss-antenna');
  addPart(backpack, new THREE.SphereGeometry(0.014, 8, 8), accentMat, 0.105, 0.45, -0.02, 'plss-antenna-tip');

  // 5. Domed EVA Helmet & Reflective Gold Clearcoat Visor
  const head = new THREE.Group();
  head.name = 'astronaut-helmet';
  head.position.set(0, 0.315, 0); // world y = 0.895 at rest -> helmet top at 1.077
  torso.add(head);

  addPart(head, new THREE.SphereGeometry(0.182, 20, 16), suitMat, 0, 0, 0, 'helmet-dome');
  const visor = addPart(
    head,
    new THREE.SphereGeometry(0.156, 20, 16).scale(1.02, 0.82, 0.78),
    visorMat,
    0,
    -0.005,
    0.072,
    'helmet-visor'
  );
  // Upper sunshade brow
  addPart(head, new THREE.BoxGeometry(0.224, 0.032, 0.086), darkMat, 0, 0.096, 0.11, 'helmet-brow');
  // Side comm ear cups & twin temple lamps
  for (const [side, suffix] of [
    [1, 'l'],
    [-1, 'r'],
  ]) {
    addPart(
      head,
      new THREE.CylinderGeometry(0.042, 0.042, 0.03, 10).rotateZ(Math.PI / 2),
      metalMat,
      side * 0.176,
      -0.01,
      0.01,
      `helmet-ear-${suffix}`
    );
    addPart(
      head,
      new THREE.BoxGeometry(0.032, 0.026, 0.044),
      darkMat,
      side * 0.156,
      0.056,
      0.065,
      `helmet-lamp-housing-${suffix}`
    );
    addPart(
      head,
      new THREE.SphereGeometry(0.014, 8, 8),
      lampMat,
      side * 0.156,
      0.056,
      0.089,
      `helmet-lamp-${suffix}`
    );
  }

  // 6. 2-Segment Articulated Arms (+X = left, -X = right when facing +Z)
  const buildArm = (side, suffix) => {
    const shoulder = new THREE.Group();
    shoulder.name = `arm-${suffix}`;
    shoulder.rotation.order = 'YXZ';
    shoulder.position.set(side * 0.215, 0.115, 0); // relative to torso -> world y = 0.695
    torso.add(shoulder);

    // Upper arm segment (shoulder -> elbow at y = -0.185)
    addPart(shoulder, new THREE.CapsuleGeometry(0.055, 0.105, 6, 12), suitMat, 0, -0.09, 0, `upper-arm-${suffix}`);
    addPart(shoulder, new THREE.CylinderGeometry(0.054, 0.054, 0.042, 10), ribMat, 0, -0.178, 0, `elbow-bellows-${suffix}`);

    const elbow = new THREE.Group();
    elbow.name = `elbow-${suffix}`;
    elbow.rotation.order = 'YXZ';
    elbow.position.set(0, -0.185, 0);
    shoulder.add(elbow);

    // Forearm segment + wrist disconnect ring + articulated EVA glove
    addPart(elbow, new THREE.CapsuleGeometry(0.048, 0.098, 6, 12), suitMat, 0, -0.08, 0.004, `forearm-${suffix}`);
    addPart(elbow, new THREE.CylinderGeometry(0.048, 0.048, 0.022, 10), metalMat, 0, -0.148, 0.006, `wrist-ring-${suffix}`);

    const hand = new THREE.Group();
    hand.name = `hand-${suffix}`;
    hand.position.set(0, -0.185, 0.01);
    elbow.add(hand);

    addPart(hand, new THREE.BoxGeometry(0.068, 0.072, 0.078), gloveMat, 0, 0, 0, `eva-glove-${suffix}`);
    addPart(hand, new THREE.BoxGeometry(0.056, 0.026, 0.046), darkMat, 0, -0.032, 0.018, `eva-fingers-${suffix}`);
    addPart(hand, new THREE.BoxGeometry(0.024, 0.038, 0.03), gloveMat, -side * 0.036, -0.006, 0.028, `eva-thumb-${suffix}`);

    return { shoulder, elbow, hand };
  };

  const leftArm = buildArm(1, 'l');
  const rightArm = buildArm(-1, 'r');

  // Gun mount located directly inside the right gloved hand palm!
  // Oriented with rotation.x = +PI/2 so when the forearm points forward (+Z, total pitch -PI/2),
  // gunMount's local +Z aligns straight forward along world +Z and +Y aligns with world +Y.
  const gunMount = new THREE.Group();
  gunMount.name = 'astronaut-gun-mount';
  gunMount.position.set(0, -0.008, 0.02);
  gunMount.rotation.set(Math.PI / 2, 0, 0);
  rightArm.hand.add(gunMount);

  // 7. 2-Segment Articulated Legs & Treaded EVA Boots (bottom of sole rests at y = 0.00)
  const buildLeg = (side, suffix) => {
    const hip = new THREE.Group();
    hip.name = `leg-${suffix}`;
    hip.position.set(side * 0.095, -0.02, 0); // relative to pelvis (y=0.42) -> world y = 0.40
    pelvis.add(hip);

    // Thigh segment (hip -> knee at y = -0.185)
    addPart(hip, new THREE.CapsuleGeometry(0.07, 0.1, 6, 12), suitMat, 0, -0.092, 0, `thigh-${suffix}`);
    addPart(hip, new THREE.CylinderGeometry(0.066, 0.066, 0.048, 10), ribMat, 0, -0.182, 0, `knee-bellows-${suffix}`);
    addPart(hip, new THREE.BoxGeometry(0.078, 0.056, 0.034), darkMat, 0, -0.182, 0.062, `knee-pad-${suffix}`);

    const knee = new THREE.Group();
    knee.name = `knee-${suffix}`;
    knee.position.set(0, -0.185, 0);
    hip.add(knee);

    // Shin segment (knee -> ankle at y = -0.165)
    addPart(knee, new THREE.CapsuleGeometry(0.062, 0.092, 6, 12), suitMat, 0, -0.082, 0, `shin-${suffix}`);
    addPart(knee, new THREE.CylinderGeometry(0.066, 0.066, 0.022, 10), accentMat, 0, -0.135, 0, `ankle-stripe-${suffix}`);

    const ankle = new THREE.Group();
    ankle.name = `ankle-${suffix}`;
    ankle.position.set(0, -0.165, 0); // world y = 0.05 at rest
    knee.add(ankle);

    // Treaded EVA boot ending cleanly at local y = -0.05 -> world y = 0.00
    addPart(ankle, new THREE.BoxGeometry(0.114, 0.052, 0.172), suitMat, 0, -0.006, 0.024, `boot-upper-${suffix}`);
    addPart(ankle, new THREE.BoxGeometry(0.122, 0.034, 0.19), darkMat, 0, -0.033, 0.028, 'boot-sole');

    return { hip, knee, ankle };
  };

  const leftLeg = buildLeg(1, 'l');
  const rightLeg = buildLeg(-1, 'r');

  const legs = [leftLeg.hip, rightLeg.hip];
  const knees = [leftLeg.knee, rightLeg.knee];
  const ankles = [leftLeg.ankle, rightLeg.ankle];
  const arms = [leftArm.shoulder, rightArm.shoulder];
  const elbows = [leftArm.elbow, rightArm.elbow];
  const hands = [leftArm.hand, rightArm.hand];

  const parts = {
    root,
    pelvis,
    torso,
    head,
    backpack,
    visor,
    gunMount,
    legs,
    knees,
    ankles,
    arms,
    elbows,
    hands,
    leftHip: leftLeg.hip,
    rightHip: rightLeg.hip,
    leftKnee: leftLeg.knee,
    rightKnee: rightLeg.knee,
    leftAnkle: leftLeg.ankle,
    rightAnkle: rightLeg.ankle,
    leftShoulder: leftArm.shoulder,
    rightShoulder: rightArm.shoulder,
    leftElbow: leftArm.elbow,
    rightElbow: rightArm.elbow,
    leftHand: leftArm.hand,
    rightHand: rightArm.hand,
  };

  root.userData = {
    isProceduralAstronaut: true,
    ...parts,
  };

  return parts;
}

/**
 * Procedural skeletal animation controller for the articulated NASA EVA astronaut.
 * Drives idle breathing, opposite-phase running with real knee bend & ankle pitch,
 * airborne jump tuck, unarmed arm swing, and two-handed armed rifle stance with recoil.
 */
export function createAstronautAnimationController(parts) {
  const {
    pelvis,
    torso,
    head,
    leftHip,
    rightHip,
    leftKnee,
    rightKnee,
    leftAnkle,
    rightAnkle,
    leftShoulder,
    rightShoulder,
    leftElbow,
    rightElbow,
  } = parts;

  const basePelvisY = pelvis.position.y;
  const baseTorsoY = torso.position.y;

  let stridePhase = 0;
  let idleTime = 0;
  let armedState = false;
  let armedBlend = 0;

  return {
    setArmed(armed) {
      armedState = Boolean(armed);
    },

    isArmed() {
      return armedState;
    },

    /**
     * Advances skeletal pose.
     * @param {number} dt - delta time in seconds
     * @param {number} speed - ground speed in units/sec
     * @param {boolean} airborne - whether the astronaut is off the ground
     * @param {object} [options] - optional { armed, recoil, pitch }
     */
    animate(dt, speed = 0, airborne = false, options = null) {
      const safeDt = Math.max(0, Math.min(dt || 0, 0.1));
      const safeSpeed = Math.max(0, Number.isFinite(speed) ? speed : 0);
      const isArmedNow = options?.armed !== undefined ? Boolean(options.armed) : armedState;
      if (options?.armed !== undefined) armedState = isArmedNow;

      const recoil = THREE.MathUtils.clamp(options?.recoil ?? 0, 0, 1);
      const aimPitch = THREE.MathUtils.clamp(options?.pitch ?? 0, -0.7, 0.7);

      idleTime += safeDt;
      const moveFactor = THREE.MathUtils.clamp(safeSpeed / 3.2, 0, 1);
      const sprintFactor = THREE.MathUtils.clamp((safeSpeed - 2.6) / 3.4, 0, 1);
      const cadence = 4.2 + Math.min(safeSpeed, 8) * 1.45;
      if (moveFactor > 0.02 && !airborne) {
        stridePhase += safeDt * cadence;
      }

      armedBlend = damp(armedBlend, isArmedNow ? 1 : 0, 12, safeDt);
      const poseRate = 15;

      // --- 1. Legs (hips, knees, ankles) ---
      let lHipX = 0;
      let rHipX = 0;
      let lKneeX = 0.04;
      let rKneeX = 0.04;
      let lAnkleX = 0;
      let rAnkleX = 0;
      let pelvisBob = 0;
      let pelvisYaw = 0;
      let pelvisRoll = 0;

      if (airborne) {
        // Athletic jump tuck: knees tucked forward, heels raised behind
        lHipX = -0.58;
        rHipX = -0.34;
        lKneeX = 0.92;
        rKneeX = 0.68;
        lAnkleX = 0.28;
        rAnkleX = 0.22;
        pelvisBob = 0.03;
      } else if (moveFactor > 0.015) {
        const sL = Math.sin(stridePhase);
        const sR = Math.sin(stridePhase + Math.PI);
        const cL = Math.cos(stridePhase);
        const cR = Math.cos(stridePhase + Math.PI);
        const hipAmp = (0.52 + sprintFactor * 0.34) * moveFactor;

        // Negative hip.x swings thigh forward (+Z); positive swings backward (-Z)
        lHipX = -sL * hipAmp;
        rHipX = -sR * hipAmp;

        // Knee always flexes backward (positive rotation.x):
        // High bend during swing-through / heel lift, slight bend on stance absorption
        const kneeBase = (0.14 + sprintFactor * 0.14) * moveFactor;
        const kneeLiftAmp = (0.72 + sprintFactor * 0.38) * moveFactor;
        lKneeX = kneeBase + Math.max(0, -cL) * kneeLiftAmp + Math.max(0, sL) * 0.18 * moveFactor;
        rKneeX = kneeBase + Math.max(0, -cR) * kneeLiftAmp + Math.max(0, sR) * 0.18 * moveFactor;

        // Ankle pitch: dorsiflex on forward reach, plantarflex on push-off
        lAnkleX = (-sL * 0.24 + Math.max(0, -cL) * 0.18) * moveFactor;
        rAnkleX = (-sR * 0.24 + Math.max(0, -cR) * 0.18) * moveFactor;

        // Stride bounce (twice per full cycle) and natural pelvic counter-twist
        pelvisBob = Math.abs(Math.sin(stridePhase)) * (0.028 + sprintFactor * 0.022) * moveFactor;
        pelvisYaw = sL * 0.12 * moveFactor;
        pelvisRoll = cL * 0.045 * moveFactor;
      } else {
        // Subtle idle stance weight shift
        const breath = Math.sin(idleTime * 2.1);
        lKneeX = 0.05;
        rKneeX = 0.05;
        pelvisBob = breath * 0.004;
      }

      leftHip.rotation.x = damp(leftHip.rotation.x, lHipX, poseRate, safeDt);
      rightHip.rotation.x = damp(rightHip.rotation.x, rHipX, poseRate, safeDt);
      leftKnee.rotation.x = damp(leftKnee.rotation.x, lKneeX, poseRate, safeDt);
      rightKnee.rotation.x = damp(rightKnee.rotation.x, rKneeX, poseRate, safeDt);
      leftAnkle.rotation.x = damp(leftAnkle.rotation.x, lAnkleX, poseRate, safeDt);
      rightAnkle.rotation.x = damp(rightAnkle.rotation.x, rAnkleX, poseRate, safeDt);

      pelvis.position.y = damp(pelvis.position.y, basePelvisY + pelvisBob, poseRate, safeDt);
      pelvis.rotation.y = damp(pelvis.rotation.y, pelvisYaw, poseRate, safeDt);
      pelvis.rotation.z = damp(pelvis.rotation.z, pelvisRoll, poseRate, safeDt);

      // --- 2. Torso & Head ---
      const breathWave = Math.sin(idleTime * 2.2);
      const sprintLean = airborne ? 0.16 : moveFactor * (0.12 + sprintFactor * 0.16);
      const recoilTorsoPitch = -recoil * 0.11;
      const armedAimPitch = armedBlend * THREE.MathUtils.clamp(-aimPitch * 0.22, -0.14, 0.14);
      const targetTorsoX = sprintLean + recoilTorsoPitch + armedAimPitch;

      // Right-handed tactical Weaver twist when armed so the left shoulder advances toward the rifle foregrip
      const runCounterTwist = airborne ? 0 : -Math.sin(stridePhase) * 0.14 * moveFactor * (1 - armedBlend * 0.75);
      const armedTorsoYaw = -armedBlend * 0.44;
      const targetTorsoY = runCounterTwist + armedTorsoYaw;
      const targetTorsoBob = breathWave * 0.006 * (1 - moveFactor * 0.5);

      torso.position.y = damp(torso.position.y, baseTorsoY + targetTorsoBob, poseRate, safeDt);
      torso.rotation.x = damp(torso.rotation.x, targetTorsoX, poseRate, safeDt);
      torso.rotation.y = damp(torso.rotation.y, targetTorsoY, poseRate, safeDt);

      // Counter-rotate head so helmet keeps looking straight forward (+Z) with subtle idle micro-look
      const microLookY = Math.sin(idleTime * 0.9) * 0.08 * (1 - moveFactor * 0.7) * (1 - armedBlend * 0.7);
      const microLookX = Math.sin(idleTime * 1.35) * 0.03 * (1 - moveFactor * 0.6);
      head.rotation.y = damp(head.rotation.y, -targetTorsoY * 0.85 + microLookY, poseRate, safeDt);
      head.rotation.x = damp(head.rotation.x, -sprintLean * 0.55 + microLookX - recoil * 0.04, poseRate, safeDt);

      // --- 3. Arms (blend smoothly between unarmed gait swing and armed two-handed rifle grip) ---
      // 3a. Unarmed arm targets
      let uLeftShX = 0;
      let uLeftShY = 0;
      let uLeftShZ = 0.07;
      let uLeftElX = -0.18;
      let uRightShX = 0;
      let uRightShY = 0;
      let uRightShZ = -0.07;
      let uRightElX = -0.18;

      if (airborne) {
        uLeftShX = -0.55;
        uLeftShZ = 0.42;
        uLeftElX = -0.62;
        uRightShX = -0.45;
        uRightShZ = -0.42;
        uRightElX = -0.58;
      } else if (moveFactor > 0.015) {
        const sL = Math.sin(stridePhase);
        const armAmp = (0.54 + sprintFactor * 0.34) * moveFactor;
        // Opposite phase to legs: when left leg swings forward (sL > 0), right arm swings forward (rx < 0)
        uRightShX = -sL * armAmp;
        uLeftShX = sL * armAmp;
        uLeftShZ = 0.08 + moveFactor * 0.04;
        uRightShZ = -(0.08 + moveFactor * 0.04);
        // Forearm bends forward more on the forward swing
        uLeftElX = -(0.32 + sprintFactor * 0.38 + Math.max(0, -sL) * 0.42) * moveFactor - 0.14 * (1 - moveFactor);
        uRightElX = -(0.32 + sprintFactor * 0.38 + Math.max(0, sL) * 0.42) * moveFactor - 0.14 * (1 - moveFactor);
      } else {
        uLeftShX = breathWave * 0.025;
        uRightShX = -breathWave * 0.025;
        uLeftElX = -0.18 + breathWave * 0.02;
        uRightElX = -0.18 + breathWave * 0.02;
      }

      // 3b. Armed two-handed rifle grip targets:
      // Right hand holds the rifle pistol grip aimed straight forward (+Z).
      // Left hand reaches across & forward to cradle the rifle's foregrip/barrel.
      const runBobArm = airborne ? -0.05 : Math.sin(stridePhase * 2) * 0.035 * moveFactor;
      const runSwayArm = airborne ? 0 : Math.sin(stridePhase) * 0.03 * moveFactor;
      const recoilKickUp = recoil * 0.24;
      const recoilKickBack = recoil * 0.18;
      const pitchTrack = THREE.MathUtils.clamp(-aimPitch * 0.35, -0.25, 0.25);

      const aRightShX = -0.42 + pitchTrack - recoilKickUp + runBobArm;
      const aRightShY = 0.44 + runSwayArm;
      const aRightShZ = 0.36;
      const aRightElX = -1.18 - recoilKickBack;
      const aRightElY = 0.25;
      const aRightElZ = -0.36;

      const aLeftShX = -1.02 + pitchTrack - recoilKickUp * 0.85 + runBobArm;
      const aLeftShY = -0.35 + runSwayArm;
      const aLeftShZ = -0.22;
      const aLeftElX = -0.28 - recoilKickBack * 0.8;
      const aLeftElY = 0;
      const aLeftElZ = 0;

      const b = armedBlend;
      const targetLeftShX = THREE.MathUtils.lerp(uLeftShX, aLeftShX, b);
      const targetLeftShY = THREE.MathUtils.lerp(uLeftShY, aLeftShY, b);
      const targetLeftShZ = THREE.MathUtils.lerp(uLeftShZ, aLeftShZ, b);
      const targetLeftElX = THREE.MathUtils.lerp(uLeftElX, aLeftElX, b);
      const targetLeftElY = THREE.MathUtils.lerp(0, aLeftElY, b);
      const targetLeftElZ = THREE.MathUtils.lerp(0, aLeftElZ, b);

      const targetRightShX = THREE.MathUtils.lerp(uRightShX, aRightShX, b);
      const targetRightShY = THREE.MathUtils.lerp(uRightShY, aRightShY, b);
      const targetRightShZ = THREE.MathUtils.lerp(uRightShZ, aRightShZ, b);
      const targetRightElX = THREE.MathUtils.lerp(uRightElX, aRightElX, b);
      const targetRightElY = THREE.MathUtils.lerp(0, aRightElY, b);
      const targetRightElZ = THREE.MathUtils.lerp(0, aRightElZ, b);

      const armRate = recoil > 0.05 ? 28 : poseRate;
      leftShoulder.rotation.x = damp(leftShoulder.rotation.x, targetLeftShX, armRate, safeDt);
      leftShoulder.rotation.y = damp(leftShoulder.rotation.y, targetLeftShY, armRate, safeDt);
      leftShoulder.rotation.z = damp(leftShoulder.rotation.z, targetLeftShZ, armRate, safeDt);
      leftElbow.rotation.x = damp(leftElbow.rotation.x, targetLeftElX, armRate, safeDt);
      leftElbow.rotation.y = damp(leftElbow.rotation.y, targetLeftElY, armRate, safeDt);
      leftElbow.rotation.z = damp(leftElbow.rotation.z, targetLeftElZ, armRate, safeDt);

      rightShoulder.rotation.x = damp(rightShoulder.rotation.x, targetRightShX, armRate, safeDt);
      rightShoulder.rotation.y = damp(rightShoulder.rotation.y, targetRightShY, armRate, safeDt);
      rightShoulder.rotation.z = damp(rightShoulder.rotation.z, targetRightShZ, armRate, safeDt);
      rightElbow.rotation.x = damp(rightElbow.rotation.x, targetRightElX, armRate, safeDt);
      rightElbow.rotation.y = damp(rightElbow.rotation.y, targetRightElY, armRate, safeDt);
      rightElbow.rotation.z = damp(rightElbow.rotation.z, targetRightElZ, armRate, safeDt);
    },
  };
}

/**
 * Builds an articulated, PBR-shaded planetary combat trooper (friendly outpost guard or
 * enemy Citadel shock trooper) matching the player astronaut's 2-segment EVA rig,
 * proportions, clearcoat visor, twin-tank PLSS backpack, and two-handed plasma carbine.
 *
 * Static sub-meshes inside each rigid bone segment are merged per material via
 * `mergeStaticMeshesByMaterial` so squads render with minimal draw calls while keeping
 * every joint (hips, knees, ankles, shoulders, elbows, torso, head, gunMount) animated.
 */
export function buildPlanetaryTrooper({
  suitColor = 0xdce6f2,
  secondaryColor = 0x3b4d66,
  accentColor = 0x34d399,
  visorColor = 0x38bdf8,
  rifleBodyColor = 0x1e293b,
  rifleTrimColor = 0x475569,
  rifleRailColor = accentColor,
  rifleMuzzleColor = 0x67e8f9,
  ringColor = accentColor,
  ringOpacity = 0.45,
  ringAdditive = false,
  scale = 0.58,
  isMobile = false,
  rimColor = accentColor,
  rimIntensity = 0.3,
} = {}) {
  const root = new THREE.Group();
  root.name = 'planetary-trooper';

  const tempGeos = [];
  const track = (geo) => {
    tempGeos.push(geo);
    return geo;
  };
  const place = (parent, geometry, material, x = 0, y = 0, z = 0, name = '') => {
    const mesh = new THREE.Mesh(track(geometry), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = !isMobile;
    mesh.receiveShadow = true;
    if (name) mesh.name = name;
    parent.add(mesh);
    return mesh;
  };

  // Phase 2/3 gfx PBR material palette (cached globally, never disposed per trooper)
  const suitMat = getMaterial('ceramicHull', {
    color: suitColor,
    roughness: 0.36,
    metalness: 0.16,
    rimColor,
    rimIntensity,
    isMobile,
  });
  const trimArmorMat = getMaterial('paintedMetal', {
    color: secondaryColor,
    roughness: 0.42,
    metalness: 0.56,
    rimColor,
    rimIntensity: rimIntensity * 0.8,
    hullMaps: false,
    isMobile,
  });
  const darkMat = getMaterial('carbon', {
    color: 0x1c2536,
    roughness: 0.54,
    metalness: 0.34,
    isMobile,
  });
  const metalMat = getMaterial('brushedSteel', {
    color: 0x94a3b8,
    roughness: 0.28,
    metalness: 0.86,
    isMobile,
  });
  const accentMat = getMaterial('emissive', {
    color: accentColor,
    emissive: accentColor,
    emissiveIntensity: 1.25,
    isMobile,
  });
  const visorMat = getCachedVisorMaterial(visorColor, isMobile);

  // 1. Pelvis / Hip Unit (tactical utility belt & waist disconnect bearing)
  const pelvis = new THREE.Group();
  pelvis.name = 'trooper-pelvis';
  pelvis.position.set(0, 0.42, 0);
  root.add(pelvis);

  place(pelvis, new THREE.CylinderGeometry(0.158, 0.144, 0.105, 12), trimArmorMat, 0, -0.01, 0, 'pelvis-brief');
  place(pelvis, new THREE.BoxGeometry(0.064, 0.06, 0.052), darkMat, 0.146, 0.015, 0.058, 'belt-pouch-l');
  place(pelvis, new THREE.BoxGeometry(0.064, 0.06, 0.052), darkMat, -0.146, 0.015, 0.058, 'belt-pouch-r');
  place(pelvis, new THREE.BoxGeometry(0.092, 0.044, 0.044), trimArmorMat, 0, 0.02, 0.138, 'belt-buckle');
  const waistRing = place(
    pelvis,
    new THREE.TorusGeometry(0.162, 0.018, 7, 18),
    darkMat,
    0,
    0.052,
    0,
    'waist-ring'
  );
  waistRing.rotation.x = Math.PI / 2;

  // 2. Hard Upper Torso (armored chest rig, tactical pauldrons, DCM telemetry, twin-tank PLSS pack)
  const torso = new THREE.Group();
  torso.name = 'trooper-torso';
  torso.position.set(0, 0.16, 0);
  pelvis.add(torso);

  const hutCore = place(torso, new THREE.CapsuleGeometry(0.168, 0.168, 7, 14), suitMat, 0, 0.015, 0, 'hut-core');
  hutCore.scale.set(1.08, 1.0, 0.95);
  // Tactical chest armor plate + glowing faction collar trim
  place(torso, new THREE.BoxGeometry(0.255, 0.175, 0.072), trimArmorMat, 0, 0.045, 0.114, 'tactical-chest-plate');
  place(torso, new THREE.BoxGeometry(0.268, 0.026, 0.032), accentMat, 0, 0.128, 0.132, 'hut-collar-trim');

  const neckRing = place(
    torso,
    new THREE.TorusGeometry(0.138, 0.02, 7, 18),
    metalMat,
    0,
    0.186,
    0,
    'neck-ring'
  );
  neckRing.rotation.x = Math.PI / 2;

  // Armored combat shoulder pauldrons with faction stripes
  for (const [side, suffix] of [
    [1, 'l'],
    [-1, 'r'],
  ]) {
    const pad = place(
      torso,
      new THREE.SphereGeometry(0.102, 12, 8),
      trimArmorMat,
      side * 0.2,
      0.12,
      0,
      `shoulder-pad-${suffix}`
    );
    pad.scale.set(1.12, 0.86, 1.12);
    const band = place(
      torso,
      new THREE.TorusGeometry(0.09, 0.014, 7, 16),
      accentMat,
      side * 0.212,
      0.098,
      0,
      `shoulder-stripe-${suffix}`
    );
    band.rotation.y = Math.PI / 2;
  }

  // Chest DCM tactical telemetry unit
  const dcm = new THREE.Group();
  dcm.name = 'chest-dcm';
  dcm.position.set(0, 0.022, 0.172);
  torso.add(dcm);
  place(dcm, new THREE.BoxGeometry(0.174, 0.142, 0.064), suitMat, 0, 0, 0, 'dcm-housing');
  place(dcm, new THREE.BoxGeometry(0.14, 0.088, 0.02), darkMat, 0, 0.008, 0.032, 'dcm-panel');
  place(dcm, new THREE.BoxGeometry(0.148, 0.02, 0.022), accentMat, 0, -0.048, 0.032, 'dcm-stripe');

  // PLSS tactical combat backpack with twin O2 tanks & comms whip antenna
  const backpack = new THREE.Group();
  backpack.name = 'plss-backpack';
  backpack.position.set(0, 0.045, -0.196);
  torso.add(backpack);
  place(backpack, new THREE.BoxGeometry(0.268, 0.34, 0.132), suitMat, 0, 0, 0, 'plss-shell');
  place(backpack, new THREE.BoxGeometry(0.23, 0.05, 0.122), trimArmorMat, 0, 0.184, 0.004, 'plss-cap');
  place(backpack, new THREE.BoxGeometry(0.21, 0.034, 0.024), accentMat, 0, 0.11, -0.068, 'plss-accent-bar');
  place(backpack, new THREE.BoxGeometry(0.168, 0.08, 0.022), darkMat, 0, -0.078, -0.068, 'plss-radiator');

  for (const [side, suffix] of [
    [1, 'l'],
    [-1, 'r'],
  ]) {
    place(backpack, new THREE.CylinderGeometry(0.042, 0.042, 0.248, 10), trimArmorMat, side * 0.146, -0.01, -0.01, `o2-tank-${suffix}`);
    place(backpack, new THREE.SphereGeometry(0.042, 8, 6), metalMat, side * 0.146, 0.114, -0.01, `o2-cap-${suffix}`);
    place(backpack, new THREE.CylinderGeometry(0.045, 0.045, 0.022, 10), accentMat, side * 0.146, 0.045, -0.01, `o2-band-${suffix}`);
  }
  place(backpack, new THREE.CylinderGeometry(0.005, 0.008, 0.29, 6), metalMat, 0.106, 0.315, -0.02, 'plss-antenna');
  place(backpack, new THREE.SphereGeometry(0.015, 7, 6), accentMat, 0.106, 0.46, -0.02, 'plss-antenna-tip');

  // 3. Domed Tactical Combat EVA Helmet & Reflective Clearcoat Visor
  const head = new THREE.Group();
  head.name = 'trooper-helmet';
  head.position.set(0, 0.315, 0);
  torso.add(head);

  place(head, new THREE.SphereGeometry(0.184, 16, 12), suitMat, 0, 0, 0, 'helmet-dome');
  const visor = place(
    head,
    new THREE.SphereGeometry(0.158, 16, 12).scale(1.03, 0.82, 0.78),
    visorMat,
    0,
    -0.005,
    0.074,
    'helmet-visor'
  );
  // Armored tactical brow crest + crown ridge
  place(head, new THREE.BoxGeometry(0.232, 0.036, 0.094), trimArmorMat, 0, 0.098, 0.112, 'helmet-brow');
  place(head, new THREE.BoxGeometry(0.056, 0.03, 0.24), trimArmorMat, 0, 0.175, -0.01, 'helmet-crest');
  place(head, new THREE.BoxGeometry(0.18, 0.016, 0.02), accentMat, 0, 0.112, 0.154, 'helmet-brow-led');
  if (!isMobile) {
    for (const [side, suffix] of [
      [1, 'l'],
      [-1, 'r'],
    ]) {
      place(
        head,
        new THREE.CylinderGeometry(0.042, 0.042, 0.032, 8).rotateZ(Math.PI / 2),
        trimArmorMat,
        side * 0.178,
        -0.01,
        0.01,
        `helmet-ear-${suffix}`
      );
      place(head, new THREE.BoxGeometry(0.032, 0.026, 0.044), trimArmorMat, side * 0.158, 0.056, 0.066, `helmet-lamp-housing-${suffix}`);
      place(head, new THREE.SphereGeometry(0.014, 7, 6), accentMat, side * 0.158, 0.056, 0.09, `helmet-lamp-${suffix}`);
    }
  }

  // 4. 2-Segment Articulated Arms (+X = left, -X = right when facing +Z)
  const buildArm = (side, suffix) => {
    const shoulder = new THREE.Group();
    shoulder.name = `arm-${suffix}`;
    shoulder.rotation.order = 'YXZ';
    shoulder.position.set(side * 0.215, 0.115, 0);
    torso.add(shoulder);

    place(shoulder, new THREE.CapsuleGeometry(0.056, 0.105, 5, 10), suitMat, 0, -0.09, 0, `upper-arm-${suffix}`);
    place(shoulder, new THREE.CylinderGeometry(0.055, 0.055, 0.042, 8), darkMat, 0, -0.178, 0, `elbow-bellows-${suffix}`);

    const elbow = new THREE.Group();
    elbow.name = `elbow-${suffix}`;
    elbow.rotation.order = 'YXZ';
    elbow.position.set(0, -0.185, 0);
    shoulder.add(elbow);

    place(elbow, new THREE.CapsuleGeometry(0.049, 0.098, 5, 10), suitMat, 0, -0.08, 0.004, `forearm-${suffix}`);
    place(elbow, new THREE.CylinderGeometry(0.049, 0.049, 0.022, 8), darkMat, 0, -0.148, 0.006, `wrist-ring-${suffix}`);

    const hand = new THREE.Group();
    hand.name = `hand-${suffix}`;
    hand.position.set(0, -0.185, 0.01);
    elbow.add(hand);

    place(hand, new THREE.BoxGeometry(0.068, 0.072, 0.078), darkMat, 0, 0, 0, `eva-glove-${suffix}`);
    place(hand, new THREE.BoxGeometry(0.056, 0.026, 0.046), darkMat, 0, -0.032, 0.018, `eva-fingers-${suffix}`);
    place(hand, new THREE.BoxGeometry(0.024, 0.038, 0.03), darkMat, -side * 0.036, -0.006, 0.028, `eva-thumb-${suffix}`);

    return { shoulder, elbow, hand };
  };

  const leftArm = buildArm(1, 'l');
  const rightArm = buildArm(-1, 'r');

  // Gun mount seated directly in right gloved palm (exact match to player astronaut!)
  const gunMount = new THREE.Group();
  gunMount.name = 'trooper-gun-mount';
  gunMount.position.set(0, -0.008, 0.02);
  gunMount.rotation.set(Math.PI / 2, 0, 0);
  rightArm.hand.add(gunMount);

  // 5. 2-Segment Articulated Legs & Treaded EVA Boots (rests cleanly at y = 0.00)
  const buildLeg = (side, suffix) => {
    const hip = new THREE.Group();
    hip.name = `leg-${suffix}`;
    hip.position.set(side * 0.095, -0.02, 0);
    pelvis.add(hip);

    place(hip, new THREE.CapsuleGeometry(0.071, 0.1, 5, 10), suitMat, 0, -0.092, 0, `thigh-${suffix}`);
    place(hip, new THREE.CylinderGeometry(0.067, 0.067, 0.048, 8), darkMat, 0, -0.182, 0, `knee-bellows-${suffix}`);
    place(hip, new THREE.BoxGeometry(0.08, 0.058, 0.036), darkMat, 0, -0.182, 0.062, `knee-pad-${suffix}`);

    const knee = new THREE.Group();
    knee.name = `knee-${suffix}`;
    knee.position.set(0, -0.185, 0);
    hip.add(knee);

    place(knee, new THREE.CapsuleGeometry(0.063, 0.092, 5, 10), suitMat, 0, -0.082, 0, `shin-${suffix}`);
    place(knee, new THREE.CylinderGeometry(0.067, 0.067, 0.024, 8), accentMat, 0, -0.135, 0, `ankle-stripe-${suffix}`);

    const ankle = new THREE.Group();
    ankle.name = `ankle-${suffix}`;
    ankle.position.set(0, -0.165, 0);
    knee.add(ankle);

    place(ankle, new THREE.BoxGeometry(0.116, 0.052, 0.174), darkMat, 0, -0.006, 0.024, `boot-upper-${suffix}`);
    place(ankle, new THREE.BoxGeometry(0.124, 0.034, 0.192), darkMat, 0, -0.033, 0.028, 'boot-sole');

    return { hip, knee, ankle };
  };

  const leftLeg = buildLeg(1, 'l');
  const rightLeg = buildLeg(-1, 'r');

  // Preserve semantic anchor groups during bone-level static batching
  backpack.userData.keepGroup = true;
  leftArm.hand.userData.keepGroup = true;
  rightArm.hand.userData.keepGroup = true;

  // Batch static sub-meshes per rigid bone so each articulated trooper uses minimal draw calls
  mergeStaticMeshesByMaterial(pelvis, { exclude: [torso, leftLeg.hip, rightLeg.hip] });
  mergeStaticMeshesByMaterial(torso, { exclude: [head, leftArm.shoulder, rightArm.shoulder] });
  mergeStaticMeshesByMaterial(head, { exclude: [visor] });
  mergeStaticMeshesByMaterial(leftArm.shoulder, { exclude: [leftArm.elbow] });
  mergeStaticMeshesByMaterial(leftArm.elbow);
  mergeStaticMeshesByMaterial(rightArm.shoulder, { exclude: [rightArm.elbow] });
  mergeStaticMeshesByMaterial(rightArm.elbow, { exclude: [gunMount] });
  mergeStaticMeshesByMaterial(leftLeg.hip, { exclude: [leftLeg.knee] });
  mergeStaticMeshesByMaterial(leftLeg.knee, { exclude: [leftLeg.ankle] });
  mergeStaticMeshesByMaterial(leftLeg.ankle);
  mergeStaticMeshesByMaterial(rightLeg.hip, { exclude: [rightLeg.knee] });
  mergeStaticMeshesByMaterial(rightLeg.knee, { exclude: [rightLeg.ankle] });
  mergeStaticMeshesByMaterial(rightLeg.ankle);
  disposeUnreferencedGeos(root, tempGeos);

  // Mount shared sleek PBR plasma carbine directly inside the trooper's right gloved hand
  const { group: blaster, muzzle } = buildPlasmaCarbineRifle({
    bodyColor: rifleBodyColor,
    trimColor: rifleTrimColor,
    railColor: rifleRailColor,
    railEmissive: rifleRailColor,
    muzzleColor: rifleMuzzleColor,
    isMobile,
    batchStatic: true,
  });
  gunMount.add(blaster);

  // Optional crisp tactical ground halo ring around boots
  let ring = null;
  if (ringColor !== null && ringColor !== undefined) {
    const ringGeo = new THREE.RingGeometry(0.32, 0.4, 20);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = getCachedBasicMaterial(ringColor, {
      transparent: true,
      opacity: ringOpacity,
      side: THREE.DoubleSide,
      additive: ringAdditive,
    });
    ring = new THREE.Mesh(ringGeo, ringMat);
    ring.name = 'trooper-ground-ring';
    ring.position.y = 0.03;
    ring.castShadow = false;
    ring.receiveShadow = false;
    root.add(ring);
  }

  // Track body armor meshes for clean hit-flash toggling (saving each mesh's exact PBR material)
  const armorMeshes = [];
  root.traverse((obj) => {
    if (!obj.isMesh || obj === ring || obj === visor || obj === muzzle) return;
    if (obj.material === suitMat || obj.material === trimArmorMat) {
      obj.userData._origMat = obj.material;
      armorMeshes.push(obj);
    }
  });

  if (scale !== 1) {
    root.scale.setScalar(scale);
  }

  const parts = {
    root,
    pelvis,
    torso,
    head,
    backpack,
    visor,
    gunMount,
    blaster,
    muzzle,
    ring,
    legs: [leftLeg.hip, rightLeg.hip],
    knees: [leftLeg.knee, rightLeg.knee],
    ankles: [leftLeg.ankle, rightLeg.ankle],
    arms: [leftArm.shoulder, rightArm.shoulder],
    elbows: [leftArm.elbow, rightArm.elbow],
    hands: [leftArm.hand, rightArm.hand],
    leftHip: leftLeg.hip,
    rightHip: rightLeg.hip,
    leftKnee: leftLeg.knee,
    rightKnee: rightLeg.knee,
    leftAnkle: leftLeg.ankle,
    rightAnkle: rightLeg.ankle,
    leftShoulder: leftArm.shoulder,
    rightShoulder: rightArm.shoulder,
    leftElbow: leftArm.elbow,
    rightElbow: rightArm.elbow,
    leftHand: leftArm.hand,
    rightHand: rightArm.hand,
  };

  const controller = createAstronautAnimationController(parts);
  controller.setArmed(true);
  // Pre-settle two-handed rifle grip so frame 1 holds the plasma carbine cleanly
  for (let i = 0; i < 6; i += 1) {
    controller.animate(0.1, 0, false, { armed: true, recoil: 0, pitch: 0 });
  }

  const dispose = () => {
    root.traverse((obj) => {
      if (obj.isMesh && obj.geometry && !obj.geometry.userData?.sharedGeo) {
        obj.geometry.dispose?.();
      }
    });
  };

  root.userData = {
    isPlanetaryTrooper: true,
    isProceduralAstronaut: true,
    ...parts,
  };

  return {
    root,
    parts,
    blaster,
    muzzle,
    armorMeshes,
    ring,
    setArmed: controller.setArmed,
    isArmed: controller.isArmed,
    animate: controller.animate,
    dispose,
  };
}
