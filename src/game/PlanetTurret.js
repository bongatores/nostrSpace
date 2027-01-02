import * as THREE from 'three';
import { planetLocalToWorldDir } from './planets.js';
import {
  getMaterial,
  createBeveledSlab,
  createBeveledPrism,
  mergeStaticMeshesByMaterial,
} from './gfx/index.js';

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

    // Standardized gfx PBR materials
    const titaniumMat = getMaterial('paintedMetal', {
      color: 0x1e293b,
      metalness: 0.72,
      roughness: 0.34,
      rimColor: 0x38bdf8,
      rimIntensity: 0.28,
    });
    const gunmetalMat = getMaterial('paintedMetal', {
      color: 0x334155,
      metalness: 0.66,
      roughness: 0.38,
      rimColor: 0x93c5fd,
      rimIntensity: 0.24,
    });
    const barrelSteelMat = getMaterial('brushedSteel', {
      color: 0x7c8ea6,
      metalness: 0.86,
      roughness: 0.24,
    });
    const darkTrimMat = getMaterial('carbon', {
      color: 0x0f172a,
      metalness: 0.36,
      roughness: 0.5,
    });
    const cyanGlowMat = getMaterial('emissive', {
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.55,
    });
    const amberOpticMat = getMaterial('emissive', {
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.45,
    });
    const holoGlassMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.11,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const tempGeos = [];
    const trackTemp = (geo) => {
      tempGeos.push(geo);
      return geo;
    };

    // Armored dark-titanium beveled receiver housing
    const coreReceiver = new THREE.Mesh(
      trackTemp(createBeveledSlab(0.24, 0.135, 0.37, 0.022)),
      titaniumMat
    );
    coreReceiver.position.set(0, -0.01, 0.04);
    gunBody.add(coreReceiver);

    const upperShroud = new THREE.Mesh(
      trackTemp(createBeveledSlab(0.185, 0.058, 0.33, 0.014)),
      gunmetalMat
    );
    upperShroud.position.set(0, 0.072, 0.02);
    gunBody.add(upperShroud);

    // Side armor cheek plates, stepped heat-dissipation cooling fins & ammo feed housings
    const cheekGeo = trackTemp(createBeveledSlab(0.058, 0.115, 0.27, 0.012));
    const ammoFeedGeo = trackTemp(createBeveledSlab(0.068, 0.078, 0.15, 0.012));
    const coolingFinGeo = trackTemp(createBeveledSlab(0.024, 0.064, 0.014, 0.003));
    const sideStripGeo = trackTemp(createBeveledSlab(0.01, 0.015, 0.21, 0.002));
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(cheekGeo, gunmetalMat);
      cheek.position.set(side * 0.142, 0.0, 0.05);
      cheek.rotation.z = side * -0.14;
      gunBody.add(cheek);

      const feed = new THREE.Mesh(ammoFeedGeo, darkTrimMat);
      feed.position.set(side * 0.168, -0.065, 0.08);
      gunBody.add(feed);

      // Slotted lateral radiator cooling fins along each receiver flank
      for (let f = 0; f < 5; f += 1) {
        const fin = new THREE.Mesh(coolingFinGeo, barrelSteelMat);
        fin.position.set(side * 0.162, 0.036, -0.08 + f * 0.042);
        gunBody.add(fin);
      }

      // Glowing cyan side conduit strip
      const sideStrip = new THREE.Mesh(sideStripGeo, cyanGlowMat);
      sideStrip.position.set(side * 0.176, 0.012, 0.04);
      gunBody.add(sideStrip);
    }

    // Rear turret yoke / chamfered octagonal breech damper + cradle
    const breech = new THREE.Mesh(
      trackTemp(createBeveledSlab(0.285, 0.115, 0.13, 0.018)),
      darkTrimMat
    );
    breech.position.set(0, -0.045, 0.23);
    gunBody.add(breech);

    const breechDrumGeo = trackTemp(createBeveledPrism(0.058, 0.14, 8, 0.012));
    breechDrumGeo.rotateX(Math.PI / 2);
    const breechDrum = new THREE.Mesh(breechDrumGeo, barrelSteelMat);
    breechDrum.position.set(0, -0.015, 0.24);
    gunBody.add(breechDrum);

    // Under-barrel stabilizer bridge & twin hydraulic recoil buffers
    const bridge = new THREE.Mesh(
      trackTemp(createBeveledSlab(0.33, 0.034, 0.09, 0.008)),
      darkTrimMat
    );
    bridge.position.set(0, -0.066, -0.1);
    gunBody.add(bridge);

    const bufferGeo = trackTemp(createBeveledPrism(0.022, 0.16, 8, 0.005));
    bufferGeo.rotateX(Math.PI / 2);
    for (const side of [-1, 1]) {
      const buffer = new THREE.Mesh(bufferGeo, barrelSteelMat);
      buffer.position.set(side * 0.085, -0.062, -0.04);
      gunBody.add(buffer);
    }

    // Top Picatinny / glowing cyan energy rail
    const railBase = new THREE.Mesh(
      trackTemp(createBeveledSlab(0.078, 0.02, 0.3, 0.005)),
      darkTrimMat
    );
    railBase.position.set(0, 0.106, 0.01);
    gunBody.add(railBase);

    const railToothGeo = trackTemp(createBeveledSlab(0.068, 0.011, 0.019, 0.002));
    for (let i = 0; i < 7; i += 1) {
      const tooth = new THREE.Mesh(railToothGeo, gunmetalMat);
      tooth.position.set(0, 0.118, -0.11 + i * 0.04);
      gunBody.add(tooth);
    }

    const energyRailGeo = trackTemp(createBeveledSlab(0.011, 0.013, 0.28, 0.002));
    for (const side of [-1, 1]) {
      const energyRail = new THREE.Mesh(energyRailGeo, cyanGlowMat);
      energyRail.position.set(side * 0.045, 0.108, 0.01);
      gunBody.add(energyRail);
    }

    // Side-mounted laser target-lock optic sensor pod
    const opticHousing = new THREE.Mesh(
      trackTemp(createBeveledSlab(0.046, 0.042, 0.095, 0.008)),
      titaniumMat
    );
    opticHousing.position.set(0.115, 0.085, -0.09);
    gunBody.add(opticHousing);

    const opticLensGeo = trackTemp(createBeveledPrism(0.015, 0.016, 8, 0.003));
    opticLensGeo.rotateX(Math.PI / 2);
    const opticLens = new THREE.Mesh(opticLensGeo, amberOpticMat);
    opticLens.position.set(0.115, 0.085, -0.138);
    gunBody.add(opticLens);

    const opticStatus = new THREE.Mesh(
      trackTemp(createBeveledSlab(0.014, 0.008, 0.024, 0.002)),
      cyanGlowMat
    );
    opticStatus.position.set(0.115, 0.108, -0.085);
    gunBody.add(opticStatus);

    // Translucent holographic sight frame positioned right below center
    // so the HUD cyan crosshair sits cleanly in the sight picture
    const sightGroup = new THREE.Group();
    sightGroup.position.set(0, 0.124, -0.03);
    gunBody.add(sightGroup);

    const sightBase = new THREE.Mesh(
      trackTemp(createBeveledSlab(0.114, 0.016, 0.058, 0.004)),
      darkTrimMat
    );
    sightBase.position.set(0, 0.004, 0);
    sightGroup.add(sightBase);

    const stanchionGeo = trackTemp(createBeveledSlab(0.012, 0.07, 0.024, 0.003));
    const topEarGeo = trackTemp(createBeveledSlab(0.026, 0.009, 0.024, 0.002));
    const tickGeo = trackTemp(new THREE.BoxGeometry(0.012, 0.004, 0.004));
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
    const tubeGeo = trackTemp(new THREE.CylinderGeometry(0.011, 0.011, 0.52, 8));
    tubeGeo.rotateX(Math.PI / 2);
    const collarGeo = trackTemp(createBeveledPrism(0.039, 0.034, 8, 0.006));
    collarGeo.rotateX(Math.PI / 2);
    const shroudGeo = trackTemp(createBeveledPrism(0.048, 0.145, 8, 0.009));
    shroudGeo.rotateX(Math.PI / 2);
    const shroudFinGeo = trackTemp(createBeveledPrism(0.055, 0.012, 8, 0.003));
    shroudFinGeo.rotateX(Math.PI / 2);
    const brakeGeo = trackTemp(createBeveledPrism(0.039, 0.078, 8, 0.007));
    brakeGeo.rotateX(Math.PI / 2);
    const muzzleRingGeo = trackTemp(createBeveledPrism(0.042, 0.014, 8, 0.003));
    muzzleRingGeo.rotateX(Math.PI / 2);

    const buildBarrelAssembly = (sideX) => {
      const assembly = new THREE.Group();
      assembly.position.set(sideX, BARREL_BASE_Y, BARREL_BASE_Z);

      // Rear chamfered octagonal cooling shroud + finned heat sinks
      const shroud = new THREE.Mesh(shroudGeo, titaniumMat);
      shroud.position.set(0, 0, -0.03);
      assembly.add(shroud);

      for (let f = 0; f < 3; f += 1) {
        const fin = new THREE.Mesh(shroudFinGeo, gunmetalMat);
        fin.position.set(0, 0, -0.075 + f * 0.035);
        assembly.add(fin);
      }

      // Rotating 3-tube cluster + beveled cooling collars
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

      mergeStaticMeshesByMaterial(cluster);
      assembly.add(cluster);

      // Chamfered muzzle brake + glowing accelerator ring
      const brake = new THREE.Mesh(brakeGeo, darkTrimMat);
      brake.position.set(0, 0, -0.49);
      assembly.add(brake);

      const muzzleGlow = new THREE.Mesh(muzzleRingGeo, cyanGlowMat);
      muzzleGlow.position.set(0, 0, -0.455);
      assembly.add(muzzleGlow);

      // Additive fiery muzzle flash cone (animated independently per barrel)
      const flashGeo = new THREE.ConeGeometry(0.072, 0.24, 8, 1, true);
      flashGeo.rotateX(-Math.PI / 2);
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

      // Merge non-rotating static shroud/fin/brake pieces on this reciprocating barrel assembly
      mergeStaticMeshesByMaterial(assembly, { exclude: [cluster, flashMesh] });

      gunBody.add(assembly);
      return { assembly, cluster, flashMesh };
    };

    const left = buildBarrelAssembly(-BARREL_OFFSET_X);
    const right = buildBarrelAssembly(BARREL_OFFSET_X);

    // Merge all static receiver/shroud/fin/rail/sight meshes while keeping animated barrel assemblies intact
    mergeStaticMeshesByMaterial(gunBody, { exclude: [left.assembly, right.assembly, holoPane] });

    // Free temporary source geometries that are no longer referenced after merging
    const liveGeos = new Set();
    rig.traverse((obj) => {
      if (obj.isMesh && obj.geometry) liveGeos.add(obj.geometry);
    });
    for (let i = 0; i < tempGeos.length; i += 1) {
      if (!liveGeos.has(tempGeos[i])) tempGeos[i].dispose();
    }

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
      materials.forEach((m) => {
        if (!m.userData?.gfxRole) m.dispose?.();
      });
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
