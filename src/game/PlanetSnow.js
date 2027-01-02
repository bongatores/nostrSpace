/*
 * Realistic Glacier snow surface shader & spherical snowfall/spindrift weather
 * for nostrSpace (pure three@0.188.0 WebGLRenderer).
 *
 * Snow lighting, subsurface scattering, micro-crystal glints, powdery grain,
 * and snowfall/spindrift techniques ported and adapted for spherical planets from:
 *   wobble-fx — how-graphics-work/snow
 *   Copyright (c) 2026 dxu — MIT License
 *   https://github.com/dxu/wobble-fx/tree/main/how-graphics-work/snow
 */
import * as THREE from 'three';

const _up = new THREE.Vector3();
const _tanA = new THREE.Vector3();
const _tanB = new THREE.Vector3();
const _wind = new THREE.Vector3();
const _rel = new THREE.Vector3();
const _pUp = new THREE.Vector3();
const _refAxis = new THREE.Vector3();

function resolveUniform(input, fallbackValue) {
  if (input && typeof input === 'object' && 'value' in input) {
    return input;
  }
  return { value: input !== undefined ? input : fallbackValue };
}

/**
 * Enhances a Three.js MeshStandardMaterial with wobble-fx-inspired Glacier snow
 * rendering before `#include <opaque_fragment>` in linear HDR:
 *   1. Cool arctic skylight shadow tint (replaces flat gray snow shade).
 *   2. Soft wrap + backlit subsurface scattering (SSS) on snow ridges and edges.
 *   3. View-dependent twinkling micro-crystal glints locked to object space.
 *   4. Subtle powdery snowdrift micro-grain up close.
 *
 * Chains safely with existing `onBeforeCompile` (e.g. `applyPlanetDayNight`)
 * and `customProgramCacheKey` hooks, and is Node-testable without WebGL.
 */
export function applyGlacierSnowShader(
  material,
  { sunUniform, timeUniform } = {}
) {
  if (!material) return material;

  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;

  const resolvedSun = resolveUniform(sunUniform, new THREE.Vector3(0.5, 0.7, 0.4));
  const resolvedTime = resolveUniform(timeUniform, 0);

  material.customProgramCacheKey = function () {
    const base = prevCacheKey ? prevCacheKey.call(this) : '';
    return `${base}_glacier-snow-v1`;
  };

  material.onBeforeCompile = function (shader, renderer) {
    if (prevOnBeforeCompile) prevOnBeforeCompile.call(this, shader, renderer);

    shader.uniforms.uSnowSunDir = resolvedSun;
    shader.uniforms.uSnowTime = resolvedTime;

    if (!shader.vertexShader.includes('varying vec3 vSnowObjPos;')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vSnowObjPos;
          varying vec3 vSnowWorldPos;
          varying vec3 vSnowWorldNormal;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vSnowObjPos = transformed;
          vec4 _snowLocal = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            _snowLocal = instanceMatrix * _snowLocal;
          #endif
          vSnowWorldPos = (modelMatrix * _snowLocal).xyz;
          vec3 _snowNLocal = normal;
          #ifdef USE_INSTANCING
            _snowNLocal = mat3(instanceMatrix) * _snowNLocal;
          #endif
          vSnowWorldNormal = normalize(mat3(modelMatrix) * _snowNLocal);`
        );
    }

    if (!shader.fragmentShader.includes('uniform vec3 uSnowSunDir;')) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uSnowSunDir;
          uniform float uSnowTime;
          varying vec3 vSnowObjPos;
          varying vec3 vSnowWorldPos;
          varying vec3 vSnowWorldNormal;

          // Deterministic 3D cell hash (zero sin() artifacts, WebGL1/2 safe)
          vec3 _snowHash33(vec3 p) {
            p = fract(p * vec3(0.1031, 0.1030, 0.0973));
            p += dot(p, p.yxz + 33.33);
            return fract((p.xxy + p.yxx) * p.zyx);
          }

          // Smooth 3D value noise for powdery snowdrift micro-grain
          float _snowGrainNoise(vec3 p) {
            vec3 i = floor(p);
            vec3 f = fract(p);
            vec3 u = f * f * (3.0 - 2.0 * f);
            float n000 = _snowHash33(i + vec3(0.0, 0.0, 0.0)).x;
            float n100 = _snowHash33(i + vec3(1.0, 0.0, 0.0)).x;
            float n010 = _snowHash33(i + vec3(0.0, 1.0, 0.0)).x;
            float n110 = _snowHash33(i + vec3(1.0, 1.0, 0.0)).x;
            float n001 = _snowHash33(i + vec3(0.0, 0.0, 1.0)).x;
            float n101 = _snowHash33(i + vec3(1.0, 0.0, 1.0)).x;
            float n011 = _snowHash33(i + vec3(0.0, 1.0, 1.0)).x;
            float n111 = _snowHash33(i + vec3(1.0, 1.0, 1.0)).x;
            float nx00 = mix(n000, n100, u.x);
            float nx10 = mix(n010, n110, u.x);
            float nx01 = mix(n001, n101, u.x);
            float nx11 = mix(n011, n111, u.x);
            return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
          }

          // Prismatic ice-crystal dispersion palette (ported from wobble-fx/sparkle.mjs)
          vec3 _snowRainbow(float x) {
            return clamp(1.5 - abs(4.0 * vec3(x) - vec3(1.0, 2.0, 3.0)), 0.0, 1.0);
          }

          // View-dependent cell-hashed crystal micro-facet glint
          vec3 _snowCrystalGlint(vec3 cellCoord, vec3 surfN, vec3 halfVec, float distFade) {
            vec3 cell = floor(cellCoord);
            float lined = 0.0;
            float bestSeed = 0.0;
            for (int i = 0; i < 3; i++) {
              vec3 h = _snowHash33(cell + float(i) * 19.37);
              float around = 6.2831853 * h.x;
              float upward = h.y * 2.0 - 1.0;
              float r = sqrt(max(0.0, 1.0 - upward * upward));
              vec3 facet = normalize(surfN * 1.35 + vec3(cos(around) * r, upward, sin(around) * r));
              float d = dot(facet, halfVec);
              if (d > lined) {
                lined = d;
                bestSeed = h.z;
              }
            }
            float flash = smoothstep(0.984, 0.9992, lined);
            vec3 luckH = _snowHash33(cell + 71.13);
            float luck = luckH.x;
            float strength = (0.14 + 0.55 * pow(luck, 3.0) + 1.85 * pow(luck, 10.0)) * distFade;
            float twinkle = 0.88 + 0.12 * sin(uSnowTime * (2.2 + 3.0 * luckH.y) + bestSeed * 6.2831853);
            vec3 tint = luckH.z < 0.30
              ? mix(vec3(1.0), 1.65 * _snowRainbow(fract(bestSeed + (1.0 - lined) * 60.0)), 0.45)
              : vec3(0.86, 0.94, 1.06);
            return tint * (flash * strength * twinkle);
          }`
        );
    }

    if (!shader.fragmentShader.includes('_snowGlintTotal')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `vec3 _snowN = normalize(vSnowWorldNormal);
        vec3 _snowSunDir = normalize(uSnowSunDir);
        vec3 _snowToCam = cameraPosition - vSnowWorldPos;
        float _snowDist = max(length(_snowToCam), 0.001);
        vec3 _snowViewDir = _snowToCam / _snowDist;
        float _snowNdl = dot(_snowN, _snowSunDir);

        // 4. Subtle powdery snowdrift micro-grain up close (locked to object space)
        float _snowClose = smoothstep(28.0, 3.0, _snowDist);
        float _snowGrainA = _snowGrainNoise(vSnowObjPos * 12.0);
        float _snowGrainB = _snowGrainNoise(vSnowObjPos * 31.0 + 7.4);
        float _snowGrain = mix(_snowGrainA, _snowGrainB, 0.42);
        float _snowPits = mix(1.0, 0.88 + 0.22 * _snowGrain, _snowClose * 0.85);
        outgoingLight *= _snowPits;

        // 1. Cool arctic skylight shadow tint (multi-bounce ice absorption loses red first)
        float _snowShadow = 1.0 - smoothstep(-0.18, 0.34, _snowNdl);
        float _snowDayMask = smoothstep(-0.35, 0.20, _snowNdl);
        vec3 _snowIceBounce = vec3(0.68, 0.80, 0.94);
        vec3 _snowSkyTint = vec3(0.42, 0.68, 1.05);
        outgoingLight = mix(outgoingLight, outgoingLight * _snowIceBounce, _snowShadow * 0.38);
        outgoingLight += diffuseColor.rgb * _snowSkyTint * (_snowShadow * (0.14 + 0.12 * _snowDayMask));

        // 2. Soft wrap + backlit subsurface scattering (SSS) on snow ridges & edges
        float _snowWrap = clamp((_snowNdl + 0.45) / 1.45, 0.0, 1.0);
        float _snowBack = pow(clamp(dot(_snowViewDir, -_snowSunDir), 0.0, 1.0), 3.2);
        float _snowEdge = pow(1.0 - clamp(dot(_snowN, _snowViewDir), 0.0, 1.0), 2.3);
        float _snowForward = 0.94 + 0.26 * pow(clamp(dot(-_snowViewDir, _snowSunDir), 0.0, 1.0), 4.0);
        vec3 _snowSssTint = vec3(0.60, 0.82, 1.32);
        vec3 _snowSss = _snowSssTint * diffuseColor.rgb * (_snowBack * (0.35 + 0.65 * _snowEdge) * 0.62 + _snowWrap * _snowEdge * 0.26);
        outgoingLight = outgoingLight * _snowForward + _snowSss * (0.35 + 0.65 * _snowDayMask);

        // 3. View-dependent twinkling micro-crystal glints (object-space cells, never slide)
        float _snowLitMask = smoothstep(-0.02, 0.22, _snowNdl);
        vec3 _snowHalf = normalize(_snowSunDir + _snowViewDir);
        float _snowNearFade = smoothstep(32.0, 2.5, _snowDist);
        float _snowMidFade = smoothstep(75.0, 10.0, _snowDist) * (1.0 - _snowNearFade * 0.45);
        vec3 _snowGlintNear = _snowCrystalGlint(vSnowObjPos * 26.0, _snowN, _snowHalf, _snowNearFade);
        vec3 _snowGlintMid = _snowCrystalGlint(vSnowObjPos * 9.5 + 13.7, _snowN, _snowHalf, _snowMidFade * 0.72);
        vec3 _snowGlintTotal = (_snowGlintNear + _snowGlintMid) * _snowLitMask * 1.45;
        outgoingLight += _snowGlintTotal;
        #include <opaque_fragment>`
      );
    }
  };

  material.needsUpdate = true;
  return material;
}

// ---------------------------------------------------------------------------
// Spherical Glacier Snowfall + Windblown Spindrift Weather (THREE.Points)
// ---------------------------------------------------------------------------

const WEATHER_VERTEX_SHADER = `
attribute float aSize;
attribute float aPhase;
attribute float aKind;
attribute float aAlpha;

uniform float uTime;
uniform float uPixelRatio;
uniform float uIntensity;

varying float vPhase;
varying float vKind;
varying float vAlpha;

void main() {
  vPhase = aPhase;
  vKind = aKind;
  vAlpha = aAlpha * uIntensity;

  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float dist = max(1.0, -mvPosition.z);
  float baseSize = aSize * uPixelRatio * (18.0 / dist);
  gl_PointSize = clamp(baseSize, 1.25, 16.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const WEATHER_FRAGMENT_SHADER = `
uniform float uTime;

varying float vPhase;
varying float vKind;
varying float vAlpha;

void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r = length(q);
  if (r > 1.0) discard;

  float body;
  vec3 tint;
  if (vKind < 0.5) {
    // Falling snowflake: ragged crystalline clump + gentle tumbling flash (wobble-fx/flakes.mjs)
    float angle = atan(q.y, q.x);
    float ragged = 1.0 - 0.16 * sin(angle * 6.0 + vPhase * 12.0) - 0.11 * sin(angle * 11.0 + vPhase * 29.0);
    body = smoothstep(ragged, ragged * 0.25, r);
    float turned = abs(sin(uTime * (1.8 + 2.4 * fract(vPhase * 7.3)) + vPhase * 6.2831853));
    float flash = pow(turned, 14.0) * 0.65;
    tint = vec3(0.90, 0.96, 1.0) * (0.85 + flash);
    body *= (0.55 + 0.45 * turned);
  } else {
    // Windblown spindrift grain: crisp shimmering icy dust (wobble-fx/stream.mjs)
    body = smoothstep(1.0, 0.15, dot(q, q));
    tint = vec3(0.84, 0.94, 1.05);
    body *= 0.72;
  }

  float alpha = body * vAlpha;
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(tint, alpha);
}
`;

function buildTangentBasis(up, outA, outB) {
  if (Math.abs(up.y) < 0.9) {
    _refAxis.set(0, 1, 0);
  } else {
    _refAxis.set(1, 0, 0);
  }
  outA.crossVectors(_refAxis, up).normalize();
  outB.crossVectors(up, outA).normalize();
}

/**
 * Lightweight GPU `THREE.Points` snowfall + windblown spindrift weather system
 * for Glacier planets. Respects spherical radial gravity (`-up` toward planet center)
 * and automatically hides with zero per-frame work when inactive.
 */
export class PlanetSnowWeather {
  constructor(scene, { isMobile = false } = {}) {
    this.isMobile = Boolean(isMobile);
    this.count = this.isMobile ? 450 : 1200;
    this.flakeCount = Math.floor(this.count * 0.7);
    this.volumeRadius = this.isMobile ? 14 : 18;
    this.time = 0;
    this._seeded = false;
    this.disposed = false;

    const positions = new Float32Array(this.count * 3);
    const sizes = new Float32Array(this.count);
    const phases = new Float32Array(this.count);
    const kinds = new Float32Array(this.count);
    const alphas = new Float32Array(this.count);

    // Per-particle motion parameters (deterministic LCG for reproducible tests)
    this._fallSpeeds = new Float32Array(this.count);
    this._windSails = new Float32Array(this.count);
    this._swayRates = new Float32Array(this.count);

    let seed = 0x51a7c3d1;
    const nextRand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < this.count; i += 1) {
      const isSpindrift = i >= this.flakeCount;
      const luck = nextRand();
      kinds[i] = isSpindrift ? 1.0 : 0.0;
      phases[i] = nextRand();

      if (isSpindrift) {
        sizes[i] = 1.1 + 1.4 * luck * luck;
        this._fallSpeeds[i] = 0.25 + 0.35 * luck;
        this._windSails[i] = 1.7 + 0.9 * luck;
        this._swayRates[i] = 4.5 + 6.5 * luck;
        alphas[i] = 0.55 + 0.35 * luck;
      } else {
        // Bigger flakes fall faster; lighter ones sail further with wind (wobble-fx/flakes.mjs)
        sizes[i] = 1.6 + 3.2 * luck * luck * luck;
        this._fallSpeeds[i] = 1.45 + 2.15 * luck * luck;
        this._windSails[i] = 1.25 - 0.5 * luck;
        this._swayRates[i] = 1.2 + 2.4 * nextRand();
        alphas[i] = 0.62 + 0.34 * luck;
      }
    }

    this._nextRand = nextRand;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
    geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

    const pixelRatio =
      typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uIntensity: { value: 1 },
      },
      vertexShader: WEATHER_VERTEX_SHADER,
      fragmentShader: WEATHER_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.points = new THREE.Points(geometry, material);
    this.points.name = 'PlanetSnowWeather';
    this.points.visible = false;
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;

    if (scene && typeof scene.add === 'function') {
      scene.add(this.points);
    }
  }

  _seedParticle(i, center, up, tanA, tanB, planetPos, planetRadius, spawnAtTop = false) {
    const pos = this.points.geometry.attributes.position.array;
    const isSpindrift = i >= this.flakeCount;
    const rAngle = this._nextRand() * Math.PI * 2;
    const rDist = Math.sqrt(this._nextRand()) * (isSpindrift ? this.volumeRadius * 0.72 : this.volumeRadius);
    const dx = Math.cos(rAngle) * rDist;
    const dz = Math.sin(rAngle) * rDist;

    let alt;
    if (isSpindrift) {
      alt = -1.2 + this._nextRand() * 2.8;
    } else if (spawnAtTop) {
      alt = this.volumeRadius * (0.45 + 0.45 * this._nextRand());
    } else {
      alt = -this.volumeRadius * 0.25 + this._nextRand() * this.volumeRadius * 1.1;
    }

    let px = center.x + tanA.x * dx + tanB.x * dz + up.x * alt;
    let py = center.y + tanA.y * dx + tanB.y * dz + up.y * alt;
    let pz = center.z + tanA.z * dx + tanB.z * dz + up.z * alt;

    // Keep seeded particles above the spherical planet surface when planet info is given
    if (planetPos && typeof planetRadius === 'number' && planetRadius > 0) {
      const rx = px - planetPos.x;
      const ry = py - planetPos.y;
      const rz = pz - planetPos.z;
      const dist = Math.hypot(rx, ry, rz) || 1;
      const minR = planetRadius + (isSpindrift ? 0.12 : 0.25);
      if (dist < minR) {
        const lift = (minR + this._nextRand() * (isSpindrift ? 1.4 : 4.0)) / dist;
        px = planetPos.x + rx * lift;
        py = planetPos.y + ry * lift;
        pz = planetPos.z + rz * lift;
      }
    }

    const idx = i * 3;
    pos[idx] = px;
    pos[idx + 1] = py;
    pos[idx + 2] = pz;
  }

  /**
   * Advances snowfall and spindrift around `center` under spherical radial gravity.
   * Automatically hides and skips all work when `active` is false or `intensity <= 0`.
   */
  update(dt, { active = false, center, planetPos, planetRadius, up, intensity = 1 } = {}) {
    if (this.disposed) return;

    if (!active || !center || intensity <= 0) {
      if (this.points.visible) {
        this.points.visible = false;
      }
      this._seeded = false;
      return;
    }

    this.points.visible = true;
    const step = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), 0.1);
    this.time += step;

    const uniforms = this.points.material.uniforms;
    uniforms.uTime.value = this.time;
    uniforms.uIntensity.value = Math.min(Math.max(intensity, 0), 2);

    if (up) {
      _up.set(up.x, up.y, up.z);
    } else if (planetPos) {
      _up.set(center.x - planetPos.x, center.y - planetPos.y, center.z - planetPos.z);
    } else {
      _up.set(0, 1, 0);
    }
    if (_up.lengthSq() < 1e-8) _up.set(0, 1, 0);
    else _up.normalize();

    buildTangentBasis(_up, _tanA, _tanB);

    const windAngle = 0.45 + 0.22 * Math.sin(this.time * 0.18);
    _wind
      .copy(_tanA)
      .multiplyScalar(Math.cos(windAngle))
      .addScaledVector(_tanB, Math.sin(windAngle));
    const gust = (1.6 + 0.85 * Math.sin(this.time * 0.55) + 0.45 * Math.sin(this.time * 1.37)) * intensity;

    const posAttr = this.points.geometry.attributes.position;
    const pos = posAttr.array;
    const phases = this.points.geometry.attributes.aPhase.array;
    const maxDistSq = (this.volumeRadius * 1.35) ** 2;
    const hasPlanet = Boolean(planetPos && typeof planetRadius === 'number' && planetRadius > 0);
    const minRadius = hasPlanet ? planetRadius - 0.15 : 0;

    if (!this._seeded) {
      for (let i = 0; i < this.count; i += 1) {
        this._seedParticle(i, center, _up, _tanA, _tanB, planetPos, planetRadius, false);
      }
      this._seeded = true;
      posAttr.needsUpdate = true;
      if (step <= 0) return;
    }

    for (let i = 0; i < this.count; i += 1) {
      const idx = i * 3;
      let px = pos[idx];
      let py = pos[idx + 1];
      let pz = pos[idx + 2];

      // Local spherical radial gravity direction (-pUp toward planet center)
      if (hasPlanet) {
        _pUp.set(px - planetPos.x, py - planetPos.y, pz - planetPos.z);
        const lenSq = _pUp.lengthSq();
        if (lenSq > 1e-8) _pUp.multiplyScalar(1 / Math.sqrt(lenSq));
        else _pUp.copy(_up);
      } else {
        _pUp.copy(_up);
      }

      const phase = phases[i] * Math.PI * 2;
      const swayRate = this._swayRates[i];
      const isSpindrift = i >= this.flakeCount;

      if (isSpindrift) {
        // Windblown spindrift: streams tangentially with quick vertical saltation hops
        const windStep = gust * this._windSails[i] * step;
        const hop = Math.sin(this.time * swayRate + phase) * 0.45 * step;
        const radialStep = -this._fallSpeeds[i] * step + hop;
        const cross = Math.cos(this.time * (swayRate * 0.4) + phase) * 0.35 * step;

        px += _wind.x * windStep + _pUp.x * radialStep + _tanB.x * cross;
        py += _wind.y * windStep + _pUp.y * radialStep + _tanB.y * cross;
        pz += _wind.z * windStep + _pUp.z * radialStep + _tanB.z * cross;
      } else {
        // Falling snowflakes: radial gravity inward along -pUp + wind drift + lateral sway
        const fallStep = this._fallSpeeds[i] * (0.75 + 0.35 * intensity) * step;
        const windStep = gust * 0.48 * this._windSails[i] * step;
        const swayA = Math.sin(this.time * swayRate + phase) * 0.65 * step;
        const swayB = Math.cos(this.time * swayRate * 0.83 + phase * 1.7) * 0.65 * step;

        px += -_pUp.x * fallStep + _wind.x * windStep + _tanA.x * swayA + _tanB.x * swayB;
        py += -_pUp.y * fallStep + _wind.y * windStep + _tanA.y * swayA + _tanB.y * swayB;
        pz += -_pUp.z * fallStep + _wind.z * windStep + _tanA.z * swayA + _tanB.z * swayB;
      }

      // Check bounds relative to center and planet surface
      _rel.set(px - center.x, py - center.y, pz - center.z);
      const outOfBounds = _rel.lengthSq() > maxDistSq;
      let belowSurface = false;
      if (hasPlanet) {
        const dxp = px - planetPos.x;
        const dyp = py - planetPos.y;
        const dzp = pz - planetPos.z;
        belowSurface = dxp * dxp + dyp * dyp + dzp * dzp < minRadius * minRadius;
      }

      if (outOfBounds || belowSurface) {
        this._seedParticle(i, center, _up, _tanA, _tanB, planetPos, planetRadius, !isSpindrift);
      } else {
        pos[idx] = px;
        pos[idx + 1] = py;
        pos[idx + 2] = pz;
      }
    }

    posAttr.needsUpdate = true;
  }

  dispose(scene) {
    if (this.disposed) return;
    this.disposed = true;
    const targetScene = scene || this.points.parent;
    if (targetScene && typeof targetScene.remove === 'function') {
      targetScene.remove(this.points);
    }
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
