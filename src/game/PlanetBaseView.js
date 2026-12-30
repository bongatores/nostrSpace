import { THREE, FLAT } from '@enable3d/phaser-extension';
import { BAYS, bayAngle, fireInterval } from './base.js';
import { anyTangent, glideOnSphere, planetGround, planetLocalToWorldDir } from './planets.js';
import { getHullPBRMaps, applyFresnelRim } from './ProceduralMaterials.js';

const TURRET_RING_RADIUS = 2.35;
const SPAWN_OFFSET = 3.4;

const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _basis = new THREE.Matrix4();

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
  constructor({ pubkey, ownerName, planetDef, localDir, bays, isOwn = false }) {
    this.pubkey = pubkey;
    this.ownerName = ownerName || 'Pilot';
    this.planetDef = planetDef;
    this.localDir = normalizeDir(localDir);
    this.localTangent = anyTangent(this.localDir);
    this.bays = Array(BAYS).fill(0);
    this.isOwn = Boolean(isOwn);
    this.lastShotAt = 0;

    const accentHex = this.isOwn ? 0x34d399 : 0xa78bfa;
    const labelColor = this.isOwn ? '#34d399' : '#a78bfa';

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

    // Enable shadows on all opaque outpost structural meshes (zero cost on mobile when shadows disabled)
    this.group.traverse((obj) => {
      if (obj.isMesh && !obj.material?.transparent) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    // Nameplate floating above the cupola gun
    const labelText = this.isOwn ? 'Your Planet Base' : `${this.ownerName}'s Outpost`;
    const texture = new FLAT.TextTexture(labelText, { color: labelColor });
    this.label = new FLAT.TextSprite(texture);
    this.label.position.y = 2.95;
    this.label.setScale(0.0032);
    this.group.add(this.label);

    this.setBays(bays);
    this.syncToPlanet();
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
      obj.geometry?.dispose?.();
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          obj.material.forEach(disposeMat);
        } else {
          disposeMat(obj.material);
        }
      }
    });
  }
}
