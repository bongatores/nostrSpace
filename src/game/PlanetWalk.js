import * as THREE from 'three';
import { buildAstronaut } from './BaseView.js';
import { buildPlasmaCarbineRifle } from './AstronautModel.js';
import {
  PLANET_JUMP_SPEED,
  PLANET_RUN_SPEED,
  PLANET_WALK_SPEED,
  anyTangent,
  glideOnSphere,
  planetGround,
  planetLocalToWorldDir,
  planetWet,
  tangentOnSphere,
  worldDirToPlanetLocal,
} from './planets.js';
import { resolveSurfacePropCollisions } from './planetMining.js';

const _X = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _pUp = new THREE.Vector3();
const _pFwd = new THREE.Vector3();
const _basis = new THREE.Matrix4();

/**
 * Walking on the surface of a spherical planet using nostrPlanet's radial gravity
 * and great-circle tangent movement. The astronaut always stands radially upright
 * while the parked ship stays where you landed.
 */
export class PlanetWalk {
  constructor() {
    this.active = false;
    this.planet = null;
    this.body = null;
    this.blaster = null;
    this.muzzle = null;
    this.recoil = 0;
    this.up = new THREE.Vector3(0, 1, 0); // unit vector in the planet's local rotating frame
    this.forward = new THREE.Vector3(0, 0, 1); // tangent facing direction in planet-local frame
    this.parkedLocalDir = new THREE.Vector3(0, 1, 0);
    this.parkedLocalFwd = new THREE.Vector3(0, 0, 1);
    this.parkedAlt = 0.14;
    this._parkedWorldPos = new THREE.Vector3();
    this.landingBeacon = null;
    this._worldUp = new THREE.Vector3(0, 1, 0);
    this._worldForward = new THREE.Vector3(0, 0, 1);
    this.altitude = 0; // height above local ground
    this.deckOffset = 0; // walkable height above graded terrain on planetary base decks/ramps
    this.vy = 0; // radial vertical velocity
    this.pitch = 0.24; // camera pitch angle
    this.speed = 0;
    this.wet = false;
    this.worldPos = new THREE.Vector3();
    this.worldVel = new THREE.Vector3();
    this._camTarget = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._move = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._getSurfaceProps = null;
  }

  _buildAstronautAndBeacon(hue, scene) {
    if (this.body) {
      scene.remove(this.body.root);
      this.body = null;
    }
    if (this.landingBeacon) {
      scene.remove(this.landingBeacon);
      this.landingBeacon.traverse((obj) => {
        obj.geometry?.dispose?.();
        obj.material?.dispose?.();
      });
      this.landingBeacon = null;
    }

    this.body = buildAstronaut(hue);
    this.body.root.scale.setScalar(0.55);
    this.body.setArmed(true);

    // Mount the shared sleek sci-fi plasma carbine rifle directly inside the right gloved hand (gunMount)
    const { group: blaster, muzzle } = buildPlasmaCarbineRifle({
      railColor: 0x38f9d7,
      railEmissive: 0x22d3ee,
      muzzleColor: 0x67e8f9,
      batchStatic: false,
    });

    this.body.gunMount.add(blaster);
    this.blaster = blaster;
    this.muzzle = muzzle;
    this.recoil = 0;

    // Settle initial two-handed armed stance immediately so frame 1 holds the rifle cleanly
    for (let i = 0; i < 6; i += 1) {
      this.body.animate(0.1, 0, false, { armed: true, recoil: 0, pitch: this.pitch });
    }
    scene.add(this.body.root);

    // Glowing cyan landing beacon ring + vertical beam so the parked ship is always visible
    const beacon = new THREE.Group();
    const ringGeo = new THREE.TorusGeometry(0.9, 0.045, 8, 24);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38f9d7,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.06;
    beacon.add(ring);

    const beamGeo = new THREE.CylinderGeometry(0.05, 0.14, 3.2, 8);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x38f9d7,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.y = 1.6;
    beacon.add(beam);

    this.landingBeacon = beacon;
    scene.add(beacon);

    this.syncTransform();
    this.getParkedShipTransform();
  }

  enter(planetDef, shipPos, hue, scene, shipLocalDir = null, shipLocalFwd = null, options = null) {
    this.active = true;
    this.planet = planetDef;
    this._getSurfaceProps = options?.getSurfaceProps || null;
    if (shipLocalDir) {
      this.up.set(shipLocalDir.x, shipLocalDir.y, shipLocalDir.z).normalize();
    } else {
      const dx = shipPos.x - planetDef.position.x;
      const dy = shipPos.y - planetDef.position.y;
      const dz = shipPos.z - planetDef.position.z;
      const dist = Math.hypot(dx, dy, dz);
      const worldUp =
        dist > 0.01
          ? { x: dx / dist, y: dy / dist, z: dz / dist }
          : { x: 0, y: 1, z: 0 };
      const loc = worldDirToPlanetLocal(planetDef, worldUp);
      this.up.set(loc.x, loc.y, loc.z).normalize();
    }

    if (shipLocalFwd) {
      this.forward.set(shipLocalFwd.x, shipLocalFwd.y, shipLocalFwd.z);
      tangentOnSphere(this.up, this.forward);
    } else {
      const t = anyTangent(this.up);
      this.forward.set(t.x, t.y, t.z);
    }

    this.parkedLocalDir.copy(this.up);
    this.parkedLocalFwd.copy(this.forward);
    this.parkedAlt = 0.14;

    // Step out from the parked ship so you don't spawn inside it
    glideOnSphere(this.up, this.forward, 2.8, planetDef.radius);
    if (this._getSurfaceProps) {
      const props = this._getSurfaceProps(planetDef.id);
      if (props && props.length > 0) {
        resolveSurfacePropCollisions(this.up, 0, planetDef, props);
      }
    }
    tangentOnSphere(this.up, this.forward);

    this.altitude = 0;
    this.deckOffset = 0;
    this.vy = 0;
    this.pitch = 0.24;
    this.speed = 0;
    this.wet = planetWet(planetDef, this.up);

    this._buildAstronautAndBeacon(hue, scene);
  }

  enterAtSpot(planetDef, astronautLocalDir, shipLocalDir, hue, scene, options = null) {
    this.active = true;
    this.planet = planetDef;
    this._getSurfaceProps = options?.getSurfaceProps || null;
    this._getDeckElevation = options?.getDeckElevation || null;

    this.up.set(astronautLocalDir.x, astronautLocalDir.y, astronautLocalDir.z).normalize();
    this.parkedLocalDir.set(shipLocalDir.x, shipLocalDir.y, shipLocalDir.z).normalize();

    const tShip = anyTangent(this.parkedLocalDir);
    this.parkedLocalFwd.set(tShip.x, tShip.y, tShip.z);
    this.parkedAlt = 0.14;

    const tAst = anyTangent(this.up);
    this.forward.set(tAst.x, tAst.y, tAst.z);
    tangentOnSphere(this.up, this.forward);

    this.altitude = 0;
    this.deckOffset = 0;
    this.vy = 0;
    this.pitch = 0.24;
    this.speed = 0;
    this.wet = planetWet(planetDef, this.up);

    this._buildAstronautAndBeacon(hue, scene);
  }

  leave(scene) {
    if (!this.active) return;
    if (this.body) scene.remove(this.body.root);
    if (this.landingBeacon) {
      scene.remove(this.landingBeacon);
      this.landingBeacon.traverse((obj) => {
        obj.geometry?.dispose?.();
        obj.material?.dispose?.();
      });
    }
    this.active = false;
    this.planet = null;
    this.body = null;
    this.blaster = null;
    this.muzzle = null;
    this.landingBeacon = null;
    this.recoil = 0;
    this.deckOffset = 0;
    this._getSurfaceProps = null;
    this._getDeckElevation = null;
  }

  triggerRecoil() {
    this.recoil = 1;
  }

  /** Computes the parked ship's upright ground-level world position & quaternion and syncs the beacon. */
  getParkedShipTransform(posOut = new THREE.Vector3(), quatOut = new THREE.Quaternion()) {
    if (!this.planet) return { position: posOut, quaternion: quatOut };
    const wUp = planetLocalToWorldDir(this.planet, this.parkedLocalDir);
    const wFwd = planetLocalToWorldDir(this.planet, this.parkedLocalFwd);
    _pUp.set(wUp.x, wUp.y, wUp.z).normalize();
    _pFwd.set(wFwd.x, wFwd.y, wFwd.z).normalize();

    const groundR = this.planet.radius + planetGround(this.planet, this.parkedLocalDir);
    const rad = groundR + this.parkedAlt;
    posOut.set(
      this.planet.position.x + _pUp.x * rad,
      this.planet.position.y + _pUp.y * rad,
      this.planet.position.z + _pUp.z * rad
    );

    _X.crossVectors(_pUp, _pFwd).normalize();
    _Z.crossVectors(_X, _pUp).normalize();
    _basis.makeBasis(_X, _pUp, _Z);
    quatOut.setFromRotationMatrix(_basis);

    this._parkedWorldPos.copy(posOut);
    if (this.landingBeacon) {
      this.landingBeacon.position.set(
        this.planet.position.x + _pUp.x * groundR,
        this.planet.position.y + _pUp.y * groundR,
        this.planet.position.z + _pUp.z * groundR
      );
      this.landingBeacon.quaternion.copy(quatOut);
    }

    return { position: posOut, quaternion: quatOut };
  }

  /** Returns the parked ship's world position as the planet spins and orbits. */
  getParkedShipWorldPos(out = new THREE.Vector3()) {
    return this.getParkedShipTransform(out).position;
  }

  /** Distance from the astronaut to the parked ship. */
  distanceToParkedShip() {
    if (!this.planet) return Infinity;
    return this.worldPos.distanceTo(this._parkedWorldPos);
  }

  /** Returns the astronaut's current radial up vector in world space. */
  getWorldUp(out = new THREE.Vector3()) {
    if (!this.planet) return out.copy(this._worldUp);
    const wUp = planetLocalToWorldDir(this.planet, this.up);
    return out.set(wUp.x, wUp.y, wUp.z).normalize();
  }

  /** Returns muzzle origin and normalized aim direction converging on the crosshair. */
  getShootData(camera) {
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir).normalize();
    let origin;
    if (this.muzzle && this.body?.root) {
      this.body.root.updateMatrixWorld(true);
      origin = new THREE.Vector3();
      this.muzzle.getWorldPosition(origin);
    } else {
      const worldRight = new THREE.Vector3().crossVectors(this._worldForward, this._worldUp).normalize();
      origin = this.worldPos
        .clone()
        .addScaledVector(this._worldUp, 0.5)
        .addScaledVector(worldRight, 0.16)
        .addScaledVector(camDir, 0.35);
    }
    const aimPoint = camera.position.clone().addScaledVector(camDir, 22);
    const direction = aimPoint.sub(origin).normalize();
    return { origin, direction };
  }

  look(dx, dy) {
    if (!this.active) return;
    // Rotate heading around the planet's local vertical axis (radial up)
    this.forward.applyAxisAngle(this.up, -dx * 0.0038);
    tangentOnSphere(this.up, this.forward);
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0032, -1.05, 0.88);
  }

  /** input: { x: right, z: forward, run, jump } */
  update(dt, input, surfaceProps = null, deckElevationFn = null) {
    if (!this.active || !this.planet) return;
    const def = this.planet;

    this._right.crossVectors(this.forward, this.up).normalize();
    this._move.set(0, 0, 0);
    this._move.addScaledVector(this.forward, input.z);
    this._move.addScaledVector(this._right, input.x);

    this.wet = planetWet(def, this.up);
    const waterFactor = this.wet ? 0.62 : 1.0;
    const moveLen = this._move.length();
    const maxSpeed = (input.run ? PLANET_RUN_SPEED : PLANET_WALK_SPEED) * waterFactor;

    const prevPos = this.worldPos.clone();

    if (moveLen > 0.01) {
      this._move.divideScalar(moveLen);
      const stepSpeed = maxSpeed * Math.min(1, moveLen);
      glideOnSphere(this.up, this._move, stepSpeed * dt, def.radius);
      tangentOnSphere(this.up, this.forward);
      this.speed = stepSpeed;
    } else {
      this.speed *= Math.max(0, 1 - dt * 12);
    }

    // Realistic radial gravity scaled to this planet's surfaceGravity
    if (input.jump && this.altitude <= 0.02) {
      this.vy = PLANET_JUMP_SPEED;
    }
    this.vy -= def.surfaceGravity * dt;
    this.altitude += this.vy * dt;
    if (this.altitude <= 0) {
      this.altitude = 0;
      this.vy = 0;
    }

    const deckFn = deckElevationFn || this._getDeckElevation;
    const props =
      surfaceProps ?? (this._getSurfaceProps ? this._getSurfaceProps(def.id) : null);
    if (props && props.length > 0) {
      const effectiveAlt = this.altitude + (deckFn ? deckFn(this.up) : this.deckOffset);
      resolveSurfacePropCollisions(this.up, effectiveAlt, def, props);
      tangentOnSphere(this.up, this.forward);
    }

    this.deckOffset = deckFn ? Math.max(0, Number(deckFn(this.up)) || 0) : 0;

    this.syncTransform();
    if (dt > 0.0001) {
      this.worldVel.subVectors(this.worldPos, prevPos).divideScalar(dt);
    }
    this.recoil = Math.max(0, this.recoil - dt * 8);
    if (this.blaster) {
      this.blaster.position.z = -this.recoil * 0.055;
      this.blaster.rotation.x = -this.recoil * 0.12;
    }
    this.body.animate(dt, this.speed, this.altitude > 0.08, {
      armed: true,
      recoil: this.recoil,
      pitch: this.pitch,
    });
  }

  syncTransform() {
    const def = this.planet;
    const wUp = planetLocalToWorldDir(def, this.up);
    const wFwd = planetLocalToWorldDir(def, this.forward);
    this._worldUp.set(wUp.x, wUp.y, wUp.z).normalize();
    this._worldForward.set(wFwd.x, wFwd.y, wFwd.z).normalize();

    const rad = def.radius + planetGround(def, this.up) + this.deckOffset + this.altitude;
    this.worldPos.set(
      def.position.x + this._worldUp.x * rad,
      def.position.y + this._worldUp.y * rad,
      def.position.z + this._worldUp.z * rad
    );
    if (!this.body) return;
    _X.crossVectors(this._worldUp, this._worldForward).normalize();
    _Z.crossVectors(_X, this._worldUp);
    _basis.makeBasis(_X, this._worldUp, _Z);
    this.body.root.position.copy(this.worldPos);
    this.body.root.quaternion.setFromRotationMatrix(_basis);
  }

  updateCamera(camera) {
    if (!this.active) return;
    // Close over-the-right-shoulder TPS camera for immersive exploration and crisp aiming
    const camDist = 1.42;
    const shoulderRight = 0.34;
    const shoulderUp = 0.56;
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    const backDist = camDist * cosP;
    const eyeUp = Math.max(0.24, shoulderUp + camDist * sinP);

    this._right.crossVectors(this._worldForward, this._worldUp).normalize();
    this._eye
      .copy(this.worldPos)
      .addScaledVector(this._worldUp, eyeUp)
      .addScaledVector(this._right, shoulderRight)
      .addScaledVector(this._worldForward, -backDist);
    this._look
      .copy(this.worldPos)
      .addScaledVector(this._worldUp, shoulderUp - sinP * 16)
      .addScaledVector(this._right, shoulderRight)
      .addScaledVector(this._worldForward, cosP * 16);
    camera.position.copy(this._eye);
    camera.up.copy(this._worldUp);
    camera.lookAt(this._look);
    camera.updateMatrixWorld();
  }

  hudState() {
    if (!this.active || !this.planet) return null;
    return {
      kind: 'planet',
      name: this.planet.name,
      gravityRatio: this.planet.gravityRatio,
      wet: this.wet,
      own: false,
    };
  }
}
