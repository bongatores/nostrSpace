import { THREE } from '@enable3d/phaser-extension';

/*
 * Free flight with no world "up": yaw, pitch and roll always turn around the ship's own
 * axes, so there is no horizon, no pitch limit and nothing that levels the ship out.
 * Ship axes: +Z nose, +Y top, -X starboard. The camera rides behind and slightly below.
 */
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const TO_CAMERA = new THREE.Quaternion().setFromAxisAngle(Y, Math.PI); // cameras look along -Z

const DEG_PER_UNIT = 0.125;
const ROLL_SPEED = 2.1;

export class FlightRig {
  constructor(camera) {
    this.camera = camera;
    this.quaternion = new THREE.Quaternion();
    this.radius = 2.4;
    this.targetRadius = 1.95;
    this.height = -0.26;
    this.rollSpeed = 0;
    this.forward = new THREE.Vector3(0, 0, 1);
    this.up = new THREE.Vector3(0, 1, 0);
    this.right = new THREE.Vector3(-1, 0, 0);
    this._q = new THREE.Quaternion();
  }

  setOrientation(quaternion) {
    this.quaternion.copy(quaternion).normalize();
    this.rollSpeed = 0;
    this.updateAxes();
  }

  updateAxes() {
    this.forward.copy(Z).applyQuaternion(this.quaternion);
    this.up.copy(Y).applyQuaternion(this.quaternion);
    this.right.copy(X).applyQuaternion(this.quaternion).negate();
  }

  turn(axis, angle) {
    this.quaternion.multiply(this._q.setFromAxisAngle(axis, angle));
  }

  /** Lock camera transform directly to the ship's current world position (post-physics). */
  syncCamera(position) {
    if (!position) return;
    this.camera.position
      .copy(position)
      .addScaledVector(this.up, this.height)
      .addScaledVector(this.forward, -this.radius);
    this.camera.quaternion.copy(this.quaternion).multiply(TO_CAMERA);
    this.camera.updateMatrixWorld();
  }

  /** dx: turn right, dy: turn down (pointer units). roll: -1 left to 1 right, held. */
  update(position, dx, dy, roll, dt) {
    const k = THREE.MathUtils.DEG2RAD * DEG_PER_UNIT;
    this.turn(Y, -dx * k);
    this.turn(X, dy * k);
    // Rolling spins up and winds down, so the ship feels like it has mass
    this.rollSpeed += (roll * ROLL_SPEED - this.rollSpeed) * Math.min(1, dt * 5);
    this.turn(Z, this.rollSpeed * dt);
    this.quaternion.normalize();
    this.updateAxes();

    this.radius = THREE.MathUtils.lerp(this.radius, this.targetRadius, 0.08);
    this.syncCamera(position);
  }
}
