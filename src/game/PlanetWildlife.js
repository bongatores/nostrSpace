import * as THREE from 'three';
import { createAlienCreatureVisual, normalizeAlienBiomeName } from './AlienWildlife.js';
import {
  anyTangent,
  glideOnSphere,
  planetGround,
  planetLocalToWorldDir,
  planetWet,
  rng,
  tangentOnSphere,
  unitOnSphere,
} from './planets.js';

const HOSTILE_RING_COLOR = 0xfb4d6d;
const GOLDEN_RING_COLOR = 0xfacc15;
const GOLDEN_BODY_COLOR = 0xffd54f;
const GOLDEN_ACCENT_COLOR = 0xfff3a1;
const GOLDEN_EMISSIVE_COLOR = 0xd97706;

const _X = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _basis = new THREE.Matrix4();
const _tmpUp = { x: 0, y: 1, z: 0 };
const _tmpFwd = { x: 0, y: 0, z: 1 };
const _tmpCand = { x: 0, y: 1, z: 0 };
const _toPlayer = { x: 0, y: 0, z: 1 };
const _pLocalDir = { x: 0, y: 1, z: 0 };
const _wUpVec = new THREE.Vector3();
const _wFwdVec = new THREE.Vector3();
const _flashWhite = new THREE.Color(0xffffff);
const _flashCrimson = new THREE.Color(0xff9eb0);

// Shared unit geometries so spawning/despawning creatures never allocates GPU buffers
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 8, 6),
  cone: new THREE.ConeGeometry(0.5, 1, 5),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  octa: new THREE.OctahedronGeometry(0.5, 0),
  dodeca: new THREE.DodecahedronGeometry(0.5, 0),
  ringHostile: new THREE.RingGeometry(0.42, 0.5, 22).rotateX(-Math.PI / 2),
  ringGolden: new THREE.RingGeometry(0.36, 0.42, 20).rotateX(-Math.PI / 2),
};

/**
 * Pure helper classifying a Nostr event ({ kind, id, pubkey, content }) into wildlife stats.
 * - Kind 1984 (NIP-56 Report) -> hostile predator
 * - Kind 9735 (NIP-57 Zap Receipt) -> rare golden creature
 * - Kind 7 (NIP-25 Reaction) -> high-frequency live wildlife (negative/fire reactions or ~35% -> hostile, else passive)
 * - Kind 30023 (NIP-23 Long-Form Article) / other -> passive grazer
 */
export function classifyNostrWildlife(event) {
  const kind = event?.kind;
  if (kind === 1984) {
    return {
      hostile: true,
      rare: false,
      role: 'hostile',
      hp: 3,
      alloy: 4,
      score: 45,
      speed: 4.4,
    };
  }
  if (kind === 9735) {
    return {
      hostile: false,
      rare: true,
      role: 'golden',
      hp: 2,
      alloy: 6,
      score: 35,
      speed: 3.1,
    };
  }
  if (kind === 7) {
    const content = String(event?.content || '').trim();
    const isAggroContent =
      content === '-' || content === '👎' || content === '💀' || content === '🔥' || content === '😡';
    const hashBit = event?.id ? (String(event.id).charCodeAt(0) % 3 === 0) : false;
    if (isAggroContent || hashBit) {
      return {
        hostile: true,
        rare: false,
        role: 'hostile',
        hp: 3,
        alloy: 4,
        score: 45,
        speed: 4.4,
      };
    }
    return {
      hostile: false,
      rare: false,
      role: 'passive',
      hp: 2,
      alloy: 2,
      score: 20,
      speed: 2.6,
    };
  }
  return {
    hostile: false,
    rare: false,
    role: 'passive',
    hp: 2,
    alloy: 2,
    score: 20,
    speed: 2.6,
  };
}

/** Biome-specific passive and hostile alien creature rosters for all 7 planets. */
export const BIOME_WILDLIFE = {
  Meadow: {
    passive: {
      name: 'Lumen Strider',
      archetype: 'grazer',
      body: 0x62cf96,
      accent: 0x38f9ff,
      detail: 0xc2f8df,
      eye: 0xa5f3fc,
      hitRadius: 0.46,
      hopAmp: 0.04,
      baseAlt: 0,
    },
    hostile: {
      name: 'Thorn Stalker',
      archetype: 'prowler',
      body: 0x1b382a,
      accent: 0x9f1d42,
      detail: 0x3a2029,
      eye: 0xff2a55,
      hitRadius: 0.5,
      hopAmp: 0.05,
      baseAlt: 0,
    },
  },
  Rust: {
    passive: {
      name: 'Carapace Drifter',
      archetype: 'runner',
      body: 0xcc6e3c,
      accent: 0xfbbf24,
      detail: 0x7d3b22,
      eye: 0xfde68a,
      hitRadius: 0.44,
      hopAmp: 0.055,
      baseAlt: 0,
    },
    hostile: {
      name: 'Slag Ravager',
      archetype: 'brute',
      body: 0x3a1e1a,
      accent: 0xc24924,
      detail: 0x6b3026,
      eye: 0xff5a1f,
      hitRadius: 0.54,
      hopAmp: 0.035,
      baseAlt: 0,
    },
  },
  Glacier: {
    passive: {
      name: 'Cryo Stag',
      archetype: 'stag',
      body: 0xd4eef9,
      accent: 0x7ee8ff,
      detail: 0x5c8db5,
      eye: 0xbae6fd,
      hitRadius: 0.48,
      hopAmp: 0.045,
      baseAlt: 0,
    },
    hostile: {
      name: 'Rime Wraith',
      archetype: 'prowler',
      body: 0x2a4569,
      accent: 0x96cceb,
      detail: 0xa5f3fc,
      eye: 0xf43f97,
      hitRadius: 0.5,
      hopAmp: 0.05,
      baseAlt: 0,
    },
  },
  Volcanic: {
    passive: {
      name: 'Magma Shellback',
      archetype: 'turtle',
      body: 0x2c2228,
      accent: 0xff6b1a,
      detail: 0x453030,
      eye: 0xfbbf24,
      hitRadius: 0.48,
      hopAmp: 0.015,
      baseAlt: 0,
    },
    hostile: {
      name: 'Pyro Hound',
      archetype: 'hound',
      body: 0x22171d,
      accent: 0xff4d12,
      detail: 0x6b281c,
      eye: 0xff3b1f,
      hitRadius: 0.5,
      hopAmp: 0.05,
      baseAlt: 0,
    },
  },
  Amethyst: {
    passive: {
      name: 'Prism Hopper',
      archetype: 'hopper',
      body: 0x8f5fd8,
      accent: 0x4ef6ff,
      detail: 0xd9c3ff,
      eye: 0xa5f3fc,
      hitRadius: 0.43,
      hopAmp: 0.24,
      baseAlt: 0,
    },
    hostile: {
      name: 'Void Mantis',
      archetype: 'mantis',
      body: 0x24133d,
      accent: 0xb81a72,
      detail: 0x8b5cf6,
      eye: 0xff2a85,
      hitRadius: 0.49,
      hopAmp: 0.04,
      baseAlt: 0,
    },
  },
  Oceanic: {
    passive: {
      name: 'Tide Manta',
      archetype: 'glider',
      body: 0x2ec4b6,
      accent: 0xf4a3c0,
      detail: 0x5eead4,
      eye: 0xa5f3fc,
      hitRadius: 0.48,
      hopAmp: 0.08,
      baseAlt: 0.26,
    },
    hostile: {
      name: 'Abyssal Lurker',
      archetype: 'lurker',
      body: 0x132c45,
      accent: 0xd4385c,
      detail: 0x22d3ee,
      eye: 0xff3b6b,
      hitRadius: 0.52,
      hopAmp: 0.035,
      baseAlt: 0.02,
    },
  },
  Desert: {
    passive: {
      name: 'Dune Skitterer',
      archetype: 'runner',
      body: 0xe3b359,
      accent: 0xfef08a,
      detail: 0xa8552a,
      eye: 0xfef08a,
      hitRadius: 0.44,
      hopAmp: 0.055,
      baseAlt: 0,
    },
    hostile: {
      name: 'Sand Wyrm',
      archetype: 'scorpion',
      body: 0x4b2b1a,
      accent: 0xc97f2e,
      detail: 0xff6a00,
      eye: 0xff3355,
      hitRadius: 0.52,
      hopAmp: 0.02,
      baseAlt: 0,
    },
  },
};

function hashStr(str) {
  let h = 2166136261;
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function worldDirToLocal(def, v, out) {
  const a = def?.spinAngle || 0;
  if (!a) {
    out.x = v.x;
    out.y = v.y;
    out.z = v.z;
    return out;
  }
  const cos = Math.cos(-a);
  const sin = Math.sin(-a);
  out.x = v.x * cos + v.z * sin;
  out.y = v.y;
  out.z = -v.x * sin + v.z * cos;
  return out;
}

function addPart(parent, geo, mat, sx, sy, sz, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.set(sx, sy, sz);
  mesh.position.set(x, y, z);
  if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

function makePivot(parent, x, y, z) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

function rotateAroundAxis(v, axis, angle, out) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dot = axis.x * v.x + axis.y * v.y + axis.z * v.z;
  const cx = axis.y * v.z - axis.z * v.y;
  const cy = axis.z * v.x - axis.x * v.z;
  const cz = axis.x * v.y - axis.y * v.x;
  out.x = v.x * c + cx * s + axis.x * dot * (1 - c);
  out.y = v.y * c + cy * s + axis.y * dot * (1 - c);
  out.z = v.z * c + cz * s + axis.z * dot * (1 - c);
  return out;
}

function disposeCreatureMaterials(creature) {
  const visual = creature?.alienVisual || creature?.animaVisual;
  if (visual) {
    visual.dispose();
    creature.alienVisual = null;
    creature.animaVisual = null;
  }
  if (!creature?.materials) return;
  for (let i = 0; i < creature.materials.length; i += 1) {
    creature.materials[i].dispose();
  }
  creature.materials.length = 0;
}

function createCreaturePalette(spec, isHostile, isGolden) {
  const materials = [];
  const flashMaterials = [];
  const baseEmissives = [];

  const track = (mat, canFlash) => {
    materials.push(mat);
    if (canFlash) {
      flashMaterials.push(mat);
      baseEmissives.push({
        color: mat.emissive.clone(),
        intensity: mat.emissiveIntensity,
      });
    }
    return mat;
  };

  const bodyMat = track(
    new THREE.MeshStandardMaterial({
      color: isGolden ? GOLDEN_BODY_COLOR : spec.body,
      emissive: isGolden ? GOLDEN_EMISSIVE_COLOR : 0x000000,
      emissiveIntensity: isGolden ? 0.35 : 0,
      roughness: isGolden ? 0.28 : 0.78,
      metalness: isGolden ? 0.65 : isHostile ? 0.2 : 0.08,
      flatShading: true,
    }),
    true
  );

  const accentMat = track(
    new THREE.MeshStandardMaterial({
      color: isGolden ? GOLDEN_ACCENT_COLOR : spec.accent,
      emissive: isGolden ? GOLDEN_BODY_COLOR : isHostile ? spec.accent : 0x000000,
      emissiveIntensity: isGolden ? 0.5 : isHostile ? 0.22 : 0,
      roughness: isGolden ? 0.25 : 0.65,
      metalness: isGolden ? 0.55 : 0.15,
      flatShading: true,
    }),
    true
  );

  const detailMat = track(
    new THREE.MeshStandardMaterial({
      color: isGolden ? 0xfef9c3 : spec.detail,
      emissive: isGolden ? GOLDEN_EMISSIVE_COLOR : 0x000000,
      emissiveIntensity: isGolden ? 0.22 : 0,
      roughness: isGolden ? 0.35 : 0.85,
      metalness: isGolden ? 0.4 : 0.06,
      flatShading: true,
    }),
    true
  );

  const eyeMat = track(
    isHostile
      ? new THREE.MeshBasicMaterial({ color: spec.eye })
      : new THREE.MeshStandardMaterial({
          color: isGolden ? 0x2b1900 : spec.eye,
          roughness: 0.25,
          metalness: 0.3,
        }),
    false
  );

  const glowMat = track(
    new THREE.MeshBasicMaterial({
      color: isGolden ? GOLDEN_ACCENT_COLOR : spec.eye,
    }),
    false
  );

  return { materials, flashMaterials, baseEmissives, bodyMat, accentMat, detailMat, eyeMat, glowMat };
}

function addEyes(parent, eyeMat, spacing, y, z, size = 0.055) {
  addPart(parent, GEO.sphere, eyeMat, size, size, size, -spacing, y, z);
  addPart(parent, GEO.sphere, eyeMat, size, size, size, spacing, y, z);
}

function addDorsalSpikes(parent, accentMat, count, startZ, stepZ, y, sx = 0.075, sy = 0.2, sz = 0.09) {
  for (let i = 0; i < count; i += 1) {
    const z = startZ - i * stepZ;
    const h = sy * (1 - Math.abs(i - (count - 1) * 0.4) * 0.16);
    addPart(parent, GEO.cone, accentMat, sx, h, sz, 0, y + h * 0.45, z, -0.22, 0, 0);
  }
}

function buildCreatureMesh(spec, isHostile, isGolden) {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const pal = createCreaturePalette(spec, isHostile, isGolden);
  const { bodyMat, accentMat, detailMat, eyeMat, glowMat } = pal;

  const legs = [];
  const wings = [];
  const pincers = [];
  let head = null;
  let tail = null;
  let stinger = null;
  let threatRing = null;

  const addLeg = (x, y, z, len, thick, mat = detailMat) => {
    const pivot = makePivot(bodyGroup, x, y, z);
    addPart(pivot, GEO.box, mat, thick, len, thick, 0, -len * 0.5, 0);
    addPart(pivot, GEO.box, accentMat, thick * 1.15, thick * 0.65, thick * 1.35, 0, -len + thick * 0.25, thick * 0.18);
    legs.push(pivot);
    return pivot;
  };

  switch (spec.archetype) {
    case 'grazer': {
      addPart(bodyGroup, GEO.dodeca, bodyMat, 0.44, 0.34, 0.58, 0, 0.36, -0.02);
      addPart(bodyGroup, GEO.box, accentMat, 0.32, 0.12, 0.42, 0, 0.25, -0.02);
      addLeg(-0.14, 0.26, 0.16, 0.26, 0.08, bodyMat);
      addLeg(0.14, 0.26, 0.16, 0.26, 0.08, bodyMat);
      addLeg(-0.14, 0.26, -0.18, 0.26, 0.08, bodyMat);
      addLeg(0.14, 0.26, -0.18, 0.26, 0.08, bodyMat);

      head = makePivot(bodyGroup, 0, 0.44, 0.26);
      addPart(head, GEO.box, bodyMat, 0.24, 0.2, 0.24, 0, 0.03, 0.1);
      addPart(head, GEO.box, accentMat, 0.14, 0.1, 0.12, 0, -0.02, 0.22);
      addEyes(head, eyeMat, 0.095, 0.055, 0.17, 0.052);
      // Leaf-tipped ears
      addPart(head, GEO.cone, detailMat, 0.09, 0.2, 0.06, -0.12, 0.14, 0.04, -0.35, 0, 0.65);
      addPart(head, GEO.cone, detailMat, 0.09, 0.2, 0.06, 0.12, 0.14, 0.04, -0.35, 0, -0.65);

      tail = makePivot(bodyGroup, 0, 0.39, -0.29);
      addPart(tail, GEO.sphere, accentMat, 0.14, 0.14, 0.16, 0, 0.02, -0.06);
      break;
    }

    case 'runner': {
      addPart(bodyGroup, GEO.dodeca, bodyMat, 0.32, 0.24, 0.46, 0, 0.42, -0.04, 0.15, 0, 0);
      addPart(bodyGroup, GEO.box, accentMat, 0.22, 0.08, 0.32, 0, 0.52, -0.06, 0.12, 0, 0);
      addLeg(-0.12, 0.36, -0.04, 0.36, 0.075, detailMat);
      addLeg(0.12, 0.36, -0.04, 0.36, 0.075, detailMat);

      head = makePivot(bodyGroup, 0, 0.49, 0.17);
      addPart(head, GEO.box, bodyMat, 0.1, 0.24, 0.11, 0, 0.1, 0.05, 0.3, 0, 0);
      addPart(head, GEO.box, bodyMat, 0.18, 0.14, 0.2, 0, 0.21, 0.13);
      addPart(head, GEO.cone, accentMat, 0.09, 0.18, 0.09, 0, 0.21, 0.28, Math.PI / 2, 0, 0);
      addPart(head, GEO.cone, accentMat, 0.07, 0.2, 0.12, 0, 0.3, 0.06, -0.7, 0, 0);
      addEyes(head, eyeMat, 0.085, 0.23, 0.18, 0.048);

      tail = makePivot(bodyGroup, 0, 0.43, -0.24);
      addPart(tail, GEO.cone, detailMat, 0.12, 0.44, 0.1, 0, 0.03, -0.2, -Math.PI / 2 + 0.12, 0, 0);
      addPart(tail, GEO.box, accentMat, 0.16, 0.05, 0.14, 0, 0.06, -0.36);
      break;
    }

    case 'stag': {
      addPart(bodyGroup, GEO.box, bodyMat, 0.32, 0.28, 0.56, 0, 0.46, 0);
      addPart(bodyGroup, GEO.dodeca, detailMat, 0.34, 0.26, 0.26, 0, 0.48, 0.22);
      addLeg(-0.11, 0.36, 0.2, 0.36, 0.068, bodyMat);
      addLeg(0.11, 0.36, 0.2, 0.36, 0.068, bodyMat);
      addLeg(-0.11, 0.36, -0.2, 0.36, 0.068, bodyMat);
      addLeg(0.11, 0.36, -0.2, 0.36, 0.068, bodyMat);

      head = makePivot(bodyGroup, 0, 0.56, 0.25);
      addPart(head, GEO.box, bodyMat, 0.14, 0.26, 0.16, 0, 0.08, 0.04, 0.25, 0, 0);
      addPart(head, GEO.box, detailMat, 0.19, 0.16, 0.24, 0, 0.2, 0.14);
      addEyes(head, eyeMat, 0.09, 0.22, 0.2, 0.046);
      // Crystalline antlers
      addPart(head, GEO.octa, accentMat, 0.06, 0.28, 0.06, -0.13, 0.37, 0.07, -0.18, 0, 0.42);
      addPart(head, GEO.octa, accentMat, 0.06, 0.28, 0.06, 0.13, 0.37, 0.07, -0.18, 0, -0.42);
      addPart(head, GEO.octa, accentMat, 0.05, 0.18, 0.05, -0.22, 0.42, 0.04, -0.25, 0, 0.92);
      addPart(head, GEO.octa, accentMat, 0.05, 0.18, 0.05, 0.22, 0.42, 0.04, -0.25, 0, -0.92);

      tail = makePivot(bodyGroup, 0, 0.5, -0.28);
      addPart(tail, GEO.sphere, detailMat, 0.13, 0.13, 0.14, 0, 0.03, -0.05);
      break;
    }

    case 'turtle': {
      addPart(bodyGroup, GEO.dodeca, bodyMat, 0.56, 0.32, 0.62, 0, 0.26, -0.02);
      // Glowing volcanic shell seams
      addPart(bodyGroup, GEO.box, accentMat, 0.1, 0.08, 0.54, 0, 0.41, -0.02);
      addPart(bodyGroup, GEO.box, accentMat, 0.46, 0.07, 0.09, 0, 0.38, 0.06);
      addPart(bodyGroup, GEO.box, accentMat, 0.44, 0.07, 0.09, 0, 0.36, -0.14);
      addPart(bodyGroup, GEO.box, detailMat, 0.46, 0.14, 0.48, 0, 0.16, -0.02);
      addLeg(-0.24, 0.17, 0.18, 0.17, 0.11, detailMat);
      addLeg(0.24, 0.17, 0.18, 0.17, 0.11, detailMat);
      addLeg(-0.24, 0.17, -0.2, 0.17, 0.11, detailMat);
      addLeg(0.24, 0.17, -0.2, 0.17, 0.11, detailMat);

      head = makePivot(bodyGroup, 0, 0.21, 0.28);
      addPart(head, GEO.box, detailMat, 0.2, 0.16, 0.22, 0, 0.02, 0.1);
      addEyes(head, eyeMat, 0.085, 0.05, 0.18, 0.048);

      tail = makePivot(bodyGroup, 0, 0.18, -0.32);
      addPart(tail, GEO.cone, detailMat, 0.12, 0.18, 0.12, 0, 0, -0.08, -Math.PI / 2, 0, 0);
      break;
    }

    case 'hopper': {
      addPart(bodyGroup, GEO.dodeca, bodyMat, 0.36, 0.38, 0.4, 0, 0.32, 0);
      // Glowing crystal bud on the back
      addPart(bodyGroup, GEO.octa, accentMat, 0.16, 0.32, 0.16, 0, 0.49, -0.12, -0.35, 0.2, 0);
      // Oversized hind legs + small front paws
      addLeg(-0.16, 0.24, -0.04, 0.24, 0.1, detailMat);
      addLeg(0.16, 0.24, -0.04, 0.24, 0.1, detailMat);
      addPart(legs[0], GEO.box, detailMat, 0.1, 0.06, 0.22, 0, -0.22, 0.08);
      addPart(legs[1], GEO.box, detailMat, 0.1, 0.06, 0.22, 0, -0.22, 0.08);

      head = makePivot(bodyGroup, 0, 0.48, 0.12);
      addPart(head, GEO.sphere, bodyMat, 0.28, 0.24, 0.26, 0, 0.04, 0.04);
      addEyes(head, eyeMat, 0.095, 0.06, 0.14, 0.056);
      // Tall crystal antennae / ears
      addPart(head, GEO.octa, accentMat, 0.07, 0.28, 0.07, -0.11, 0.24, -0.02, -0.25, 0, 0.25);
      addPart(head, GEO.octa, accentMat, 0.07, 0.28, 0.07, 0.11, 0.24, -0.02, -0.25, 0, -0.25);

      tail = makePivot(bodyGroup, 0, 0.26, -0.2);
      addPart(tail, GEO.sphere, detailMat, 0.15, 0.15, 0.15, 0, 0.02, -0.06);
      break;
    }

    case 'glider': {
      addPart(bodyGroup, GEO.octa, bodyMat, 0.34, 0.18, 0.62, 0, 0.12, 0);
      addPart(bodyGroup, GEO.box, detailMat, 0.22, 0.08, 0.34, 0, 0.19, 0.02);
      // Wide undulating pectoral wings
      const leftWing = makePivot(bodyGroup, -0.14, 0.12, 0.02);
      addPart(leftWing, GEO.box, bodyMat, 0.36, 0.055, 0.34, -0.18, 0, -0.02, 0, 0.28, 0);
      addPart(leftWing, GEO.cone, accentMat, 0.14, 0.24, 0.06, -0.38, 0.01, -0.08, 0, 0, Math.PI / 2);
      const rightWing = makePivot(bodyGroup, 0.14, 0.12, 0.02);
      addPart(rightWing, GEO.box, bodyMat, 0.36, 0.055, 0.34, 0.18, 0, -0.02, 0, -0.28, 0);
      addPart(rightWing, GEO.cone, accentMat, 0.14, 0.24, 0.06, 0.38, 0.01, -0.08, 0, 0, -Math.PI / 2);
      wings.push(leftWing, rightWing);

      head = makePivot(bodyGroup, 0, 0.14, 0.26);
      addPart(head, GEO.box, bodyMat, 0.22, 0.11, 0.18, 0, 0, 0.04);
      addEyes(head, eyeMat, 0.095, 0.055, 0.1, 0.052);

      tail = makePivot(bodyGroup, 0, 0.12, -0.28);
      addPart(tail, GEO.cone, accentMat, 0.07, 0.38, 0.04, -0.06, 0, -0.18, -Math.PI / 2, 0.12, 0);
      addPart(tail, GEO.cone, accentMat, 0.07, 0.38, 0.04, 0.06, 0, -0.18, -Math.PI / 2, -0.12, 0);
      break;
    }

    case 'prowler': {
      addPart(bodyGroup, GEO.box, bodyMat, 0.36, 0.28, 0.62, 0, 0.36, 0);
      addPart(bodyGroup, GEO.box, detailMat, 0.4, 0.22, 0.28, 0, 0.39, 0.18);
      addDorsalSpikes(bodyGroup, accentMat, 4, 0.2, 0.16, 0.5, 0.09, 0.22, 0.1);
      addLeg(-0.15, 0.28, 0.22, 0.28, 0.09, bodyMat);
      addLeg(0.15, 0.28, 0.22, 0.28, 0.09, bodyMat);
      addLeg(-0.15, 0.28, -0.22, 0.28, 0.09, bodyMat);
      addLeg(0.15, 0.28, -0.22, 0.28, 0.09, bodyMat);

      head = makePivot(bodyGroup, 0, 0.42, 0.31);
      addPart(head, GEO.box, bodyMat, 0.26, 0.2, 0.24, 0, 0.02, 0.08);
      addPart(head, GEO.cone, detailMat, 0.18, 0.22, 0.14, 0, -0.01, 0.26, Math.PI / 2, 0, 0);
      addPart(head, GEO.cone, bodyMat, 0.07, 0.16, 0.07, -0.1, 0.15, 0.02, -0.2, 0, 0.3);
      addPart(head, GEO.cone, bodyMat, 0.07, 0.16, 0.07, 0.1, 0.15, 0.02, -0.2, 0, -0.3);
      addEyes(head, glowMat, 0.09, 0.055, 0.18, 0.06);

      tail = makePivot(bodyGroup, 0, 0.4, -0.31);
      addPart(tail, GEO.cone, bodyMat, 0.11, 0.36, 0.11, 0, 0.04, -0.16, -Math.PI / 2 + 0.25, 0, 0);
      addPart(tail, GEO.octa, accentMat, 0.09, 0.12, 0.09, 0, 0.09, -0.32);
      break;
    }

    case 'brute': {
      addPart(bodyGroup, GEO.dodeca, bodyMat, 0.52, 0.38, 0.64, 0, 0.38, 0.02);
      addPart(bodyGroup, GEO.box, detailMat, 0.58, 0.28, 0.3, 0, 0.42, 0.18);
      addDorsalSpikes(bodyGroup, accentMat, 3, 0.2, 0.2, 0.55, 0.13, 0.24, 0.13);
      addLeg(-0.21, 0.27, 0.18, 0.27, 0.12, bodyMat);
      addLeg(0.21, 0.27, 0.18, 0.27, 0.12, bodyMat);
      addLeg(-0.2, 0.27, -0.22, 0.27, 0.11, bodyMat);
      addLeg(0.2, 0.27, -0.22, 0.27, 0.11, bodyMat);

      head = makePivot(bodyGroup, 0, 0.42, 0.33);
      addPart(head, GEO.box, bodyMat, 0.32, 0.24, 0.24, 0, 0.02, 0.08);
      // Forward tusks
      addPart(head, GEO.cone, accentMat, 0.07, 0.2, 0.07, -0.12, -0.04, 0.23, Math.PI / 2 - 0.35, 0, 0.2);
      addPart(head, GEO.cone, accentMat, 0.07, 0.2, 0.07, 0.12, -0.04, 0.23, Math.PI / 2 - 0.35, 0, -0.2);
      addEyes(head, glowMat, 0.11, 0.06, 0.19, 0.062);

      tail = makePivot(bodyGroup, 0, 0.36, -0.3);
      addPart(tail, GEO.box, bodyMat, 0.12, 0.12, 0.28, 0, 0.02, -0.14, 0.2, 0, 0);
      addPart(tail, GEO.dodeca, accentMat, 0.18, 0.18, 0.18, 0, 0.05, -0.28);
      break;
    }

    case 'hound': {
      addPart(bodyGroup, GEO.box, bodyMat, 0.32, 0.26, 0.62, 0, 0.34, 0);
      addPart(bodyGroup, GEO.box, accentMat, 0.34, 0.06, 0.42, 0, 0.41, 0.04);
      addDorsalSpikes(bodyGroup, accentMat, 5, 0.24, 0.12, 0.46, 0.07, 0.22, 0.08);
      addLeg(-0.14, 0.26, 0.22, 0.26, 0.08, bodyMat);
      addLeg(0.14, 0.26, 0.22, 0.26, 0.08, bodyMat);
      addLeg(-0.14, 0.26, -0.22, 0.26, 0.08, bodyMat);
      addLeg(0.14, 0.26, -0.22, 0.26, 0.08, bodyMat);

      head = makePivot(bodyGroup, 0, 0.42, 0.3);
      addPart(head, GEO.box, bodyMat, 0.24, 0.18, 0.28, 0, 0.02, 0.09);
      addPart(head, GEO.cone, accentMat, 0.08, 0.18, 0.08, -0.1, 0.16, 0.02, -0.28, 0, 0.35);
      addPart(head, GEO.cone, accentMat, 0.08, 0.18, 0.08, 0.1, 0.16, 0.02, -0.28, 0, -0.35);
      addEyes(head, glowMat, 0.09, 0.055, 0.2, 0.058);

      tail = makePivot(bodyGroup, 0, 0.36, -0.31);
      addPart(tail, GEO.cone, accentMat, 0.09, 0.36, 0.09, 0, 0.08, -0.16, -Math.PI / 2 + 0.42, 0, 0);
      break;
    }

    case 'mantis': {
      addPart(bodyGroup, GEO.octa, bodyMat, 0.28, 0.28, 0.48, 0, 0.38, -0.12, -0.25, 0, 0);
      addPart(bodyGroup, GEO.box, bodyMat, 0.2, 0.36, 0.22, 0, 0.52, 0.14, 0.28, 0, 0);
      addDorsalSpikes(bodyGroup, accentMat, 3, 0.02, 0.14, 0.48, 0.08, 0.24, 0.08);
      // 4 rear legs
      addLeg(-0.15, 0.32, -0.02, 0.32, 0.065, detailMat);
      addLeg(0.15, 0.32, -0.02, 0.32, 0.065, detailMat);
      addLeg(-0.16, 0.3, -0.24, 0.3, 0.065, detailMat);
      addLeg(0.16, 0.3, -0.24, 0.3, 0.065, detailMat);
      // Raised scythe forelimbs
      const lScythe = makePivot(bodyGroup, -0.16, 0.56, 0.18);
      addPart(lScythe, GEO.box, bodyMat, 0.06, 0.06, 0.24, -0.04, 0.02, 0.12, -0.3, 0, 0);
      addPart(lScythe, GEO.cone, accentMat, 0.055, 0.32, 0.11, -0.05, -0.12, 0.24, -0.45, 0, 0);
      const rScythe = makePivot(bodyGroup, 0.16, 0.56, 0.18);
      addPart(rScythe, GEO.box, bodyMat, 0.06, 0.06, 0.24, 0.04, 0.02, 0.12, -0.3, 0, 0);
      addPart(rScythe, GEO.cone, accentMat, 0.055, 0.32, 0.11, 0.05, -0.12, 0.24, -0.45, 0, 0);
      pincers.push(lScythe, rScythe);

      head = makePivot(bodyGroup, 0, 0.69, 0.22);
      addPart(head, GEO.octa, bodyMat, 0.24, 0.18, 0.2, 0, 0.02, 0.06);
      addEyes(head, glowMat, 0.095, 0.04, 0.14, 0.062);
      addPart(head, GEO.cyl, accentMat, 0.024, 0.26, 0.024, -0.08, 0.18, 0.02, -0.5, 0, 0.35);
      addPart(head, GEO.cyl, accentMat, 0.024, 0.26, 0.024, 0.08, 0.18, 0.02, -0.5, 0, -0.35);
      break;
    }

    case 'lurker': {
      addPart(bodyGroup, GEO.dodeca, bodyMat, 0.44, 0.26, 0.64, 0, 0.28, 0);
      addDorsalSpikes(bodyGroup, accentMat, 4, 0.18, 0.15, 0.39, 0.06, 0.24, 0.11);
      addLeg(-0.22, 0.22, 0.18, 0.22, 0.09, detailMat);
      addLeg(0.22, 0.22, 0.18, 0.22, 0.09, detailMat);
      addLeg(-0.22, 0.22, -0.2, 0.22, 0.09, detailMat);
      addLeg(0.22, 0.22, -0.2, 0.22, 0.09, detailMat);

      head = makePivot(bodyGroup, 0, 0.29, 0.3);
      addPart(head, GEO.box, bodyMat, 0.34, 0.18, 0.26, 0, 0, 0.1);
      // Bioluminescent angler lure stalk
      addPart(head, GEO.cyl, detailMat, 0.025, 0.22, 0.025, 0, 0.16, 0.14, 0.65, 0, 0);
      addPart(head, GEO.sphere, glowMat, 0.09, 0.09, 0.09, 0, 0.24, 0.26);
      addEyes(head, glowMat, 0.13, 0.055, 0.18, 0.056);

      tail = makePivot(bodyGroup, 0, 0.26, -0.31);
      addPart(tail, GEO.box, detailMat, 0.08, 0.18, 0.34, 0, 0.02, -0.16);
      addPart(tail, GEO.cone, accentMat, 0.06, 0.26, 0.18, 0, 0.06, -0.34, -Math.PI / 2, 0, 0);
      break;
    }

    case 'scorpion': {
      addPart(bodyGroup, GEO.box, bodyMat, 0.38, 0.18, 0.52, 0, 0.2, 0.02);
      addPart(bodyGroup, GEO.box, detailMat, 0.3, 0.1, 0.42, 0, 0.3, 0.02);
      addDorsalSpikes(bodyGroup, accentMat, 3, 0.14, 0.15, 0.34, 0.08, 0.14, 0.09);
      // 6 scurrying legs (3 per side)
      for (const zOff of [0.16, 0.0, -0.16]) {
        addLeg(-0.19, 0.18, zOff, 0.19, 0.055, detailMat);
        addLeg(0.19, 0.18, zOff, 0.19, 0.055, detailMat);
      }
      // Forward pincers
      const lPincer = makePivot(bodyGroup, -0.19, 0.22, 0.26);
      addPart(lPincer, GEO.box, bodyMat, 0.09, 0.08, 0.26, -0.05, 0, 0.12, 0, 0.28, 0);
      addPart(lPincer, GEO.cone, accentMat, 0.1, 0.16, 0.08, -0.09, 0, 0.28, Math.PI / 2, -0.15, 0);
      const rPincer = makePivot(bodyGroup, 0.19, 0.22, 0.26);
      addPart(rPincer, GEO.box, bodyMat, 0.09, 0.08, 0.26, 0.05, 0, 0.12, 0, -0.28, 0);
      addPart(rPincer, GEO.cone, accentMat, 0.1, 0.16, 0.08, 0.09, 0, 0.28, Math.PI / 2, 0.15, 0);
      pincers.push(lPincer, rPincer);

      head = makePivot(bodyGroup, 0, 0.23, 0.26);
      addEyes(head, glowMat, 0.09, 0.06, 0.04, 0.055);

      // Overhead segmented stinger tail
      stinger = makePivot(bodyGroup, 0, 0.24, -0.24);
      addPart(stinger, GEO.box, bodyMat, 0.13, 0.12, 0.22, 0, 0.08, -0.08, 0.72, 0, 0);
      addPart(stinger, GEO.box, detailMat, 0.11, 0.11, 0.22, 0, 0.25, -0.14, 1.38, 0, 0);
      addPart(stinger, GEO.box, bodyMat, 0.09, 0.1, 0.22, 0, 0.4, -0.04, 0.45, 0, 0);
      addPart(stinger, GEO.cone, glowMat, 0.09, 0.22, 0.09, 0, 0.44, 0.12, Math.PI / 2 + 0.35, 0, 0);
      break;
    }

    default: {
      addPart(bodyGroup, GEO.box, bodyMat, 0.36, 0.28, 0.52, 0, 0.32, 0);
      addEyes(bodyGroup, isHostile ? glowMat : eyeMat, 0.1, 0.36, 0.27, 0.052);
      break;
    }
  }

  // Distinct ground threat ring for hostiles (#fb4d6d) or golden aura ring for Zaps
  if (isHostile) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: HOSTILE_RING_COLOR,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    pal.materials.push(ringMat);
    threatRing = new THREE.Mesh(GEO.ringHostile, ringMat);
    threatRing.position.y = 0.035;
    root.add(threatRing);
  } else if (isGolden) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: GOLDEN_RING_COLOR,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    pal.materials.push(ringMat);
    threatRing = new THREE.Mesh(GEO.ringGolden, ringMat);
    threatRing.position.y = 0.035;
    root.add(threatRing);
  }

  return {
    mesh: root,
    materials: pal.materials,
    parts: {
      bodyGroup,
      legs,
      wings,
      pincers,
      head,
      tail,
      stinger,
      threatRing,
      flashMaterials: pal.flashMaterials,
      baseEmissives: pal.baseEmissives,
    },
  };
}

function buildCreatureShell(isHostile, isGolden) {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  bodyGroup.visible = false;
  root.add(bodyGroup);

  const materials = [];
  let threatRing = null;

  if (isHostile) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: HOSTILE_RING_COLOR,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    materials.push(ringMat);
    threatRing = new THREE.Mesh(GEO.ringHostile, ringMat);
    threatRing.position.y = 0.035;
    root.add(threatRing);
  } else if (isGolden) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: GOLDEN_RING_COLOR,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    materials.push(ringMat);
    threatRing = new THREE.Mesh(GEO.ringGolden, ringMat);
    threatRing.position.y = 0.035;
    root.add(threatRing);
  }

  return {
    mesh: root,
    materials,
    parts: {
      bodyGroup,
      legs: [],
      wings: [],
      pincers: [],
      head: null,
      tail: null,
      stinger: null,
      threatRing,
      flashMaterials: [],
      baseEmissives: [],
    },
  };
}

/**
 * Manages biome-specific passive, golden (Zap), and hostile procedural 3D wildlife
 * on the active spherical planet, spawned from live Nostr actions.
 */
export class PlanetWildlifeManager {
  constructor(scene) {
    this.scene = scene;
    this.planet = null;
    this.creatures = [];
    this.maxCreatures = 10;
    this.spawnCooldownMs = 5000;
    this.postKillCooldownMs = 7000;
    this._nextSpawnAt = 0;
    this._seenIds = new Set();
    this._nextSeq = 1;
  }

  setActivePlanet(planetDef, recentNostrActions = [], playerLocalUp = null) {
    if (!planetDef) {
      this.clear();
      return;
    }
    if (this.planet && this.planet.id === planetDef.id) return;

    this.clear();
    this.planet = planetDef;
    const now = performance.now();

    // Seed up to 4 creatures from buffered dedicated wildlife Nostr events (newest first)
    let seeded = 0;
    if (Array.isArray(recentNostrActions) && recentNostrActions.length > 0) {
      const start = Math.max(0, recentNostrActions.length - 4);
      for (let i = recentNostrActions.length - 1; i >= start && seeded < 4; i -= 1) {
        const spawned = this.spawnFromNostrEvent(recentNostrActions[i], playerLocalUp, true);
        if (spawned) seeded += 1;
      }
    }

    // Ensure every planet feels inhabited even offline / before relays finish connecting
    for (let i = 0; seeded < 4 && i < 8; i += 1) {
      const kind = i % 2 === 0 ? 30023 : 1984;
      const fallbackEvent = { kind, id: `${planetDef.id}-${i}` };
      if (this.spawnFromNostrEvent(fallbackEvent, playerLocalUp, true)) {
        seeded += 1;
      }
    }
    this._nextSpawnAt = now + this.spawnCooldownMs;
  }

  spawnFromNostrEvent(event, playerLocalUp = null, force = false) {
    if (!this.planet || this.creatures.length >= this.maxCreatures) return null;
    const now = performance.now();
    if (!force && now < this._nextSpawnAt) return null;

    const eventId = event?.id != null && event.id !== '' ? String(event.id) : null;
    if (eventId && this._seenIds.has(eventId)) return null;

    const stats = classifyNostrWildlife(event);
    const rawBiomeName = this.planet.palette?.name || 'Meadow';
    const biomeName = normalizeAlienBiomeName(rawBiomeName);
    const biomeSet = BIOME_WILDLIFE[biomeName] || BIOME_WILDLIFE.Meadow;
    const spec = stats.hostile ? biomeSet.hostile : biomeSet.passive;
    const isOceanic = biomeName === 'Oceanic';

    const seedBase = eventId
      ? hashStr(eventId)
      : hashStr(`${this.planet.id}-${this._nextSeq}-${Math.random()}`);
    const r = rng(seedBase);

    const up = this._pickSpawnNormal(r, playerLocalUp, isOceanic);
    const t = anyTangent(up);
    const angle = r() * Math.PI * 2;
    const forward = { x: t.x, y: t.y, z: t.z };
    rotateAroundAxis(t, up, angle, forward);
    tangentOnSphere(up, forward);

    const phase = r() * Math.PI * 2;
    const alienVisual = createAlienCreatureVisual(
      rawBiomeName,
      stats.hostile ? 'hostile' : 'passive',
      { rare: stats.rare, scale: 1, phase }
    );
    const built = alienVisual
      ? buildCreatureShell(stats.hostile, stats.rare)
      : buildCreatureMesh(spec, stats.hostile, stats.rare);
    const name = stats.rare ? `Golden ${spec.name}` : spec.name;

    const creature = {
      id: eventId || `wildlife-${this._nextSeq++}`,
      eventKind: event?.kind ?? 7,
      pubkey: event?.pubkey ?? null,
      name,
      species: alienVisual?.species || spec.archetype,
      biome: biomeName,
      archetype: spec.archetype,
      role: stats.role,
      hostile: stats.hostile,
      rare: stats.rare,
      hp: stats.hp,
      maxHp: stats.hp,
      alloy: stats.alloy,
      score: stats.score,
      speed: stats.speed,
      damage: stats.hostile ? 14 : 0,
      hitRadius: spec.hitRadius,
      hopAmp: spec.hopAmp,
      baseAlt: spec.baseAlt,
      up,
      forward,
      worldPos: new THREE.Vector3(),
      worldUp: new THREE.Vector3(0, 1, 0),
      phase,
      wanderTimer: 1.5 + r() * 3.5,
      turnRate: (r() - 0.5) * 0.7,
      lastAttackAt: -Infinity,
      lastHitAt: -Infinity,
      hitFlashUntil: 0,
      attackAnimUntil: 0,
      flashing: false,
      mesh: built.mesh,
      materials: built.materials,
      parts: built.parts,
      alienVisual: null,
      animaVisual: null,
      _moveSpeed: stats.speed * 0.42,
      _chasing: false,
    };

    if (eventId) this._seenIds.add(eventId);
    if (!force) this._nextSpawnAt = now + this.spawnCooldownMs;
    this._syncCreatureTransform(creature, 0);
    if (alienVisual) {
      this._attachAlienVisual(creature, alienVisual);
    }
    this.scene?.add(creature.mesh);
    this.creatures.push(creature);
    return creature;
  }

  _attachAlienVisual(creature, prebuiltVisual = null) {
    if (!creature || creature.alienVisual) return false;
    const visual =
      prebuiltVisual ||
      createAlienCreatureVisual(
        creature.biome,
        creature.hostile ? 'hostile' : 'passive',
        { rare: creature.rare, scale: 1, phase: creature.phase }
      );
    if (!visual) return false;
    creature.alienVisual = visual;
    creature.animaVisual = visual;
    creature.species = visual.species;
    if (creature.parts?.bodyGroup) {
      creature.parts.bodyGroup.visible = false;
    }
    creature.mesh.add(visual.mesh);
    this._syncCreatureTransform(creature, 0);
    visual.update(0, {
      speed: creature._moveSpeed || creature.speed * 0.42,
      chasing: Boolean(creature._chasing),
      hitFlash: Boolean(creature.flashing),
    });
    return true;
  }

  _pickSpawnNormal(r, playerLocalUp, isOceanic) {
    const hasPlayer =
      playerLocalUp &&
      Number.isFinite(playerLocalUp.x) &&
      Number.isFinite(playerLocalUp.y) &&
      Number.isFinite(playerLocalUp.z);

    let pUp = null;
    let t1 = null;
    let t2 = null;
    if (hasPlayer) {
      const len = Math.hypot(playerLocalUp.x, playerLocalUp.y, playerLocalUp.z) || 1;
      pUp = { x: playerLocalUp.x / len, y: playerLocalUp.y / len, z: playerLocalUp.z / len };
      t1 = anyTangent(pUp);
      t2 = {
        x: pUp.y * t1.z - pUp.z * t1.y,
        y: pUp.z * t1.x - pUp.x * t1.z,
        z: pUp.x * t1.y - pUp.y * t1.x,
      };
    }

    const isWellSpaced = (cand) => {
      for (let i = 0; i < this.creatures.length; i += 1) {
        const other = this.creatures[i].up;
        const dot = cand.x * other.x + cand.y * other.y + cand.z * other.z;
        if (dot > 0.99) return false; // closer than ~0.14 rad
      }
      return true;
    };

    const sampleBand = (minAng, maxAng) => {
      if (!pUp) return unitOnSphere(r);
      const cosMax = Math.cos(minAng);
      const cosMin = Math.cos(maxAng);
      const cosT = cosMin + (cosMax - cosMin) * r();
      const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const phi = r() * Math.PI * 2;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const tx = t1.x * cp + t2.x * sp;
      const ty = t1.y * cp + t2.y * sp;
      const tz = t1.z * cp + t2.z * sp;
      const x = pUp.x * cosT + tx * sinT;
      const y = pUp.y * cosT + ty * sinT;
      const z = pUp.z * cosT + tz * sinT;
      const inv = 1 / (Math.hypot(x, y, z) || 1);
      return { x: x * inv, y: y * inv, z: z * inv };
    };

    let fallback = null;
    // Pass 1: ideal dry-land (or Oceanic shallow) spot in [0.32, 0.95] rad with spacing
    for (let i = 0; i < 48; i += 1) {
      const cand = sampleBand(0.32, 0.95);
      if (!fallback) fallback = cand;
      const wet = planetWet(this.planet, cand);
      if (!isOceanic && wet) continue;
      if (isWellSpaced(cand)) return cand;
    }

    // Pass 2: wider hemisphere search on ocean-heavy worlds to stay dry and >= 0.32 rad away
    for (let i = 0; i < 48; i += 1) {
      const cand = sampleBand(0.32, 1.35);
      if (!isOceanic && planetWet(this.planet, cand)) continue;
      if (isWellSpaced(cand)) return cand;
    }

    // Pass 3: relax spacing check while respecting terrain preference
    for (let i = 0; i < 32; i += 1) {
      const cand = sampleBand(0.32, 0.95);
      if (!isOceanic && planetWet(this.planet, cand)) continue;
      return cand;
    }

    return fallback || unitOnSphere(r);
  }

  _syncCreatureTransform(c, hopOffset) {
    const def = this.planet;
    const wUp = planetLocalToWorldDir(def, c.up);
    const wFwd = planetLocalToWorldDir(def, c.forward);
    _wUpVec.set(wUp.x, wUp.y, wUp.z).normalize();
    _wFwdVec.set(wFwd.x, wFwd.y, wFwd.z).normalize();

    const effectiveAlt = c.alienVisual || c.animaVisual ? 0 : c.baseAlt;
    const rad = def.radius + planetGround(def, c.up) + effectiveAlt + hopOffset;
    c.worldUp.copy(_wUpVec);
    c.worldPos.set(
      def.position.x + _wUpVec.x * rad,
      def.position.y + _wUpVec.y * rad,
      def.position.z + _wUpVec.z * rad
    );

    _X.crossVectors(_wUpVec, _wFwdVec).normalize();
    _Z.crossVectors(_X, _wUpVec);
    _basis.makeBasis(_X, _wUpVec, _Z);
    c.mesh.position.copy(c.worldPos);
    c.mesh.quaternion.setFromRotationMatrix(_basis);
  }

  _applyFlashState(c, active) {
    if (c.flashing === active) return;
    c.flashing = active;
    const { flashMaterials, baseEmissives } = c.parts;
    for (let i = 0; i < flashMaterials.length; i += 1) {
      const mat = flashMaterials[i];
      if (active) {
        mat.emissive.copy(c.hostile ? _flashCrimson : _flashWhite);
        mat.emissiveIntensity = 1.35;
      } else {
        mat.emissive.copy(baseEmissives[i].color);
        mat.emissiveIntensity = baseEmissives[i].intensity;
      }
    }
  }

  _steerToward(c, dir, blend) {
    c.forward.x += (dir.x - c.forward.x) * blend;
    c.forward.y += (dir.y - c.forward.y) * blend;
    c.forward.z += (dir.z - c.forward.z) * blend;
    tangentOnSphere(c.up, c.forward);
  }

  _avoidWater(c, stepLen) {
    _tmpUp.x = c.up.x;
    _tmpUp.y = c.up.y;
    _tmpUp.z = c.up.z;
    glideOnSphere(_tmpUp, c.forward, stepLen, this.planet.radius);
    if (!planetWet(this.planet, _tmpUp)) return false;
    if (planetWet(this.planet, c.up)) return false;

    const angles = [1.1, -1.1, 2.0, -2.0, Math.PI];
    for (let i = 0; i < angles.length; i += 1) {
      rotateAroundAxis(c.forward, c.up, angles[i], _tmpFwd);
      tangentOnSphere(c.up, _tmpFwd);
      _tmpCand.x = c.up.x;
      _tmpCand.y = c.up.y;
      _tmpCand.z = c.up.z;
      glideOnSphere(_tmpCand, _tmpFwd, stepLen * 1.4, this.planet.radius);
      if (!planetWet(this.planet, _tmpCand)) {
        c.forward.x = _tmpFwd.x;
        c.forward.y = _tmpFwd.y;
        c.forward.z = _tmpFwd.z;
        c.turnRate = angles[i] >= 0 ? 0.55 : -0.55;
        return false;
      }
    }
    c.forward.x = -c.forward.x;
    c.forward.y = -c.forward.y;
    c.forward.z = -c.forward.z;
    return true;
  }

  update(
    dt,
    now = performance.now(),
    { playerPos = null, playerAlive = false, onPlayerBite = null, planetBases = [], onBaseAttack = null } = {}
  ) {
    if (!this.planet) return;
    const stepDt = Math.min(Math.max(dt || 0, 0), 0.1);
    const isOceanic = this.planet.palette?.name === 'Oceanic';

    let hasPlayerLocal = false;
    if (playerAlive && playerPos) {
      const pdx = playerPos.x - this.planet.position.x;
      const pdy = playerPos.y - this.planet.position.y;
      const pdz = playerPos.z - this.planet.position.z;
      const pLen = Math.hypot(pdx, pdy, pdz);
      if (pLen > 0.001) {
        worldDirToLocal(
          this.planet,
          { x: pdx / pLen, y: pdy / pLen, z: pdz / pLen },
          _pLocalDir
        );
        hasPlayerLocal = true;
      }
    }

    const activeBases = [];
    if (Array.isArray(planetBases) && planetBases.length > 0) {
      for (let b = 0; b < planetBases.length; b += 1) {
        const base = planetBases[b];
        if (!base?.position) continue;
        const bdx = base.position.x - this.planet.position.x;
        const bdy = base.position.y - this.planet.position.y;
        const bdz = base.position.z - this.planet.position.z;
        const bLen = Math.hypot(bdx, bdy, bdz);
        if (bLen > 0.001) {
          const localDir = worldDirToLocal(
            this.planet,
            { x: bdx / bLen, y: bdy / bLen, z: bdz / bLen },
            { x: 0, y: 1, z: 0 }
          );
          activeBases.push({
            pubkey: base.pubkey,
            position: base.position,
            radius: base.radius || 3.4,
            localDir,
          });
        }
      }
    }

    for (let i = 0; i < this.creatures.length; i += 1) {
      const c = this.creatures[i];
      let moveSpeed = c.speed * 0.42;

      const distToPlayer = hasPlayerLocal
        ? Math.hypot(
            playerPos.x - c.worldPos.x,
            playerPos.y - c.worldPos.y,
            playerPos.z - c.worldPos.z
          )
        : Infinity;

      let steeringActive = false;

      if (c.hostile) {
        let targetBase = null;
        let distToBase = Infinity;
        for (let b = 0; b < activeBases.length; b += 1) {
          const base = activeBases[b];
          const d = Math.hypot(
            base.position.x - c.worldPos.x,
            base.position.y - c.worldPos.y,
            base.position.z - c.worldPos.z
          );
          if (d <= 42 && d < distToBase) {
            distToBase = d;
            targetBase = base;
          }
        }

        if (hasPlayerLocal && distToPlayer < 17 && (!targetBase || distToPlayer <= distToBase)) {
          _toPlayer.x = _pLocalDir.x;
          _toPlayer.y = _pLocalDir.y;
          _toPlayer.z = _pLocalDir.z;
          const dot = _toPlayer.x * c.up.x + _toPlayer.y * c.up.y + _toPlayer.z * c.up.z;
          if (dot < 0.99995) {
            tangentOnSphere(c.up, _toPlayer);
            this._steerToward(c, _toPlayer, Math.min(1, stepDt * 6.5));
          }
          moveSpeed = distToPlayer < 1.25 ? c.speed * 0.35 : c.speed * 1.25;
          steeringActive = true;

          if (distToPlayer < 1.55 && now - c.lastAttackAt > 1300) {
            c.lastAttackAt = now;
            c.attackAnimUntil = now + 260;
            onPlayerBite?.(c.damage || 14, c.name);
            // Callback may kill the player and clear() wildlife mid-frame
            if (!this.planet) return;
          }
        } else if (targetBase) {
          _toPlayer.x = targetBase.localDir.x;
          _toPlayer.y = targetBase.localDir.y;
          _toPlayer.z = targetBase.localDir.z;
          const dot = _toPlayer.x * c.up.x + _toPlayer.y * c.up.y + _toPlayer.z * c.up.z;
          if (dot < 0.99995) {
            tangentOnSphere(c.up, _toPlayer);
            this._steerToward(c, _toPlayer, Math.min(1, stepDt * 6.5));
          }
          const attackRange = targetBase.radius + 1.8;
          moveSpeed =
            distToBase <= targetBase.radius + 0.9
              ? c.speed * 0.15
              : distToBase <= attackRange
                ? c.speed * 0.35
                : c.speed * 1.18;
          steeringActive = true;

          if (distToBase <= attackRange && now - c.lastAttackAt > 1300) {
            c.lastAttackAt = now;
            c.attackAnimUntil = now + 260;
            const dmg = Math.max(8, c.damage || 10);
            onBaseAttack?.(targetBase.pubkey, dmg, c.name);
            if (!this.planet) return;
          }
        } else {
          moveSpeed = c.speed * 0.56;
        }
      } else {
        const recentlyHit = now - c.lastHitAt < 4000;
        if (hasPlayerLocal && (distToPlayer < 5.5 || recentlyHit)) {
          _toPlayer.x = -_pLocalDir.x;
          _toPlayer.y = -_pLocalDir.y;
          _toPlayer.z = -_pLocalDir.z;
          tangentOnSphere(c.up, _toPlayer);
          this._steerToward(c, _toPlayer, Math.min(1, stepDt * 5.2));
          moveSpeed = c.speed * (recentlyHit ? 1.45 : 1.15);
          steeringActive = true;
        }
      }

      if (!steeringActive) {
        c.wanderTimer -= stepDt;
        if (c.wanderTimer <= 0) {
          c.wanderTimer = 1.6 + Math.random() * 3.4;
          c.turnRate = (Math.random() - 0.5) * (c.hostile ? 1.1 : 0.8);
        }
        rotateAroundAxis(c.forward, c.up, c.turnRate * stepDt, _tmpFwd);
        c.forward.x = _tmpFwd.x;
        c.forward.y = _tmpFwd.y;
        c.forward.z = _tmpFwd.z;
        tangentOnSphere(c.up, c.forward);
      }

      const stepLen = moveSpeed * stepDt;
      const blockedByWater = !isOceanic && stepLen > 0 ? this._avoidWater(c, stepLen) : false;
      if (!blockedByWater && stepLen > 0) {
        glideOnSphere(c.up, c.forward, stepLen, this.planet.radius);
        tangentOnSphere(c.up, c.forward);
      }

      c._moveSpeed = moveSpeed;
      c._chasing = steeringActive;

      // Advance walk / hop / glide animation phase
      c.phase += stepDt * (2.6 + moveSpeed * 1.45);
      const gaitScale = clamp(moveSpeed / Math.max(0.5, c.speed), 0.25, 1.3);
      let hopOffset = 0;

      const { bodyGroup, legs, wings, pincers, head, tail, stinger, threatRing } = c.parts;
      if (c.alienVisual || c.animaVisual) {
        if (threatRing) {
          const pulse = 0.92 + Math.sin(now * (c.hostile ? 0.007 : 0.004) + i) * 0.1;
          threatRing.scale.set(pulse, 1, pulse);
          threatRing.position.y = 0.035;
          threatRing.material.opacity = c.hostile
            ? 0.56 + Math.sin(now * 0.008 + i) * 0.22
            : 0.34 + Math.sin(now * 0.0045 + i) * 0.14;
        }
        c.flashing = now < c.hitFlashUntil;
        c._hopOffset = 0;
        continue;
      }

      if (c.archetype === 'glider') {
        hopOffset = Math.sin(c.phase * 0.72) * c.hopAmp;
        const flap = Math.sin(c.phase * 1.15) * 0.34;
        if (wings[0]) wings[0].rotation.z = flap;
        if (wings[1]) wings[1].rotation.z = -flap;
        bodyGroup.rotation.z = Math.sin(c.phase * 0.45) * 0.08;
      } else if (c.archetype === 'hopper') {
        const bounce = Math.abs(Math.sin(c.phase));
        hopOffset = bounce * c.hopAmp * gaitScale;
        bodyGroup.rotation.x = Math.cos(c.phase) * 0.16 * gaitScale;
      } else {
        hopOffset = Math.abs(Math.sin(c.phase)) * c.hopAmp * gaitScale;
        bodyGroup.rotation.z = Math.sin(c.phase * 0.5) * 0.045 * gaitScale;
      }

      for (let l = 0; l < legs.length; l += 1) {
        if (c.archetype === 'hopper') {
          legs[l].rotation.x = Math.cos(c.phase) * 0.48 * gaitScale;
        } else {
          const side = l % 2 === 0 ? 1 : -1;
          const pair = Math.floor(l / 2) % 2 === 0 ? 1 : -1;
          legs[l].rotation.x = Math.sin(c.phase) * 0.52 * gaitScale * side * pair;
        }
      }

      if (tail) {
        tail.rotation.y = Math.sin(c.phase * 1.25) * 0.26;
      }
      if (head) {
        const bitePitch = now < c.attackAnimUntil ? Math.sin(((c.attackAnimUntil - now) / 260) * Math.PI) * 0.38 : 0;
        head.rotation.x = Math.sin(c.phase * 0.5) * 0.07 + bitePitch;
      }
      if (pincers.length > 0) {
        const strike = now < c.attackAnimUntil ? 0.55 : 0;
        const snap = Math.sin(c.phase * 0.9) * 0.14 + strike;
        if (pincers[0]) pincers[0].rotation.x = -snap;
        if (pincers[1]) pincers[1].rotation.x = -snap * 0.92;
      }
      if (stinger) {
        const lash = now < c.attackAnimUntil ? 0.38 : 0;
        stinger.rotation.x = Math.sin(c.phase * 0.7) * 0.12 + lash;
      }
      if (threatRing) {
        const pulse = 0.92 + Math.sin(now * (c.hostile ? 0.007 : 0.004) + i) * 0.1;
        threatRing.scale.set(pulse, 1, pulse);
        threatRing.position.y = 0.035 - c.baseAlt - hopOffset;
        threatRing.material.opacity = c.hostile
          ? 0.56 + Math.sin(now * 0.008 + i) * 0.22
          : 0.34 + Math.sin(now * 0.0045 + i) * 0.14;
      }

      this._applyFlashState(c, now < c.hitFlashUntil);
      c._hopOffset = hopOffset;
    }

    // Physical spherical separation: creatures never pass through each other or clip inside the player
    const planetR = this.planet.radius;
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < this.creatures.length; i += 1) {
        const a = this.creatures[i];
        for (let j = i + 1; j < this.creatures.length; j += 1) {
          const b = this.creatures[j];
          const minDist = (a.hitRadius + b.hitRadius) * 1.25;
          const dx = (b.up.x - a.up.x) * planetR;
          const dy = (b.up.y - a.up.y) * planetR;
          const dz = (b.up.z - a.up.z) * planetR;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < minDist) {
            const overlap = (minDist - dist) * 0.52;
            const dirB = dist > 1e-4
              ? { x: dx / dist, y: dy / dist, z: dz / dist }
              : anyTangent(a.up);
            const dirA = { x: -dirB.x, y: -dirB.y, z: -dirB.z };
            tangentOnSphere(a.up, dirA);
            tangentOnSphere(b.up, dirB);
            glideOnSphere(a.up, dirA, overlap, planetR);
            glideOnSphere(b.up, dirB, overlap, planetR);
            tangentOnSphere(a.up, a.forward);
            tangentOnSphere(b.up, b.forward);
          }
        }
        if (hasPlayerLocal) {
          const minPlayerDist = a.hitRadius + 0.45;
          const pdx = (a.up.x - _pLocalDir.x) * planetR;
          const pdy = (a.up.y - _pLocalDir.y) * planetR;
          const pdz = (a.up.z - _pLocalDir.z) * planetR;
          const pDist = Math.hypot(pdx, pdy, pdz);
          if (pDist < minPlayerDist) {
            const push = minPlayerDist - pDist;
            const away = pDist > 1e-4
              ? { x: pdx / pDist, y: pdy / pDist, z: pdz / pDist }
              : anyTangent(a.up);
            tangentOnSphere(a.up, away);
            glideOnSphere(a.up, away, push, planetR);
            tangentOnSphere(a.up, a.forward);
          }
        }
      }
    }

    for (let i = 0; i < this.creatures.length; i += 1) {
      const c = this.creatures[i];
      this._syncCreatureTransform(c, c._hopOffset || 0);
      const visual = c.alienVisual || c.animaVisual;
      if (visual) {
        visual.update(stepDt, {
          speed: c._moveSpeed || c.speed * 0.42,
          chasing: Boolean(c._chasing),
          hitFlash: now < c.hitFlashUntil,
        });
      }
    }
  }

  /** Swept line-segment hit test against each creature's torso center (prevents bullet tunneling). */
  hitTestSegment(a, b, radius = 0.75) {
    if (!a || !b) return null;
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const abLenSq = abx * abx + aby * aby + abz * abz;

    let best = null;
    let bestT = Infinity;

    for (let i = 0; i < this.creatures.length; i += 1) {
      const c = this.creatures[i];
      const lift = c.hitRadius * 0.75;
      const cx = c.worldPos.x + c.worldUp.x * lift;
      const cy = c.worldPos.y + c.worldUp.y * lift;
      const cz = c.worldPos.z + c.worldUp.z * lift;

      let t = 0;
      if (abLenSq > 1e-8) {
        t = ((cx - a.x) * abx + (cy - a.y) * aby + (cz - a.z) * abz) / abLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const px = a.x + abx * t;
      const py = a.y + aby * t;
      const pz = a.z + abz * t;
      const dx = cx - px;
      const dy = cy - py;
      const dz = cz - pz;
      const maxDist = c.hitRadius + radius;
      if (dx * dx + dy * dy + dz * dz <= maxDist * maxDist && t < bestT) {
        best = c;
        bestT = t;
      }
    }
    return best;
  }

  hitTest(point, radius = 0.75) {
    return this.hitTestSegment(point, point, radius);
  }

  damageCreature(creature, amount, now = performance.now()) {
    if (!creature) return null;
    const idx = this.creatures.indexOf(creature);
    if (idx === -1) return null;

    creature.hp -= amount;
    creature.hitFlashUntil = now + 140;
    creature.lastHitAt = now;
    const visual = creature.alienVisual || creature.animaVisual;
    if (visual) {
      creature.flashing = true;
      visual.update(0, {
        speed: creature._moveSpeed || creature.speed * 0.42,
        chasing: Boolean(creature._chasing),
        hitFlash: true,
      });
    } else {
      this._applyFlashState(creature, true);
    }

    if (creature.hp <= 0) {
      const position = creature.worldPos.clone();
      const result = {
        killed: true,
        position,
        alloy: creature.alloy,
        score: creature.score,
        hostile: creature.hostile,
        name: creature.name,
      };
      this.scene?.remove(creature.mesh);
      disposeCreatureMaterials(creature);
      this.creatures.splice(idx, 1);
      // Grace period after a kill so cleared areas stay calm
      this._nextSpawnAt = Math.max(this._nextSpawnAt, now + this.postKillCooldownMs);
      return result;
    }

    return {
      killed: false,
      position: creature.worldPos.clone(),
      hp: creature.hp,
    };
  }

  getHostiles() {
    return this.creatures.filter((c) => c.hostile === true);
  }

  getCounts() {
    let hostile = 0;
    let passive = 0;
    for (let i = 0; i < this.creatures.length; i += 1) {
      if (this.creatures[i].hostile) hostile += 1;
      else passive += 1;
    }
    return { total: this.creatures.length, hostile, passive };
  }

  clear() {
    for (let i = 0; i < this.creatures.length; i += 1) {
      const c = this.creatures[i];
      this.scene?.remove(c.mesh);
      disposeCreatureMaterials(c);
    }
    this.creatures = [];
    this.planet = null;
    this._seenIds.clear();
  }
}
