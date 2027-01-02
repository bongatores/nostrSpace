import * as THREE from 'three';
import { TextSprite, TextTexture } from './TextSprite.js';
import { BAYS, bayAngle, clampGarrison, fireInterval } from './base.js';
import {
  anyTangent,
  glideOnSphere,
  planetGround,
  planetLocalToWorldDir,
  removePlanetBaseSite,
  setPlanetBaseSite,
} from './planets.js';
import { buildPlanetaryTrooper } from './AstronautModel.js';
import {
  getMaterial,
  createBeveledSlab,
  createBeveledPrism,
  mergeStaticMeshesByMaterial,
} from './gfx/index.js';

const TURRET_RING_RADIUS = 2.35;
const SPAWN_OFFSET = 4.2;
const SITE_INNER_RADIUS = 3.75;
const SITE_OUTER_RADIUS = 7.9;
const SHIP_COLLISION_RADIUS = 3.35;
const GUARD_WILDLIFE_RANGE = 48;
const GUARD_TROOPER_RANGE = 54;
const GUARD_ENEMY_SHIP_RANGE = 130;

const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _basis = new THREE.Matrix4();
const _spotDir = new THREE.Vector3();
const _relVec = new THREE.Vector3();
const _worldTarget = new THREE.Vector3();
const _localTarget = new THREE.Vector3();
const _guardWorld = new THREE.Vector3();
const _muzzleWorld = new THREE.Vector3();
const _shotDir = new THREE.Vector3();
const _invBaseMat = new THREE.Matrix4();

function normalizeAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function normalizeDir(dir) {
  const x = dir?.x ?? 0;
  const y = dir?.y ?? 0;
  const z = dir?.z ?? 0;
  const len = Math.hypot(x, y, z);
  if (len < 1e-8) return { x: 0, y: 1, z: 0 };
  return { x: x / len, y: y / len, z: z / len };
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

function buildOutpostTurret(level, { accentMat, hullMat, trimMat, steelMat, carbonMat }) {
  const tempGeos = [];
  const track = (geo) => {
    tempGeos.push(geo);
    return geo;
  };

  const root = new THREE.Group();

  // Chamfered octagonal turret pedestal + dark base skirt + azimuth ring + corner gussets
  const skirt = new THREE.Mesh(track(createBeveledPrism(0.38, 0.1, 8, 0.025)), carbonMat);
  skirt.position.y = 0.05;
  root.add(skirt);

  const base = new THREE.Mesh(track(createBeveledPrism(0.31, 0.24, 8, 0.035)), trimMat);
  base.position.y = 0.18;
  root.add(base);

  const collar = new THREE.Mesh(track(createBeveledPrism(0.28, 0.06, 8, 0.014)), carbonMat);
  collar.position.y = 0.31;
  root.add(collar);

  const gussetGeo = track(createBeveledSlab(0.08, 0.16, 0.18, 0.014));
  for (let g = 0; g < 4; g += 1) {
    const a = (g * Math.PI) / 2 + Math.PI / 4;
    const gusset = new THREE.Mesh(gussetGeo, carbonMat);
    gusset.position.set(Math.sin(a) * 0.28, 0.12, Math.cos(a) * 0.28);
    gusset.rotation.y = a;
    root.add(gusset);
  }

  // Armored turret head with beveled breech, cooling fins, optic pod, and level-scaled barrels
  const head = new THREE.Group();
  head.position.y = 0.44;

  const housing = new THREE.Mesh(track(createBeveledSlab(0.44, 0.3, 0.52, 0.04)), hullMat);
  head.add(housing);

  const cowling = new THREE.Mesh(track(createBeveledSlab(0.32, 0.09, 0.38, 0.022)), carbonMat);
  cowling.position.set(0, 0.17, -0.04);
  head.add(cowling);

  const finGeo = track(createBeveledSlab(0.04, 0.16, 0.035, 0.006));
  for (const side of [-1, 1]) {
    for (let f = 0; f < 2; f += 1) {
      const fin = new THREE.Mesh(finGeo, steelMat);
      fin.position.set(side * 0.24, 0.01, -0.1 + f * 0.14);
      head.add(fin);
    }
  }

  // Glowing front targeting optic sensor
  const opticPod = new THREE.Mesh(track(createBeveledSlab(0.18, 0.09, 0.11, 0.016)), carbonMat);
  opticPod.position.set(0, 0.18, 0.18);
  head.add(opticPod);

  const opticLens = new THREE.Mesh(track(createBeveledSlab(0.12, 0.042, 0.04, 0.008)), accentMat);
  opticLens.position.set(0, 0.18, 0.235);
  head.add(opticLens);

  const barrelGeo = track(new THREE.CylinderGeometry(0.042, 0.048, 0.7, 8));
  barrelGeo.rotateX(Math.PI / 2);
  const railGeo = track(createBeveledSlab(0.028, 0.026, 0.56, 0.005));
  const muzzleGeo = track(createBeveledPrism(0.06, 0.1, 8, 0.012));
  muzzleGeo.rotateX(Math.PI / 2);

  for (let i = 0; i < level; i += 1) {
    const bx = (i - (level - 1) / 2) * 0.15;
    const barrel = new THREE.Mesh(barrelGeo, steelMat);
    barrel.position.set(bx, 0.0, 0.46);
    head.add(barrel);

    const rail = new THREE.Mesh(railGeo, accentMat);
    rail.position.set(bx, 0.052, 0.48);
    head.add(rail);

    const muzzle = new THREE.Mesh(muzzleGeo, carbonMat);
    muzzle.position.set(bx, 0.0, 0.8);
    head.add(muzzle);
  }

  root.add(head);

  root.traverse((obj) => {
    if (obj.isMesh && !obj.material?.transparent) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  mergeStaticMeshesByMaterial(head);
  mergeStaticMeshesByMaterial(root, { exclude: [head] });
  disposeUnreferencedGeos(root, tempGeos);
  return root;
}

/**
 * 3D surface outpost renderer anchored to a planet's rotating local frame.
 */
export class PlanetBaseView {
  constructor({
    pubkey,
    ownerName,
    planetDef,
    localDir,
    bays,
    garrison = 0,
    isOwn = false,
    isMobile = false,
    moldTerrain = true,
  }) {
    this.pubkey = pubkey;
    this.ownerName = ownerName || 'Pilot';
    this.planetDef = planetDef;
    this.localDir = normalizeDir(localDir);
    this.localTangent = anyTangent(this.localDir);
    this.bays = Array(BAYS).fill(0);
    this.garrisonCount = 0;
    this.guards = [];
    this._surfaceColliders = [];
    this.isOwn = Boolean(isOwn);
    this.isMobile = Boolean(isMobile);
    this.lastShotAt = 0;
    this._siteId = `base-${pubkey || 'local'}`;
    this._moldTerrain = Boolean(moldTerrain);

    // Register construction-site terrain flattening BEFORE sampling surface elevation so
    // the pad, retaining curb, ramps, guards, and colliders seat flush on the graded terrace.
    if (this._moldTerrain) {
      this.site = setPlanetBaseSite(planetDef, this._siteId, this.localDir, {
        innerRadius: SITE_INNER_RADIUS,
        outerRadius: SITE_OUTER_RADIUS,
      });
    } else {
      this.site = null;
    }

    // Precompute planet-local orthonormal frame matching syncToPlanet()
    this._localUp = new THREE.Vector3(this.localDir.x, this.localDir.y, this.localDir.z).normalize();
    const tmpTan = new THREE.Vector3(this.localTangent.x, this.localTangent.y, this.localTangent.z).normalize();
    this._localRight = new THREE.Vector3().crossVectors(this._localUp, tmpTan).normalize();
    this._localFwd = new THREE.Vector3().crossVectors(this._localRight, this._localUp).normalize();
    this._baseSurfaceR = planetDef.radius + planetGround(planetDef, this.localDir);

    const accentHex = this.isOwn ? 0x34d399 : 0xa78bfa;
    const labelColor = this.isOwn ? '#34d399' : '#a78bfa';
    this._accentHex = accentHex;
    this._labelColor = labelColor;

    this._padMat = getMaterial('paintedMetal', {
      color: 0x475569,
      roughness: 0.44,
      metalness: 0.56,
      rimColor: accentHex,
      rimIntensity: 0.28,
      isMobile: this.isMobile,
    });
    this._hullMat = getMaterial('ceramicHull', {
      color: 0xdce5f2,
      roughness: 0.34,
      metalness: 0.16,
      rimColor: 0x93c5fd,
      rimIntensity: 0.32,
      isMobile: this.isMobile,
    });
    this._trimMat = getMaterial('paintedMetal', {
      color: 0x334155,
      roughness: 0.4,
      metalness: 0.62,
      rimColor: 0x93c5fd,
      rimIntensity: 0.28,
      isMobile: this.isMobile,
    });
    this._steelMat = getMaterial('brushedSteel', {
      color: 0x8ea0b5,
      roughness: 0.26,
      metalness: 0.86,
      isMobile: this.isMobile,
    });
    this._carbonMat = getMaterial('carbon', {
      color: 0x161d29,
      roughness: 0.54,
      metalness: 0.34,
      isMobile: this.isMobile,
    });
    this._solarMat = getMaterial('solar', {
      color: 0x0f2557,
      isMobile: this.isMobile,
    });
    this._accentMat = getMaterial('emissive', {
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 1.25,
      isMobile: this.isMobile,
    });
    this._beaconMat = getMaterial('emissive', {
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.45,
      isMobile: this.isMobile,
    });

    this.group = new THREE.Group();
    const tempGeos = [];
    const track = (geo) => {
      tempGeos.push(geo);
      return geo;
    };

    // Multi-tiered octagonal chamfered construction foundation embedded deeply into the graded
    // site (absorbs spherical curvature sag cleanly so the base never floats at its perimeter)
    const padSkirt = new THREE.Mesh(
      track(createBeveledPrism(3.52, 0.72, 8, 0.08)),
      this._carbonMat
    );
    padSkirt.position.y = -0.34;
    this.group.add(padSkirt);

    const pad = new THREE.Mesh(
      track(createBeveledPrism(3.15, 0.36, 8, 0.08)),
      this._padMat
    );
    pad.position.y = 0.02;
    this.group.add(pad);

    const upperDeck = new THREE.Mesh(
      track(createBeveledPrism(2.68, 0.14, 8, 0.04)),
      this._trimMat
    );
    upperDeck.position.y = 0.21;
    this.group.add(upperDeck);

    // 4 beveled construction access ramps linking the graded earth terrace smoothly up onto the deck
    const rampGeo = track(createBeveledSlab(1.16, 0.16, 1.08, 0.02));
    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2;
      const ramp = new THREE.Mesh(rampGeo, this._padMat);
      ramp.position.set(Math.sin(a) * 3.16, 0.04, Math.cos(a) * 3.16);
      ramp.rotation.y = a;
      ramp.rotation.x = 0.24;
      this.group.add(ramp);
    }

    // 8 radial bulkhead buttress ribs (flush with upperDeck at y=0.28) & perimeter telemetry strips
    const buttressGeo = track(createBeveledSlab(0.28, 0.24, 0.92, 0.03));
    const telemetryGeo = track(createBeveledSlab(1.1, 0.055, 0.09, 0.012));
    for (let i = 0; i < 8; i += 1) {
      const a = (i * Math.PI) / 4;
      const rib = new THREE.Mesh(buttressGeo, this._carbonMat);
      rib.position.set(Math.sin(a) * 2.1, 0.16, Math.cos(a) * 2.1);
      rib.rotation.y = a;
      this.group.add(rib);

      if (i % 2 === 0) {
        const strip = new THREE.Mesh(telemetryGeo, this._accentMat);
        strip.position.set(Math.sin(a) * 2.98, 0.18, Math.cos(a) * 2.98);
        strip.rotation.y = a;
        this.group.add(strip);
      }
    }

    // Glowing perimeter guide ring around the pad
    const ringGeo = track(new THREE.TorusGeometry(2.94, 0.075, 8, 24));
    ringGeo.rotateX(Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, this._accentMat);
    ring.position.y = 0.15;
    this.group.add(ring);

    // Cantilevered rear photovoltaic solar collector wings (leaving front spawn lane open)
    const solarFrameGeo = track(createBeveledSlab(1.38, 0.08, 0.78, 0.02));
    const solarPanelGeo = track(createBeveledSlab(1.24, 0.05, 0.64, 0.01));
    const solarStrutGeo = track(createBeveledSlab(0.14, 0.38, 0.18, 0.02));
    for (const side of [-1, 1]) {
      const wing = new THREE.Group();
      wing.position.set(side * 2.22, 0.56, -1.78);
      wing.rotation.y = side * -0.45;
      wing.rotation.x = 0.36;

      const frame = new THREE.Mesh(solarFrameGeo, this._carbonMat);
      wing.add(frame);
      const panel = new THREE.Mesh(solarPanelGeo, this._solarMat);
      panel.position.y = 0.035;
      wing.add(panel);
      this.group.add(wing);

      const strut = new THREE.Mesh(solarStrutGeo, this._steelMat);
      strut.position.set(side * 2.15, 0.36, -1.68);
      this.group.add(strut);
    }

    // Central habitat command dome seated in a chamfered octagonal collar + armored ribs
    const domeCollar = new THREE.Mesh(
      track(createBeveledPrism(1.42, 0.32, 8, 0.05)),
      this._trimMat
    );
    domeCollar.position.y = 0.32;
    this.group.add(domeCollar);

    const dome = new THREE.Mesh(
      track(new THREE.SphereGeometry(1.25, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2)),
      this._hullMat
    );
    dome.position.y = 0.22;
    this.group.add(dome);

    // 4 exterior structural bulkhead ribs framing the command dome
    const domeRibGeo = track(createBeveledSlab(0.16, 0.92, 0.36, 0.03));
    for (let r = 0; r < 4; r += 1) {
      const a = (r * Math.PI) / 2 + Math.PI / 4;
      const rib = new THREE.Mesh(domeRibGeo, this._trimMat);
      rib.position.set(Math.sin(a) * 1.12, 0.66, Math.cos(a) * 1.12);
      rib.rotation.y = a;
      rib.rotation.x = -0.38;
      this.group.add(rib);
    }

    // Reinforced front airlock bulkhead frame + recessed blast door + telemetry bar
    const airlockFrame = new THREE.Mesh(
      track(createBeveledSlab(0.92, 0.96, 0.44, 0.05)),
      this._trimMat
    );
    airlockFrame.position.set(0, 0.62, 1.12);
    this.group.add(airlockFrame);

    const airlockDoor = new THREE.Mesh(
      track(createBeveledSlab(0.62, 0.72, 0.14, 0.025)),
      this._carbonMat
    );
    airlockDoor.position.set(0, 0.56, 1.32);
    this.group.add(airlockDoor);

    const airlockStrip = new THREE.Mesh(
      track(createBeveledSlab(0.68, 0.07, 0.08, 0.014)),
      this._beaconMat
    );
    airlockStrip.position.set(0, 1.0, 1.34);
    this.group.add(airlockStrip);

    // Rear comms telemetry mast + glowing beacon tip
    const mastBase = new THREE.Mesh(
      track(createBeveledPrism(0.22, 0.34, 6, 0.03)),
      this._carbonMat
    );
    mastBase.position.set(-0.98, 0.42, -0.98);
    this.group.add(mastBase);

    const mastPole = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.045, 0.07, 1.65, 8)),
      this._steelMat
    );
    mastPole.position.set(-0.98, 1.25, -0.98);
    this.group.add(mastPole);

    const mastBeacon = new THREE.Mesh(
      track(createBeveledPrism(0.11, 0.16, 8, 0.02)),
      this._beaconMat
    );
    mastBeacon.position.set(-0.98, 2.12, -0.98);
    this.group.add(mastBeacon);

    // Dorsal cupola twin-barrel machine gun mounted cleanly on top of the dome
    // Kept as a dedicated group because PlanetTurret toggles cupolaGun.visible
    this.cupolaGun = new THREE.Group();
    this.cupolaGun.position.y = 1.42;
    const cupolaTempGeos = [];
    const trackCupola = (geo) => {
      cupolaTempGeos.push(geo);
      return geo;
    };

    const cupolaRing = new THREE.Mesh(
      trackCupola(createBeveledPrism(0.54, 0.24, 8, 0.04)),
      this._trimMat
    );
    cupolaRing.position.y = 0.08;
    this.cupolaGun.add(cupolaRing);

    const gunHousing = new THREE.Mesh(
      trackCupola(createBeveledSlab(0.58, 0.34, 0.72, 0.05)),
      this._hullMat
    );
    gunHousing.position.y = 0.34;
    this.cupolaGun.add(gunHousing);

    const gunCowling = new THREE.Mesh(
      trackCupola(createBeveledSlab(0.42, 0.1, 0.52, 0.025)),
      this._carbonMat
    );
    gunCowling.position.set(0, 0.53, -0.04);
    this.cupolaGun.add(gunCowling);

    const gunAccent = new THREE.Mesh(
      trackCupola(createBeveledSlab(0.62, 0.065, 0.42, 0.012)),
      this._accentMat
    );
    gunAccent.position.set(0, 0.48, -0.02);
    this.cupolaGun.add(gunAccent);

    const cupolaFinGeo = trackCupola(createBeveledSlab(0.05, 0.18, 0.04, 0.008));
    for (const side of [-1, 1]) {
      for (let f = 0; f < 3; f += 1) {
        const fin = new THREE.Mesh(cupolaFinGeo, this._steelMat);
        fin.position.set(side * 0.31, 0.35, -0.14 + f * 0.14);
        this.cupolaGun.add(fin);
      }
    }

    const cupolaBarrelGeo = trackCupola(new THREE.CylinderGeometry(0.052, 0.058, 0.96, 8));
    cupolaBarrelGeo.rotateX(Math.PI / 2);
    const cupolaMuzzleGeo = trackCupola(createBeveledPrism(0.078, 0.12, 8, 0.014));
    cupolaMuzzleGeo.rotateX(Math.PI / 2);
    for (const side of [-0.16, 0.16]) {
      const barrel = new THREE.Mesh(cupolaBarrelGeo, this._steelMat);
      barrel.position.set(side, 0.36, 0.72);
      this.cupolaGun.add(barrel);

      const muzzle = new THREE.Mesh(cupolaMuzzleGeo, this._accentMat);
      muzzle.position.set(side, 0.36, 1.18);
      this.cupolaGun.add(muzzle);
    }
    this.group.add(this.cupolaGun);

    // Radial defense turrets at radius 2.35
    this.turretGroup = new THREE.Group();
    this.group.add(this.turretGroup);

    // Friendly patrolling garrison troopers anchored around the outpost perimeter
    this.garrisonGroup = new THREE.Group();
    this.group.add(this.garrisonGroup);

    // Enable shadows on all opaque outpost structural meshes before static merging
    this.group.traverse((obj) => {
      if (obj.isMesh && !obj.material?.transparent) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    // Collapse static outpost architecture & cupola sub-meshes by material
    mergeStaticMeshesByMaterial(this.cupolaGun);
    disposeUnreferencedGeos(this.cupolaGun, cupolaTempGeos);

    mergeStaticMeshesByMaterial(this.group, {
      exclude: [this.cupolaGun, this.turretGroup, this.garrisonGroup],
    });
    disposeUnreferencedGeos(this.group, tempGeos);

    this.label = null;
    this.setBays(bays);
    this.setGarrisonCount(garrison);
    this.syncToPlanet();
  }

  _updateLabel() {
    if (this.label) {
      this.group.remove(this.label);
      this.label.material?.map?.dispose?.();
      this.label.material?.dispose?.();
      this.label = null;
    }
    if (typeof document === 'undefined') return;
    const baseName = this.isOwn ? 'Your Planet Base' : `${this.ownerName}'s Outpost`;
    const guardSuffix =
      this.garrisonCount > 0
        ? ` · ${this.garrisonCount} ${this.garrisonCount === 1 ? 'Guard' : 'Guards'}`
        : '';
    const texture = new TextTexture(`${baseName}${guardSuffix}`, { color: this._labelColor });
    this.label = new TextSprite(texture);
    this.label.position.y = 2.95;
    this.label.setScale(0.0032);
    this.group.add(this.label);
  }

  _buildGuardMesh() {
    const isOwn = this.isOwn;
    const trooper = buildPlanetaryTrooper({
      suitColor: isOwn ? 0xdbe6f2 : 0xe2dcf7,
      secondaryColor: isOwn ? 0x3b4d66 : 0x4c3f78,
      accentColor: this._accentHex,
      visorColor: isOwn ? 0x38bdf8 : 0xc084fc,
      rifleRailColor: isOwn ? 0x38f9d7 : 0xc084fc,
      rifleMuzzleColor: isOwn ? 0x67e8f9 : 0xe9d5ff,
      ringColor: this._accentHex,
      ringOpacity: 0.44,
      scale: 0.58,
      isMobile: this.isMobile,
    });
    return { root: trooper.root, trooper, parts: trooper.parts };
  }

  _placeGuardOnSurface(guard) {
    const lx = Math.cos(guard.angle) * guard.patrolRadius;
    const lz = Math.sin(guard.angle) * guard.patrolRadius;

    _spotDir
      .copy(this._localUp)
      .multiplyScalar(this._baseSurfaceR)
      .addScaledVector(this._localRight, lx)
      .addScaledVector(this._localFwd, lz)
      .normalize();

    const spotR = this.planetDef.radius + planetGround(this.planetDef, _spotDir);
    _relVec
      .copy(_spotDir)
      .multiplyScalar(spotR)
      .addScaledVector(this._localUp, -this._baseSurfaceR);

    const localX = _relVec.dot(this._localRight);
    const localY = _relVec.dot(this._localUp);
    const localZ = _relVec.dot(this._localFwd);

    guard.root.position.set(localX, localY, localZ);
    guard.root.rotation.set(0, guard.yaw, 0);
  }

  setGarrisonCount(count) {
    const next = clampGarrison(count);
    const changed = next !== this.garrisonCount || !this.label;
    this.garrisonCount = next;

    // Grow or shrink guard pool cleanly
    while (this.guards.length > next) {
      const removed = this.guards.pop();
      this.garrisonGroup.remove(removed.root);
      removed.trooper?.dispose?.();
    }

    while (this.guards.length < next) {
      const idx = this.guards.length;
      const { root, trooper, parts } = this._buildGuardMesh();
      const angle = (idx / Math.max(1, next)) * Math.PI * 2 + 0.35;
      const patrolRadius = idx % 2 === 0 ? 4.85 : 6.05;
      const dirSign = idx % 2 === 0 ? 1 : -1;
      const guard = {
        idx,
        root,
        trooper,
        parts,
        angle,
        patrolRadius,
        patrolSpeed: (0.21 + (idx % 3) * 0.045) * dirSign,
        yaw: angle + (dirSign > 0 ? Math.PI : 0),
        aimPitch: 0,
        fireCooldown: 0.45 + (idx % 4) * 0.3,
        recoil: 0,
      };
      this.garrisonGroup.add(root);
      this.guards.push(guard);
      this._placeGuardOnSurface(guard);
    }

    // Re-space evenly when the squad size changes so perimeter coverage is balanced
    if (changed && this.guards.length > 0) {
      for (let i = 0; i < this.guards.length; i += 1) {
        this.guards[i].angle = (i / this.guards.length) * Math.PI * 2 + 0.35;
        this._placeGuardOnSurface(this.guards[i]);
      }
    }

    if (changed) {
      this._updateLabel();
    }
  }

  /**
   * Patrols friendly guard troopers around the outpost perimeter, animates their articulated
   * 2-segment stride and two-handed plasma carbine aim/recoil, and fires defensive bolts.
   */
  updateGarrison(dt, _now, { enemies = null, wildlifeHostiles = null, citadelTroopers = null, onFireBolt = null } = {}) {
    if (!this.guards.length) return;
    const stepDt = Math.min(dt, 0.05);
    this.group.updateMatrixWorld();
    _invBaseMat.copy(this.group.matrixWorld).invert();

    const wildlifeRangeSq = GUARD_WILDLIFE_RANGE * GUARD_WILDLIFE_RANGE;
    const trooperRangeSq = GUARD_TROOPER_RANGE * GUARD_TROOPER_RANGE;
    const shipRangeSq = GUARD_ENEMY_SHIP_RANGE * GUARD_ENEMY_SHIP_RANGE;

    for (let i = 0; i < this.guards.length; i += 1) {
      const g = this.guards[i];
      if (g.fireCooldown > 0) g.fireCooldown = Math.max(0, g.fireCooldown - stepDt);
      if (g.recoil > 0) g.recoil = Math.max(0, g.recoil - stepDt * 5.5);

      _guardWorld.copy(g.root.position).applyMatrix4(this.group.matrixWorld);

      // Acquire closest hostile threat to this guard
      let hasTarget = false;
      let bestDistSq = Infinity;

      if (wildlifeHostiles && wildlifeHostiles.length > 0) {
        for (let j = 0; j < wildlifeHostiles.length; j += 1) {
          const w = wildlifeHostiles[j];
          if (!w?.worldPos) continue;
          const dSq = _guardWorld.distanceToSquared(w.worldPos);
          if (dSq < wildlifeRangeSq && dSq < bestDistSq) {
            bestDistSq = dSq;
            _worldTarget.copy(w.worldPos);
            if (w.worldUp) _worldTarget.addScaledVector(w.worldUp, 0.45);
            hasTarget = true;
          }
        }
      }

      if (citadelTroopers && citadelTroopers.length > 0) {
        for (let j = 0; j < citadelTroopers.length; j += 1) {
          const t = citadelTroopers[j];
          if (!t?.alive || !t.worldPos) continue;
          const dSq = _guardWorld.distanceToSquared(t.worldPos);
          if (dSq < trooperRangeSq && dSq < bestDistSq) {
            bestDistSq = dSq;
            _worldTarget.copy(t.worldPos);
            if (t.worldUp) _worldTarget.addScaledVector(t.worldUp, 0.45);
            hasTarget = true;
          }
        }
      }

      if (!hasTarget && enemies && enemies.length > 0) {
        for (let j = 0; j < enemies.length; j += 1) {
          const e = enemies[j];
          if (!e?.mesh?.position) continue;
          const dSq = _guardWorld.distanceToSquared(e.mesh.position);
          if (dSq < shipRangeSq && dSq < bestDistSq) {
            bestDistSq = dSq;
            _worldTarget.copy(e.mesh.position);
            hasTarget = true;
          }
        }
      }

      // Patrol around perimeter; slow down to steady two-handed aim while engaging hostiles
      const moveScale = hasTarget ? 0.32 : 1.0;
      g.angle += g.patrolSpeed * moveScale * stepDt;
      const linearSpeed = Math.abs(g.patrolSpeed) * g.patrolRadius * moveScale;

      let desiredYaw;
      let targetPitch = 0;
      if (hasTarget) {
        _localTarget.copy(_worldTarget).applyMatrix4(_invBaseMat);
        const dx = _localTarget.x - g.root.position.x;
        const dz = _localTarget.z - g.root.position.z;
        desiredYaw = Math.atan2(dx, dz);

        const horizDist = Math.max(0.5, Math.hypot(dx, dz));
        const dy = _localTarget.y - (g.root.position.y + 0.42);
        // Positive aimPitch tilts the articulated two-handed rifle upward toward aerial threats
        targetPitch = THREE.MathUtils.clamp(Math.atan2(dy, horizDist), -0.45, 0.7);
      } else {
        // Tangent heading along circular patrol path: d/dtheta (cos t, sin t) = (-sin t, cos t)
        const sign = g.patrolSpeed >= 0 ? 1 : -1;
        desiredYaw = Math.atan2(-Math.sin(g.angle) * sign, Math.cos(g.angle) * sign);
      }

      g.aimPitch = THREE.MathUtils.lerp(g.aimPitch, targetPitch, Math.min(1, stepDt * 9));
      const yawDelta = normalizeAngleDelta(desiredYaw - g.yaw);
      g.yaw += yawDelta * Math.min(1, stepDt * (hasTarget ? 10 : 6));
      this._placeGuardOnSurface(g);

      // Drive articulated 2-segment stride, two-handed plasma carbine stance, aim pitch & recoil
      g.trooper.animate(stepDt, linearSpeed * 2.1, false, {
        armed: true,
        recoil: g.recoil,
        pitch: g.aimPitch,
      });

      if (hasTarget && onFireBolt && g.fireCooldown <= 0 && Math.abs(yawDelta) < 0.45) {
        g.fireCooldown = 1.15 + (g.idx % 3) * 0.2 + Math.random() * 0.25;
        g.recoil = 1.0;
        g.root.updateMatrixWorld(true);
        if (g.trooper.muzzle) {
          g.trooper.muzzle.getWorldPosition(_muzzleWorld);
        } else {
          _muzzleWorld
            .set(g.root.position.x, g.root.position.y + 0.44, g.root.position.z)
            .applyMatrix4(this.group.matrixWorld);
        }
        _shotDir.copy(_worldTarget).sub(_muzzleWorld);
        if (_shotDir.lengthSq() > 1e-6) {
          _shotDir.normalize();
          onFireBolt(_muzzleWorld.clone().addScaledVector(_shotDir, 0.14), _shotDir.clone(), this);
        }
      }
    }
  }

  setBays(bays) {
    const resolved = Array.from({ length: BAYS }, (_, i) => {
      const lvl = Array.isArray(bays) ? Number(bays[i]) : 0;
      return Number.isInteger(lvl) && lvl > 0 ? lvl : 0;
    });
    this.bays = resolved;

    for (const child of this.turretGroup.children) {
      child.traverse((obj) => obj.geometry?.dispose?.());
    }
    this.turretGroup.clear();

    for (let i = 0; i < BAYS; i += 1) {
      const level = this.bays[i];
      if (level <= 0) continue;
      const angle = bayAngle(i);
      const turret = buildOutpostTurret(level, {
        accentMat: this._accentMat,
        hullMat: this._hullMat,
        trimMat: this._trimMat,
        steelMat: this._steelMat,
        carbonMat: this._carbonMat,
      });
      turret.position.set(Math.sin(angle) * TURRET_RING_RADIUS, 0.16, Math.cos(angle) * TURRET_RING_RADIUS);
      turret.rotation.y = angle;
      this.turretGroup.add(turret);
    }

    this._rebuildSurfaceColliders();
  }

  _localOffsetToUnitDir(lx, lz) {
    _spotDir
      .copy(this._localUp)
      .multiplyScalar(this._baseSurfaceR)
      .addScaledVector(this._localRight, lx)
      .addScaledVector(this._localFwd, lz)
      .normalize();
    return { x: _spotDir.x, y: _spotDir.y, z: _spotDir.z };
  }

  _rebuildSurfaceColliders() {
    const baseH = this._baseSurfaceR;
    const cols = [
      // Solid central habitat command dome & cupola tower
      {
        id: `${this._siteId}-dome`,
        dir: { x: this.localDir.x, y: this.localDir.y, z: this.localDir.z },
        radius: 1.54,
        height: 2.65,
        baseH,
        kind: 'base-dome',
      },
      // Reinforced front airlock bulkhead frame
      {
        id: `${this._siteId}-airlock`,
        dir: this._localOffsetToUnitDir(0, 1.24),
        radius: 0.56,
        height: 1.35,
        baseH,
        kind: 'base-airlock',
      },
      // Rear cantilevered photovoltaic solar wing pylons
      {
        id: `${this._siteId}-solar-l`,
        dir: this._localOffsetToUnitDir(-2.18, -1.72),
        radius: 0.62,
        height: 1.2,
        baseH,
        kind: 'base-solar',
      },
      {
        id: `${this._siteId}-solar-r`,
        dir: this._localOffsetToUnitDir(2.18, -1.72),
        radius: 0.62,
        height: 1.2,
        baseH,
        kind: 'base-solar',
      },
    ];

    for (let i = 0; i < BAYS; i += 1) {
      if ((this.bays[i] || 0) <= 0) continue;
      const angle = bayAngle(i);
      cols.push({
        id: `${this._siteId}-turret-${i}`,
        dir: this._localOffsetToUnitDir(
          Math.sin(angle) * TURRET_RING_RADIUS,
          Math.cos(angle) * TURRET_RING_RADIUS
        ),
        radius: 0.52,
        height: 1.25,
        baseH,
        kind: 'base-turret',
      });
    }

    this._surfaceColliders = cols;
  }

  /**
   * Returns planet-local solid surface colliders compatible with `resolveSurfacePropCollisions`
   * so astronauts, guards, and wildlife physically collide with the dome, airlock, turrets, and solar wings.
   */
  getSurfaceColliders() {
    return this._surfaceColliders;
  }

  /**
   * Returns the walkable deck floor elevation offset above `planetGround(def, localDir)` so
   * astronauts step smoothly up the access ramps and stand flush on top of the metal landing deck
   * (compensating for the Euclidean tangent plane rising `r^2 / (2R)` over the curved sphere).
   */
  getDeckHeightAt(localDir) {
    if (!localDir) return 0;
    const dot = THREE.MathUtils.clamp(
      localDir.x * this.localDir.x +
        localDir.y * this.localDir.y +
        localDir.z * this.localDir.z,
      -1,
      1
    );
    const arcDist = Math.acos(dot) * this._baseSurfaceR;
    if (arcDist >= 3.74) return 0;

    // Exact tangent-plane radial lift at horizontal distance `r` over a sphere of radius `R`
    const clampR = Math.min(arcDist, 3.16);
    const sagLift = (clampR * clampR) / (2 * Math.max(1, this._baseSurfaceR));

    if (arcDist <= 2.62) {
      return 0.28 + sagLift;
    }
    if (arcDist <= 2.76) {
      const t = (arcDist - 2.62) / (2.76 - 2.62);
      const s = t * t * (3 - 2 * t);
      return THREE.MathUtils.lerp(0.28, 0.2, s) + sagLift;
    }
    if (arcDist <= 3.16) {
      return 0.2 + sagLift;
    }
    // Smooth beveled access ramp descending from the landing pad edge onto the graded earth terrace
    const t = (arcDist - 3.16) / (3.74 - 3.16);
    const s = t * t * (3 - 2 * t);
    return (0.2 + sagLift) * (1 - s);
  }

  /**
   * Returns the world-space solid collision sphere for starships colliding with this outpost.
   */
  getShipCollisionSphere(outCenter = new THREE.Vector3()) {
    const wUp = planetLocalToWorldDir(this.planetDef, this.localDir);
    outCenter.set(
      this.group.position.x + wUp.x * 0.75,
      this.group.position.y + wUp.y * 0.75,
      this.group.position.z + wUp.z * 0.75
    );
    return { center: outCenter, radius: SHIP_COLLISION_RADIUS };
  }

  activeTurretCount() {
    let count = 0;
    for (let i = 0; i < this.bays.length; i += 1) {
      if (this.bays[i] > 0) count += 1;
    }
    return count;
  }

  totalFirepower() {
    let total = 0;
    for (let i = 0; i < this.bays.length; i += 1) {
      if (this.bays[i] > 0) total += this.bays[i];
    }
    return total;
  }

  fireCooldownMs() {
    let maxLevel = 0;
    for (let i = 0; i < this.bays.length; i += 1) {
      if (this.bays[i] > maxLevel) maxLevel = this.bays[i];
    }
    if (maxLevel <= 0) return 1600;
    return Math.round(fireInterval(maxLevel) * 1000);
  }

  syncToPlanet() {
    const def = this.planetDef;
    const wUp = planetLocalToWorldDir(def, this.localDir);
    const wTan = planetLocalToWorldDir(def, this.localTangent);
    const surfaceR = def.radius + planetGround(def, this.localDir);
    this._baseSurfaceR = surfaceR;

    this.group.position.set(
      def.position.x + wUp.x * surfaceR,
      def.position.y + wUp.y * surfaceR,
      def.position.z + wUp.z * surfaceR
    );

    _up.set(wUp.x, wUp.y, wUp.z).normalize();
    _fwd.set(wTan.x, wTan.y, wTan.z).normalize();
    _right.crossVectors(_up, _fwd).normalize();
    _fwd.crossVectors(_right, _up).normalize();
    _basis.makeBasis(_right, _up, _fwd);
    this.group.quaternion.setFromRotationMatrix(_basis);
  }

  getWorldPosition(out = new THREE.Vector3()) {
    return out.copy(this.group.position);
  }

  getSpawnSpot(out = new THREE.Vector3()) {
    const def = this.planetDef;
    const spotLocal = glideOnSphere(
      { x: this.localDir.x, y: this.localDir.y, z: this.localDir.z },
      this.localTangent,
      SPAWN_OFFSET,
      def.radius
    );
    const wSpot = planetLocalToWorldDir(def, spotLocal);
    const spotR = def.radius + planetGround(def, spotLocal);
    return out.set(
      def.position.x + wSpot.x * spotR,
      def.position.y + wSpot.y * spotR,
      def.position.z + wSpot.z * spotR
    );
  }

  getTurretOrigin(out = new THREE.Vector3()) {
    const wUp = planetLocalToWorldDir(this.planetDef, this.localDir);
    return out.set(
      this.group.position.x + wUp.x * 1.15,
      this.group.position.y + wUp.y * 1.15,
      this.group.position.z + wUp.z * 1.15
    );
  }

  dispose(scene) {
    if (this._moldTerrain && this.planetDef) {
      removePlanetBaseSite(this.planetDef, this._siteId);
    }
    if (scene) scene.remove(this.group);
    const disposeMat = (m) => {
      if (!m || m.userData?.gfxRole || m.userData?.sharedMat) return;
      if (m.map && !m.map.userData?.sharedPBR) m.map.dispose();
      m.dispose?.();
    };
    this.group.traverse((obj) => {
      if (obj.geometry && !obj.geometry.userData?.sharedGeo) {
        obj.geometry.dispose?.();
      }
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          obj.material.forEach(disposeMat);
        } else {
          disposeMat(obj.material);
        }
      }
    });
    this.guards = [];
  }
}
