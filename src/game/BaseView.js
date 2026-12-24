import { THREE } from '@enable3d/phaser-extension';
import { BAYS, MAX_LEVEL, bayAngle } from './base';

export const BASE_EXTERIOR_SCALE = 0.42;
export const ROOM_RADIUS = 7;
export const ROOM_HEIGHT = 3.6;
export const CONSOLE_RADIUS = 5.5;
export const CORE_RADIUS = 1.1;
export const TURRET_RING = 6.2; // radius of the defence ring every station has

const standard = (color, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.35, flatShading: true, ...extra });

const MAT = {
  floor: standard(0x39445f, { roughness: 0.9 }),
  wall: standard(0x55617f, { roughness: 0.8 }),
  ceiling: standard(0x2a3249, { roughness: 0.9 }),
  trim: standard(0x6b7aa0),
  hull: standard(0xc6d0e4),
  dark: standard(0x1a2136),
  violet: standard(0x6d4ee0, { emissive: 0x4c2fd0, emissiveIntensity: 0.9 }),
  cyan: standard(0x67e8f9, { emissive: 0x22b8d8, emissiveIntensity: 1.1 }),
  green: standard(0x6ee7a8, { emissive: 0x1fae66, emissiveIntensity: 1.0 }),
  off: standard(0x27304a),
};

function part(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const tube = (a, b, h, n = 10) => new THREE.CylinderGeometry(a, b, h, n);

function buildTurret(level) {
  const root = new THREE.Group();
  part(root, tube(0.4, 0.55, 0.35, 8), MAT.trim);
  const head = new THREE.Group();
  head.position.y = 0.5;
  part(head, box(0.6, 0.42, 0.66), MAT.hull);
  // One barrel per level, so strength can be read from outside
  for (let i = 0; i < level; i += 1) {
    part(head, tube(0.06, 0.06, 1, 6).rotateX(Math.PI / 2), MAT.violet, (i - (level - 1) / 2) * 0.22, 0, 0.7);
  }
  root.add(head);
  return { root, head };
}

export function buildAstronaut(hue = 0.5) {
  const root = new THREE.Group();
  const suit = standard(0xe8edf7, { metalness: 0.05, roughness: 0.8 });
  const accent = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(hue, 0.75, 0.55), roughness: 0.6 });
  const visor = standard(0x142c48, { roughness: 0.1, metalness: 0.8, emissive: 0x0b3a5e });
  part(root, new THREE.CapsuleGeometry(0.17, 0.2, 4, 10), suit, 0, 0.52);
  part(root, box(0.26, 0.3, 0.14), accent, 0, 0.56, -0.2);
  part(root, new THREE.SphereGeometry(0.19, 14, 10), suit, 0, 0.87);
  part(root, new THREE.SphereGeometry(0.155, 14, 10).scale(1, 0.8, 0.8), visor, 0, 0.88, 0.085);
  const limb = (x, y, length) => {
    const joint = new THREE.Group();
    joint.position.set(x, y, 0);
    part(joint, new THREE.CapsuleGeometry(0.065, length, 3, 8), suit, 0, -length / 2 - 0.03);
    part(joint, new THREE.SphereGeometry(0.08, 8, 6), accent, 0, -length - 0.06, 0.015);
    root.add(joint);
    return joint;
  };
  const legs = [limb(-0.09, 0.36, 0.25), limb(0.09, 0.36, 0.25)];
  const arms = [limb(-0.23, 0.66, 0.2), limb(0.23, 0.66, 0.2)];
  let phase = 0;
  return {
    root,
    /** speed in units per second. Arms and legs swing with the ground covered. */
    animate(dt, speed, airborne) {
      phase += dt * Math.min(speed, 7) * 2.6;
      const swing = airborne ? 0.5 : Math.sin(phase) * Math.min(1, speed / 3) * 0.75;
      const ease = Math.min(1, dt * 14);
      [legs[0], arms[1]].forEach((j) => { j.rotation.x += (swing - j.rotation.x) * ease; });
      [legs[1], arms[0]].forEach((j) => { j.rotation.x += (-swing - j.rotation.x) * ease; });
    },
  };
}

/** Puts an object in a bay's direction, facing outward (+Z away from the centre). */
function placeAround(object, angle, radius, y) {
  object.position.set(Math.sin(angle) * radius, y, Math.cos(angle) * radius);
  object.rotation.y = angle;
}

/**
 * A base seen from both sides. Outside it is the same station as everyone's, with turrets
 * on the defence ring. The room only exists while this pilot is inside, and the station
 * hull is hidden then, so the windows look straight out into space.
 */
export class BaseView {
  constructor(base, exterior) {
    this.base = base;
    this.exterior = exterior;
    this.turretRoot = new THREE.Group();
    base.add(this.turretRoot);
    this.turrets = [];
    this.room = null;
    this.pips = [];
    this.bays = Array(BAYS).fill(0);
  }

  setBays(bays) {
    this.bays = bays;
    this.turretRoot.clear();
    this.turrets = bays
      .map((level, bay) => ({ level, bay }))
      .filter((t) => t.level > 0)
      .map(({ level, bay }) => {
        const turret = buildTurret(level);
        placeAround(turret.root, bayAngle(bay), this.turretDistance, 0.15);
        this.turretRoot.add(turret.root);
        return turret;
      });
    this.pips.forEach((row, bay) =>
      row.forEach((pip, i) => {
        pip.material = i < bays[bay] ? MAT.green : MAT.off;
      })
    );
  }

  /** From inside, the turrets stand just beyond the windows. */
  get turretDistance() {
    return this.room ? ROOM_RADIUS + 2.4 : TURRET_RING;
  }

  openRoom() {
    this.room = this.buildRoom();
    this.base.add(this.room);
    this.exterior.visible = false;
    this.setBays(this.bays);
  }

  closeRoom() {
    if (!this.room) return;
    this.base.remove(this.room);
    this.room.traverse((o) => o.geometry?.dispose());
    this.room = null;
    this.pips = [];
    this.exterior.visible = true;
    this.setBays(this.bays);
  }

  buildRoom() {
    const room = new THREE.Group();
    const H = ROOM_HEIGHT;
    const inner = ROOM_RADIUS * Math.cos(Math.PI / 12); // flat side of the 12-sided room
    const width = 2 * ROOM_RADIUS * Math.sin(Math.PI / 12) + 0.06;

    const floor = part(room, tube(ROOM_RADIUS + 0.2, ROOM_RADIUS + 0.2, 0.3, 12), MAT.floor, 0, -0.15);
    const ceiling = part(room, tube(ROOM_RADIUS + 0.2, ROOM_RADIUS + 0.2, 0.3, 12), MAT.ceiling, 0, H + 0.15);
    floor.rotation.y = ceiling.rotation.y = Math.PI / 12;
    for (const r of [2.2, 4.4]) part(room, new THREE.RingGeometry(r, r + 0.05, 48).rotateX(-Math.PI / 2), MAT.cyan, 0, 0.012);
    part(room, new THREE.RingGeometry(3.3, 3.5, 48).rotateX(Math.PI / 2), MAT.cyan, 0, H - 0.012);

    // Reactor core
    part(room, tube(CORE_RADIUS, CORE_RADIUS + 0.2, 0.5, 12), MAT.trim, 0, 0.25);
    part(room, tube(0.55, 0.55, H, 16), MAT.violet, 0, H / 2);
    for (const y of [0.9, 1.8, 2.7]) part(room, new THREE.TorusGeometry(0.75, 0.08, 6, 24).rotateX(Math.PI / 2), MAT.hull, 0, y);
    part(room, tube(CORE_RADIUS + 0.2, CORE_RADIUS, 0.4, 12), MAT.trim, 0, H - 0.2);

    const glass = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.07, depthWrite: false });
    this.pips = [];
    for (let bay = 0; bay < BAYS; bay += 1) {
      // A window with a turret console in front of it
      const side = new THREE.Group();
      placeAround(side, bayAngle(bay), inner, 0);
      part(side, box(width, 0.7, 0.2), MAT.wall, 0, 0.35);
      part(side, box(width, 0.45, 0.2), MAT.wall, 0, H - 0.22);
      for (const x of [-1, 1]) part(side, box(0.2, H, 0.3), MAT.trim, (x * width) / 2, H / 2);
      part(side, box(width, 0.06, 0.24), MAT.violet, 0, 0.72);
      part(side, box(width, H - 1.15, 0.04), glass, 0, H / 2 + 0.12);
      room.add(side);

      const desk = new THREE.Group();
      placeAround(desk, bayAngle(bay), CONSOLE_RADIUS, 0);
      part(desk, box(1.1, 0.6, 0.4), MAT.dark, 0, 0.3);
      part(desk, box(1.2, 0.08, 0.55), MAT.trim, 0, 0.62).rotation.x = -0.35;
      this.pips.push(
        Array.from({ length: MAX_LEVEL }, (_, i) => {
          const pip = part(desk, box(0.24, 0.06, 0.18), MAT.off, (i - 1) * 0.32, 0.69, -0.03);
          pip.rotation.x = -0.35;
          return pip;
        })
      );
      room.add(desk);

      // Solid wall between windows
      const wall = new THREE.Group();
      placeAround(wall, bayAngle(bay) + Math.PI / BAYS, inner, 0);
      part(wall, box(width, H, 0.2), MAT.wall, 0, H / 2);
      if (bay === 0) {
        part(wall, box(1.7, 2.5, 0.12), MAT.hull, 0, 1.25, -0.12);
        part(wall, box(0.06, 2.4, 0.14), MAT.dark, 0, 1.25, -0.13);
        part(wall, box(1.7, 0.1, 0.16), MAT.green, 0, 2.6, -0.13);
      } else {
        part(wall, box(width * 0.7, 0.05, 0.06), MAT.trim, 0, 1.2, -0.12);
        part(wall, box(width * 0.7, 0.05, 0.06), MAT.trim, 0, 2.5, -0.12);
      }
      room.add(wall);
    }
    return room;
  }

  /** Turrets follow an enemy, if there is one. */
  aimAt(target) {
    if (!target) return;
    for (const t of this.turrets) t.head.lookAt(target);
  }
}
