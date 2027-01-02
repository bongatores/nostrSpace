import * as THREE from 'three';
import { BAYS, MAX_LEVEL, bayAngle } from './base.js';
import {
  buildDetailedProceduralAstronaut,
  createAstronautAnimationController,
} from './AstronautModel.js';
import {
  getMaterial,
  createBeveledSlab,
  createBeveledPrism,
  mergeStaticMeshesByMaterial,
} from './gfx/index.js';

export const BASE_EXTERIOR_SCALE = 0.42;
export const ROOM_RADIUS = 7;
export const ROOM_HEIGHT = 3.6;
export const CONSOLE_RADIUS = 5.5;
export const CORE_RADIUS = 1.1;
export const TURRET_RING = 6.2; // radius of the defence ring every station has

function getBaseMats() {
  return {
    floor: getMaterial('carbon', { color: 0x39445f, roughness: 0.78, metalness: 0.28 }),
    wall: getMaterial('paintedMetal', { color: 0x55617f, roughness: 0.52, metalness: 0.42 }),
    ceiling: getMaterial('carbon', { color: 0x2a3249, roughness: 0.78, metalness: 0.26 }),
    trim: getMaterial('paintedMetal', { color: 0x6b7aa0, roughness: 0.38, metalness: 0.58 }),
    steel: getMaterial('brushedSteel', { color: 0x8ea0b5, roughness: 0.26, metalness: 0.86 }),
    hull: getMaterial('ceramicHull', { color: 0xc6d0e4, roughness: 0.34, metalness: 0.18 }),
    dark: getMaterial('carbon', { color: 0x1a2136, roughness: 0.54, metalness: 0.36 }),
    violet: getMaterial('emissive', { color: 0x6d4ee0, emissive: 0x4c2fd0, emissiveIntensity: 1.15 }),
    cyan: getMaterial('emissive', { color: 0x67e8f9, emissive: 0x22b8d8, emissiveIntensity: 1.25 }),
    green: getMaterial('emissive', { color: 0x6ee7a8, emissive: 0x1fae66, emissiveIntensity: 1.15 }),
    off: getMaterial('carbon', { color: 0x27304a, roughness: 0.6, metalness: 0.25 }),
    glass: getMaterial('glass', {
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      rimColor: 0x38bdf8,
      rimIntensity: 0.25,
    }),
  };
}

function part(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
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

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const tube = (a, b, h, n = 10) => new THREE.CylinderGeometry(a, b, h, n);

function buildTurret(level) {
  const mats = getBaseMats();
  const tempGeos = [];
  const track = (geo) => {
    tempGeos.push(geo);
    return geo;
  };

  const root = new THREE.Group();

  // Non-moving octagonal chamfered pedestal chassis + radial gusset ribs + status telemetry
  part(root, track(createBeveledPrism(0.62, 0.14, 8, 0.03)), mats.dark, 0, -0.1, 0);
  part(root, track(createBeveledPrism(0.46, 0.28, 8, 0.04)), mats.trim, 0, 0.08, 0);
  part(root, track(createBeveledPrism(0.5, 0.08, 8, 0.02)), mats.dark, 0, 0.25, 0);

  const gussetGeo = track(createBeveledSlab(0.11, 0.22, 0.26, 0.02));
  const pedStripGeo = track(createBeveledSlab(0.16, 0.035, 0.04, 0.008));
  for (let g = 0; g < 4; g += 1) {
    const a = (g * Math.PI) / 2 + Math.PI / 4;
    const gusset = part(root, gussetGeo, mats.dark, Math.sin(a) * 0.44, 0.01, Math.cos(a) * 0.44);
    gusset.rotation.y = a;

    const stripAngle = (g * Math.PI) / 2;
    const strip = part(
      root,
      pedStripGeo,
      mats.cyan,
      Math.sin(stripAngle) * 0.47,
      0.1,
      Math.cos(stripAngle) * 0.47
    );
    strip.rotation.y = stripAngle;
  }

  // Animated tracking turret head (rotated via head.lookAt(target))
  const head = new THREE.Group();
  head.position.y = 0.54;

  // Armored beveled breech housing & upper chamfered cowling
  part(head, track(createBeveledSlab(0.64, 0.42, 0.72, 0.05)), mats.hull, 0, 0, -0.02);
  part(head, track(createBeveledSlab(0.48, 0.12, 0.56, 0.03)), mats.dark, 0, 0.24, -0.05);
  // Rear capacitor bustle with glowing energy charge bar
  part(head, track(createBeveledSlab(0.52, 0.28, 0.24, 0.035)), mats.dark, 0, -0.02, -0.44);
  part(head, track(createBeveledSlab(0.36, 0.07, 0.05, 0.012)), mats.violet, 0, 0.06, -0.56);

  // Side cheek armor plates + stepped radiator cooling fins
  const cheekGeo = track(createBeveledSlab(0.09, 0.3, 0.52, 0.02));
  const finGeo = track(createBeveledSlab(0.055, 0.22, 0.045, 0.008));
  for (const side of [-1, 1]) {
    const cheek = part(head, cheekGeo, mats.hull, side * 0.35, -0.02, -0.02);
    cheek.rotation.z = side * -0.1;
    for (let f = 0; f < 3; f += 1) {
      part(head, finGeo, mats.steel, side * 0.41, 0.02, -0.2 + f * 0.16);
    }
  }

  // Front glowing optic targeting sensor module
  part(head, track(createBeveledSlab(0.26, 0.13, 0.16, 0.025)), mats.dark, 0, 0.25, 0.26);
  part(head, track(createBeveledSlab(0.18, 0.065, 0.06, 0.01)), mats.cyan, 0, 0.25, 0.34);

  // One barrel per level, so strength can be read from outside
  const shroudGeo = track(createBeveledPrism(0.095, 0.24, 8, 0.018));
  shroudGeo.rotateX(Math.PI / 2);
  const barrelGeo = track(tube(0.055, 0.062, 0.96, 8));
  barrelGeo.rotateX(Math.PI / 2);
  const muzzleGeo = track(createBeveledPrism(0.078, 0.14, 8, 0.014));
  muzzleGeo.rotateX(Math.PI / 2);
  const railGeo = track(createBeveledSlab(0.036, 0.036, 0.78, 0.006));

  for (let i = 0; i < level; i += 1) {
    const bx = (i - (level - 1) / 2) * 0.22;
    part(head, shroudGeo, mats.dark, bx, -0.01, 0.38);
    part(head, barrelGeo, mats.steel, bx, -0.01, 0.74);
    part(head, railGeo, mats.violet, bx, 0.065, 0.74);
    part(head, muzzleGeo, mats.dark, bx, -0.01, 1.2);
  }

  // Merge static sub-meshes inside head and inside non-moving pedestal separately
  mergeStaticMeshesByMaterial(head);
  root.add(head);
  mergeStaticMeshesByMaterial(root, { exclude: [head] });
  disposeUnreferencedGeos(root, tempGeos);

  return { root, head };
}

export function buildAstronaut(hue = 0.5) {
  const root = new THREE.Group();
  const accentColor = new THREE.Color().setHSL(hue, 0.75, 0.55);
  const procedural = buildDetailedProceduralAstronaut({ accentColor });
  root.add(procedural.root);

  const {
    pelvis,
    legs,
    knees,
    ankles,
    arms,
    elbows,
    hands,
    torso,
    head,
    backpack,
    visor,
    gunMount,
  } = procedural;
  const controller = createAstronautAnimationController(procedural);

  root.userData = {
    ...root.userData,
    hue,
    accentColor: accentColor.getHex(),
    procedural: procedural.root,
    pelvis,
    legs,
    knees,
    ankles,
    arms,
    elbows,
    hands,
    torso,
    head,
    backpack,
    visor,
    gunMount,
  };

  return {
    root,
    pelvis,
    legs,
    knees,
    ankles,
    arms,
    elbows,
    hands,
    torso,
    head,
    backpack,
    visor,
    gunMount,
    procedural: procedural.root,
    userData: root.userData,
    setArmed(armed) {
      controller.setArmed(armed);
    },
    /** speed in units per second. Drives articulated leg/arm stride, jump tuck, and rifle pose. */
    animate(dt, speed, airborne, options = null) {
      controller.animate(dt, speed, airborne, options);
    },
  };
}

export const createAstronautMesh = buildAstronaut;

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
    const mats = getBaseMats();
    this.bays = bays;
    for (const child of this.turretRoot.children) {
      child.traverse((obj) => obj.geometry?.dispose?.());
    }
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
        pip.material = i < bays[bay] ? mats.green : mats.off;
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
    this.room.traverse((o) => o.geometry?.dispose?.());
    this.room = null;
    this.pips = [];
    this.exterior.visible = true;
    this.setBays(this.bays);
  }

  buildRoom() {
    const mats = getBaseMats();
    const tempGeos = [];
    const track = (geo) => {
      tempGeos.push(geo);
      return geo;
    };

    const room = new THREE.Group();
    const H = ROOM_HEIGHT;
    const inner = ROOM_RADIUS * Math.cos(Math.PI / 12); // flat side of the 12-sided room
    const width = 2 * ROOM_RADIUS * Math.sin(Math.PI / 12) + 0.06;

    const floor = part(room, track(tube(ROOM_RADIUS + 0.2, ROOM_RADIUS + 0.2, 0.3, 12)), mats.floor, 0, -0.15);
    const ceiling = part(room, track(tube(ROOM_RADIUS + 0.2, ROOM_RADIUS + 0.2, 0.3, 12)), mats.ceiling, 0, H + 0.15);
    floor.rotation.y = ceiling.rotation.y = Math.PI / 12;
    for (const r of [2.2, 4.4]) {
      part(room, track(new THREE.RingGeometry(r, r + 0.05, 48).rotateX(-Math.PI / 2)), mats.cyan, 0, 0.012);
    }
    part(room, track(new THREE.RingGeometry(3.3, 3.5, 48).rotateX(Math.PI / 2)), mats.cyan, 0, H - 0.012);

    // Reactor core with chamfered octagonal collars
    part(room, track(createBeveledPrism(CORE_RADIUS + 0.18, 0.5, 12, 0.06)), mats.trim, 0, 0.25);
    part(room, track(tube(0.55, 0.55, H, 16)), mats.violet, 0, H / 2);
    for (const y of [0.9, 1.8, 2.7]) {
      part(room, track(new THREE.TorusGeometry(0.75, 0.08, 6, 24).rotateX(Math.PI / 2)), mats.hull, 0, y);
    }
    part(room, track(createBeveledPrism(CORE_RADIUS + 0.18, 0.4, 12, 0.06)), mats.trim, 0, H - 0.2);

    const wallSillGeo = track(createBeveledSlab(width, 0.7, 0.22, 0.03));
    const wallHeaderGeo = track(createBeveledSlab(width, 0.45, 0.22, 0.03));
    const pillarGeo = track(createBeveledSlab(0.22, H, 0.32, 0.03));
    const stripGeo = track(createBeveledSlab(width, 0.06, 0.24, 0.01));
    const glassGeo = track(box(width, H - 1.15, 0.04));
    const deskBaseGeo = track(createBeveledSlab(1.12, 0.6, 0.42, 0.04));
    const deskTopGeo = track(createBeveledSlab(1.22, 0.09, 0.56, 0.02));
    const solidWallGeo = track(createBeveledSlab(width, H, 0.22, 0.03));
    const wallRibGeo = track(createBeveledSlab(width * 0.72, 0.06, 0.08, 0.012));

    this.pips = [];
    for (let bay = 0; bay < BAYS; bay += 1) {
      // A window with a turret console in front of it
      const side = new THREE.Group();
      placeAround(side, bayAngle(bay), inner, 0);
      part(side, wallSillGeo, mats.wall, 0, 0.35);
      part(side, wallHeaderGeo, mats.wall, 0, H - 0.22);
      for (const x of [-1, 1]) part(side, pillarGeo, mats.trim, (x * width) / 2, H / 2);
      part(side, stripGeo, mats.violet, 0, 0.72);
      part(side, glassGeo, mats.glass, 0, H / 2 + 0.12);
      room.add(side);

      const desk = new THREE.Group();
      placeAround(desk, bayAngle(bay), CONSOLE_RADIUS, 0);
      part(desk, deskBaseGeo, mats.dark, 0, 0.3);
      part(desk, deskTopGeo, mats.trim, 0, 0.62).rotation.x = -0.35;
      this.pips.push(
        Array.from({ length: MAX_LEVEL }, (_, i) => {
          const pip = part(desk, box(0.24, 0.06, 0.18), mats.off, (i - 1) * 0.32, 0.69, -0.03);
          pip.rotation.x = -0.35;
          return pip;
        })
      );
      room.add(desk);

      // Solid wall between windows
      const wall = new THREE.Group();
      placeAround(wall, bayAngle(bay) + Math.PI / BAYS, inner, 0);
      part(wall, solidWallGeo, mats.wall, 0, H / 2);
      if (bay === 0) {
        part(wall, track(createBeveledSlab(1.7, 2.5, 0.14, 0.03)), mats.hull, 0, 1.25, -0.12);
        part(wall, track(box(0.06, 2.4, 0.15)), mats.dark, 0, 1.25, -0.13);
        part(wall, track(createBeveledSlab(1.7, 0.1, 0.16, 0.015)), mats.green, 0, 2.6, -0.13);
      } else {
        part(wall, wallRibGeo, mats.trim, 0, 1.2, -0.12);
        part(wall, wallRibGeo, mats.trim, 0, 2.5, -0.12);
      }
      room.add(wall);
    }

    // Merge all static room walls, consoles, reactor & glass while keeping dynamic level pips individual
    mergeStaticMeshesByMaterial(room, { exclude: this.pips.flat() });
    disposeUnreferencedGeos(room, tempGeos);
    return room;
  }

  /** Turrets follow an enemy, if there is one. */
  aimAt(target) {
    if (!target) return;
    for (const t of this.turrets) t.head.lookAt(target);
  }
}
