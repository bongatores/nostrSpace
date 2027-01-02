import * as THREE from 'three';
import {
  anyTangent,
  glideOnSphere,
  planetGround,
  planetLocalToWorldDir,
  planetWet,
  tangentOnSphere,
  worldDirToPlanetLocal,
} from './planets.js';
import { resolveSurfacePropCollisions } from './planetMining.js';
import {
  createCitadelState,
  damageCitadelStructure,
  getCitadelArmadaLimit,
  getCitadelGroundTrooperLimit,
  getCitadelHudSummary,
  stepCitadelRegen,
} from './enemyCityLogic.js';
import { getCitadelFacadeMaps } from './ProceduralMaterials.js';
import {
  getMaterial,
  createBeveledSlab,
  createBeveledPrism,
  mergeStaticMeshesByMaterial,
} from './gfx/index.js';

const TROOPER_MAX_HP = 4;
const TROOPER_ALLOY_REWARD = 25;
const TROOPER_SCORE_REWARD = 65;
const TROOPER_DETECT_RANGE = 75;
const TROOPER_FIRE_RANGE = 68;
const TROOPER_BOLT_DAMAGE = 9;
const TROOPER_MELEE_DAMAGE = 8;
const TROOPER_HIT_RADIUS = 0.82;
const ACTIVE_DETAIL_RANGE = 320;

const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _basis = new THREE.Matrix4();
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _localTarget = new THREE.Vector3();
const _muzzleWorld = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);

const SHIELD_DOME_VERT = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = position;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SHIELD_DOME_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uHitFlash;
  uniform float uOpacity;
  uniform vec3 uColor;
  uniform vec3 uCoreColor;

  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    float ndv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    float fresnel = pow(clamp(1.0 - ndv, 0.0, 1.0), 2.1);

    float wave = 0.5 + 0.5 * sin(vLocalPos.y * 2.8 - uTime * 3.4);
    float grid = 0.5 + 0.5 * sin(vLocalPos.x * 3.2 + uTime * 1.1) * cos(vLocalPos.z * 3.2 - uTime * 1.1);
    float band = smoothstep(0.65, 0.98, wave) * 0.22 + grid * 0.12;

    vec3 col = mix(uColor, uCoreColor, fresnel * 0.55 + uHitFlash * 0.75);
    col += vec3(1.0, 0.88, 0.75) * (uHitFlash * 0.85);

    float alpha = (0.09 + fresnel * 0.58 + band + uHitFlash * 0.42) * uOpacity;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
  }
`;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function normalizeAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Rotates tangent vector `v` around unit normal `axis` by `angle` radians into `out`. */
function rotateAroundAxis(v, axis, angle, out) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const cx = axis.y * v.z - axis.z * v.y;
  const cy = axis.z * v.x - axis.x * v.z;
  const cz = axis.x * v.y - axis.y * v.x;
  const dot = axis.x * v.x + axis.y * v.y + axis.z * v.z;
  out.x = v.x * c + cx * s + axis.x * dot * (1 - c);
  out.y = v.y * c + cy * s + axis.y * dot * (1 - c);
  out.z = v.z * c + cz * s + axis.z * dot * (1 - c);
  return out;
}

/**
 * Computes the closest squared distance between two 3D line segments (p1->q1) and (p2->q2),
 * returning `{ distSq, s }` where `s in [0, 1]` is the parameter along segment 1 (projectile).
 * Based on Christer Ericson's Real-Time Collision Detection (Section 5.1.9).
 */
function segmentToSegmentDistSq(p1x, p1y, p1z, q1x, q1y, q1z, p2x, p2y, p2z, q2x, q2y, q2z) {
  const d1x = q1x - p1x;
  const d1y = q1y - p1y;
  const d1z = q1z - p1z;
  const d2x = q2x - p2x;
  const d2y = q2y - p2y;
  const d2z = q2z - p2z;
  const rx = p1x - p2x;
  const ry = p1y - p2y;
  const rz = p1z - p2z;

  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;

  if (a <= 1e-8 && e <= 1e-8) {
    return { distSq: rx * rx + ry * ry + rz * rz, s: 0 };
  }
  if (a <= 1e-8) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-8) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      if (denom > 1e-8) {
        s = clamp((b * f - c * e) / denom, 0, 1);
      } else {
        s = 0;
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  const c1x = p1x + d1x * s;
  const c1y = p1y + d1y * s;
  const c1z = p1z + d1z * s;
  const c2x = p2x + d2x * t;
  const c2y = p2y + d2y * t;
  const c2z = p2z + d2z * t;

  const dx = c1x - c2x;
  const dy = c1y - c2y;
  const dz = c1z - c2z;
  return { distSq: dx * dx + dy * dy + dz * dz, s };
}

/** Shared low-poly unit geometries for troopers so spawning allocates zero GPU buffers. */
let _sharedTrooperGeo = null;
function getTrooperGeometries() {
  if (_sharedTrooperGeo) return _sharedTrooperGeo;
  const barrel = new THREE.CylinderGeometry(0.036, 0.044, 0.52, 6);
  barrel.rotateX(Math.PI / 2);
  const ring = new THREE.RingGeometry(0.36, 0.45, 16);
  ring.rotateX(-Math.PI / 2);
  _sharedTrooperGeo = {
    torso: new THREE.BoxGeometry(0.34, 0.4, 0.24),
    chestStrip: new THREE.BoxGeometry(0.18, 0.09, 0.26),
    pauldron: new THREE.BoxGeometry(0.14, 0.14, 0.24),
    pack: new THREE.BoxGeometry(0.24, 0.3, 0.14),
    helmet: new THREE.BoxGeometry(0.24, 0.24, 0.26),
    visor: new THREE.BoxGeometry(0.22, 0.075, 0.06),
    leg: new THREE.BoxGeometry(0.11, 0.36, 0.13),
    arm: new THREE.BoxGeometry(0.095, 0.28, 0.11),
    rifleBody: new THREE.BoxGeometry(0.08, 0.1, 0.36),
    rifleBarrel: barrel,
    rifleGlow: new THREE.BoxGeometry(0.04, 0.045, 0.44),
    ring,
  };
  return _sharedTrooperGeo;
}

/**
 * 3D view & live combat controller for Brimstone's fortified Crimson Enemy Citadel City
 * and Ground Garrison Army, anchored to Brimstone's rotating local frame.
 */
export class EnemyCityView {
  constructor(planetDef, scene, { isMobile = false, seed = 77 } = {}) {
    this.planetDef = planetDef;
    this.scene = scene || null;
    this.isMobile = Boolean(isMobile);
    this.state = createCitadelState(seed);
    this.troopers = this.state.troopers;

    this.group = new THREE.Group();
    this.group.name = 'brimstone-enemy-citadel';

    this._elapsed = 0;
    this._coreShieldFlash = 0;
    this._launchIndex = 0;
    this._trooperIdCounter = 0;
    this._nextTrooperSpawnAt = 0;

    this._geometries = [];
    this._materials = [];
    this._structureViews = [];
    this._structureViewById = new Map();
    this._generatorBeams = [];
    this._surfaceColliders = [];
    this._coreView = null;
    this._coreCrown = null;
    this._coreShieldDome = null;
    this._coreShieldMat = null;

    this._initMaterials();
    this._buildCitadelGeometry();
    this._syncGroupToPlanet();
    this._spawnInitialGarrison();

    if (this.scene) {
      this.scene.add(this.group);
    }
  }

  _trackGeo(geo) {
    this._geometries.push(geo);
    return geo;
  }

  _trackMat(mat) {
    this._materials.push(mat);
    return mat;
  }

  _initMaterials() {
    const facadeMaps =
      (typeof getCitadelFacadeMaps === 'function' ? getCitadelFacadeMaps() : null) || {};
    const hasDiffuse = Boolean(facadeMaps.map);
    const hasEmissive = Boolean(facadeMaps.emissiveMap);

    // Instance-owned facade material built via gfx factory to preserve lit skyscraper window maps
    const facadeMat = getMaterial('paintedMetal', {
      color: hasDiffuse ? 0xe4dbe2 : 0x261a24,
      emissive: hasEmissive ? 0xffffff : 0xff2442,
      emissiveIntensity: hasEmissive ? 1.35 : 0.22,
      roughness: 0.56,
      metalness: 0.58,
      rimColor: 0xff3b52,
      rimIntensity: 0.45,
      hullMaps: false,
      cache: false,
      isMobile: this.isMobile,
    });
    if (facadeMaps.map) facadeMat.map = facadeMaps.map;
    if (facadeMaps.emissiveMap) facadeMat.emissiveMap = facadeMaps.emissiveMap;
    if (facadeMaps.normalMap) {
      facadeMat.normalMap = facadeMaps.normalMap;
      facadeMat.normalScale = new THREE.Vector2(1.1, 1.1);
    }
    if (facadeMaps.roughnessMap) facadeMat.roughnessMap = facadeMaps.roughnessMap;
    facadeMat.needsUpdate = true;
    this._facadeMat = this._trackMat(facadeMat);

    // Shared cached gfx PBR roles (owned by materialFactory cache, never disposed per-instance)
    this._obsidianMat = getMaterial('carbon', {
      color: 0x191520,
      roughness: 0.48,
      metalness: 0.52,
      rimColor: 0xff2a4b,
      rimIntensity: 0.36,
      isMobile: this.isMobile,
    });
    this._steelMat = getMaterial('brushedSteel', {
      color: 0x453b4e,
      roughness: 0.32,
      metalness: 0.82,
      rimColor: 0xff6b81,
      rimIntensity: 0.25,
      isMobile: this.isMobile,
    });
    this._solarMat = getMaterial('solar', {
      color: 0x2a0f25,
      emissive: 0x3b0a1a,
      emissiveIntensity: 0.28,
      rimColor: 0xff3b5c,
      rimIntensity: 0.3,
      isMobile: this.isMobile,
    });
    this._crimsonGlowMat = getMaterial('emissive', {
      color: 0xff3b5c,
      emissive: 0xff1e3c,
      emissiveIntensity: 1.85,
      isMobile: this.isMobile,
    });
    this._amberGlowMat = getMaterial('emissive', {
      color: 0xff8a3d,
      emissive: 0xff5a1a,
      emissiveIntensity: 1.6,
      isMobile: this.isMobile,
    });
    this._rubbleMat = getMaterial('rock', {
      color: 0x161118,
      emissive: 0x5c1808,
      emissiveIntensity: 0.28,
      roughness: 0.92,
      metalness: 0.14,
      flatShading: true,
      isMobile: this.isMobile,
    });
    this._hitFlashMat = getMaterial('emissive', {
      color: 0xffe4e6,
      emissive: 0xff6b81,
      emissiveIntensity: 2.2,
      isMobile: this.isMobile,
    });
    this._trooperArmorMat = getMaterial('paintedMetal', {
      color: 0x2b121c,
      roughness: 0.42,
      metalness: 0.62,
      rimColor: 0xff3b5c,
      rimIntensity: 0.42,
      hullMaps: false,
      isMobile: this.isMobile,
    });
    this._trooperTrimMat = getMaterial('paintedMetal', {
      color: 0x6b172c,
      roughness: 0.4,
      metalness: 0.54,
      hullMaps: false,
      isMobile: this.isMobile,
    });

    // Instance-owned transparent & custom shader materials
    this._trooperRingMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff2a4b,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this._beamMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff2a4b,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    this._coreShieldMat = this._trackMat(
      new THREE.ShaderMaterial({
        vertexShader: SHIELD_DOME_VERT,
        fragmentShader: SHIELD_DOME_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uHitFlash: { value: 0 },
          uOpacity: { value: 1.0 },
          uColor: { value: new THREE.Color(0xff1e42) },
          uCoreColor: { value: new THREE.Color(0xff8c42) },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
  }

  _placeLocalTransform(obj, dir, tangent, radialDist) {
    obj.position.set(dir.x * radialDist, dir.y * radialDist, dir.z * radialDist);
    _up.set(dir.x, dir.y, dir.z).normalize();
    _fwd.set(tangent.x, tangent.y, tangent.z).normalize();
    _right.crossVectors(_up, _fwd).normalize();
    _fwd.crossVectors(_right, _up).normalize();
    _basis.makeBasis(_right, _up, _fwd);
    obj.quaternion.setFromRotationMatrix(_basis);
  }

  _buildCitadelGeometry() {
    const def = this.planetDef;
    const isMob = this.isMobile;
    const tempGeos = [];
    const trackTemp = (geo) => {
      tempGeos.push(geo);
      return geo;
    };

    // Shared beveled & chamfered archetype template geometries (disposed if fully merged)
    const corePlinthGeo = trackTemp(createBeveledPrism(4.95, 3.4, 8, 0.22));
    const coreCollarGeo = trackTemp(createBeveledPrism(4.15, 0.72, 8, 0.12));
    const coreLowerGeo = trackTemp(new THREE.CylinderGeometry(3.4, 4.2, 6.2, 8));
    const coreUpperGeo = trackTemp(new THREE.CylinderGeometry(1.55, 3.15, 9.8, 8));
    const coreFinGeo = trackTemp(createBeveledSlab(0.92, 11.4, 2.25, 0.12));
    const coreShoulderGeo = trackTemp(createBeveledSlab(1.18, 3.4, 2.55, 0.11));
    const coreFinStripGeo = trackTemp(createBeveledSlab(0.16, 8.6, 0.18, 0.03));
    const coreBandGeo = trackTemp(new THREE.TorusGeometry(3.2, 0.18, 6, 16));
    coreBandGeo.rotateX(Math.PI / 2);
    const coreCrownRingGeo = trackTemp(new THREE.TorusGeometry(2.95, 0.24, 6, 16));
    coreCrownRingGeo.rotateX(Math.PI / 2);
    const coreCrownProngGeo = trackTemp(createBeveledSlab(0.44, 2.25, 0.56, 0.06));
    const coreApexGeo = trackTemp(new THREE.OctahedronGeometry(1.25, 0));
    const coreShieldGeo = trackTemp(
      new THREE.SphereGeometry(6.1, isMob ? 14 : 22, isMob ? 10 : 16)
    );

    const genPlinthGeo = trackTemp(createBeveledPrism(2.68, 2.8, 8, 0.14));
    const genCollarGeo = trackTemp(createBeveledPrism(1.96, 0.48, 8, 0.08));
    const genBodyGeo = trackTemp(new THREE.CylinderGeometry(1.55, 2.15, 3.6, 6));
    const genProngGeo = trackTemp(createBeveledSlab(0.48, 3.45, 0.78, 0.07));
    const genVaneGeo = trackTemp(createBeveledSlab(0.18, 2.3, 0.95, 0.03));
    const genStripGeo = trackTemp(createBeveledSlab(0.12, 2.5, 0.14, 0.02));
    const genCrystalGeo = trackTemp(new THREE.OctahedronGeometry(1.05, 0));

    const turretPlinthGeo = trackTemp(createBeveledPrism(2.52, 2.8, 8, 0.14));
    const turretBastionRibGeo = trackTemp(createBeveledSlab(0.44, 4.4, 0.86, 0.07));
    const turretShaftGeo = trackTemp(new THREE.CylinderGeometry(1.3, 1.9, 5.4, 8));
    const turretNeckGeo = trackTemp(createBeveledPrism(1.56, 0.5, 8, 0.07));
    const turretCollarGeo = trackTemp(createBeveledPrism(1.52, 0.34, 8, 0.05));
    const turretHeadGeo = trackTemp(createBeveledSlab(1.94, 1.26, 2.38, 0.14));
    const turretCowlingGeo = trackTemp(createBeveledSlab(1.42, 0.34, 1.82, 0.07));
    const turretFinGeo = trackTemp(createBeveledSlab(0.18, 0.68, 0.16, 0.03));
    const turretOpticBezelGeo = trackTemp(createBeveledSlab(1.12, 0.46, 0.3, 0.05));
    const turretOpticGeo = trackTemp(createBeveledSlab(0.92, 0.28, 0.18, 0.03));
    const turretBarrelGeo = trackTemp(new THREE.CylinderGeometry(0.18, 0.24, 3.1, 8));
    turretBarrelGeo.rotateX(Math.PI / 2);
    const turretBarrelCollarGeo = trackTemp(createBeveledPrism(0.3, 0.38, 8, 0.04));
    turretBarrelCollarGeo.rotateX(Math.PI / 2);
    const turretMuzzleGeo = trackTemp(createBeveledPrism(0.27, 0.38, 8, 0.04));
    turretMuzzleGeo.rotateX(Math.PI / 2);

    const hangarPlinthGeo = trackTemp(createBeveledSlab(6.35, 2.8, 5.95, 0.18));
    const hangarHullGeo = trackTemp(new THREE.CylinderGeometry(2.35, 3.45, 4.4, 4));
    hangarHullGeo.rotateY(Math.PI / 4);
    const hangarRidgeGeo = trackTemp(createBeveledSlab(5.3, 0.68, 1.12, 0.09));
    const hangarButtressGeo = trackTemp(createBeveledSlab(0.56, 3.4, 4.6, 0.09));
    const hangarVaneGeo = trackTemp(createBeveledSlab(0.16, 1.9, 3.5, 0.03));
    const hangarPortalGeo = trackTemp(createBeveledSlab(2.9, 2.4, 0.36, 0.06));
    const hangarDeckLightGeo = trackTemp(createBeveledSlab(2.55, 0.22, 2.65, 0.04));
    const hangarBeaconStripGeo = trackTemp(createBeveledSlab(0.22, 0.22, 3.8, 0.03));

    const beamGeo = trackTemp(new THREE.CylinderGeometry(0.16, 0.16, 1.0, 6));

    let coreAnchorLocal = null;
    const generatorTips = [];

    for (let i = 0; i < this.state.structures.length; i += 1) {
      const s = this.state.structures[i];
      const surfaceR = def.radius + planetGround(def, s.dir);
      const root = new THREE.Group();
      root.name = s.id;
      this._placeLocalTransform(root, s.dir, s.tangent, surfaceR);
      this.group.add(root);

      const structuralGroup = new THREE.Group();
      structuralGroup.name = `${s.id}_static_hull`;
      root.add(structuralGroup);

      const glowGroup = new THREE.Group();
      glowGroup.name = `${s.id}_static_glow`;
      root.add(glowGroup);

      const structuralMeshes = [];
      const glowMeshes = [];
      const view = {
        structure: s,
        root,
        surfaceR,
        structuralMeshes,
        glowMeshes,
        originalMats: [],
        hitFlashUntil: 0,
        flashing: false,
        destroyedVisual: false,
        turretHead: null,
        turretBarrels: null,
        turretRecoil: 0,
        crystal: null,
        crystalBaseY: 5.75,
        beam: null,
      };

      const addStructural = (geo, mat, x = 0, y = 0, z = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        structuralGroup.add(m);
        return m;
      };

      const addGlow = (geo, mat, x = 0, y = 0, z = 0, parent = glowGroup) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        parent.add(m);
        if (parent !== glowGroup) {
          glowMeshes.push(m);
        }
        return m;
      };

      if (s.type === 'core') {
        // Sunk octagonal beveled foundation plinth + bulkhead collar + skyscraper facade spire
        addStructural(corePlinthGeo, this._obsidianMat, 0, -0.5, 0);
        addStructural(coreCollarGeo, this._steelMat, 0, 1.35, 0);
        addStructural(coreLowerGeo, this._facadeMat, 0, 4.1, 0);
        addStructural(coreUpperGeo, this._facadeMat, 0, 11.4, 0);

        // 4 massive beveled armored buttress fins + stepped shoulder ribs + vertical telemetry strips
        for (let f = 0; f < 4; f += 1) {
          const a = (f * Math.PI) / 2 + Math.PI / 4;
          const fin = addStructural(
            coreFinGeo,
            this._obsidianMat,
            Math.sin(a) * 2.85,
            5.6,
            Math.cos(a) * 2.85
          );
          fin.rotation.y = a;

          const shoulder = addStructural(
            coreShoulderGeo,
            this._steelMat,
            Math.sin(a) * 3.15,
            2.4,
            Math.cos(a) * 3.15
          );
          shoulder.rotation.y = a;

          const strip = addGlow(
            coreFinStripGeo,
            this._crimsonGlowMat,
            Math.sin(a) * 3.98,
            6.2,
            Math.cos(a) * 3.98
          );
          strip.rotation.y = a;
        }

        // Glowing crimson citadel window bands
        const coreBands = isMob
          ? [
              [6.2, 1.08],
              [11.8, 0.82],
            ]
          : [
              [5.4, 1.12],
              [9.6, 0.92],
              [13.4, 0.72],
            ];
        for (const [bandY, bandScale] of coreBands) {
          const band = addGlow(coreBandGeo, this._crimsonGlowMat, 0, bandY, 0);
          band.scale.set(bandScale, 1, bandScale);
        }

        // Rotating fortress crown ring + beveled vertical prongs + apex crystal beacon (merged internally)
        const crown = new THREE.Group();
        crown.position.y = 15.2;
        const crownRing = new THREE.Mesh(coreCrownRingGeo, this._steelMat);
        crown.add(crownRing);
        glowMeshes.push(crown);
        const prongCount = isMob ? 2 : 4;
        for (let p = 0; p < prongCount; p += 1) {
          const a = (p * Math.PI * 2) / prongCount;
          const prong = new THREE.Mesh(coreCrownProngGeo, this._obsidianMat);
          prong.position.set(Math.sin(a) * 2.95, 0.9, Math.cos(a) * 2.95);
          prong.rotation.y = a;
          crown.add(prong);
        }
        const apex = new THREE.Mesh(coreApexGeo, this._crimsonGlowMat);
        apex.position.y = 2.1;
        apex.scale.set(0.95, 1.75, 0.95);
        crown.add(apex);
        mergeStaticMeshesByMaterial(crown);
        root.add(crown);
        this._coreCrown = crown;

        // Translucent crimson Energy Shield Dome enclosing the Command Spire
        const dome = new THREE.Mesh(coreShieldGeo, this._coreShieldMat);
        dome.position.y = 7.4;
        dome.scale.set(1.0, 1.85, 1.0);
        dome.renderOrder = 3;
        root.add(dome);
        this._coreShieldDome = dome;
        this._coreView = view;

        // Receiver anchor in city-group local space for generator laser tether beams
        root.updateMatrix();
        coreAnchorLocal = new THREE.Vector3(0, 15.2, 0).applyMatrix4(root.matrix);
      } else if (s.type === 'generator') {
        addStructural(genPlinthGeo, this._obsidianMat, 0, -0.4, 0);
        addStructural(genCollarGeo, this._steelMat, 0, 1.05, 0);
        addStructural(genBodyGeo, this._facadeMat, 0, 2.7, 0);

        // Beveled containment prongs + solar-tinted energy collector vanes + telemetry strips
        const genProngs = isMob ? 2 : 3;
        for (let p = 0; p < genProngs; p += 1) {
          const a = (p * Math.PI * 2) / genProngs;
          const prong = addStructural(
            genProngGeo,
            this._steelMat,
            Math.sin(a) * 1.65,
            4.8,
            Math.cos(a) * 1.65
          );
          prong.rotation.y = a;
          prong.rotation.x = -0.22;

          const vane = addStructural(
            genVaneGeo,
            this._solarMat,
            Math.sin(a) * 1.98,
            3.3,
            Math.cos(a) * 1.98
          );
          vane.rotation.y = a;

          const strip = addGlow(
            genStripGeo,
            this._crimsonGlowMat,
            Math.sin(a) * 1.88,
            4.65,
            Math.cos(a) * 1.88
          );
          strip.rotation.y = a;
        }

        // Animated levitating/spinning crimson shield crystal (kept separate from static merge)
        const crystal = addGlow(genCrystalGeo, this._crimsonGlowMat, 0, view.crystalBaseY, 0, root);
        crystal.scale.set(0.85, 1.65, 0.85);
        view.crystal = crystal;

        root.updateMatrix();
        const tipLocal = new THREE.Vector3(0, view.crystalBaseY + 0.7, 0).applyMatrix4(root.matrix);
        generatorTips.push({ view, tipLocal });
      } else if (s.type === 'turret') {
        addStructural(turretPlinthGeo, this._obsidianMat, 0, -0.4, 0);
        addStructural(turretShaftGeo, this._facadeMat, 0, 3.6, 0);
        addStructural(turretNeckGeo, this._obsidianMat, 0, 6.15, 0);

        const ribCount = isMob ? 2 : 4;
        for (let r = 0; r < ribCount; r += 1) {
          const a = (r * Math.PI * 2) / ribCount + Math.PI / 4;
          const rib = addStructural(
            turretBastionRibGeo,
            this._obsidianMat,
            Math.sin(a) * 1.72,
            2.4,
            Math.cos(a) * 1.72
          );
          rib.rotation.y = a;
        }
        if (!isMob) {
          addGlow(turretCollarGeo, this._crimsonGlowMat, 0, 6.52, 0);
        }

        // Elevated twin-cannon AA turret head (rotates smoothly to track player)
        const head = new THREE.Group();
        head.position.y = 7.35;
        head.rotation.order = 'YXZ';
        root.add(head);
        glowMeshes.push(head);

        const housing = new THREE.Mesh(turretHeadGeo, this._obsidianMat);
        head.add(housing);
        const cowling = new THREE.Mesh(turretCowlingGeo, this._steelMat);
        cowling.position.set(0, 0.72, -0.15);
        head.add(cowling);

        for (const side of [-1, 1]) {
          for (let f = 0; f < (isMob ? 2 : 3); f += 1) {
            const fin = new THREE.Mesh(turretFinGeo, this._steelMat);
            fin.position.set(side * 1.04, 0.02, -0.65 + f * 0.52);
            head.add(fin);
          }
        }

        const opticBezel = new THREE.Mesh(turretOpticBezelGeo, this._obsidianMat);
        opticBezel.position.set(0, 0.16, 1.12);
        head.add(opticBezel);
        const optic = new THREE.Mesh(turretOpticGeo, this._crimsonGlowMat);
        optic.position.set(0, 0.16, 1.24);
        head.add(optic);

        // Recoiling twin-barrel group (merged internally, excluded from head's static merge)
        const barrels = new THREE.Group();
        head.add(barrels);
        for (const sideX of [-0.56, 0.56]) {
          const barrel = new THREE.Mesh(turretBarrelGeo, this._steelMat);
          barrel.position.set(sideX, -0.04, 2.0);
          barrels.add(barrel);

          const collar = new THREE.Mesh(turretBarrelCollarGeo, this._steelMat);
          collar.position.set(sideX, -0.04, 1.35);
          barrels.add(collar);

          if (!isMob) {
            const muzzle = new THREE.Mesh(turretMuzzleGeo, this._amberGlowMat);
            muzzle.position.set(sideX, -0.04, 3.5);
            barrels.add(muzzle);
          }
        }

        mergeStaticMeshesByMaterial(barrels);
        mergeStaticMeshesByMaterial(head, { exclude: [barrels] });

        view.turretHead = head;
        view.turretBarrels = barrels;
        view.turretIndex = i;
        s.lastFireAt = 0;
      } else if (s.type === 'hangar') {
        addStructural(hangarPlinthGeo, this._obsidianMat, 0, -0.45, 0);
        const hull = addStructural(hangarHullGeo, this._facadeMat, 0, 2.95, 0);
        hull.scale.set(1.22, 1.0, 1.08);
        addStructural(hangarRidgeGeo, this._steelMat, 0, 5.45, -0.9);
        if (!isMob) {
          addStructural(hangarRidgeGeo, this._steelMat, 0, 5.45, 0.9);
        }

        // Flanking armored bulkhead wing-walls + dark capacitor vanes + runway telemetry strips
        for (const side of [-1, 1]) {
          addStructural(hangarButtressGeo, this._obsidianMat, side * 3.15, 2.15, 0);
          addStructural(hangarVaneGeo, this._solarMat, side * 3.48, 2.45, 0);
          addGlow(hangarBeaconStripGeo, this._crimsonGlowMat, side * 2.55, 5.15, 0);
        }

        // Glowing crimson front launch bay portal + dorsal deployment deck glow
        addGlow(hangarPortalGeo, this._amberGlowMat, 0, 2.1, 2.72);
        addGlow(hangarDeckLightGeo, this._crimsonGlowMat, 0, 5.2, 0);
      }

      // Collapse this destructible building's static structural & static glow parts internally
      // so each building drops to ~3-4 static meshes while still flashing & collapsing independently!
      mergeStaticMeshesByMaterial(structuralGroup);
      structuralGroup.traverse((obj) => {
        if (obj.isMesh) {
          structuralMeshes.push(obj);
          view.originalMats.push(obj.material);
        }
      });

      if (glowGroup.children.length > 0) {
        mergeStaticMeshesByMaterial(glowGroup);
        glowMeshes.push(glowGroup);
      } else {
        root.remove(glowGroup);
      }

      this._structureViews.push(view);
      this._structureViewById.set(s.id, view);

      // Register planet-local collider compatible with resolveSurfacePropCollisions
      this._surfaceColliders.push({
        id: s.id,
        dir: { x: s.dir.x, y: s.dir.y, z: s.dir.z },
        radius: s.radius,
        height: s.height,
        baseH: surfaceR,
        kind: 'citadel',
      });
    }

    // Build laser energy tether beams connecting each Shield Generator to the Command Spire
    if (coreAnchorLocal) {
      for (let i = 0; i < generatorTips.length; i += 1) {
        const { view, tipLocal } = generatorTips[i];
        const delta = _vecA.subVectors(coreAnchorLocal, tipLocal);
        const len = delta.length();
        const mid = _vecB.addVectors(tipLocal, coreAnchorLocal).multiplyScalar(0.5);
        const dirNorm = delta.clone().divideScalar(Math.max(0.001, len));

        const beam = new THREE.Mesh(beamGeo, this._beamMat);
        beam.position.copy(mid);
        beam.quaternion.setFromUnitVectors(_yAxis, dirNorm);
        beam.scale.set(1, len, 1);
        this.group.add(beam);

        view.beam = beam;
        this._generatorBeams.push({ beam, genStructure: view.structure, baseLen: len });
      }
    }

    // Track every unique live citadel geometry for disposal and release unreferenced merge templates
    const liveGeos = new Set();
    this.group.traverse((obj) => {
      if (obj.isMesh && obj.geometry) {
        liveGeos.add(obj.geometry);
      }
    });
    liveGeos.forEach((geo) => this._trackGeo(geo));
    for (let i = 0; i < tempGeos.length; i += 1) {
      if (!liveGeos.has(tempGeos[i])) {
        tempGeos[i].dispose();
      }
    }
  }

  _buildTrooperMesh() {
    const g = getTrooperGeometries();
    const isMob = this.isMobile;
    const root = new THREE.Group();
    const bodyMeshes = [];

    const torso = new THREE.Mesh(g.torso, this._trooperArmorMat);
    torso.position.set(0, 0.56, 0);
    root.add(torso);
    bodyMeshes.push(torso);

    if (!isMob) {
      const chestStrip = new THREE.Mesh(g.chestStrip, this._crimsonGlowMat);
      chestStrip.position.set(0, 0.6, 0.01);
      root.add(chestStrip);

      for (const side of [-1, 1]) {
        const pauldron = new THREE.Mesh(g.pauldron, this._trooperTrimMat);
        pauldron.position.set(side * 0.22, 0.72, 0);
        root.add(pauldron);
      }

      const pack = new THREE.Mesh(g.pack, this._obsidianMat);
      pack.position.set(0, 0.58, -0.17);
      root.add(pack);
    }

    const helmet = new THREE.Mesh(g.helmet, this._trooperArmorMat);
    helmet.position.set(0, 0.89, 0.01);
    root.add(helmet);
    bodyMeshes.push(helmet);

    const visor = new THREE.Mesh(g.visor, this._crimsonGlowMat);
    visor.position.set(0, 0.9, 0.13);
    root.add(visor);

    const legL = new THREE.Group();
    legL.position.set(-0.095, 0.36, 0);
    const legLMesh = new THREE.Mesh(g.leg, this._obsidianMat);
    legLMesh.position.y = -0.18;
    legL.add(legLMesh);
    root.add(legL);

    const legR = new THREE.Group();
    legR.position.set(0.095, 0.36, 0);
    const legRMesh = new THREE.Mesh(g.leg, this._obsidianMat);
    legRMesh.position.y = -0.18;
    legR.add(legRMesh);
    root.add(legR);

    const armL = new THREE.Group();
    armL.position.set(-0.22, 0.68, 0);
    if (!isMob) {
      const armLMesh = new THREE.Mesh(g.arm, this._trooperTrimMat);
      armLMesh.position.y = -0.12;
      armL.add(armLMesh);
      root.add(armL);
    }

    const armR = new THREE.Group();
    armR.position.set(0.22, 0.68, 0.06);
    if (!isMob) {
      const armRMesh = new THREE.Mesh(g.arm, this._trooperTrimMat);
      armRMesh.position.y = -0.1;
      armR.add(armRMesh);
    }

    // Glowing red plasma rifle
    const rifle = new THREE.Group();
    rifle.position.set(0, -0.14, 0.2);
    const rifleBody = new THREE.Mesh(g.rifleBody, this._obsidianMat);
    rifle.add(rifleBody);
    if (!isMob) {
      const rifleBarrel = new THREE.Mesh(g.rifleBarrel, this._steelMat);
      rifleBarrel.position.set(0, 0.01, 0.28);
      rifle.add(rifleBarrel);
    }
    const rifleGlow = new THREE.Mesh(g.rifleGlow, this._crimsonGlowMat);
    rifleGlow.position.set(0, 0.04, 0.18);
    rifle.add(rifleGlow);
    armR.add(rifle);
    root.add(armR);

    const threatRing = new THREE.Mesh(g.ring, this._trooperRingMat);
    threatRing.position.y = 0.04;
    root.add(threatRing);

    return {
      root,
      parts: { legL, legR, armL, armR, rifle, bodyMeshes, threatRing },
    };
  }

  _pickTrooperSpawnAnchor() {
    const hangars = this.state.structures.filter((s) => s.alive && s.type === 'hangar');
    if (hangars.length > 0) {
      return hangars[this._trooperIdCounter % hangars.length];
    }
    const core = this.state.structures.find((s) => s.alive && s.type === 'core');
    if (core) return core;
    return this.state.structures.find((s) => s.alive) || null;
  }

  _spawnTrooper(now = Date.now()) {
    const anchor = this._pickTrooperSpawnAnchor();
    if (!anchor) return null;

    const def = this.planetDef;
    const idx = this._trooperIdCounter;
    this._trooperIdCounter += 1;

    const up = { x: anchor.dir.x, y: anchor.dir.y, z: anchor.dir.z };
    const baseFwd = { x: anchor.tangent.x, y: anchor.tangent.y, z: anchor.tangent.z };
    const spreadAngle = ((idx * 1.37) % (Math.PI * 2)) - Math.PI;
    const forward = { x: 0, y: 0, z: 1 };
    rotateAroundAxis(baseFwd, up, spreadAngle * 0.45, forward);
    tangentOnSphere(up, forward);

    // Step outside the hangar/structure perimeter onto the open street
    glideOnSphere(up, forward, anchor.radius + 1.9, def.radius);
    resolveSurfacePropCollisions(up, 0, def, this._surfaceColliders, 0.55, now);
    tangentOnSphere(up, forward);

    const { root, parts } = this._buildTrooperMesh();
    this.group.add(root);

    const trooper = {
      id: `citadel-trooper-${idx}`,
      hp: TROOPER_MAX_HP,
      maxHp: TROOPER_MAX_HP,
      alive: true,
      alloyReward: TROOPER_ALLOY_REWARD,
      scoreReward: TROOPER_SCORE_REWARD,
      up,
      forward,
      speed: 4.4,
      patrolSpeed: 2.3,
      phase: (idx * 1.7) % (Math.PI * 2),
      wanderTimer: 1.5 + (idx % 4) * 0.7,
      turnRate: (idx % 2 === 0 ? 1 : -1) * 0.45,
      strafeSign: idx % 2 === 0 ? 1 : -1,
      fireCooldown: 0.7 + (idx % 3) * 0.35,
      meleeCooldown: 0,
      recoil: 0,
      hitFlashUntil: 0,
      flashing: false,
      worldPos: new THREE.Vector3(),
      worldUp: new THREE.Vector3(0, 1, 0),
      mesh: root,
      parts,
    };

    this._syncTrooperTransform(trooper);
    this.troopers.push(trooper);
    return trooper;
  }

  _spawnInitialGarrison() {
    const limit = getCitadelGroundTrooperLimit(this.state, this.isMobile);
    const initialCount = Math.min(limit, this.isMobile ? 4 : 6);
    for (let i = 0; i < initialCount; i += 1) {
      this._spawnTrooper(0);
    }
  }

  _syncTrooperTransform(t) {
    const def = this.planetDef;
    const surfaceR = def.radius + planetGround(def, t.up);
    this._placeLocalTransform(t.mesh, t.up, t.forward, surfaceR);

    const wUp = planetLocalToWorldDir(def, t.up);
    t.worldUp.set(wUp.x, wUp.y, wUp.z).normalize();
    t.worldPos.set(
      def.position.x + t.worldUp.x * surfaceR,
      def.position.y + t.worldUp.y * surfaceR,
      def.position.z + t.worldUp.z * surfaceR
    );
  }

  _syncGroupToPlanet() {
    const def = this.planetDef;
    this.group.position.set(def.position.x, def.position.y, def.position.z);
    this.group.rotation.y = def.spinAngle || 0;
    this.group.updateMatrixWorld();
  }

  _countAliveGenerators() {
    let count = 0;
    for (let i = 0; i < this.state.structures.length; i += 1) {
      const s = this.state.structures[i];
      if (s.alive && s.type === 'generator') count += 1;
    }
    return count;
  }

  _isCoreShieldActive() {
    const core = this._coreView?.structure;
    if (!core || !core.alive || core.shield <= 0) return false;
    return this._countAliveGenerators() > 0;
  }

  _markStructureDestroyed(view) {
    if (!view || view.destroyedVisual) return;
    view.destroyedVisual = true;
    view.flashing = false;

    for (let i = 0; i < view.structuralMeshes.length; i += 1) {
      view.structuralMeshes[i].material = this._rubbleMat;
    }
    for (let i = 0; i < view.glowMeshes.length; i += 1) {
      view.glowMeshes[i].visible = false;
    }
    if (view.beam) {
      view.beam.visible = false;
    }
    if (view === this._coreView && this._coreShieldDome) {
      this._coreShieldDome.visible = false;
    }

    // Collapse into charred dark low rubble
    view.root.scale.set(1.04, 0.22, 1.04);

    // Lower collider height to match collapsed rubble mound
    const col = this._surfaceColliders.find((c) => c.id === view.structure.id);
    if (col) {
      col.height = Math.max(0.75, view.structure.height * 0.22);
    }
  }

  _applyStructureFlash(view, active) {
    if (!view || view.destroyedVisual || view.flashing === active) return;
    view.flashing = active;
    for (let i = 0; i < view.structuralMeshes.length; i += 1) {
      view.structuralMeshes[i].material = active ? this._hitFlashMat : view.originalMats[i];
    }
  }

  _applyTrooperFlash(trooper, active) {
    if (!trooper || trooper.flashing === active) return;
    trooper.flashing = active;
    const meshes = trooper.parts?.bodyMeshes || [];
    for (let i = 0; i < meshes.length; i += 1) {
      meshes[i].material = active ? this._hitFlashMat : this._trooperArmorMat;
    }
  }

  _updateTurrets(dt, now, playerPos, playerAlive, onFireBolt) {
    if (!playerPos) return;

    for (let i = 0; i < this._structureViews.length; i += 1) {
      const view = this._structureViews[i];
      const s = view.structure;
      if (s.type !== 'turret' || !s.alive || !view.turretHead) continue;

      if (view.turretRecoil > 0) {
        view.turretRecoil = Math.max(0, view.turretRecoil - dt * 6.5);
        if (view.turretBarrels) {
          view.turretBarrels.position.z = -view.turretRecoil * 0.45;
        }
      }

      if (!playerAlive) continue;

      // Transform player position into the turret's local tangent frame (+Y outward normal)
      _localTarget.copy(playerPos);
      view.root.worldToLocal(_localTarget);
      const dx = _localTarget.x;
      const dy = _localTarget.y - view.turretHead.position.y;
      const dz = _localTarget.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      const trackRange = (s.range || 165) + 45;
      if (distSq > trackRange * trackRange) continue;

      const dist = Math.sqrt(distSq) || 0.001;
      const horiz = Math.hypot(dx, dz);
      const targetYaw = Math.atan2(dx, dz);
      const targetPitch = clamp(-Math.atan2(dy, Math.max(0.001, horiz)), -1.28, 0.24);

      const turnRate = Math.min(1, dt * 5.2);
      view.turretHead.rotation.y +=
        normalizeAngleDelta(targetYaw - view.turretHead.rotation.y) * turnRate;
      view.turretHead.rotation.x += (targetPitch - view.turretHead.rotation.x) * turnRate;

      // Fire crimson bolts if within range and above Brimstone's local horizon
      const elevRatio = dy / dist;
      const cooldown = s.fireCooldownMs || 1150;
      if (s.lastFireAt === 0 && dist <= (s.range || 165)) {
        // Stagger initial AA volley across the 6 towers
        s.lastFireAt = now - cooldown + ((view.turretIndex || 0) % 6) * 190;
      }
      if (
        typeof onFireBolt === 'function' &&
        dist <= (s.range || 165) &&
        elevRatio > -0.18 &&
        now - s.lastFireAt >= cooldown
      ) {
        s.lastFireAt = now;
        view.turretRecoil = 1.0;

        view.turretHead.updateMatrixWorld();
        const barrelSide = (Math.floor(now / 150) + i) % 2 === 0 ? -0.56 : 0.56;
        _muzzleWorld.set(barrelSide, -0.04, 3.65);
        view.turretHead.localToWorld(_muzzleWorld);

        const dir = new THREE.Vector3().subVectors(playerPos, _muzzleWorld);
        const dLen = dir.length();
        if (dLen > 0.001) {
          dir.divideScalar(dLen);
          // Slight angular dispersion so agile pilots can evade
          dir.x += (Math.random() - 0.5) * 0.036;
          dir.y += (Math.random() - 0.5) * 0.036;
          dir.z += (Math.random() - 0.5) * 0.036;
          dir.normalize();
          onFireBolt(_muzzleWorld.clone(), dir, s.damage || 14);
        }
      }
    }
  }

  _updateTroopers(dt, now, playerPos, playerAlive, onFireBolt, onPlayerHit) {
    const def = this.planetDef;
    const limit = getCitadelGroundTrooperLimit(this.state, this.isMobile);

    // Periodically reinforce ground garrison from surviving Hangars
    if (this.troopers.length < limit && !this.state.cityDestroyed) {
      if (this._nextTrooperSpawnAt === 0) {
        this._nextTrooperSpawnAt = now + (this.isMobile ? 7500 : 5500);
      } else if (now >= this._nextTrooperSpawnAt) {
        this._spawnTrooper(now);
        this._nextTrooperSpawnAt = now + (this.isMobile ? 8500 : 6200);
      }
    } else {
      this._nextTrooperSpawnAt = 0;
    }

    let hasPlayerLocal = false;
    let playerLocalDir = null;
    if (playerPos && playerAlive) {
      const px = playerPos.x - def.position.x;
      const py = playerPos.y - def.position.y;
      const pz = playerPos.z - def.position.z;
      const pLen = Math.hypot(px, py, pz);
      if (pLen > 0.01) {
        playerLocalDir = worldDirToPlanetLocal(def, { x: px / pLen, y: py / pLen, z: pz / pLen });
        hasPlayerLocal = true;
      }
    }

    const center = this.state.centerDir;

    for (let i = 0; i < this.troopers.length; i += 1) {
      const t = this.troopers[i];
      if (!t.alive) continue;

      this._syncTrooperTransform(t);
      this._applyTrooperFlash(t, now < t.hitFlashUntil);

      const distToPlayer =
        playerPos && playerAlive ? t.worldPos.distanceTo(playerPos) : Infinity;
      const engaging = hasPlayerLocal && distToPlayer <= TROOPER_DETECT_RANGE;

      let moveSpeed = t.patrolSpeed;
      const moveDir = { x: t.forward.x, y: t.forward.y, z: t.forward.z };

      if (engaging) {
        // Turn to face player tangentially on Brimstone's curved surface
        const toPlayer = {
          x: playerLocalDir.x - t.up.x,
          y: playerLocalDir.y - t.up.y,
          z: playerLocalDir.z - t.up.z,
        };
        tangentOnSphere(t.up, toPlayer);
        const blend = Math.min(1, dt * 6.5);
        t.forward.x += (toPlayer.x - t.forward.x) * blend;
        t.forward.y += (toPlayer.y - t.forward.y) * blend;
        t.forward.z += (toPlayer.z - t.forward.z) * blend;
        tangentOnSphere(t.up, t.forward);

        if (distToPlayer > 11.5) {
          // Sprint toward intruder
          moveSpeed = t.speed;
          moveDir.x = t.forward.x;
          moveDir.y = t.forward.y;
          moveDir.z = t.forward.z;
        } else if (distToPlayer > 4.8) {
          // Strafe tactically around the player while firing
          moveSpeed = 3.1;
          const sx = (t.up.y * t.forward.z - t.up.z * t.forward.y) * t.strafeSign;
          const sy = (t.up.z * t.forward.x - t.up.x * t.forward.z) * t.strafeSign;
          const sz = (t.up.x * t.forward.y - t.up.y * t.forward.x) * t.strafeSign;
          moveDir.x = sx;
          moveDir.y = sy;
          moveDir.z = sz;
          tangentOnSphere(t.up, moveDir);
        } else {
          // Hold slight spacing so troopers don't clip into the astronaut
          moveSpeed = 1.6;
          moveDir.x = -t.forward.x;
          moveDir.y = -t.forward.y;
          moveDir.z = -t.forward.z;
        }

        // Melee contact strike if right next to an on-foot player
        t.meleeCooldown = Math.max(0, t.meleeCooldown - dt);
        if (distToPlayer < 1.35 && t.meleeCooldown <= 0 && typeof onPlayerHit === 'function') {
          t.meleeCooldown = 1.25;
          onPlayerHit(TROOPER_MELEE_DAMAGE, 'Citadel Trooper');
        }

        // Ranged crimson plasma rifle fire
        t.fireCooldown -= dt;
        if (
          t.fireCooldown <= 0 &&
          distToPlayer <= TROOPER_FIRE_RANGE &&
          typeof onFireBolt === 'function'
        ) {
          const origin = t.worldPos.clone().addScaledVector(t.worldUp, 0.72);
          const aimDir = new THREE.Vector3().subVectors(playerPos, origin);
          const aimLen = aimDir.length();
          if (aimLen > 0.01) {
            aimDir.divideScalar(aimLen);
            // Only shoot when player is not hidden behind Brimstone's horizon
            if (aimDir.dot(t.worldUp) > -0.22) {
              t.fireCooldown = 1.35 + Math.random() * 0.65;
              t.recoil = 1.0;
              aimDir.x += (Math.random() - 0.5) * 0.06;
              aimDir.y += (Math.random() - 0.5) * 0.06;
              aimDir.z += (Math.random() - 0.5) * 0.06;
              aimDir.normalize();
              onFireBolt(origin, aimDir, TROOPER_BOLT_DAMAGE);
            }
          }
        }
      } else {
        // Patrol citadel streets, curving back toward centerDir if drifting past perimeter
        const dotCenter = clamp(
          t.up.x * center.x + t.up.y * center.y + t.up.z * center.z,
          -1,
          1
        );
        const arcFromCenter = Math.acos(dotCenter) * def.radius;
        if (arcFromCenter > 22.0) {
          const back = {
            x: center.x - t.up.x,
            y: center.y - t.up.y,
            z: center.z - t.up.z,
          };
          tangentOnSphere(t.up, back);
          const b = Math.min(1, dt * 3.0);
          t.forward.x += (back.x - t.forward.x) * b;
          t.forward.y += (back.y - t.forward.y) * b;
          t.forward.z += (back.z - t.forward.z) * b;
          tangentOnSphere(t.up, t.forward);
        } else {
          t.wanderTimer -= dt;
          if (t.wanderTimer <= 0) {
            t.wanderTimer = 1.8 + Math.random() * 2.8;
            t.turnRate = (Math.random() - 0.5) * 1.1;
          }
          const rotOut = { x: 0, y: 0, z: 0 };
          rotateAroundAxis(t.forward, t.up, t.turnRate * dt, rotOut);
          t.forward.x = rotOut.x;
          t.forward.y = rotOut.y;
          t.forward.z = rotOut.z;
          tangentOnSphere(t.up, t.forward);
        }
        moveDir.x = t.forward.x;
        moveDir.y = t.forward.y;
        moveDir.z = t.forward.z;
      }

      // Advance along Brimstone's curved surface while avoiding magma pools & structures
      const stepLen = moveSpeed * dt;
      if (stepLen > 1e-4) {
        const probe = { x: t.up.x, y: t.up.y, z: t.up.z };
        glideOnSphere(probe, moveDir, stepLen + 0.9, def.radius);
        if (!planetWet(def, probe)) {
          glideOnSphere(t.up, moveDir, stepLen, def.radius);
        } else {
          // Turn away from magma pool
          const rotOut = { x: 0, y: 0, z: 0 };
          rotateAroundAxis(t.forward, t.up, 1.8 * dt, rotOut);
          t.forward.x = rotOut.x;
          t.forward.y = rotOut.y;
          t.forward.z = rotOut.z;
        }
        resolveSurfacePropCollisions(t.up, 0, def, this._surfaceColliders, 0.55, now);
        tangentOnSphere(t.up, t.forward);
      }

      // Animate legs, arms, and rifle recoil
      t.phase += dt * (2.4 + moveSpeed * 2.1);
      const stride = Math.sin(t.phase) * Math.min(1, moveSpeed / 3.5) * 0.68;
      t.recoil = Math.max(0, t.recoil - dt * 7);
      const { legL, legR, armL, armR, rifle } = t.parts;
      legL.rotation.x = stride;
      legR.rotation.x = -stride;
      armL.rotation.x = -stride * 0.65;
      armR.rotation.x = (engaging ? -0.32 : -0.1) - t.recoil * 0.25;
      rifle.position.z = 0.2 - t.recoil * 0.1;
    }

    // Separate troopers gently so squads fan out instead of stacking
    const planetR = def.radius;
    for (let i = 0; i < this.troopers.length; i += 1) {
      const a = this.troopers[i];
      for (let j = i + 1; j < this.troopers.length; j += 1) {
        const b = this.troopers[j];
        const dx = (b.up.x - a.up.x) * planetR;
        const dy = (b.up.y - a.up.y) * planetR;
        const dz = (b.up.z - a.up.z) * planetR;
        const d = Math.hypot(dx, dy, dz);
        const minSep = 1.65;
        if (d < minSep) {
          const push = (minSep - d) * 0.5;
          const dirB =
            d > 1e-4 ? { x: dx / d, y: dy / d, z: dz / d } : anyTangent(a.up);
          const dirA = { x: -dirB.x, y: -dirB.y, z: -dirB.z };
          tangentOnSphere(a.up, dirA);
          tangentOnSphere(b.up, dirB);
          glideOnSphere(a.up, dirA, push, planetR);
          glideOnSphere(b.up, dirB, push, planetR);
          tangentOnSphere(a.up, a.forward);
          tangentOnSphere(b.up, b.forward);
        }
      }
      this._syncTrooperTransform(a);
    }
  }

  /**
   * Advances Brimstone's Citadel City transform, shield regen, visual animations,
   * AA turret tracking/firing, and Ground Garrison Trooper AI.
   */
  update(dt, now = Date.now(), { playerPos = null, playerAlive = true, onFireBolt = null, onPlayerHit = null } = {}) {
    const stepDt = clamp(Number(dt) || 0, 0, 0.1);
    this._elapsed += stepDt;

    this._syncGroupToPlanet();
    stepCitadelRegen(this.state, stepDt, now);

    // Core crown & Shield Dome animation
    const core = this._coreView?.structure;
    const shieldActive = this._isCoreShieldActive();

    if (this._coreCrown && core?.alive) {
      this._coreCrown.rotation.y += stepDt * 0.72;
    }

    if (this._coreShieldDome && this._coreShieldMat) {
      this._coreShieldDome.visible = shieldActive;
      if (shieldActive) {
        this._coreShieldFlash = Math.max(0, this._coreShieldFlash - stepDt * 3.8);
        const shieldFrac = core.maxShield > 0 ? core.shield / core.maxShield : 0;
        this._coreShieldMat.uniforms.uTime.value = this._elapsed;
        this._coreShieldMat.uniforms.uHitFlash.value = this._coreShieldFlash;
        this._coreShieldMat.uniforms.uOpacity.value = 0.45 + 0.55 * shieldFrac;
      }
    }

    // Pulse Shield Generator crystals & energy tether beams; clear structure hit flashes
    const coreAlive = Boolean(core?.alive);
    for (let i = 0; i < this._structureViews.length; i += 1) {
      const view = this._structureViews[i];
      if (!view.structure.alive) {
        if (!view.destroyedVisual) this._markStructureDestroyed(view);
        continue;
      }
      this._applyStructureFlash(view, now < view.hitFlashUntil);

      if (view.crystal) {
        view.crystal.rotation.y += stepDt * 1.9;
        view.crystal.position.y =
          view.crystalBaseY + Math.sin(this._elapsed * 3.2 + i * 1.4) * 0.28;
      }
    }

    const beamPulse = 0.52 + 0.26 * Math.sin(this._elapsed * 6.0);
    this._beamMat.opacity = beamPulse;
    for (let i = 0; i < this._generatorBeams.length; i += 1) {
      const item = this._generatorBeams[i];
      const active = Boolean(item.genStructure.alive && coreAlive);
      item.beam.visible = active;
      if (active) {
        const girth = 0.85 + 0.28 * Math.sin(this._elapsed * 8.5 + i * 1.7);
        item.beam.scale.set(girth, item.baseLen, girth);
      }
    }

    // Skip expensive combat AI when player is far away in another star system
    const distToPlanet = playerPos
      ? Math.hypot(
          playerPos.x - this.planetDef.position.x,
          playerPos.y - this.planetDef.position.y,
          playerPos.z - this.planetDef.position.z
        )
      : 0;
    if (playerPos && distToPlanet > ACTIVE_DETAIL_RANGE) {
      return;
    }

    this._updateTurrets(stepDt, now, playerPos, playerAlive, onFireBolt);
    this._updateTroopers(stepDt, now, playerPos, playerAlive, onFireBolt, onPlayerHit);
  }

  /**
   * Swept segment hit test against both alive Ground Troopers and alive Citadel Structures.
   * Accepts either raw projectile `p.damage` (1..3) or pre-scaled structure damage (>5).
   * Returns hit & reward metadata or `null` if nothing was struck.
   */
  hitTestSegment(prevPos, currPos, damage = 1, now = Date.now()) {
    if (!prevPos || !currPos) return null;

    const def = this.planetDef;
    const p1x = prevPos.x;
    const p1y = prevPos.y;
    const p1z = prevPos.z;
    const q1x = currPos.x;
    const q1y = currPos.y;
    const q1z = currPos.z;

    // Fast broadphase check against Brimstone's citadel bounding sphere
    const maxBound = def.radius + 32;
    const broad = segmentToSegmentDistSq(
      p1x,
      p1y,
      p1z,
      q1x,
      q1y,
      q1z,
      def.position.x,
      def.position.y,
      def.position.z,
      def.position.x,
      def.position.y,
      def.position.z
    );
    if (broad.distSq > maxBound * maxBound) return null;

    let bestKind = null;
    let bestTarget = null;
    let bestS = Infinity;

    // 1) Test alive Ground Troopers (world-space vertical capsule computed live on Brimstone's frame)
    for (let i = 0; i < this.troopers.length; i += 1) {
      const t = this.troopers[i];
      if (!t.alive) continue;
      const wUp = planetLocalToWorldDir(def, t.up);
      const surfR = def.radius + planetGround(def, t.up);
      const baseX = def.position.x + wUp.x * surfR;
      const baseY = def.position.y + wUp.y * surfR;
      const baseZ = def.position.z + wUp.z * surfR;
      const b0x = baseX + wUp.x * 0.22;
      const b0y = baseY + wUp.y * 0.22;
      const b0z = baseZ + wUp.z * 0.22;
      const b1x = baseX + wUp.x * 0.96;
      const b1y = baseY + wUp.y * 0.96;
      const b1z = baseZ + wUp.z * 0.96;

      const hit = segmentToSegmentDistSq(
        p1x,
        p1y,
        p1z,
        q1x,
        q1y,
        q1z,
        b0x,
        b0y,
        b0z,
        b1x,
        b1y,
        b1z
      );
      if (hit.distSq <= TROOPER_HIT_RADIUS * TROOPER_HIT_RADIUS && hit.s < bestS) {
        bestS = hit.s;
        bestKind = 'trooper';
        bestTarget = t;
      }
    }

    // 2) Test alive Citadel Structures (world-space vertical capsule along radial surface normal)
    const coreShieldUp = this._isCoreShieldActive();
    for (let i = 0; i < this._structureViews.length; i += 1) {
      const view = this._structureViews[i];
      const s = view.structure;
      if (!s.alive) continue;

      const wDir = planetLocalToWorldDir(def, s.dir);
      const baseX = def.position.x + wDir.x * view.surfaceR;
      const baseY = def.position.y + wDir.y * view.surfaceR;
      const baseZ = def.position.z + wDir.z * view.surfaceR;

      const capH = Math.max(1.0, s.height);
      const capR =
        s.type === 'core' && coreShieldUp ? s.radius + 1.85 : s.radius * 1.12;

      const hit = segmentToSegmentDistSq(
        p1x,
        p1y,
        p1z,
        q1x,
        q1y,
        q1z,
        baseX + wDir.x * 0.5,
        baseY + wDir.y * 0.5,
        baseZ + wDir.z * 0.5,
        baseX + wDir.x * capH,
        baseY + wDir.y * capH,
        baseZ + wDir.z * capH
      );

      if (hit.distSq <= capR * capR && hit.s < bestS) {
        bestS = hit.s;
        bestKind = 'structure';
        bestTarget = view;
      }
    }

    if (!bestKind || !bestTarget) return null;

    const hitWorldPos = new THREE.Vector3(
      p1x + (q1x - p1x) * bestS,
      p1y + (q1y - p1y) * bestS,
      p1z + (q1z - p1z) * bestS
    );

    const rawDamage = Math.max(0.1, Number(damage) || 1);

    if (bestKind === 'trooper') {
      const trooper = bestTarget;
      const trooperDmg = rawDamage > 5 ? Math.max(1, rawDamage / 14) : rawDamage;
      trooper.hp = Math.max(0, trooper.hp - trooperDmg);
      trooper.hitFlashUntil = now + 130;
      this._applyTrooperFlash(trooper, true);

      if (trooper.hp <= 0) {
        trooper.alive = false;
        this.group.remove(trooper.mesh);
        const idx = this.troopers.indexOf(trooper);
        if (idx !== -1) this.troopers.splice(idx, 1);

        return {
          kind: 'trooper',
          hit: true,
          destroyed: true,
          worldPos: hitWorldPos,
          alloyEarned: trooper.alloyReward,
          scoreEarned: trooper.scoreReward,
          label: 'Citadel Trooper',
          cityCleared: false,
          victoryAlloy: 0,
          victoryScore: 0,
        };
      }

      return {
        kind: 'trooper',
        hit: true,
        destroyed: false,
        worldPos: hitWorldPos,
        alloyEarned: 0,
        scoreEarned: 0,
        label: 'Citadel Trooper',
        cityCleared: false,
        victoryAlloy: 0,
        victoryScore: 0,
      };
    }

    // Structure hit: translate raw bolt damage (1..3) to citadel scale, or apply pre-scaled damage directly
    const view = bestTarget;
    const structDmg = rawDamage <= 5 ? rawDamage * 16 : rawDamage;
    const res = damageCitadelStructure(this.state, view.structure.id, structDmg, now);
    if (!res.hit) return null;

    if (view.structure.type === 'core' && res.shieldDamage > 0) {
      this._coreShieldFlash = 1.0;
    }

    if (res.destroyed) {
      this._markStructureDestroyed(view);
      if (this._coreShieldDome) {
        this._coreShieldDome.visible = this._isCoreShieldActive();
      }
    } else {
      view.hitFlashUntil = now + 115;
      this._applyStructureFlash(view, true);
    }

    return {
      kind: 'structure',
      hit: true,
      destroyed: res.destroyed,
      structureId: view.structure.id,
      structureType: view.structure.type,
      shieldAbsorbed: res.shieldAbsorbed,
      worldPos: hitWorldPos,
      alloyEarned: res.alloyEarned,
      scoreEarned: res.scoreEarned,
      label: view.structure.label,
      cityCleared: res.cityCleared,
      victoryAlloy: res.victoryAlloy,
      victoryScore: res.victoryScore,
    };
  }

  /**
   * Returns planet-local surface colliders compatible with `resolveSurfacePropCollisions`
   * in `PlanetWalk.js` so astronauts physically collide with citadel buildings.
   */
  getSurfaceColliders() {
    return this._surfaceColliders;
  }

  /**
   * Writes and returns the world-space position of the Citadel Command Spire.
   */
  getCenterWorldPos(out = new THREE.Vector3()) {
    const def = this.planetDef;
    const dir = this.state.centerDir;
    const wDir = planetLocalToWorldDir(def, dir);
    const surfR = def.radius + planetGround(def, dir);
    return out.set(
      def.position.x + wDir.x * surfR,
      def.position.y + wDir.y * surfR,
      def.position.z + wDir.z * surfR
    );
  }

  /** Returns live siege telemetry for the HUD. */
  getHudSummary() {
    return getCitadelHudSummary(this.state);
  }

  /** Returns the orbital fighter armada cap maintained by Brimstone. */
  getArmadaLimit() {
    return getCitadelArmadaLimit(this.state, this.isMobile);
  }

  /**
   * Writes and returns a world-space launch point just above a surviving Shipyard Hangar
   * (or the Command Spire) so enemy fighters visibly launch directly out of the Citadel City.
   */
  getLaunchPosition(out = new THREE.Vector3()) {
    const def = this.planetDef;
    const hangars = this.state.structures.filter((s) => s.alive && s.type === 'hangar');
    let source = null;

    if (hangars.length > 0) {
      source = hangars[this._launchIndex % hangars.length];
      this._launchIndex += 1;
    } else {
      source =
        this.state.structures.find((s) => s.alive && s.type === 'core') ||
        this.state.structures.find((s) => s.alive) ||
        null;
    }

    const dir = source ? source.dir : this.state.centerDir;
    const launchHeight = source ? source.height + 5.5 : 14.0;
    const wDir = planetLocalToWorldDir(def, dir);
    const rad = def.radius + planetGround(def, dir) + launchHeight;

    return out.set(
      def.position.x + wDir.x * rad,
      def.position.y + wDir.y * rad,
      def.position.z + wDir.z * rad
    );
  }

  dispose() {
    if (this.scene) {
      this.scene.remove(this.group);
    }
    for (let i = 0; i < this._geometries.length; i += 1) {
      this._geometries[i]?.dispose?.();
    }
    // Dispose instance-owned materials only (never dispose cached ProceduralMaterials maps)
    for (let i = 0; i < this._materials.length; i += 1) {
      this._materials[i]?.dispose?.();
    }
    this._geometries = [];
    this._materials = [];
    this._structureViews = [];
    this._structureViewById.clear();
    this._generatorBeams = [];
    this.troopers.length = 0;
  }
}
