import { THREE } from '@enable3d/phaser-extension';
import { CONSOLE_RADIUS, CORE_RADIUS, ROOM_HEIGHT, ROOM_RADIUS, buildAstronaut } from './BaseView';
import { BAYS, MAX_LEVEL, bayAngle, nextCost } from './base';

const WALK = 3.6;
const RUN = 6;
const GRAVITY = 9;
const JUMP = 3.6;
const CAMERA_LIMIT = ROOM_RADIUS - 0.75;
const DOOR = bayAngle(0) + Math.PI / BAYS;

/** On foot inside a base, in the room's own coordinates (y is up, the core at 0, 0). */
export class BaseWalk {
  constructor(home) {
    this.home = home;
    this.active = false;
    this.view = null;
    this.pubkey = null;
    this.name = '';
    this.own = false;
    this.body = null;
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.heading = 0;
    this.yaw = 0;
    this.pitch = 0.2;
    this.bay = null; // console in reach
    this._look = new THREE.Vector3();
    this._eye = new THREE.Vector3();
  }

  enter(view, pubkey, name, own, hue) {
    this.active = true;
    this.view = view;
    this.pubkey = pubkey;
    this.name = name;
    this.own = own;
    view.openRoom();
    this.body = buildAstronaut(hue);
    view.base.add(this.body.root);
    this.position.set(Math.sin(DOOR) * 4.6, 0, Math.cos(DOOR) * 4.6);
    this.velocity.set(0, 0, 0);
    this.yaw = DOOR + Math.PI; // facing in from the door
    this.heading = this.yaw;
    this.pitch = 0.2;
  }

  leave() {
    if (!this.active) return;
    this.view.base.remove(this.body.root);
    this.view.closeRoom();
    this.active = false;
    this.view = null;
    this.body = null;
    this.bay = null;
  }

  look(dx, dy) {
    this.yaw -= dx * 0.0038;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0032, -0.5, 0.9);
  }

  /** input: { x: right, z: forward, run, jump } */
  update(dt, input) {
    const { position: p, velocity: v } = this;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const length = Math.max(1, Math.hypot(input.x, input.z));
    const speed = input.run ? RUN : WALK;
    const wantX = ((sin * input.z - cos * input.x) / length) * speed;
    const wantZ = ((cos * input.z + sin * input.x) / length) * speed;
    const grip = Math.min(1, dt * (p.y > 0 ? 2.5 : 12));
    v.x += (wantX - v.x) * grip;
    v.z += (wantZ - v.z) * grip;
    if (input.jump && p.y <= 0) v.y = JUMP;
    v.y -= GRAVITY * dt;
    p.addScaledVector(v, dt);
    if (p.y <= 0) {
      p.y = 0;
      v.y = Math.max(0, v.y);
    }
    this.collide();

    const moving = Math.hypot(v.x, v.z);
    if (moving > 0.4) {
      const turn = Math.atan2(v.x, v.z) - this.heading;
      this.heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 12);
    }
    this.body.root.position.copy(p);
    this.body.root.rotation.y = this.heading;
    this.body.animate(dt, moving, p.y > 0.05);
  }

  collide() {
    const p = this.position;
    const pushOut = (x, z, radius) => {
      const dx = p.x - x;
      const dz = p.z - z;
      const d = Math.hypot(dx, dz) || 0.001;
      if (d >= radius) return;
      p.x = x + (dx / d) * radius;
      p.z = z + (dz / d) * radius;
    };
    pushOut(0, 0, CORE_RADIUS + 0.45);
    this.bay = null;
    let best = 1.9;
    for (let bay = 0; bay < BAYS; bay += 1) {
      const x = Math.sin(bayAngle(bay)) * CONSOLE_RADIUS;
      const z = Math.cos(bayAngle(bay)) * CONSOLE_RADIUS;
      pushOut(x, z, 0.85);
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < best) {
        best = d;
        this.bay = bay;
      }
    }
    const limit = ROOM_RADIUS - 0.75;
    const r = Math.hypot(p.x, p.z);
    if (r > limit) {
      p.x *= limit / r;
      p.z *= limit / r;
    }
  }

  updateCamera(camera) {
    const { _look: look, _eye: eye } = this;
    look.set(this.position.x, this.position.y + 1, this.position.z);
    // Back off behind the pilot as far as the room allows
    const back = { x: -Math.sin(this.yaw) * Math.cos(this.pitch), y: Math.sin(this.pitch), z: -Math.cos(this.yaw) * Math.cos(this.pitch) };
    let distance = 3.4;
    const a = back.x ** 2 + back.z ** 2;
    const b = look.x * back.x + look.z * back.z;
    const c = look.x ** 2 + look.z ** 2 - CAMERA_LIMIT ** 2;
    if (a > 0.0001) distance = Math.min(distance, (-b + Math.sqrt(Math.max(0, b * b - a * c))) / a);
    if (back.y > 0) distance = Math.min(distance, (ROOM_HEIGHT - 0.3 - look.y) / back.y);
    if (back.y < 0) distance = Math.min(distance, (look.y - 0.2) / -back.y);
    distance = Math.max(0.5, distance);
    eye.set(look.x + back.x * distance, look.y + back.y * distance, look.z + back.z * distance);
    camera.position.copy(eye).add(this.view.base.position);
    camera.up.set(0, 1, 0);
    camera.lookAt(look.add(this.view.base.position));
    camera.updateMatrixWorld();
    // With a wall close behind, the pilot's own back would fill the view
    this.body.root.visible = distance > 1.2;
  }

  /** What the HUD needs to draw the prompt. */
  hudState() {
    const { bays } = this.view;
    const level = this.bay === null ? null : bays[this.bay];
    return {
      name: this.name,
      own: this.own,
      turrets: bays.filter((l) => l > 0).length,
      bays: BAYS,
      bay: this.bay,
      level,
      maxLevel: MAX_LEVEL,
      cost: level === null || !this.own ? null : nextCost(level),
    };
  }
}
