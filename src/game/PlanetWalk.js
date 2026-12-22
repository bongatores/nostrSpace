import { THREE } from '@enable3d/phaser-extension';
import { buildAstronaut } from './BaseView';
import {
  PLANET_JUMP_SPEED,
  PLANET_RUN_SPEED,
  PLANET_WALK_SPEED,
  anyTangent,
  glideOnSphere,
  planetGround,
  planetWet,
  tangentOnSphere,
} from './planets';

const _X = new THREE.Vector3();
const _Z = new THREE.Vector3();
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
    this.recoil = 0;
    this.up = new THREE.Vector3(0, 1, 0); // unit vector on the planet sphere
    this.forward = new THREE.Vector3(0, 0, 1); // tangent facing direction
    this.altitude = 0; // height above local ground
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
  }

  enter(planetDef, shipPos, hue, scene) {
    this.active = true;
    this.planet = planetDef;
    this.up
      .set(
        shipPos.x - planetDef.position.x,
        shipPos.y - planetDef.position.y,
        shipPos.z - planetDef.position.z
      )
      .normalize();
    if (this.up.lengthSq() < 0.01) this.up.set(0, 1, 0);

    const t = anyTangent(this.up);
    this.forward.set(t.x, t.y, t.z);
    // Step slightly out from the parked ship so you don't spawn inside it
    glideOnSphere(this.up, this.forward, 3.2, planetDef.radius);
    tangentOnSphere(this.up, this.forward);

    this.altitude = 0;
    this.vy = 0;
    this.pitch = 0.24;
    this.speed = 0;
    this.wet = planetWet(planetDef, this.up);

    this.body = buildAstronaut(hue);
    // Attach a sci-fi blaster to the astronaut's right side for surface combat
    const blaster = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.65 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x38f9d7 });
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.44), bodyMat);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.38, 6).rotateX(Math.PI / 2), bodyMat);
    barrel.position.set(0, 0.02, 0.3);
    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), glowMat);
    muzzle.position.set(0, 0.02, 0.5);
    blaster.add(receiver, barrel, muzzle);
    blaster.position.set(0.28, 0.62, 0.25);
    this.body.root.add(blaster);
    this.blaster = blaster;
    this.recoil = 0;
    scene.add(this.body.root);
    this.syncTransform();
  }

  leave(scene) {
    if (!this.active) return;
    if (this.body) scene.remove(this.body.root);
    this.active = false;
    this.planet = null;
    this.body = null;
    this.blaster = null;
    this.recoil = 0;
  }

  triggerRecoil() {
    this.recoil = 1;
  }

  /** Returns muzzle origin and normalized aim direction along the camera look ray. */
  getShootData(camera) {
    const direction = new THREE.Vector3();
    camera.getWorldDirection(direction).normalize();
    const origin = this.worldPos
      .clone()
      .addScaledVector(this.up, 1.15)
      .addScaledVector(direction, 0.85);
    return { origin, direction };
  }

  look(dx, dy) {
    if (!this.active) return;
    // Rotate heading around the planet's local vertical axis (radial up)
    this.forward.applyAxisAngle(this.up, -dx * 0.0038);
    tangentOnSphere(this.up, this.forward);
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0032, -0.85, 0.95);
  }

  /** input: { x: right, z: forward, run, jump } */
  update(dt, input) {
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

    this.syncTransform();
    if (dt > 0.0001) {
      this.worldVel.subVectors(this.worldPos, prevPos).divideScalar(dt);
    }
    this.recoil = Math.max(0, this.recoil - dt * 8);
    if (this.blaster) {
      this.blaster.position.z = 0.25 - this.recoil * 0.14;
      this.blaster.rotation.x = -this.recoil * 0.22;
    }
    this.body.animate(dt, this.speed, this.altitude > 0.08);
  }

  syncTransform() {
    const def = this.planet;
    const rad = def.radius + planetGround(def, this.up) + this.altitude;
    this.worldPos.set(
      def.position.x + this.up.x * rad,
      def.position.y + this.up.y * rad,
      def.position.z + this.up.z * rad
    );
    if (!this.body) return;
    _X.crossVectors(this.up, this.forward).normalize();
    _Z.crossVectors(_X, this.up);
    _basis.makeBasis(_X, this.up, _Z);
    this.body.root.position.copy(this.worldPos);
    this.body.root.quaternion.setFromRotationMatrix(_basis);
  }

  updateCamera(camera) {
    if (!this.active) return;
    const dist = 6.2;
    const backDist = dist * Math.cos(this.pitch);
    const height = Math.max(0.55, 2.0 + dist * Math.sin(this.pitch));
    const lookLift = 1.2 + Math.max(0, -this.pitch) * 6.5;
    this._eye
      .copy(this.worldPos)
      .addScaledVector(this.up, height)
      .addScaledVector(this.forward, -backDist);
    this._look.copy(this.worldPos).addScaledVector(this.up, lookLift).addScaledVector(this.forward, 4.0);
    camera.position.copy(this._eye);
    camera.up.copy(this.up);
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
