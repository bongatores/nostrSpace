import { THREE } from '@enable3d/phaser-extension';
import { planetLocalToWorldDir } from './planets';

const GUN_BASE_Y = -0.22;
const GUN_BASE_Z = -0.48;
const BARREL_OFFSET_X = 0.135;
const BARREL_BASE_Y = 0.01;
const BARREL_BASE_Z = -0.06;
const MUZZLE_TIP_Z = -0.54;

/**
 * First-person mounted dual-barrel sci-fi rotary machine gun controller
 * and 3D viewmodel for planetary surface bases (PlanetBaseView).
 */
export class PlanetTurret {
  constructor() {
    this.active = false;
    this.base = null;
    this.isSpaceBase = false;
    this.yaw = 0;
    this.pitch = 0.14;
    this.barrelSide = 0;
    this.recoilL = 0;
    this.recoilR = 0;
    this.flashL = 0;
    this.flashR = 0;
    this.barrelSpin = 0;
    this.spinSpeed = 0;
    this.gunRig = null;

    this.gunBody = null;
    this.barrelL = null;
    this.barrelR = null;
    this.barrelClusterL = null;
    this.barrelClusterR = null;
    this.flashMeshL = null;
    this.flashMeshR = null;

    this._worldUp = new THREE.Vector3();
    this._baseFwd = new THREE.Vector3();
    this._baseRight = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._lookDir = new THREE.Vector3();
    this._lookTarget = new THREE.Vector3();
    this._camDir = new THREE.Vector3();
    this._muzzle = new THREE.Vector3();
    this._aimPoint = new THREE.Vector3();
  }

  _buildGunViewModel() {
    const rig = new THREE.Group();
    const gunBody = new THREE.Group();
    gunBody.position.set(0, GUN_BASE_Y, GUN_BASE_Z);
    rig.add(gunBody);

    // Materials
    const titaniumMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.72,
      roughness: 0.34,
      flatShading: true,
    });
    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.66,
      roughness: 0.4,
      flatShading: true,
    });
    const barrelSteelMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.84,
      roughness: 0.24,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.55,
      roughness: 0.48,
    });
    const cyanGlowMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.5,
      roughness: 0.25,
      metalness: 0.2,
    });
    const holoGlassMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.11,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // Armored dark-titanium receiver housing
    const coreReceiver = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.13, 0.36), titaniumMat);
    coreReceiver.position.set(0, -0.01, 0.04);
    gunBody.add(coreReceiver);

    const upperShroud = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.055, 0.32), gunmetalMat);
    upperShroud.position.set(0, 0.072, 0.02);
    gunBody.add(upperShroud);

    // Side armor cheek plates & ammo feed housings
    const cheekGeo = new THREE.BoxGeometry(0.055, 0.11, 0.26);
    const ammoFeedGeo = new THREE.BoxGeometry(0.065, 0.075, 0.14);
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(cheekGeo, gunmetalMat);
      cheek.position.set(side * 0.142, 0.0, 0.05);
      cheek.rotation.z = side * -0.14;
      gunBody.add(cheek);

      const feed = new THREE.Mesh(ammoFeedGeo, darkTrimMat);
      feed.position.set(side * 0.165, -0.065, 0.08);
      gunBody.add(feed);

      // Glowing cyan side conduit strip
      const sideStrip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.014, 0.2), cyanGlowMat);
      sideStrip.position.set(side * 0.172, 0.015, 0.04);
      gunBody.add(sideStrip);
    }

    // Rear turret yoke / breech cradle
    const breech = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 0.12), darkTrimMat);
    breech.position.set(0, -0.045, 0.23);
    gunBody.add(breech);

    // Under-barrel stabilizer bridge
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.08), darkTrimMat);
    bridge.position.set(0, -0.065, -0.1);
    gunBody.add(bridge);

    // Top Picatinny / glowing cyan energy rail
    const railBase = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.018, 0.3), darkTrimMat);
    railBase.position.set(0, 0.106, 0.01);
    gunBody.add(railBase);

    const railToothGeo = new THREE.BoxGeometry(0.068, 0.01, 0.018);
    for (let i = 0; i < 7; i += 1) {
      const tooth = new THREE.Mesh(railToothGeo, gunmetalMat);
      tooth.position.set(0, 0.118, -0.11 + i * 0.04);
      gunBody.add(tooth);
    }

    const energyRailGeo = new THREE.BoxGeometry(0.01, 0.012, 0.28);
    for (const side of [-1, 1]) {
      const energyRail = new THREE.Mesh(energyRailGeo, cyanGlowMat);
      energyRail.position.set(side * 0.044, 0.108, 0.01);
      gunBody.add(energyRail);
    }

    // Translucent holographic sight frame positioned right below center
    // so the HUD cyan crosshair sits cleanly in the sight picture
    const sightGroup = new THREE.Group();
    sightGroup.position.set(0, 0.124, -0.03);
    gunBody.add(sightGroup);

    const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.014, 0.055), darkTrimMat);
    sightBase.position.set(0, 0.004, 0);
    sightGroup.add(sightBase);

    const stanchionGeo = new THREE.BoxGeometry(0.01, 0.068, 0.022);
    const topEarGeo = new THREE.BoxGeometry(0.024, 0.008, 0.022);
    const tickGeo = new THREE.BoxGeometry(0.012, 0.004, 0.004);
    for (const side of [-1, 1]) {
      const stanchion = new THREE.Mesh(stanchionGeo, titaniumMat);
      stanchion.position.set(side * 0.056, 0.042, 0);
      stanchion.rotation.z = side * -0.08;
      sightGroup.add(stanchion);

      const topEar = new THREE.Mesh(topEarGeo, gunmetalMat);
      topEar.position.set(side * 0.045, 0.074, 0);
      sightGroup.add(topEar);

      const tick = new THREE.Mesh(tickGeo, cyanGlowMat);
      tick.position.set(side * 0.044, 0.042, -0.008);
      sightGroup.add(tick);
    }

    const holoPane = new THREE.Mesh(new THREE.PlaneGeometry(0.102, 0.064), holoGlassMat);
    holoPane.position.set(0, 0.042, 0);
    sightGroup.add(holoPane);

    // Helper to construct each reciprocating 3-tube rotary barrel assembly
    const tubeGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.52, 8);
    tubeGeo.rotateX(Math.PI / 2);
    const collarGeo = new THREE.CylinderGeometry(0.038, 0.038, 0.034, 12);
    collarGeo.rotateX(Math.PI / 2);
    const shroudGeo = new THREE.CylinderGeometry(0.044, 0.048, 0.14, 10);
    shroudGeo.rotateX(Math.PI / 2);
    const brakeGeo = new THREE.CylinderGeometry(0.034, 0.04, 0.075, 10);
    brakeGeo.rotateX(Math.PI / 2);
    const flashGeo = new THREE.ConeGeometry(0.072, 0.24, 8, 1, true);
    flashGeo.rotateX(-Math.PI / 2);

    const buildBarrelAssembly = (sideX) => {
      const assembly = new THREE.Group();
      assembly.position.set(sideX, BARREL_BASE_Y, BARREL_BASE_Z);

      // Rear cooling shroud
      const shroud = new THREE.Mesh(shroudGeo, titaniumMat);
      shroud.position.set(0, 0, -0.03);
      assembly.add(shroud);

      // Rotating 3-tube cluster + cooling collars
      const cluster = new THREE.Group();
      const tubeRadius = 0.02;
      for (let i = 0; i < 3; i += 1) {
        const angle = (i * Math.PI * 2) / 3;
        const tube = new THREE.Mesh(tubeGeo, barrelSteelMat);
        tube.position.set(Math.cos(angle) * tubeRadius, Math.sin(angle) * tubeRadius, -0.26);
        cluster.add(tube);
      }

      const rearCollar = new THREE.Mesh(collarGeo, gunmetalMat);
      rearCollar.position.set(0, 0, -0.18);
      cluster.add(rearCollar);

      const frontCollar = new THREE.Mesh(collarGeo, darkTrimMat);
      frontCollar.position.set(0, 0, -0.37);
      cluster.add(frontCollar);

      assembly.add(cluster);

      // Muzzle brake
      const brake = new THREE.Mesh(brakeGeo, darkTrimMat);
      brake.position.set(0, 0, -0.49);
      assembly.add(brake);

      // Additive fiery muzzle flash cone
      const flashMat = new THREE.MeshBasicMaterial({
        color: 0xffe066,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flashMesh = new THREE.Mesh(flashGeo, flashMat);
      flashMesh.position.set(0, 0, MUZZLE_TIP_Z - 0.11);
      assembly.add(flashMesh);

      gunBody.add(assembly);
      return { assembly, cluster, flashMesh };
    };

    const left = buildBarrelAssembly(-BARREL_OFFSET_X);
    const right = buildBarrelAssembly(BARREL_OFFSET_X);

    // Prevent close viewmodel meshes from frustum-culling at extreme angles
    rig.traverse((obj) => {
      if (obj.isMesh) {
        obj.frustumCulled = false;
      }
    });

    this.gunBody = gunBody;
    this.barrelL = left.assembly;
    this.barrelR = right.assembly;
    this.barrelClusterL = left.cluster;
    this.barrelClusterR = right.cluster;
    this.flashMeshL = left.flashMesh;
    this.flashMeshR = right.flashMesh;

    return rig;
  }

  enter(baseView, camera, scene) {
    if (this.active && scene) {
      this.leave(scene);
    }
    this.active = true;
    this.base = baseView;
    this.isSpaceBase = Boolean(baseView?.isSpaceBase);
    if (this.base?.cupolaGun) {
      this.base.cupolaGun.visible = false;
    }
    this.yaw = 0;
    this.pitch = this.isSpaceBase ? 0.04 : 0.14;
    this.barrelSide = 0;
    this.recoilL = 0;
    this.recoilR = 0;
    this.flashL = 0;
    this.flashR = 0;
    this.barrelSpin = 0;
    this.spinSpeed = 0;

    this.gunRig = this._buildGunViewModel();
    if (scene) {
      scene.add(this.gunRig);
    }
    if (camera) {
      this.update(0, camera);
    }
  }

  leave(scene) {
    if (!this.active) return;
    if (this.base?.cupolaGun) {
      this.base.cupolaGun.visible = true;
    }
    if (this.gunRig) {
      if (scene) {
        scene.remove(this.gunRig);
      }
      const geometries = new Set();
      const materials = new Set();
      this.gunRig.traverse((obj) => {
        if (obj.geometry) geometries.add(obj.geometry);
        if (obj.material) {
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => materials.add(m));
          } else {
            materials.add(obj.material);
          }
        }
      });
      geometries.forEach((g) => g.dispose?.());
      materials.forEach((m) => m.dispose?.());
      this.gunRig = null;
    }

    this.gunBody = null;
    this.barrelL = null;
    this.barrelR = null;
    this.barrelClusterL = null;
    this.barrelClusterR = null;
    this.flashMeshL = null;
    this.flashMeshR = null;
    this.active = false;
    this.base = null;
    this.isSpaceBase = false;
  }

  look(dx, dy) {
    if (!this.active) return;
    this.yaw -= dx * 0.0034;
    const minPitch = this.isSpaceBase ? -1.25 : -0.34;
    const maxPitch = this.isSpaceBase ? 1.32 : 1.38;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0032, minPitch, maxPitch);
  }

  fire(camera) {
    this.barrelSide = 1 - this.barrelSide;
    const isLeft = this.barrelSide === 0;

    if (isLeft) {
      this.recoilL = 1;
      this.flashL = 1;
      if (this.flashMeshL) {
        this.flashMeshL.rotation.z = Math.random() * Math.PI * 2;
      }
    } else {
      this.recoilR = 1;
      this.flashR = 1;
      if (this.flashMeshR) {
        this.flashMeshR.rotation.z = Math.random() * Math.PI * 2;
      }
    }
    this.spinSpeed = Math.min(28, this.spinSpeed + 12);

    const origin = new THREE.Vector3();
    if (this.gunRig) {
      this.gunRig.updateMatrixWorld(true);
      this._muzzle.set(
        isLeft ? -BARREL_OFFSET_X : BARREL_OFFSET_X,
        GUN_BASE_Y + BARREL_BASE_Y,
        GUN_BASE_Z + BARREL_BASE_Z + MUZZLE_TIP_Z
      );
      this.gunRig.localToWorld(this._muzzle);
      origin.copy(this._muzzle);
    } else if (camera) {
      origin.copy(camera.position);
    }

    camera.getWorldDirection(this._camDir).normalize();
    this._aimPoint.copy(camera.position).addScaledVector(this._camDir, 42);
    const direction = new THREE.Vector3().subVectors(this._aimPoint, origin).normalize();

    return { origin, direction };
  }

  update(dt, camera) {
    if (!this.active || !this.base) return;

    if (this.isSpaceBase) {
      const station = this.base.baseObj;
      if (!station) return;
      this._worldUp.set(0, 1, 0).applyQuaternion(station.quaternion).normalize();
      this._baseFwd.set(0, 0, 1).applyQuaternion(station.quaternion).normalize();
      this._baseRight.crossVectors(this._baseFwd, this._worldUp).normalize();
      // Dorsal cupola mount on top of the orbital space base with clear 360° view of space
      this._eye.copy(station.position).addScaledVector(this._worldUp, 2.45);
    } else {
      const wUp = planetLocalToWorldDir(this.base.planetDef, this.base.localDir);
      const wFwd = planetLocalToWorldDir(this.base.planetDef, this.base.localTangent);
      this._worldUp.set(wUp.x, wUp.y, wUp.z).normalize();
      this._baseFwd.set(wFwd.x, wFwd.y, wFwd.z).normalize();
      this._baseRight.crossVectors(this._baseFwd, this._worldUp).normalize();
      // Elevated panoramic cupola camera anchor
      this._eye.copy(this.base.group.position).addScaledVector(this._worldUp, 2.05);
    }

    // Animate recoil, muzzle flashes, and rotary barrel spin
    this.recoilL = Math.max(0, this.recoilL - dt * 11);
    this.recoilR = Math.max(0, this.recoilR - dt * 11);
    this.flashL = Math.max(0, this.flashL - dt * 22);
    this.flashR = Math.max(0, this.flashR - dt * 22);
    this.barrelSpin += this.spinSpeed * dt;
    this.spinSpeed *= Math.max(0, 1 - dt * 4.5);

    // Slight recoil kick into the aim pitch
    const kickPitch = (this.recoilL + this.recoilR) * 0.008;
    const minPitch = this.isSpaceBase ? -1.25 : -0.34;
    const effPitch = THREE.MathUtils.clamp(this.pitch + kickPitch, minPitch, 1.42);
    const cosP = Math.cos(effPitch);
    const sinP = Math.sin(effPitch);
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);

    // Rotate baseFwd around worldUp by yaw (yaw -= dx turns right toward +_baseRight)
    this._lookDir
      .set(0, 0, 0)
      .addScaledVector(this._baseFwd, cosY * cosP)
      .addScaledVector(this._baseRight, -sinY * cosP)
      .addScaledVector(this._worldUp, sinP)
      .normalize();

    camera.position.copy(this._eye);
    camera.up.copy(this._worldUp);
    this._lookTarget.copy(this._eye).addScaledVector(this._lookDir, 24);
    camera.lookAt(this._lookTarget);
    camera.updateMatrixWorld();

    if (this.gunRig) {
      this.gunRig.position.copy(camera.position);
      this.gunRig.quaternion.copy(camera.quaternion);

      if (this.gunBody) {
        const bodyKick = (this.recoilL + this.recoilR) * 0.016;
        this.gunBody.position.z = GUN_BASE_Z + bodyKick;
        this.gunBody.rotation.x = bodyKick * 0.9;
      }
      if (this.barrelL) {
        this.barrelL.position.z = BARREL_BASE_Z + this.recoilL * 0.065;
      }
      if (this.barrelR) {
        this.barrelR.position.z = BARREL_BASE_Z + this.recoilR * 0.065;
      }
      if (this.barrelClusterL) {
        this.barrelClusterL.rotation.z = this.barrelSpin;
      }
      if (this.barrelClusterR) {
        this.barrelClusterR.rotation.z = -this.barrelSpin;
      }
      if (this.flashMeshL) {
        this.flashMeshL.material.opacity = this.flashL * 0.95;
        const sL = 0.65 + this.flashL * 0.65;
        this.flashMeshL.scale.set(sL, sL, 0.7 + this.flashL * 0.9);
      }
      if (this.flashMeshR) {
        this.flashMeshR.material.opacity = this.flashR * 0.95;
        const sR = 0.65 + this.flashR * 0.65;
        this.flashMeshR.scale.set(sR, sR, 0.7 + this.flashR * 0.9);
      }

      this.gunRig.updateMatrixWorld();
    }
  }

  hudState() {
    if (this.isSpaceBase) {
      return {
        kind: 'planetTurret',
        isSpaceBase: true,
        name: this.base?.ownerName ? `${this.base.ownerName}'s Space Base` : 'Space Base',
        ownerName: this.base?.ownerName || 'Space Base',
        own: Boolean(this.base?.isOwn),
      };
    }
    return {
      kind: 'planetTurret',
      isSpaceBase: false,
      name: this.base?.planetDef?.name || 'Planet',
      ownerName: this.base?.ownerName || 'Outpost',
      own: Boolean(this.base?.isOwn),
    };
  }
}
