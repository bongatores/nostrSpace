/**
 * Centralized Lighting & Atmosphere Rig for NostrSpace.
 *
 * Replaces scattered intensity/color/fog constants across MainScene with
 * coherent, smoothly interpolated lighting presets for deep space, sunlit
 * planetary atmosphere, twilight terminator, planetary night, and station
 * interiors (inspired by Plastic Jungle's `mood()` preset architecture, tuned
 * for hard-vacuum sci-fi contrast).
 */
import * as THREE from 'three';

export const LIGHTING_PRESETS = Object.freeze({
  deepSpace: Object.freeze({
    sunIntensity: 2.15,
    sunColor: 0xfff8ee,
    hemiIntensity: 0.34,
    hemiSky: 0xdbeafe,
    hemiGround: 0x1e293b,
    ambientIntensity: 0.18,
    rimIntensity: 0.38,
    rimColor: 0x4cc9f0,
    envIntensity: 1.0,
    exposure: 1.05,
    fogDensity: 0.0,
  }),
  atmosphereDay: Object.freeze({
    sunIntensity: 2.4,
    sunColor: 0xfff6e5,
    hemiIntensity: 0.52,
    hemiSky: 0xe0f2fe,
    hemiGround: 0x334155,
    ambientIntensity: 0.22,
    rimIntensity: 0.28,
    rimColor: 0x7dd3fc,
    envIntensity: 0.92,
    exposure: 1.06,
    fogDensity: 0.0022,
  }),
  atmosphereTwilight: Object.freeze({
    sunIntensity: 1.55,
    sunColor: 0xff9b54,
    hemiIntensity: 0.34,
    hemiSky: 0xfdba74,
    hemiGround: 0x1e1b4b,
    ambientIntensity: 0.15,
    rimIntensity: 0.34,
    rimColor: 0xfb923c,
    envIntensity: 0.72,
    exposure: 1.09,
    fogDensity: 0.0026,
  }),
  atmosphereNight: Object.freeze({
    sunIntensity: 0.12,
    sunColor: 0x93c5fd,
    hemiIntensity: 0.12,
    hemiSky: 0x3b82f6,
    hemiGround: 0x090f1f,
    ambientIntensity: 0.08,
    rimIntensity: 0.2,
    rimColor: 0x38bdf8,
    envIntensity: 0.38,
    exposure: 1.12,
    fogDensity: 0.0018,
  }),
  baseInterior: Object.freeze({
    sunIntensity: 1.35,
    sunColor: 0xeef6ff,
    hemiIntensity: 0.62,
    hemiSky: 0xcfe8ff,
    hemiGround: 0x1e293b,
    ambientIntensity: 0.34,
    rimIntensity: 0.28,
    rimColor: 0x38bdf8,
    envIntensity: 0.85,
    exposure: 1.05,
    fogDensity: 0.0,
  }),
});

const _cA = new THREE.Color();
const _cB = new THREE.Color();
const _cHorizon = new THREE.Color();
const _cNightFog = new THREE.Color(0x070d1f);
const _cTwilightFog = new THREE.Color(0x4a241c);

/**
 * Pure helper computing blended lighting targets for a given frame context.
 */
export function computeLightingState({
  inBase = false,
  insideAtmo = 0,
  dayAmt = 1,
  twilightAmt = 0,
  horizonHex = 0x38bdf8,
} = {}) {
  if (inBase) {
    return {
      ...LIGHTING_PRESETS.baseInterior,
      fogColorHex: 0x0b1730,
    };
  }

  const space = LIGHTING_PRESETS.deepSpace;
  const atmo = THREE.MathUtils.clamp(insideAtmo, 0, 1);
  if (atmo <= 0.001) {
    return {
      ...space,
      fogColorHex: 0x0b1730,
    };
  }

  const day = LIGHTING_PRESETS.atmosphereDay;
  const night = LIGHTING_PRESETS.atmosphereNight;
  const tw = LIGHTING_PRESETS.atmosphereTwilight;
  const d = THREE.MathUtils.clamp(dayAmt, 0, 1);
  const t = THREE.MathUtils.clamp(twilightAmt, 0, 1);

  const mixAtmo = (k) => {
    const dn = THREE.MathUtils.lerp(night[k], day[k], d);
    const dnt = THREE.MathUtils.lerp(dn, tw[k], t * 0.72);
    return THREE.MathUtils.lerp(space[k], dnt, atmo);
  };

  const mixColor = (k) => {
    _cA.setHex(night[k]).lerp(_cB.setHex(day[k]), d);
    _cA.lerp(_cB.setHex(tw[k]), t * 0.72);
    return _cB.setHex(space[k]).lerp(_cA, atmo).getHex();
  };

  _cHorizon.setHex(horizonHex || 0x38bdf8);
  _cA.copy(_cNightFog).lerp(_cHorizon, d * 0.76).lerp(_cTwilightFog, t * 0.42);

  return {
    sunIntensity: mixAtmo('sunIntensity'),
    sunColor: mixColor('sunColor'),
    hemiIntensity: mixAtmo('hemiIntensity'),
    hemiSky: mixColor('hemiSky'),
    hemiGround: mixColor('hemiGround'),
    ambientIntensity: mixAtmo('ambientIntensity'),
    rimIntensity: mixAtmo('rimIntensity'),
    rimColor: mixColor('rimColor'),
    envIntensity: mixAtmo('envIntensity'),
    exposure: mixAtmo('exposure'),
    fogDensity: mixAtmo('fogDensity'),
    fogColorHex: _cA.getHex(),
  };
}

export class LightingRig {
  constructor({
    directionalLight = null,
    hemisphereLight = null,
    ambientLight = null,
    rimLight = null,
    scene = null,
    renderer = null,
    bloomPass = null,
    fog = null,
  } = {}) {
    this.directionalLight = directionalLight;
    this.hemisphereLight = hemisphereLight;
    this.ambientLight = ambientLight;
    this.rimLight = rimLight;
    this.scene = scene;
    this.renderer = renderer;
    this.bloomPass = bloomPass;
    this.fog = fog;
    this._current = { ...LIGHTING_PRESETS.deepSpace, fogColorHex: 0x0b1730 };
    this._tmpColor = new THREE.Color();
  }

  setBloomPass(pass) {
    this.bloomPass = pass;
  }

  applyImmediate(context = {}) {
    this.update(10, context);
  }

  update(dt, context = {}) {
    const target = computeLightingState(context);
    const alpha = dt >= 5 ? 1 : 1 - Math.exp(-Math.max(dt || 0, 0) * 4.5);
    const cur = this._current;

    const lerpNum = (k) => {
      cur[k] = cur[k] + (target[k] - cur[k]) * alpha;
      return cur[k];
    };
    const lerpCol = (k, destColor) => {
      if (!destColor) return;
      if (alpha >= 0.999) {
        destColor.setHex(target[k]);
      } else {
        destColor.lerp(this._tmpColor.setHex(target[k]), alpha);
      }
      cur[k] = destColor.getHex();
    };

    if (this.directionalLight) {
      this.directionalLight.intensity = lerpNum('sunIntensity');
      lerpCol('sunColor', this.directionalLight.color);
    }
    if (this.hemisphereLight) {
      this.hemisphereLight.intensity = lerpNum('hemiIntensity');
      lerpCol('hemiSky', this.hemisphereLight.color);
      lerpCol('hemiGround', this.hemisphereLight.groundColor);
    }
    if (this.ambientLight) {
      this.ambientLight.intensity = lerpNum('ambientIntensity');
    }
    if (this.rimLight) {
      this.rimLight.intensity = lerpNum('rimIntensity');
      lerpCol('rimColor', this.rimLight.color);
    }
    if (this.scene && 'environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = lerpNum('envIntensity');
    }

    const exposure = lerpNum('exposure');
    if (this.bloomPass?.uniforms?.uExposure) {
      this.bloomPass.uniforms.uExposure.value = exposure;
    } else if (this.renderer && this.renderer.toneMapping !== THREE.NoToneMapping) {
      this.renderer.toneMappingExposure = exposure;
    }

    const fogDensity = lerpNum('fogDensity');
    if (this.scene && this.fog) {
      if (fogDensity > 0.00008) {
        this.fog.density = fogDensity;
        lerpCol('fogColorHex', this.fog.color);
        if (this.scene.fog !== this.fog) this.scene.fog = this.fog;
      } else if (this.scene.fog === this.fog) {
        this.scene.fog = null;
      }
    }

    return cur;
  }
}
