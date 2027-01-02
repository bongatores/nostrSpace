import * as THREE from 'three';
import { TextSprite, TextTexture } from './TextSprite';
import { BAYS, bayAngle, clampGarrison, fireInterval } from './base.js';
import { anyTangent, glideOnSphere, planetGround, planetLocalToWorldDir } from './planets.js';
import { getHullPBRMaps, applyFresnelRim } from './ProceduralMaterials.js';

const TURRET_RING_RADIUS = 2.35;
const SPAWN_OFFSET = 3.4;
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

let _sharedGuardGeos = null;

/** Shared low-poly guard geometries cached once so deploying guards allocates zero GPU buffers. */
function getGuardGeometries() {
  if (_sharedGuardGeos) return _sharedGuardGeos;
  const ring = new THREE.RingGeometry(0.3, 0.4, 12);
  ring.rotateX(-Math.PI / 2);
  const geos = {
    torso: new THREE.BoxGeometry(0.32, 0.4, 0.22),
    chestStrip: new THREE.BoxGeometry(0.24, 0.06, 0.24),
    pauldron: new THREE.BoxGeometry(0.12, 0.12, 0.18),
    pack: new THREE.BoxGeometry(0.22, 0.28, 0.12),
    helmet: new THREE.SphereGeometry(0.165, 8, 6),
    visor: new THREE.BoxGeometry(0.21, 0.085, 0.08),
    leg: new THREE.BoxGeometry(0.11, 0.34, 0.12),
    arm: new THREE.BoxGeometry(0.095, 0.28, 0.1),
    rifleBody: new THREE.BoxGeometry(0.08, 0.11, 0.42),
    rifleGlow: new THREE.BoxGeometry(0.05, 0.04, 0.26),
    ring,
  };
  for (const geo of Object.values(geos)) {
    geo.userData.sharedGeo = true;
  }
  _sharedGuardGeos = geos;
  return geos;
}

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

function buildOutpostTurret(level, accentMat, hullMat, trimMat) {
  const root = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.28, 8), trimMat);
  base.position.y = 0.14;
  base.castShadow = true;
  base.receiveShadow = true;
  root.add(base);

  const head = new THREE.Group();
  head.position.y = 0.4;
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.48), hullMat);
  housing.castShadow = true;
  housing.receiveShadow = true;
  head.add(housing);

  const barrelGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.72, 6);
  barrelGeo.rotateX(Math.PI / 2);
  for (let i = 0; i < level; i += 1) {
    const barrel = new THREE.Mesh(barrelGeo, accentMat);
    barrel.position.set((i - (level - 1) / 2) * 0.15, 0.02, 0.46);
    barrel.castShadow = true;
    barrel.receiveShadow = true;
    head.add(barrel);
  }
  root.add(head);
  return root;
}

/**
 * 3D surface outpost renderer anchored to a planet's rotating local frame.
 */
export class PlanetBaseView {
  constructor({ pubkey, ownerName, planetDef, localDir, bays, garrison = 0, isOwn = false, isMobile = false }) {
    this.pubkey = pubkey;
    this.ownerName = ownerName || 'Pilot';
    this.planetDef = planetDef;
    this.localDir = normalizeDir(localDir);
    this.localTangent = anyTangent(this.localDir);
    this.bays = Array(BAYS).fill(0);
    this.garrisonCount = 0;
    this.guards = [];
    this.isOwn = Boolean(isOwn);
    this.isMobile = Boolean(isMobile);
    this.lastShotAt = 0;

    // Precompute planet-local orthonormal frame matching syncToPlanet()
    this._localUp = new THREE.Vector3(this.localDir.x, this.localDir.y, this.localDir.z).normalize();
    const tmpTan = new THREE.Vector3(this.localTangent.x, this.localTangent.y, this.localTangent.z).normalize();
    this._localRight = new THREE.Vector3().crossVectors(this._localUp, tmpTan).normalize();
    this._localFwd = new THREE.Vector3().crossVectors(this._localRight, this._localUp).normalize();
    this._baseSurfaceR = planetDef.radius + planetGround(planetDef, this.localDir) + 0.12;

    const accentHex = this.isOwn ? 0x34d399 : 0xa78bfa;
    const labelColor = this.isOwn ? '#34d399' : '#a78bfa';
    this._labelColor = labelColor;

    const hullPBR = getHullPBRMaps();
    const hullNormalScale = new THREE.Vector2(0.72, 0.72);
    const hullFullPBR = hullPBR.normalMap
      ? {
          map: hullPBR.map,
          normalMap: hullPBR.normalMap,
          normalScale: hullNormalScale,
          roughnessMap: hullPBR.roughnessMap,
          aoMap: hullPBR.aoMap,
          aoMapIntensity: 0.72,
        }
      : {};

    this._padMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x475569,
        roughness: hullPBR.roughnessMap ? 0.96 : 0.65,
        metalness: 0.48,
        envMapIntensity: 1.15,
        flatShading: true,
        ...hullFullPBR,
      }),
      { color: accentHex, intensity: 0.32, power: 3.2 }
    );
    this._hullMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: hullPBR.roughnessMap ? 0.86 : 0.48,
        metalness: 0.44,
        envMapIntensity: 1.25,
        ...hullFullPBR,
      }),
      { color: 0x93c5fd, intensity: 0.48, power: 3.0 }
    );
    this._trimMat = applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: hullPBR.roughnessMap ? 0.90 : 0.6,
        metalness: 0.56,
        envMapIntensity: 1.20,
        flatShading: true,
        ...hullFullPBR,
      }),
      { color: 0x93c5fd, intensity: 0.38, power: 3.0 }
    );
    this._accentMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 0.85,
      roughness: 0.35,
      metalness: 0.3,
      envMapIntensity: 1.15,
    });
    this._guardArmorMat = new THREE.MeshStandardMaterial({
      color: this.isOwn ? 0xe2e8f0 : 0xd8d2f8,
      roughness: 0.45,
      metalness: 0.42,
      envMapIntensity: 1.15,
    });
    this._guardDarkMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.65,
      metalness: 0.48,
      envMapIntensity: 1.0,
    });
    this._guardRingMat = new THREE.MeshBasicMaterial({
      color: accentHex,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.group = new THREE.Group();

    // Hexagonal metallic landing/foundation pad
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.2, 0.32, 6), this._padMat);
    pad.position.y = 0;
    this.group.add(pad);

    // Glowing perimeter ring around the pad
    const ringGeo = new THREE.TorusGeometry(2.9, 0.08, 8, 24);
    ringGeo.rotateX(Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, this._accentMat);
    ring.position.y = 0.14;
    this.group.add(ring);

    // Central habitat dome
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1.25, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      this._hullMat
    );
    dome.position.y = 0.16;
    this.group.add(dome);

    // Dorsal cupola twin-barrel machine gun mounted cleanly on top of the dome
    this.cupolaGun = new THREE.Group();
    this.cupolaGun.position.y = 1.38;

    const cupolaRing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.56, 0.24, 10),
      this._trimMat
    );
    cupolaRing.position.y = 0.08;
    this.cupolaGun.add(cupolaRing);

    const gunHousing = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.34, 0.68), this._hullMat);
    gunHousing.position.y = 0.34;
    this.cupolaGun.add(gunHousing);

    const gunAccent = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.07, 0.42), this._accentMat);
    gunAccent.position.set(0, 0.52, -0.02);
    this.cupolaGun.add(gunAccent);

    const cupolaBarrelGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.96, 8);
    cupolaBarrelGeo.rotateX(Math.PI / 2);
    for (const side of [-0.16, 0.16]) {
      const barrel = new THREE.Mesh(cupolaBarrelGeo, this._trimMat);
      barrel.position.set(side, 0.36, 0.72);
      this.cupolaGun.add(barrel);

      const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 8), this._accentMat);
      muzzle.rotation.x = Math.PI / 2;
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

    // Enable shadows on all opaque outpost structural meshes (zero cost on mobile when shadows disabled)
    this.group.traverse((obj) => {
      if (obj.isMesh && !obj.material?.transparent) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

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
    const g = getGuardGeometries();
    const isMob = this.isMobile;
    const root = new THREE.Group();

    const torso = new THREE.Mesh(g.torso, this._guardArmorMat);
    torso.position.set(0, 0.56, 0);
    root.add(torso);

    if (!isMob) {
      const chestStrip = new THREE.Mesh(g.chestStrip, this._accentMat);
      chestStrip.position.set(0, 0.6, 0.01);
      root.add(chestStrip);

      for (const side of [-1, 1]) {
        const pauldron = new THREE.Mesh(g.pauldron, this._trimMat);
        pauldron.position.set(side * 0.21, 0.71, 0);
        root.add(pauldron);
      }

      const pack = new THREE.Mesh(g.pack, this._guardDarkMat);
      pack.position.set(0, 0.58, -0.16);
      root.add(pack);
    }

    const helmet = new THREE.Mesh(g.helmet, this._guardArmorMat);
    helmet.position.set(0, 0.88, 0.01);
    root.add(helmet);

    const visor = new THREE.Mesh(g.visor, this._accentMat);
    visor.position.set(0, 0.89, 0.125);
    root.add(visor);

    const legL = new THREE.Group();
    legL.position.set(-0.09, 0.35, 0);
    const legLMesh = new THREE.Mesh(g.leg, this._guardDarkMat);
    legLMesh.position.y = -0.17;
    legL.add(legLMesh);
    root.add(legL);

    const legR = new THREE.Group();
    legR.position.set(0.09, 0.35, 0);
    const legRMesh = new THREE.Mesh(g.leg, this._guardDarkMat);
    legRMesh.position.y = -0.17;
    legR.add(legRMesh);
    root.add(legR);

    const armL = new THREE.Group();
    armL.position.set(-0.21, 0.67, 0);
    if (!isMob) {
      const armLMesh = new THREE.Mesh(g.arm, this._trimMat);
      armLMesh.position.y = -0.12;
      armL.add(armLMesh);
      root.add(armL);
    }

    const armR = new THREE.Group();
    armR.position.set(0.21, 0.67, 0.05);
    if (!isMob) {
      const armRMesh = new THREE.Mesh(g.arm, this._trimMat);
      armRMesh.position.y = -0.1;
      armR.add(armRMesh);
    }

    const rifle = new THREE.Group();
    rifle.position.set(0, -0.12, 0.18);
    const rifleBody = new THREE.Mesh(g.rifleBody, this._guardDarkMat);
    rifle.add(rifleBody);
    const rifleGlow = new THREE.Mesh(g.rifleGlow, this._accentMat);
    rifleGlow.position.set(0, 0.04, 0.16);
    rifle.add(rifleGlow);
    armR.add(rifle);
    root.add(armR);

    const ring = new THREE.Mesh(g.ring, this._guardRingMat);
    ring.position.y = 0.04;
    root.add(ring);

    if (!isMob) {
      root.traverse((obj) => {
        if (obj.isMesh && !obj.material?.transparent) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
    }

    return { root, parts: { legL, legR, armL, armR, rifle } };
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

    // Grow or shrink guard pool without reallocating shared geometries/materials
    while (this.guards.length > next) {
      const removed = this.guards.pop();
      this.garrisonGroup.remove(removed.root);
    }

    while (this.guards.length < next) {
      const idx = this.guards.length;
      const { root, parts } = this._buildGuardMesh();
      const angle = (idx / Math.max(1, next)) * Math.PI * 2 + 0.35;
      const patrolRadius = idx % 2 === 0 ? 4.85 : 6.05;
      const dirSign = idx % 2 === 0 ? 1 : -1;
      const guard = {
        idx,
        root,
        parts,
        angle,
        patrolRadius,
        patrolSpeed: (0.21 + (idx % 3) * 0.045) * dirSign,
        yaw: angle + (dirSign > 0 ? Math.PI : 0),
        walkPhase: idx * 1.4,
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
   * Patrols friendly guard troopers around the outpost perimeter, animates their stride,
   * and fires defensive plasma bolts at nearby hostile wildlife, Citadel troopers, or raiders.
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
            if (t.worldUp) _worldTarget.addScaledVector(t.worldUp, 0.55);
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

      // Patrol around perimeter; slow down to steady aim while engaging hostiles
      const moveScale = hasTarget ? 0.32 : 1.0;
      g.angle += g.patrolSpeed * moveScale * stepDt;
      g.walkPhase += (hasTarget ? 4.2 : 7.4) * stepDt;

      let desiredYaw;
      if (hasTarget) {
        _localTarget.copy(_worldTarget).applyMatrix4(_invBaseMat);
        const dx = _localTarget.x - g.root.position.x;
        const dz = _localTarget.z - g.root.position.z;
        desiredYaw = Math.atan2(dx, dz);

        const horizDist = Math.max(0.5, Math.hypot(dx, dz));
        const dy = _localTarget.y - (g.root.position.y + 0.65);
        const pitch = THREE.MathUtils.clamp(-Math.atan2(dy, horizDist), -0.95, 0.35);
        g.parts.armR.rotation.x = THREE.MathUtils.lerp(g.parts.armR.rotation.x, pitch, Math.min(1, stepDt * 10));
      } else {
        // Tangent heading along circular patrol path: d/dtheta (cos t, sin t) = (-sin t, cos t)
        const sign = g.patrolSpeed >= 0 ? 1 : -1;
        desiredYaw = Math.atan2(-Math.sin(g.angle) * sign, Math.cos(g.angle) * sign);
        g.parts.armR.rotation.x = THREE.MathUtils.lerp(g.parts.armR.rotation.x, 0, Math.min(1, stepDt * 8));
      }

      const yawDelta = normalizeAngleDelta(desiredYaw - g.yaw);
      g.yaw += yawDelta * Math.min(1, stepDt * (hasTarget ? 10 : 6));
      this._placeGuardOnSurface(g);

      // Walk stride and rifle recoil animation
      const stride = Math.sin(g.walkPhase) * (hasTarget ? 0.25 : 0.55);
      g.parts.legL.rotation.x = stride;
      g.parts.legR.rotation.x = -stride;
      g.parts.armL.rotation.x = -stride * 0.5;
      g.parts.rifle.position.z = 0.18 - g.recoil * 0.1;

      if (hasTarget && onFireBolt && g.fireCooldown <= 0 && Math.abs(yawDelta) < 0.45) {
        g.fireCooldown = 1.15 + (g.idx % 3) * 0.2 + Math.random() * 0.25;
        g.recoil = 1.0;
        _muzzleWorld
          .set(g.root.position.x, g.root.position.y + 0.68, g.root.position.z)
          .applyMatrix4(this.group.matrixWorld);
        _shotDir.copy(_worldTarget).sub(_muzzleWorld);
        if (_shotDir.lengthSq() > 1e-6) {
          _shotDir.normalize();
          onFireBolt(_muzzleWorld.clone().addScaledVector(_shotDir, 0.55), _shotDir.clone(), this);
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
      const turret = buildOutpostTurret(level, this._accentMat, this._hullMat, this._trimMat);
      turret.position.set(Math.sin(angle) * TURRET_RING_RADIUS, 0.16, Math.cos(angle) * TURRET_RING_RADIUS);
      turret.rotation.y = angle;
      this.turretGroup.add(turret);
    }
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
    const surfaceR = def.radius + planetGround(def, this.localDir) + 0.12;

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
    if (scene) scene.remove(this.group);
    const disposeMat = (m) => {
      if (!m) return;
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
