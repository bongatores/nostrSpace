import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TextSprite, TextTexture } from './TextSprite.js';
import {
  createWeedMaterial,
  getBiomeFloraProfile,
  getBiomeTreeGeometries,
  getBiomeWeedGeometries,
  getFracturedRockGeometries,
} from './PlanetFoliage.js';
import { applyGlacierSnowShader } from './PlanetSnow.js';
import { createPlanetCloudShell, getBiomeCloudProfile } from './PlanetClouds.js';
import {
  applyProceduralPlanetTerrain,
  createPlanetAtmosphereMaterial,
} from './PlanetTerrainShader.js';
import { createRockyPlanetMaterial } from './SurfaceShaders.js';
import {
  PLANET_DEFS,
  anyTangent,
  getPlanetBaseSiteBlend,
  noise3D,
  planetHeight,
  rng,
  unitOnSphere,
  updatePlanetOrbits,
} from './planets.js';
import { getPlanetMiningProfile } from './planetMining.js';
import {
  getTerrainPBRMaps,
  applySubsurfaceScattering,
  applyFresnelRim,
} from './ProceduralMaterials.js';
import { createCrystalClusterGeometry } from './gfx/geometryKit.js';
import { getMaterial } from './gfx/materialFactory.js';

const DETAIL_RANGE = 210;

const _X = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _pv = new THREE.Vector3();
const _fv = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _tiltM = new THREE.Matrix4();
const _tiltQ = new THREE.Quaternion();
const _tiltE = new THREE.Euler();
const _sunTmp = new THREE.Vector3();
const _slopeP1 = { x: 0, y: 0, z: 0 };
const _slopeP2 = { x: 0, y: 0, z: 0 };

/**
 * Estimates local surface slope (rise / run, roughly tan(grade)) at unit sphere
 * direction `p` using two orthogonal tangent finite differences on `planetHeight`.
 */
function computeSurfaceSlope(def, p, hCenter) {
  const t1 = anyTangent(p);
  // Orthogonal tangent t2 = p x t1 (unit length since p and t1 are orthonormal)
  const t2x = p.y * t1.z - p.z * t1.y;
  const t2y = p.z * t1.x - p.x * t1.z;
  const t2z = p.x * t1.y - p.y * t1.x;

  const eps = 0.036;
  const invLen = 1 / Math.hypot(1, eps);

  _slopeP1.x = (p.x + t1.x * eps) * invLen;
  _slopeP1.y = (p.y + t1.y * eps) * invLen;
  _slopeP1.z = (p.z + t1.z * eps) * invLen;

  _slopeP2.x = (p.x + t2x * eps) * invLen;
  _slopeP2.y = (p.y + t2y * eps) * invLen;
  _slopeP2.z = (p.z + t2z * eps) * invLen;

  const dh1 = planetHeight(def, _slopeP1) - hCenter;
  const dh2 = planetHeight(def, _slopeP2) - hCenter;
  const arcStep = Math.max(0.25, def.radius * eps);
  return Math.hypot(dh1, dh2) / arcStep;
}
const _zenithDeep = new THREE.Color(0x0c1a40);
const _slateCool = new THREE.Color(0x64748b);
const _coastalIvory = new THREE.Color(0xfef9ec);
const _warmRidgeTint = new THREE.Color(0xfff1d6);

let _cachedTerrainViews = null;
function getPlanetTerrainMaps() {
  if (_cachedTerrainViews) return _cachedTerrainViews;
  const base = getTerrainPBRMaps();
  const cloneWithRepeat = (tex, rx, ry) => {
    if (!tex) return null;
    const c = tex.clone();
    c.repeat.set(rx, ry);
    c.needsUpdate = true;
    return c;
  };
  _cachedTerrainViews = {
    ground: {
      normalMap: cloneWithRepeat(base.normalMap, 20, 10),
      roughnessMap: cloneWithRepeat(base.roughnessMap, 20, 10),
      aoMap: cloneWithRepeat(base.aoMap, 20, 10),
    },
    prop: {
      normalMap: cloneWithRepeat(base.normalMap, 2, 2),
      roughnessMap: cloneWithRepeat(base.roughnessMap, 2, 2),
      aoMap: cloneWithRepeat(base.aoMap, 2, 2),
    },
  };
  return _cachedTerrainViews;
}

/**
 * Applies real-time per-planet solar terminator lighting, local-only planetary
 * aerial perspective (so distant planets are never washed out by another planet's
 * atmospheric fog), sunlit cloud-shadow dapple up close, and zero-draw-call
 * swirling cloud belts + Rayleigh limb scatter + true parent-star phase shading
 * when viewed from afar across the galaxy.
 */
function applyPlanetDayNight(
  material,
  sunUniform,
  {
    nightFloor = 0.08,
    twilight = 0.16,
    timeUniform = null,
    cloudDapple = 0.13,
    distantUniform = null,
    horizonColor = null,
    cloudTint = null,
    cloudCover = 0.48,
    localFogDensityUniform = null,
    localFogColorUniform = null,
    isSurfaceTerrain = false,
  } = {}
) {
  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  const resolvedTime = timeUniform && typeof timeUniform === 'object' ? timeUniform : { value: 0 };
  const resolvedDistant =
    distantUniform && typeof distantUniform === 'object' ? distantUniform : { value: 0 };
  const resolvedFogDensity =
    localFogDensityUniform && typeof localFogDensityUniform === 'object'
      ? localFogDensityUniform
      : { value: 0 };
  const resolvedFogColor =
    localFogColorUniform && typeof localFogColorUniform === 'object'
      ? localFogColorUniform
      : { value: new THREE.Color(0x0b1730) };
  const resolvedHorizon = horizonColor ? new THREE.Color(horizonColor) : new THREE.Color(0x7dd3fc);
  const resolvedCloudTint = cloudTint ? new THREE.Color(cloudTint) : new THREE.Color(0xffffff);

  material.userData.planetDayNight = {
    sunUniform,
    timeUniform: resolvedTime,
    distantUniform: resolvedDistant,
    localFogDensityUniform: resolvedFogDensity,
    localFogColorUniform: resolvedFogColor,
    nightFloor,
    twilight,
    cloudDapple,
    isSurfaceTerrain,
  };

  material.customProgramCacheKey = function () {
    const base = prevCacheKey ? prevCacheKey.call(this) : '';
    return `${base}_planet-daynight-v3-${isSurfaceTerrain ? 'surf' : 'prop'}`;
  };

  material.onBeforeCompile = function (shader, renderer) {
    if (prevOnBeforeCompile) prevOnBeforeCompile.call(this, shader, renderer);

    shader.uniforms.uPlanetSunDir = sunUniform;
    shader.uniforms.uPlanetTime = resolvedTime;
    shader.uniforms.uNightFloor = { value: nightFloor };
    shader.uniforms.uTwilight = { value: twilight };
    shader.uniforms.uCloudDapple = { value: cloudDapple };
    shader.uniforms.uDistantBlend = resolvedDistant;
    shader.uniforms.uPlanetHorizon = { value: resolvedHorizon };
    shader.uniforms.uDistantCloudTint = { value: resolvedCloudTint };
    shader.uniforms.uDistantCloudCover = { value: cloudCover };
    shader.uniforms.uLocalFogDensity = resolvedFogDensity;
    shader.uniforms.uLocalFogColor = resolvedFogColor;

    if (!shader.vertexShader.includes('varying vec3 vPlanetRadial;')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vPlanetRadial;
          varying vec3 vPlanetLocalDir;
          varying vec3 vPlanetWorldPos;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 _pLocal = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            _pLocal = instanceMatrix * _pLocal;
          #endif
          vec3 _pWorldPos = (modelMatrix * _pLocal).xyz;
          vec3 _pCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vPlanetRadial = normalize(_pWorldPos - _pCenter);
          vPlanetLocalDir = normalize(_pLocal.xyz + vec3(1e-5));
          vPlanetWorldPos = _pWorldPos;`
        );
    }

    if (!shader.fragmentShader.includes('uniform vec3 uPlanetSunDir;')) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uPlanetSunDir;
          uniform float uPlanetTime;
          uniform float uNightFloor;
          uniform float uTwilight;
          uniform float uCloudDapple;
          uniform float uDistantBlend;
          uniform vec3 uPlanetHorizon;
          uniform vec3 uDistantCloudTint;
          uniform float uDistantCloudCover;
          uniform float uLocalFogDensity;
          uniform vec3 uLocalFogColor;
          varying vec3 vPlanetRadial;
          varying vec3 vPlanetLocalDir;
          varying vec3 vPlanetWorldPos;`
        )
        .replace(
          '#include <tonemapping_fragment>',
          `vec3 _pRad = normalize(vPlanetRadial);
          vec3 _pLoc = normalize(vPlanetLocalDir);
          vec3 _pSun = normalize(uPlanetSunDir);
          float _pNdl = dot(_pRad, _pSun);
          float _pDay = smoothstep(-0.16, 0.28, _pNdl);
          float _pTwX = (_pNdl + 0.02) * 5.2;
          float _pTw = exp(-(_pTwX * _pTwX));
          float _pDrift = uPlanetTime * 0.085;
          float _pCloudWave = sin(_pLoc.x * 6.4 + _pLoc.z * 4.1 + _pDrift)
                            * cos(_pLoc.y * 5.6 - _pLoc.z * 4.8 - _pDrift * 0.72);
          float _pCloudShadow = 1.0 - smoothstep(0.15, 0.80, _pCloudWave) * uCloudDapple * _pDay;
          vec3 _pNightTint = vec3(0.62, 0.76, 1.15);
          vec3 _pShade = mix(_pNightTint * uNightFloor, vec3(1.08) * _pCloudShadow, _pDay);
          vec3 _pLit = gl_FragColor.rgb * _pShade + vec3(1.0, 0.42, 0.16) * (_pTw * uTwilight) * gl_FragColor.rgb;
          ${
            isSurfaceTerrain
              ? `if (uDistantBlend > 0.01) {
            // Self-consistent parent-star orbital lighting so distant planets never depend on another star's dirLight
            float _pOrbLam = clamp(0.18 + 0.98 * max(_pNdl, 0.0), 0.0, 1.18);
            vec3 _pOrbBase = diffuseColor.rgb * mix(_pNightTint * (uNightFloor * 0.72), vec3(_pOrbLam), _pDay)
                           + diffuseColor.rgb * vec3(1.0, 0.44, 0.18) * (_pTw * uTwilight * 1.15);
            // Zero-draw-call planetary weather belts & swirling clouds seamlessly taking over past volumetric cloud range
            float _pSwirl = sin(_pLoc.x * 5.2 - _pLoc.z * 3.8 + _pDrift * 0.85) * 0.48
                          + cos(_pLoc.y * 8.6 + _pLoc.x * 3.4 - _pDrift * 0.55) * 0.34
                          + sin((_pLoc.z * 9.5 + _pLoc.y * 6.2) + _pDrift * 1.1) * 0.24;
            float _pBelt = 0.5 + 0.5 * sin(_pLoc.y * 7.2 + _pSwirl * 2.1);
            float _pCloudMask = smoothstep(0.68 - uDistantCloudCover * 0.58, 0.96 - uDistantCloudCover * 0.36, _pBelt * 0.58 + (_pSwirl * 0.5 + 0.5) * 0.54);
            vec3 _pCloudCol = uDistantCloudTint * mix(vec3(0.05, 0.08, 0.14), vec3(1.08), _pDay)
                            + vec3(1.0, 0.48, 0.20) * (_pTw * 0.42);
            _pOrbBase = mix(_pOrbBase, _pCloudCol, _pCloudMask * 0.68);
            // Subtle sunlit atmospheric Rayleigh limb glow around the globe edge
            vec3 _pViewDir = normalize(cameraPosition - vPlanetWorldPos);
            float _pLimb = pow(max(1.0 - clamp(dot(_pRad, _pViewDir), 0.0, 1.0), 0.0001), 2.7);
            _pOrbBase += uPlanetHorizon * _pLimb * (0.06 + 0.58 * _pDay + 0.24 * _pTw);
            _pLit = mix(_pLit, _pOrbBase, uDistantBlend);
          }
          if (uLocalFogDensity > 0.00005) {
            float _pCamDist = length(cameraPosition - vPlanetWorldPos);
            float _pFogAmt = 1.0 - exp(-(uLocalFogDensity * _pCamDist) * (uLocalFogDensity * _pCamDist));
            _pLit = mix(_pLit, uLocalFogColor, clamp(_pFogAmt, 0.0, 0.92));
          }`
              : ''
          }
          gl_FragColor.rgb = _pLit;
          #include <tonemapping_fragment>`
        );
    }
  };
  material.needsUpdate = true;
}

function standMatrix(p, f, h, s, out = new THREE.Matrix4()) {
  _pv.set(p.x, p.y, p.z);
  _fv.set(f.x, f.y, f.z);
  _X.crossVectors(_pv, _fv).normalize();
  _Z.crossVectors(_X, _pv);
  out.makeBasis(_X, _pv, _Z);
  const e = out.elements;
  e[0] *= s;
  e[1] *= s;
  e[2] *= s;
  e[4] *= s;
  e[5] *= s;
  e[6] *= s;
  e[8] *= s;
  e[9] *= s;
  e[10] *= s;
  e[12] = p.x * h;
  e[13] = p.y * h;
  e[14] = p.z * h;
  return out;
}

function standRockMatrix(p, f, h, sx, sy, sz, yaw, tiltX, tiltZ, out = new THREE.Matrix4()) {
  _pv.set(p.x, p.y, p.z).normalize();
  _fv.set(f.x, f.y, f.z);
  _X.crossVectors(_pv, _fv).normalize();
  _Z.crossVectors(_X, _pv);
  out.makeBasis(_X, _pv, _Z);
  _tiltE.set(tiltX, yaw, tiltZ, 'YXZ');
  _tiltQ.setFromEuler(_tiltE);
  _tiltM.makeRotationFromQuaternion(_tiltQ);
  out.multiply(_tiltM);
  _tiltM.makeScale(sx, sy, sz);
  out.multiply(_tiltM);
  out.setPosition(p.x * h, p.y * h, p.z * h);
  return out;
}

function buildRockGeo() {
  const geo = new THREE.DodecahedronGeometry(0.65, 0);
  geo.scale(1.15, 0.72, 1.0);
  geo.translate(0, 0.28, 0);
  return geo;
}

// Shared unit geometries created once for all 56 planets
const sharedOceanGeo = new THREE.IcosahedronGeometry(1, 10);
const sharedAtmoGeo = new THREE.IcosahedronGeometry(1, 10);
const sharedRockGeo = buildRockGeo();
const sharedCrystalClusterGeo = createCrystalClusterGeometry();

const PLANET_WATER_VERT = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vLocalPos = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec3 planetCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(wp.xyz - planetCenter);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

// Spherical ocean shader ported from rio-gta:
// dual-octave wave normals, 2-step iterative causticLayer, Fresnel sky reflection,
// dual-lobe specular sun sparkle, animated foam crests, local-only aerial haze,
// and seamless distant swirling cloud belts + full per-planet day/night.
const PLANET_WATER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uRadius;
  uniform vec3 uSunDir;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uHorizonColor;
  uniform float uDistantBlend;
  uniform vec3 uDistantCloudTint;
  uniform float uDistantCloudCover;
  uniform float uLocalFogDensity;
  uniform vec3 uLocalFogColor;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  // Dual-step iterative underwater sunlight caustics ported from rio-gta
  float causticLayer(vec2 p, float t) {
    vec2 i = p;
    float c = 0.0;
    float inten = 0.055;
    for (int n = 0; n < 2; n++) {
      float time = t * (1.0 - (2.2 / float(n + 1)));
      i = p + vec2(
        cos(time - i.x) + sin(time + i.y),
        sin(time - i.y) + cos(time + i.x)
      );
      float sx = sin(i.x + time);
      float cy = cos(i.y + time);
      sx = abs(sx) < 0.0005 ? 0.0005 : sx;
      cy = abs(cy) < 0.0005 ? 0.0005 : cy;
      c += 1.0 / max(length(vec2(
        p.x / (sx / inten),
        p.y / (cy / inten)
      )), 0.0001);
    }
    c /= 2.0;
    c = 1.18 - pow(max(c, 0.0001), 1.35);
    return clamp(pow(max(abs(c), 0.0001), 7.5), 0.0, 1.0);
  }

  void main() {
    vec3 N0 = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 H = normalize(L + V);

    // Seamless spherical surface coordinates in meters
    vec3 sp = normalize(vLocalPos) * uRadius;

    // Tangent frame on the planet sphere for dual-octave wave normal perturbation
    vec3 refUp = abs(N0.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(refUp, N0));
    vec3 B = cross(N0, T);

    // Dual-octave animated wave normals: primary oceanic swells + crisp capillary ripples
    float p1 = cos(sp.x * 1.35 + sp.z * 0.65 + uTime * 1.55) * 0.082
             + sin(sp.y * 1.25 - sp.x * 0.85 - uTime * 1.25) * 0.072;
    float p2 = sin(sp.z * 1.45 - sp.y * 0.72 + uTime * 1.40) * 0.082
             - cos(sp.x * 1.15 + sp.y * 0.88 + uTime * 1.05) * 0.068;

    float r1 = cos((sp.x * 3.6 - sp.z * 2.8 + sp.y * 1.8) + uTime * 2.65) * 0.045
             + sin((sp.y * 3.2 + sp.x * 2.5 - sp.z * 2.0) - uTime * 2.15) * 0.038;
    float r2 = sin((sp.z * 3.9 + sp.x * 2.3 - sp.y * 2.2) + uTime * 2.45) * 0.045
             - cos((sp.x * 3.3 - sp.y * 2.9 + sp.z * 2.1) - uTime * 1.95) * 0.036;

    vec3 N = normalize(N0 + T * (p1 + r1) + B * (p2 + r2));

    // Per-planet solar terminator (day side, warm twilight band, dark night hemisphere)
    float ndl = dot(N0, L);
    float dayAmt = smoothstep(-0.18, 0.28, ndl);
    float sunVis = smoothstep(-0.08, 0.22, ndl);
    float twX = (ndl + 0.02) * 5.2;
    float twilight = exp(-(twX * twX));

    // Sunlit depth & swell modulation between deep indigo-blue and turquoise shallows
    float swell = 0.5 + 0.5 * sin(sp.x * 0.36 + sp.z * 0.42 - sp.y * 0.28 + uTime * 0.75);
    float shallowPulse = 0.5 + 0.5 * cos(sp.x * 0.52 - sp.z * 0.48 + sp.y * 0.35 - uTime * 0.95);
    float shallowMix = clamp(swell * 0.48 + shallowPulse * 0.34, 0.0, 0.88);
    vec3 baseCol = mix(uDeepColor, uShallowColor, shallowMix);

    // Dual-layer animated underwater turquoise-gold caustics on the sunlit hemisphere
    float dist = length(cameraPosition - vWorldPos);
    float causticDistFade = smoothstep(uRadius * 8.5, uRadius * 1.6, dist);
    float causticMask = causticDistFade * dayAmt;
    if (causticMask > 0.01) {
      vec2 waveShift = vec2(p1 + r1, p2 + r2);
      vec2 cUv1 = sp.xz * 0.42 + sp.y * vec2(0.29, -0.33) + waveShift * 0.75;
      vec2 cUv2 = (sp.xy * 0.54 + sp.z * vec2(-0.31, 0.27)) * mat2(0.8, -0.6, 0.6, 0.8) - waveShift * 0.52;
      float c1 = causticLayer(cUv1, uTime * 0.85);
      float c2 = causticLayer(cUv2, uTime * 0.62 + 2.3);
      float caustics = clamp(c1 * 0.64 + c2 * 0.56, 0.0, 1.15);
      vec3 causticTint = mix(vec3(0.32, 0.96, 1.0), vec3(1.0, 0.92, 0.68), 0.38);
      baseCol += causticTint * caustics * causticMask * 0.46;
    }

    // Sharp Fresnel sky/horizon reflection (pow(1 - ndotv, 4))
    float ndotv = max(dot(N, V), 0.0);
    float fresnel = clamp(0.06 + pow(max(1.0 - ndotv, 0.0001), 4.0) * 0.90, 0.06, 0.96);
    vec3 sunTint = mix(vec3(1.0, 0.96, 0.88), vec3(1.0, 0.56, 0.24), twilight * 0.85);
    vec3 daySkyRefl = mix(uHorizonColor * 0.72, uHorizonColor * 1.18 + sunTint * 0.14, fresnel);
    vec3 nightSkyRefl = mix(vec3(0.015, 0.030, 0.075), vec3(0.045, 0.085, 0.175), fresnel);
    vec3 skyRefl = mix(nightSkyRefl, daySkyRefl, dayAmt)
                 + vec3(1.0, 0.46, 0.20) * twilight * (0.28 + 0.52 * fresnel);

    // Subtle animated wave-crest & coastal lace foam highlights
    float crestWave = sin(sp.x * 1.15 + sp.z * 0.95 + uTime * 1.55)
                    * cos(sp.z * 1.25 - sp.y * 1.05 - uTime * 1.25);
    float foamLace = 0.5 + 0.5 * sin(sp.x * 4.2 + sp.y * 3.8 + uTime * 2.1)
                   * cos(sp.z * 4.5 - sp.x * 3.4 - uTime * 1.65);
    float crestFoam = smoothstep(0.68, 0.94, crestWave) * smoothstep(0.42, 0.86, foamLace) * 0.46;

    // Combine ocean body with night darkening, Fresnel sky reflection & foam
    vec3 nightShade = vec3(0.07, 0.10, 0.18);
    vec3 litBase = baseCol * mix(nightShade, vec3(1.06), dayAmt)
                 + baseCol * vec3(1.0, 0.42, 0.18) * twilight * 0.22;
    vec3 col = mix(litBase, skyRefl, fresnel);

    vec3 foamCol = mix(vec3(0.14, 0.22, 0.34), vec3(0.95, 0.98, 1.0), dayAmt)
                 + vec3(0.85, 0.45, 0.22) * twilight * 0.35;
    col = mix(col, foamCol, crestFoam);

    // Dual-lobe specular sun sparkle (broad 56 + crisp 240 glint, attenuated on foam & night side)
    float ndoth = max(dot(N, H), 0.0);
    float broadSpec = pow(max(ndoth, 0.0001), 56.0) * 0.48;
    float crispSpec = pow(max(ndoth, 0.0001), 240.0) * 2.25;
    col += sunTint * (broadSpec + crispSpec) * sunVis * (1.0 - crestFoam * 0.6);

    // Seamless distant swirling planetary cloud belts across oceans (matches terrain cloud layer)
    if (uDistantBlend > 0.01) {
      vec3 loc = normalize(vLocalPos);
      float drift = uTime * 0.085;
      float swirl = sin(loc.x * 5.2 - loc.z * 3.8 + drift * 0.85) * 0.48
                  + cos(loc.y * 8.6 + loc.x * 3.4 - drift * 0.55) * 0.34
                  + sin((loc.z * 9.5 + loc.y * 6.2) + drift * 1.1) * 0.24;
      float belt = 0.5 + 0.5 * sin(loc.y * 7.2 + swirl * 2.1);
      float cloudMask = smoothstep(0.68 - uDistantCloudCover * 0.58, 0.96 - uDistantCloudCover * 0.36, belt * 0.58 + (swirl * 0.5 + 0.5) * 0.54);
      vec3 cloudCol = uDistantCloudTint * mix(vec3(0.05, 0.08, 0.14), vec3(1.08), dayAmt)
                    + vec3(1.0, 0.48, 0.20) * (twilight * 0.42);
      col = mix(col, cloudCol, cloudMask * 0.72 * uDistantBlend);
    }

    // Local-only planetary atmospheric aerial perspective (0 on all distant planets)
    if (uLocalFogDensity > 0.00005) {
      float fogAmt = 1.0 - exp(-(uLocalFogDensity * dist) * (uLocalFogDensity * dist));
      col = mix(col, uLocalFogColor, clamp(fogAmt, 0.0, 0.92));
    }

    float alpha = clamp(0.86 + fresnel * 0.12 + crestFoam * 0.08 + uDistantBlend * 0.12, 0.84, 1.0);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Fierce animated volcanic magma ocean shader (pulsing incandescent lava veins even at night)
const PLANET_MAGMA_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uRadius;
  uniform vec3 uSunDir;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform float uDistantBlend;
  uniform vec3 uDistantCloudTint;
  uniform float uDistantCloudCover;
  uniform float uLocalFogDensity;
  uniform vec3 uLocalFogColor;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vec3 N0 = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 sp = normalize(vLocalPos) * uRadius;

    // Churning convection crust & pulsing molten fissures
    float w1 = sin(sp.x * 1.15 + sp.z * 0.85 + uTime * 0.72)
             * cos(sp.y * 1.25 - sp.x * 0.95 - uTime * 0.58);
    float w2 = sin((sp.z * 2.35 - sp.x * 1.95 + sp.y * 1.45) - uTime * 1.15 + w1 * 2.2);
    float vein = 1.0 - abs(w2);
    float crack = pow(max(vein, 0.0001), 3.6);
    float pulse = 0.82 + 0.18 * sin(uTime * 2.3 + sp.x * 0.45 + sp.y * 0.52);

    float ndl = dot(N0, L);
    float dayAmt = smoothstep(-0.20, 0.35, ndl);
    float fresnel = pow(max(1.0 - max(dot(N0, V), 0.0), 0.0001), 3.0);

    vec3 crustCol = vec3(0.09, 0.04, 0.04) * (0.55 + 0.65 * dayAmt);
    vec3 lavaMid = uShallowColor * (1.25 * pulse);
    vec3 lavaHot = vec3(1.0, 0.88, 0.36) * (1.55 * pulse);

    vec3 col = mix(crustCol, lavaMid, smoothstep(0.18, 0.72, crack));
    col = mix(col, lavaHot, smoothstep(0.72, 0.97, crack));
    col += uShallowColor * fresnel * 0.35;

    if (uLocalFogDensity > 0.00005) {
      float dist = length(cameraPosition - vWorldPos);
      float fogAmt = 1.0 - exp(-(uLocalFogDensity * dist) * (uLocalFogDensity * dist));
      col = mix(col, uLocalFogColor, clamp(fogAmt, 0.0, 0.92));
    }

    gl_FragColor = vec4(col, 0.98);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const INNER_ATMO_VERT = /* glsl */ `
  varying vec3 vDir;
  varying vec3 vWorldPos;
  varying vec3 vLocalUp;

  void main() {
    vDir = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 planetCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vWorldPos = worldPos.xyz;
    vec3 upVec = cameraPosition - planetCenter;
    vLocalUp = upVec / max(length(upVec), 0.0001);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const INNER_ATMO_FRAG = /* glsl */ `
  varying vec3 vDir;
  varying vec3 vWorldPos;
  varying vec3 vLocalUp;

  uniform vec3 uSun;
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform float uInside;

  void main() {
    if (uInside <= 0.005) discard;

    vec3 rayVec = vWorldPos - cameraPosition;
    vec3 ray = rayVec / max(length(rayVec), 0.0001);
    vec3 localUp = vLocalUp / max(length(vLocalUp), 0.0001);
    vec3 sunDir = uSun / max(length(uSun), 0.0001);

    // Observer solar elevation (+1 noon, 0 sunrise/sunset, -1 midnight)
    float sunElev = dot(localUp, sunDir);
    // Pixel view elevation (0 at horizon, +1 straight overhead at zenith)
    float skyElev = max(0.0, dot(ray, localUp));
    float horizonBase = clamp(1.0 - skyElev, 0.0, 1.0);
    float horizonBand = pow(max(horizonBase, 0.0001), 2.2);

    float dayAmt = smoothstep(-0.22, 0.32, sunElev);
    float twX = (sunElev + 0.02) * 5.2;
    float twilight = exp(-(twX * twX));

    // Branchless pow(..., 16.0) for the solar aureole around the real parent star
    float cosTheta = dot(ray, sunDir);
    float sunAlign = max(0.0, cosTheta);
    float s2 = sunAlign * sunAlign;
    float s4 = s2 * s2;
    float s8 = s4 * s4;
    float sunVis = smoothstep(-0.18, 0.14, sunElev);
    float sunSpot = s8 * s8 * sunVis;

    // Volumetric Mie forward-scattering sun-haze (Henyey-Greenstein phase + aerial horizon scatter)
    float g = 0.76;
    float g2 = g * g;
    float mieDenom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.045);
    float miePhase = (1.0 - g2) / (12.5663706 * pow(mieDenom, 1.5));
    float mieHaze = clamp(miePhase * 0.42, 0.0, 1.65) * (0.35 + 0.65 * horizonBand) * sunVis;
    float broadMie = pow(max(sunAlign, 0.0001), 6.0) * (0.28 + 0.72 * horizonBand) * smoothstep(-0.24, 0.24, sunElev);
    vec3 mieTint = mix(uHorizon, vec3(1.0, 0.90, 0.70), 0.58 + 0.30 * twilight);

    // Subtle day-side limb modulation from the sky dome normal itself
    float limbScatter = 0.85 + 0.15 * smoothstep(-0.3, 0.7, dot(normalize(vDir), sunDir));
    float sunSide = 0.25 + 0.75 * smoothstep(-0.35, 0.85, cosTheta);

    vec3 dayCol = mix(uZenith, uHorizon, horizonBand) * limbScatter
                + mix(uHorizon, vec3(1.0, 0.96, 0.85), 0.55) * sunSpot * 0.65;
    vec3 nightCol = mix(vec3(0.006, 0.012, 0.035), vec3(0.02, 0.04, 0.11), horizonBand);
    vec3 twilightCol = vec3(1.0, 0.48, 0.20) * (0.45 + 0.55 * sunSide) * (0.28 + 0.72 * horizonBand);

    vec3 skyCol = mix(nightCol, dayCol, dayAmt);
    skyCol += twilightCol * twilight * (0.35 + 0.85 * horizonBand) * 0.85;
    skyCol += mieTint * (mieHaze * 0.52 + broadMie * 0.36);

    // Semi-transparent zenith lets the real galaxy, stars, planets & black holes show overhead
    float dayAlpha = mix(0.22, 0.62, horizonBand) + sunSpot * 0.25 + mieHaze * 0.14;
    float twilightAlpha = mix(0.16, 0.56, horizonBand) + twilight * horizonBand * 0.2 + mieHaze * 0.12;
    float nightAlpha = mix(0.03, 0.20, horizonBand);

    float baseAlpha = mix(nightAlpha, dayAlpha, dayAmt);
    float alpha = mix(baseAlpha, twilightAlpha, twilight);
    alpha = clamp(alpha, 0.0, 0.92) * uInside;

    gl_FragColor = vec4(skyCol, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const PLANET_RING_VERT = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vRelPos;
  varying vec3 vRingNormal;

  void main() {
    vLocalPos = position;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 planetCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vWorldPos = worldPos.xyz;
    vRelPos = worldPos.xyz - planetCenter;
    vRingNormal = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

// Lightweight banded planetary ring shader: concentric Cassini/Encke dust-ice ringlets,
// exact 4-op ray-sphere planet-body umbra shadow opposite uSunDir, and sunlit forward scatter.
const PLANET_RING_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uColor;
  uniform vec3 uSecondaryColor;
  uniform float uPlanetRadius;
  uniform float uInnerRadius;
  uniform float uOuterRadius;
  uniform float uSeedOffset;

  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vRelPos;
  varying vec3 vRingNormal;

  void main() {
    float rNorm = clamp(
      (length(vLocalPos.xy) - uInnerRadius) / max(uOuterRadius - uInnerRadius, 0.001),
      0.0,
      1.0
    );

    // Soft inner/outer radial feathering + translucent inner C-ring crepe skirt
    float edgeFade = smoothstep(0.0, 0.075, rNorm) * (1.0 - smoothstep(0.91, 1.0, rNorm));
    float crepe = mix(0.36, 1.0, smoothstep(0.04, 0.24, rNorm));

    // Multi-frequency concentric Cassini-style dust & ice ringlets
    float phase = uSeedOffset * 6.28318;
    float b1 = 0.5 + 0.5 * sin(rNorm * 19.0 + phase);
    float b2 = 0.5 + 0.5 * sin(rNorm * 49.0 - phase * 1.7);
    float b3 = 0.5 + 0.5 * cos(rNorm * 116.0 + phase * 2.3);
    float b4 = 0.5 + 0.5 * sin(rNorm * 238.0 - phase * 0.9);
    float ringlets = 0.30 + 0.32 * b1 + 0.22 * b2 + 0.11 * b3 + 0.06 * b4;

    // Primary Cassini division + narrow Encke-style outer radial gap
    float cassiniPos = 0.56 + uSeedOffset * 0.08;
    float cassiniD = (rNorm - cassiniPos) / 0.032;
    float cassiniGap = 1.0 - 0.88 * exp(-(cassiniD * cassiniD));

    float enckePos = 0.82 - uSeedOffset * 0.05;
    float enckeD = (rNorm - enckePos) / 0.015;
    float enckeGap = 1.0 - 0.72 * exp(-(enckeD * enckeD));

    float density = clamp(ringlets * crepe * cassiniGap * enckeGap * edgeFade, 0.0, 1.0);
    if (density < 0.015) discard;

    // Real-time planet-body umbra shadow opposite uSunDir (exact ray-sphere check)
    vec3 L = normalize(uSunDir);
    float sunProj = dot(vRelPos, L);
    float perpDist = sqrt(max(dot(vRelPos, vRelPos) - sunProj * sunProj, 0.0));
    float behindPlanet = smoothstep(0.0, -uPlanetRadius * 0.22, sunProj);
    float inUmbra = 1.0 - smoothstep(uPlanetRadius * 0.95, uPlanetRadius * 1.08, perpDist);
    float umbraShadow = 1.0 - behindPlanet * inUmbra * 0.90;
    float penumbra = behindPlanet * inUmbra * (1.0 - inUmbra) * 4.0;

    // Forward-scattered sunlit edge glow + icy/dusty band chromatic variation
    vec3 V = normalize(cameraPosition - vWorldPos);
    float fwdCos = clamp(dot(-V, L), -1.0, 1.0);
    float forwardScatter = pow(max(fwdCos * 0.5 + 0.5, 0.0001), 3.6);
    float sunlitRim = pow(max(fwdCos, 0.0001), 9.0) * 0.72;
    float oppositionGlow = pow(max(-fwdCos, 0.0001), 5.0) * 0.16;
    float oblique = 1.0 - abs(dot(normalize(vRingNormal), V));

    vec3 bandCol = mix(uSecondaryColor, uColor, clamp(0.32 + 0.52 * b1 + 0.24 * b2, 0.0, 1.0));
    bandCol = mix(bandCol, vec3(1.0, 0.98, 0.94), b3 * 0.18 * smoothstep(0.22, 0.58, rNorm));

    vec3 litCol = bandCol * (0.76 + 0.34 * forwardScatter + oppositionGlow + 0.16 * oblique) * umbraShadow;
    litCol += mix(uColor, vec3(1.0, 0.95, 0.82), 0.58) * sunlitRim * (0.45 + 0.55 * density) * umbraShadow;
    litCol += vec3(1.0, 0.44, 0.18) * penumbra * 0.26;

    float alpha = clamp(density * (0.70 + 0.18 * oblique), 0.0, 0.86);
    gl_FragColor = vec4(litCol, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createPlanetRingMaterial(def, sunUniform) {
  const pal = def.palette || {};
  const ringBaseColor = new THREE.Color(def.ring.color);
  const ringSecondaryColor = ringBaseColor
    .clone()
    .lerp(new THREE.Color(pal.horizon ?? 0x94a3b8), 0.28)
    .multiplyScalar(0.72);

  return new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: sunUniform,
      uColor: { value: ringBaseColor },
      uSecondaryColor: { value: ringSecondaryColor },
      uPlanetRadius: { value: def.radius },
      uInnerRadius: { value: def.ring.inner },
      uOuterRadius: { value: def.ring.outer },
      uSeedOffset: { value: ((def.seed % 97) / 97) - 0.5 },
    },
    vertexShader: PLANET_RING_VERT,
    fragmentShader: PLANET_RING_FRAG,
  });
}

function computeLocalSunDir(def, fallbackDir, out) {
  if (def.sunPosition) {
    out.set(
      def.sunPosition.x - def.position.x,
      def.sunPosition.y - def.position.y,
      def.sunPosition.z - def.position.z
    );
    if (out.lengthSq() > 1e-6) {
      return out.normalize();
    }
  }
  return out.copy(fallbackDir).normalize();
}

// Cached welded unit-sphere icosahedron templates per LOD detail level so
// smooth vertex normals are shared across incident faces (and UV seams) without
// altering a single vertex position relative to planetHeight().
const _terrainTemplateCache = new Map();

function getTerrainSphereTemplate(detail) {
  if (_terrainTemplateCache.has(detail)) {
    return _terrainTemplateCache.get(detail);
  }
  const raw = new THREE.IcosahedronGeometry(1, detail);
  const baseGeo = mergeVertices(raw, 1e-5);
  raw.dispose();

  const posAttr = baseGeo.attributes.position;
  const count = posAttr.count;
  const unitDirs = new Float32Array(count * 3);
  const seamBuckets = new Map();

  for (let i = 0; i < count; i += 1) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const inv = 1 / (Math.hypot(x, y, z) || 1);
    const ux = x * inv;
    const uy = y * inv;
    const uz = z * inv;
    unitDirs[i * 3] = ux;
    unitDirs[i * 3 + 1] = uy;
    unitDirs[i * 3 + 2] = uz;

    const key = `${Math.round(ux * 10000)},${Math.round(uy * 10000)},${Math.round(uz * 10000)}`;
    let bucket = seamBuckets.get(key);
    if (!bucket) {
      bucket = [];
      seamBuckets.set(key, bucket);
    }
    bucket.push(i);
  }

  const seamGroups = [];
  for (const bucket of seamBuckets.values()) {
    if (bucket.length > 1) seamGroups.push(bucket);
  }

  const template = { baseGeo, unitDirs, seamGroups };
  _terrainTemplateCache.set(detail, template);
  return template;
}

function buildTerrainGeo(def, detail) {
  const pal = def.palette;
  const R = def.radius;
  const hScale = def.radius / 26;
  const isVolcanic =
    pal.name === 'Volcanic' || pal.water === 0xff5a1f || pal.water === 0xff6a1a;

  const { baseGeo, unitDirs, seamGroups } = getTerrainSphereTemplate(detail);
  const geo = baseGeo.clone();
  const posAttr = geo.attributes.position;
  const vertCount = posAttr.count;
  const vertH = new Float32Array(vertCount);
  const q = new THREE.Vector3();

  // Exact planetHeight() displacement — never alters physics/collision surface positions
  for (let i = 0; i < vertCount; i += 1) {
    const ux = unitDirs[i * 3];
    const uy = unitDirs[i * 3 + 1];
    const uz = unitDirs[i * 3 + 2];
    q.set(ux, uy, uz);
    const h = planetHeight(def, q);
    vertH[i] = h;
    const rad = R + h;
    posAttr.setXYZ(i, ux * rad, uy * rad, uz * rad);
  }
  posAttr.needsUpdate = true;

  // Smooth shared vertex normals across the welded indexed mesh + UV seam averaging
  geo.computeVertexNormals();
  const normAttr = geo.attributes.normal;
  for (let g = 0; g < seamGroups.length; g += 1) {
    const grp = seamGroups[g];
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let k = 0; k < grp.length; k += 1) {
      const vi = grp[k];
      nx += normAttr.getX(vi);
      ny += normAttr.getY(vi);
      nz += normAttr.getZ(vi);
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (let k = 0; k < grp.length; k += 1) {
      normAttr.setXYZ(grp[k], nx, ny, nz);
    }
  }
  normAttr.needsUpdate = true;

  // 1-ring neighborhood average elevation for true concave crease/valley AO
  const neighborSum = new Float32Array(vertCount);
  const neighborCnt = new Uint16Array(vertCount);
  const indexAttr = geo.index;
  if (indexAttr) {
    for (let t = 0; t < indexAttr.count; t += 3) {
      const i0 = indexAttr.getX(t);
      const i1 = indexAttr.getX(t + 1);
      const i2 = indexAttr.getX(t + 2);
      const avgTriH = (vertH[i0] + vertH[i1] + vertH[i2]) / 3;
      neighborSum[i0] += avgTriH;
      neighborSum[i1] += avgTriH;
      neighborSum[i2] += avgTriH;
      neighborCnt[i0] += 1;
      neighborCnt[i1] += 1;
      neighborCnt[i2] += 1;
    }
  }

  const colors = new Float32Array(vertCount * 3);
  const col = new THREE.Color();
  const tmp = new THREE.Color();
  const coolRock = new THREE.Color(pal.rock ?? 0x7b828a).lerp(_slateCool, 0.22);
  const coastalBright = new THREE.Color(pal.sand ?? 0xe8cf94).lerp(_coastalIvory, isVolcanic ? 0.08 : 0.34);
  const sitePadColor = new THREE.Color(pal.rock ?? 0x7b828a).lerp(_slateCool, 0.42).multiplyScalar(0.86);
  const siteBermColor = new THREE.Color(pal.sand ?? pal.rock ?? 0x8b7e74).lerp(coolRock, 0.52).multiplyScalar(0.84);
  const hasBaseSites = Array.isArray(def.baseSites) && def.baseSites.length > 0;

  for (let i = 0; i < vertCount; i += 1) {
    const ux = unitDirs[i * 3];
    const uy = unitDirs[i * 3 + 1];
    const uz = unitDirs[i * 3 + 2];
    const vh = vertH[i];

    const nx = normAttr.getX(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);
    const upDot = THREE.MathUtils.clamp(Math.abs(nx * ux + ny * uy + nz * uz), 0, 1);
    const slope = 1.0 - upDot;

    const biome = noise3D(ux * 4, uy * 4, uz * 4, def.seed + 5);
    const fine = noise3D(ux * 20, uy * 20, uz * 20, def.seed + 9);
    const ridgeNoise = Math.abs(noise3D(ux * 3.4, uy * 3.4, uz * 3.4, def.seed + 7));
    const canyonCrease = THREE.MathUtils.smoothstep(ridgeNoise, 0.54, 0.96);

    col
      .setHex(pal.low)
      .lerp(tmp.setHex(pal.mid), THREE.MathUtils.smoothstep(vh, -0.4 * hScale, 1.0 * hScale))
      .lerp(tmp.setHex(pal.high), THREE.MathUtils.smoothstep(vh, 1.4 * hScale, 3.0 * hScale))
      .lerp(tmp.setHex(pal.peak), THREE.MathUtils.smoothstep(vh, 3.6 * hScale, 5.4 * hScale));
    col.lerp(tmp.setHex(pal.alt), THREE.MathUtils.smoothstep(biome, 0.0, 0.45) * 0.65);
    col.lerp(
      tmp.setHex(pal.sand),
      1 -
        THREE.MathUtils.smoothstep(
          vh + fine * 0.1 * hScale,
          def.water + 0.08 * hScale,
          def.water + 0.72 * hScale
        )
    );

    // Subtle warm/cool slope tint: cool mineral tone on steep rock cliffs, gentle warm lift on sunlit crests
    const slopeMask = THREE.MathUtils.smoothstep(slope, 0.06, 0.34);
    if (slopeMask > 0.001) {
      col.lerp(coolRock, slopeMask * 0.24);
    }
    const highlandWarm =
      THREE.MathUtils.smoothstep(vh, 1.6 * hScale, 4.2 * hScale) *
      (1.0 - slopeMask * 0.55) *
      (0.55 + 0.45 * THREE.MathUtils.clamp(biome * 0.5 + 0.5, 0, 1));
    if (highlandWarm > 0.001) {
      col.lerp(_warmRidgeTint, highlandWarm * 0.12);
    }

    // Subtle sun-bleached coastal highlight just above the waterline
    const coastDist = (vh - (def.water + 0.24 * hScale)) / Math.max(0.08, 0.26 * hScale);
    const coastHighlight = Math.exp(-(coastDist * coastDist)) * (1.0 - slopeMask * 0.65);
    if (coastHighlight > 0.001) {
      col.lerp(coastalBright, coastHighlight * (isVolcanic ? 0.10 : 0.22));
    }

    // Construction-site compacted gravel pad & cut-and-fill embankment soil grading
    if (hasBaseSites) {
      q.set(ux, uy, uz);
      const siteBlend = getPlanetBaseSiteBlend(def, q);
      if (siteBlend.slopeFactor > 0.001) {
        col.lerp(siteBermColor, siteBlend.slopeFactor * 0.46);
      }
      if (siteBlend.padFactor > 0.001) {
        col.lerp(sitePadColor, siteBlend.padFactor * 0.62);
      }
    }

    col.multiplyScalar(1 + fine * 0.075);

    // Baked per-vertex crevice/valley/cliff/shoreline trough AO strictly in [0.66, 1.0]
    const avgNbrH = neighborCnt[i] > 0 ? neighborSum[i] / neighborCnt[i] : vh;
    const valleyFactor = 1.0 - THREE.MathUtils.smoothstep(vh, -1.1 * hScale, 1.65 * hScale);
    const shoreDiff = (vh - (def.water - 0.1 * hScale)) / Math.max(0.08, 0.46 * hScale);
    const shoreTrough = Math.exp(-(shoreDiff * shoreDiff));
    const cliffCrevice = THREE.MathUtils.clamp(slope * 1.5, 0, 1) * (0.45 + 0.55 * valleyFactor);
    const localDip = THREE.MathUtils.clamp((avgNbrH - vh) / Math.max(0.08, 0.45 * hScale), 0, 1);
    const fineHollow = fine < 0 ? -fine * 0.045 : 0;

    const aoLoss =
      valleyFactor * 0.14 +
      canyonCrease * 0.11 +
      cliffCrevice * 0.13 +
      shoreTrough * 0.10 +
      localDip * 0.07 +
      fineHollow;
    const ao = THREE.MathUtils.clamp(1.0 - aoLoss, 0.66, 1.0);

    colors[i * 3] = Math.min(1, Math.max(0, col.r * ao));
    colors[i * 3 + 1] = Math.min(1, Math.max(0, col.g * ao));
    colors[i * 3 + 2] = Math.min(1, Math.max(0, col.b * ao));
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** Builds a single nostrPlanet-style world with mountains, ocean, atmosphere, rings, and lazy surface details. */
export function buildPlanetObject(def, sunDir) {
  const pal = def.palette;
  const R = def.radius;
  const hScale = def.radius / 26;
  const propScale = def.radius / 32;
  const group = new THREE.Group();
  group.position.set(def.position.x, def.position.y, def.position.z);

  // Rotating surface container: terrain, ocean, and lazy surface props spin around the planet axis
  const spinGroup = new THREE.Group();
  spinGroup.rotation.y = def.spinAngle || 0;
  group.add(spinGroup);

  const localSunDir = computeLocalSunDir(def, sunDir, new THREE.Vector3());
  const planetSunUniform = { value: localSunDir.clone() };
  const planetTimeUniform = { value: 0 };
  const distantBlendUniform = { value: 1.0 };
  const localFogDensityUniform = { value: 0.0 };
  const localFogColorUniform = { value: new THREE.Color(0x070d1f) };
  const cloudProfile = getBiomeCloudProfile(pal.name);
  const horizonColor = new THREE.Color(pal.horizon);
  const nightFogBase = new THREE.Color(0x070d1f);
  const terrainMaps = getPlanetTerrainMaps();
  const terrainNormalScale = new THREE.Vector2(0.62, 0.62);

  // 1) Smooth sculpted orbital terrain mesh (detail 12); lazily swapped to hi-res (detail 32) on approach
  const isVolcanic =
    pal.name === 'Volcanic' || pal.water === 0xff5a1f || pal.water === 0xff6a1a;
  const isRockyBiome = isVolcanic || pal.name === 'Rust' || pal.name === 'Coral';
  const baseGroundOpts = {
    vertexColors: true,
    fog: false,
    roughness: terrainMaps.ground.roughnessMap ? 0.96 : 0.9,
    metalness: 0.05,
    envMapIntensity: 0.55,
    flatShading: false,
    ...(terrainMaps.ground.normalMap
      ? {
          normalMap: terrainMaps.ground.normalMap,
          normalScale: terrainNormalScale,
          roughnessMap: terrainMaps.ground.roughnessMap,
          aoMap: terrainMaps.ground.aoMap,
          aoMapIntensity: 0.52,
        }
      : {}),
  };
  const groundMat = isRockyBiome
    ? createRockyPlanetMaterial(baseGroundOpts, {
        cliffColor: pal.rock ?? 0x5c3c2e,
        strataColor: pal.alt ?? 0x8a5a44,
        strataScale: isVolcanic ? 2.1 : 1.6,
        lavaGlow: isVolcanic ? 0.82 : 0,
        timeUniform: planetTimeUniform,
      })
    : new THREE.MeshStandardMaterial(baseGroundOpts);
  applyProceduralPlanetTerrain(groundMat, def, {
    sunUniform: planetSunUniform,
    timeUniform: planetTimeUniform,
  });
  applyPlanetDayNight(groundMat, planetSunUniform, {
    nightFloor: 0.08,
    twilight: 0.24,
    timeUniform: planetTimeUniform,
    cloudDapple: 0.14,
    distantUniform: distantBlendUniform,
    horizonColor: pal.horizon,
    cloudTint: cloudProfile.tint,
    cloudCover: cloudProfile.coverage,
    localFogDensityUniform,
    localFogColorUniform,
    isSurfaceTerrain: true,
  });
  if (pal.name === 'Glacier') {
    applyGlacierSnowShader(groundMat, {
      sunUniform: planetSunUniform,
      timeUniform: planetTimeUniform,
    });
  }
  const ground = new THREE.Mesh(buildTerrainGeo(def, 12), groundMat);
  ground.name = 'planet-ground';
  ground.userData.detail = 12;
  ground.castShadow = false;
  ground.receiveShadow = true;
  spinGroup.add(ground);
  let hiResGround = null;

  // 2) Ocean sphere (rio-gta causticLayer + dual-octave waves + Fresnel + dual-lobe specular; magma glow on volcanic worlds)
  const zenithColor = horizonColor.clone().lerp(_zenithDeep, 0.58);
  const baseWaterColor = new THREE.Color(pal.water);
  const deepWaterColor = baseWaterColor.clone().multiplyScalar(isVolcanic ? 0.28 : 0.42);
  const shallowWaterColor = isVolcanic
    ? baseWaterColor.clone()
    : baseWaterColor.clone().lerp(new THREE.Color(0x22d3ee), 0.26);

  const waterMat = new THREE.ShaderMaterial({
    transparent: true,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uRadius: { value: R + def.water },
      uSunDir: { value: localSunDir.clone() },
      uDeepColor: { value: deepWaterColor },
      uShallowColor: { value: shallowWaterColor },
      uHorizonColor: { value: horizonColor.clone() },
      uDistantBlend: distantBlendUniform,
      uDistantCloudTint: { value: new THREE.Color(cloudProfile.tint) },
      uDistantCloudCover: { value: cloudProfile.coverage },
      uLocalFogDensity: localFogDensityUniform,
      uLocalFogColor: localFogColorUniform,
    },
    vertexShader: PLANET_WATER_VERT,
    fragmentShader: isVolcanic ? PLANET_MAGMA_FRAG : PLANET_WATER_FRAG,
  });
  const waterMesh = new THREE.Mesh(sharedOceanGeo, waterMat);
  waterMesh.scale.setScalar(R + def.water);
  spinGroup.add(waterMesh);
  let waterElapsed = 0;

  // 2b) Volumetric spherical cloud deck powered by AllWeatherJS 3D Worley-Perlin noise & scattering
  const cloudShell = createPlanetCloudShell(def, planetSunUniform, planetTimeUniform);
  spinGroup.add(cloudShell.mesh);
  const cloudVisibleRange = Math.max(DETAIL_RANGE * 1.05, def.atmoRadius * 4.5);

  // 3) Rayleigh + Mie limb-scattering outer atmosphere shell aligned toward the planet's parent star
  const atmoMat = createPlanetAtmosphereMaterial(def, planetSunUniform);
  const atmo = new THREE.Mesh(sharedAtmoGeo, atmoMat);
  atmo.scale.setScalar(def.atmoRadius);
  group.add(atmo);

  // Stellar-Conquest-style inner atmospheric sky dome (envelops horizon, keeps zenith translucent)
  const innerAtmoMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uSun: { value: localSunDir.clone() },
      uHorizon: { value: horizonColor.clone() },
      uZenith: { value: zenithColor },
      uInside: { value: 0.0 },
    },
    vertexShader: INNER_ATMO_VERT,
    fragmentShader: INNER_ATMO_FRAG,
  });
  const innerAtmo = new THREE.Mesh(sharedAtmoGeo, innerAtmoMat);
  innerAtmo.scale.setScalar(def.atmoRadius * 0.985);
  innerAtmo.visible = false;
  group.add(innerAtmo);

  // 4) Optional banded lit planetary rings with Cassini divisions & real-time umbra shadow
  let ringMesh = null;
  let ringMat = null;
  if (def.ring) {
    const ringGeo = new THREE.RingGeometry(def.ring.inner, def.ring.outer, 96, 1);
    ringMat = createPlanetRingMaterial(def, planetSunUniform);
    ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.name = 'planet-ring';
    ringMesh.userData.isPlanetaryRing = true;
    ringMesh.rotation.x = Math.PI / 2 + def.ring.tilt;
    ringMesh.rotation.z = ((def.seed % 7) - 3) * 0.07;
    group.add(ringMesh);
  }

  // 5) Lazy-built & distance-culled surface details (trees, weeds, rocks, crystals, nameplate)
  let detailGroup = null;
  let weedsGroup = null;
  let rocksGroup = null;
  let treeLeafMesh = null;
  let treeTrunkMesh = null;
  let label = null;
  let crystalMesh = null;
  const surfaceProps = [];
  const weedEntries = [];
  const miningNodes = [];
  const miningProfile = getPlanetMiningProfile(def);

  const isInsideBaseSiteClearZone = (dir, extraMargin = 0.85) => {
    const sites = def.baseSites;
    if (!sites || sites.length === 0) return false;
    for (let i = 0; i < sites.length; i += 1) {
      const s = sites[i];
      const dot = THREE.MathUtils.clamp(
        dir.x * s.dir.x + dir.y * s.dir.y + dir.z * s.dir.z,
        -1,
        1
      );
      if (Math.acos(dot) * R < s.innerRadius + extraMargin) return true;
    }
    return false;
  };

  const syncPropsToBaseSites = () => {
    if (!detailGroup) return;
    let treesDirty = false;
    let rocksDirty = false;
    let crystalsDirty = false;
    const now = Date.now();

    for (let i = 0; i < surfaceProps.length; i += 1) {
      const prop = surfaceProps[i];
      const cleared = isInsideBaseSiteClearZone(prop.dir, prop.kind === 'crystal' ? 0.45 : 0.85);
      const h = planetHeight(def, prop.dir);
      const sink =
        prop.kind === 'rock'
          ? 0.12 * propScale
          : (0.12 + (prop.slope || 0) * 0.45) * propScale;
      const nextBaseH = R + h - sink;
      const changed = prop._clearedBySite !== cleared || Math.abs(prop.baseH - nextBaseH) > 1e-4;
      if (!changed) continue;

      prop._clearedBySite = cleared;
      prop.baseH = nextBaseH;

      if (prop.kind === 'tree' && treeLeafMesh) {
        standMatrix(prop.dir, prop.tangent, prop.baseH, cleared ? 0 : prop.scale, _m4);
        treeLeafMesh.setMatrixAt(prop.index, _m4);
        if (treeTrunkMesh) treeTrunkMesh.setMatrixAt(prop.index, _m4);
        treesDirty = true;
      } else if (prop.kind === 'rock' && rocksGroup) {
        const rMesh = rocksGroup.children[prop.variant];
        if (rMesh) {
          if (cleared) {
            standMatrix(prop.dir, prop.tangent, prop.baseH, 0, _m4);
          } else {
            standRockMatrix(
              prop.dir,
              prop.tangent,
              prop.baseH,
              prop.sx,
              prop.sy,
              prop.sz,
              prop.yaw,
              prop.tiltX,
              prop.tiltZ,
              _m4
            );
          }
          rMesh.setMatrixAt(prop.index, _m4);
          rocksDirty = true;
        }
      } else if (prop.kind === 'crystal' && crystalMesh) {
        const depleted = Boolean(prop.depletedUntil && prop.depletedUntil > now);
        if (cleared || depleted) {
          standMatrix(prop.dir, prop.tangent, prop.baseH, 0, _m4);
          prop._visualHidden = true;
        } else {
          const hpFrac = prop.maxHp > 0 ? Math.max(0.45, Math.min(1, prop.hp / prop.maxHp)) : 1;
          standMatrix(prop.dir, prop.tangent, prop.baseH, prop.scale * (0.72 + 0.28 * hpFrac), _m4);
          prop._visualHidden = false;
        }
        crystalMesh.setMatrixAt(prop.index, _m4);
        crystalsDirty = true;
      }
    }

    if (treesDirty && treeLeafMesh) {
      treeLeafMesh.instanceMatrix.needsUpdate = true;
      if (treeTrunkMesh) treeTrunkMesh.instanceMatrix.needsUpdate = true;
    }
    if (rocksDirty && rocksGroup) {
      for (let i = 0; i < rocksGroup.children.length; i += 1) {
        rocksGroup.children[i].instanceMatrix.needsUpdate = true;
      }
    }
    if (crystalsDirty && crystalMesh) {
      crystalMesh.instanceMatrix.needsUpdate = true;
    }

    if (weedsGroup && weedEntries.length > 0) {
      let weedsDirty = false;
      for (let i = 0; i < weedEntries.length; i += 1) {
        const w = weedEntries[i];
        const cleared = isInsideBaseSiteClearZone(w.dir, 0.95);
        const h = planetHeight(def, w.dir);
        const nextBaseH = R + h - (0.06 + (w.slope || 0) * 0.22) * propScale;
        if (w._clearedBySite === cleared && Math.abs(w.baseH - nextBaseH) <= 1e-4) continue;
        w._clearedBySite = cleared;
        w.baseH = nextBaseH;
        const wMesh = weedsGroup.children[w.poolIndex];
        if (wMesh) {
          standMatrix(w.dir, w.tangent, w.baseH, cleared ? 0 : w.scale, _m4);
          wMesh.setMatrixAt(w.index, _m4);
          weedsDirty = true;
        }
      }
      if (weedsDirty) {
        for (let i = 0; i < weedsGroup.children.length; i += 1) {
          weedsGroup.children[i].instanceMatrix.needsUpdate = true;
        }
      }
    }
  };

  const rebuildTerrain = () => {
    const nextOrbital = buildTerrainGeo(def, 12);
    const prevOrbital = ground.geometry;
    ground.geometry = nextOrbital;
    prevOrbital?.dispose?.();

    if (hiResGround) {
      const nextHiRes = buildTerrainGeo(def, 32);
      const prevHiRes = hiResGround.geometry;
      hiResGround.geometry = nextHiRes;
      prevHiRes?.dispose?.();
    }

    syncPropsToBaseSites();
  };

  const applyDistanceThinning = (container, visible, keepFrac) => {
    if (!container) return;
    container.visible = visible;
    const children = container.children;
    for (let i = 0; i < children.length; i += 1) {
      const mesh = children[i];
      if (!mesh.isInstancedMesh) continue;
      const full = mesh.userData.fullCount ?? mesh.count;
      if (!visible || full <= 0) {
        mesh.count = 0;
      } else if (keepFrac >= 0.999) {
        mesh.count = full;
      } else {
        mesh.count = Math.max(1, Math.round(full * keepFrac));
      }
    }
  };

  const syncMiningNodeVisual = (node, now = Date.now()) => {
    if (!crystalMesh || !node || node.index == null) return;
    const depleted = Boolean(node.depletedUntil && node.depletedUntil > now);
    if (depleted) {
      standMatrix(node.dir, node.tangent, node.baseH, 0, _m4);
      node._visualHidden = true;
    } else {
      const hpFrac =
        node.maxHp > 0 ? Math.max(0.45, Math.min(1, node.hp / node.maxHp)) : 1;
      const visScale = node.scale * (0.72 + 0.28 * hpFrac);
      standMatrix(node.dir, node.tangent, node.baseH, visScale, _m4);
      node._visualHidden = false;
    }
    crystalMesh.setMatrixAt(node.index, _m4);
    crystalMesh.instanceMatrix.needsUpdate = true;
  };

  const updateMiningRespawns = (now = Date.now()) => {
    if (!crystalMesh || miningNodes.length === 0) return;
    let changed = false;
    for (let i = 0; i < miningNodes.length; i += 1) {
      const node = miningNodes[i];
      if (node.depletedUntil > 0 && now >= node.depletedUntil) {
        node.depletedUntil = 0;
        node.hp = node.maxHp;
        standMatrix(node.dir, node.tangent, node.baseH, node.scale, _m4);
        crystalMesh.setMatrixAt(node.index, _m4);
        node._visualHidden = false;
        changed = true;
      }
    }
    if (changed) {
      crystalMesh.instanceMatrix.needsUpdate = true;
    }
  };

  const buildDetails = () => {
    if (detailGroup) return;
    detailGroup = new THREE.Group();
    const r = rng(def.seed + 31);

    const propPBR = terrainMaps.prop.normalMap
      ? {
          normalMap: terrainMaps.prop.normalMap,
          normalScale: terrainNormalScale,
          roughnessMap: terrainMaps.prop.roughnessMap,
        }
      : {};

    const floraProfile = getBiomeFloraProfile(pal.name);

    const treeMat = new THREE.MeshStandardMaterial({
      color: floraProfile.tintCanopyWithPalette ? pal.leafA : 0xffffff,
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: terrainMaps.prop.roughnessMap
        ? Math.min(1, floraProfile.canopyRoughness + 0.06)
        : floraProfile.canopyRoughness,
      metalness: 0.02,
      emissive: floraProfile.emissiveHex,
      emissiveIntensity: floraProfile.emissiveIntensity,
      envMapIntensity: floraProfile.emissiveIntensity > 0 ? 0.85 : 0.55,
      flatShading: floraProfile.flatShading,
      ...propPBR,
    });
    if (floraProfile.useSubsurface) {
      applySubsurfaceScattering(treeMat, planetSunUniform, {
        color: pal.leafB || pal.leafA,
        intensity: 0.58,
        power: 2.8,
      });
    }
    applyPlanetDayNight(treeMat, planetSunUniform, {
      nightFloor: floraProfile.nightFloor ?? 0.08,
      twilight: 0.22,
      timeUniform: planetTimeUniform,
      cloudDapple: floraProfile.emissiveIntensity > 0.8 ? 0.0 : 0.1,
    });

    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: floraProfile.trunkRoughness,
      metalness: 0.02,
      envMapIntensity: 0.45,
      flatShading: floraProfile.flatShading,
      ...propPBR,
    });
    applyPlanetDayNight(trunkMat, planetSunUniform, {
      nightFloor: 0.08,
      twilight: 0.22,
      timeUniform: planetTimeUniform,
      cloudDapple: 0.1,
    });

    const rockMat = getMaterial('rock', {
      color: pal.rock,
      flatShading: true,
      cache: false,
    });
    applyPlanetDayNight(rockMat, planetSunUniform, {
      nightFloor: 0.08,
      twilight: 0.22,
      timeUniform: planetTimeUniform,
      cloudDapple: 0.1,
    });

    const gemMat = getMaterial('crystal', {
      color: pal.gem,
      emissive: pal.gem,
      emissiveIntensity: 0.44,
      vertexColors: true,
      flatShading: true,
      rimColor: pal.gem,
      rimIntensity: 0.16,
      cache: false,
    });
    applySubsurfaceScattering(gemMat, planetSunUniform, {
      color: pal.gem,
      intensity: 0.72,
      power: 2.6,
    });
    applyFresnelRim(gemMat, { color: pal.gem, intensity: 0.42, power: 2.6 });

    const groveNoiseAt = (p) => noise3D(p.x * 3.1, p.y * 3.1, p.z * 3.1, def.seed + 53);

    const scatter = (
      geometry,
      material,
      want,
      minH,
      maxH,
      scaleMin,
      scaleMax,
      kind,
      radiusMult,
      heightMult,
      { clusterFn = null, maxSlope = null, guardMult = 18 } = {}
    ) => {
      const mesh = new THREE.InstancedMesh(geometry, material, want);
      mesh.castShadow = kind === 'crystal';
      mesh.receiveShadow = true;
      let count = 0;
      let guard = 0;
      const maxGuard = want * guardMult;
      while (count < want && guard < maxGuard) {
        guard += 1;
        const p = unitOnSphere(r);
        const h = planetHeight(def, p);
        if (h < minH || h > maxH) continue;
        let slope = 0;
        if (maxSlope !== null) {
          slope = computeSurfaceSlope(def, p, h);
          if (slope > maxSlope) continue;
        }
        if (clusterFn && guard < maxGuard * 0.85) {
          const clusterVal = clusterFn(p);
          const acceptProb = THREE.MathUtils.smoothstep(clusterVal, 0.0, 0.36);
          if (r() > acceptProb) continue;
        }
        const t = anyTangent(p);
        const s = (scaleMin + r() * (scaleMax - scaleMin)) * propScale;
        const sink = (0.12 + slope * 0.45) * propScale;
        const baseH = R + h - sink;
        mesh.setMatrixAt(count, standMatrix(p, t, baseH, s, _m4));

        const propEntry = {
          dir: { x: p.x, y: p.y, z: p.z },
          tangent: { x: t.x, y: t.y, z: t.z },
          radius: radiusMult * s,
          height: heightMult * s,
          kind,
          slope,
          baseH,
          scale: s,
          index: count,
        };

        if (kind === 'crystal') {
          propEntry.id = `${def.id}-crystal-${count}`;
          propEntry.planetId = def.id;
          propEntry.hp = miningProfile.nodeHp;
          propEntry.maxHp = miningProfile.nodeHp;
          propEntry.depletedUntil = 0;
          propEntry._visualHidden = false;
          miningNodes.push(propEntry);
        }
        surfaceProps.push(propEntry);
        count += 1;
      }
      mesh.count = count;
      mesh.userData.fullCount = count;
      mesh.instanceMatrix.needsUpdate = true;
      detailGroup.add(mesh);
      return mesh;
    };

    // Sculpted, climate-accurate procedural biome flora placed strictly on gentle slopes & climate elevation bands
    const { trunkGeo, leafGeo } = getBiomeTreeGeometries(pal.name);
    const leafMesh = scatter(
      leafGeo,
      treeMat,
      floraProfile.count,
      def.water + floraProfile.minAltOffset * hScale,
      floraProfile.maxAlt * hScale,
      floraProfile.scaleMin,
      floraProfile.scaleMax,
      'tree',
      floraProfile.collisionRadius,
      floraProfile.collisionHeight,
      { clusterFn: groveNoiseAt, maxSlope: floraProfile.maxSlope, guardMult: 56 }
    );
    leafMesh.name = 'planet-tree-leaves';
    leafMesh.userData.floraArchetype = floraProfile.archetype;
    treeLeafMesh = leafMesh;
    if (trunkGeo && leafMesh.count > 0) {
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, leafMesh.count);
      trunkMesh.name = 'planet-tree-trunks';
      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      for (let i = 0; i < leafMesh.count; i += 1) {
        leafMesh.getMatrixAt(i, _m4);
        trunkMesh.setMatrixAt(i, _m4);
      }
      trunkMesh.count = leafMesh.count;
      trunkMesh.userData.fullCount = leafMesh.count;
      trunkMesh.instanceMatrix.needsUpdate = true;
      treeTrunkMesh = trunkMesh;
      detailGroup.add(trunkMesh);
    }

    // All 3 GeoloJS fractured rock variants scattered across 3 InstancedMesh scree-field pools
    const fracturedRocks = getFracturedRockGeometries();
    const rockVariants =
      fracturedRocks.length >= 3
        ? fracturedRocks.slice(0, 3)
        : [
            fracturedRocks[0] || sharedRockGeo,
            fracturedRocks[1] || fracturedRocks[0] || sharedRockGeo,
            fracturedRocks[2] || fracturedRocks[0] || sharedRockGeo,
          ];
    const rockPoolSpecs = [
      { want: 16, minS: 0.64, maxS: 1.42, ax: [0.9, 1.25], ay: [0.72, 1.08], az: [0.9, 1.25] },
      { want: 15, minS: 0.56, maxS: 1.32, ax: [1.0, 1.35], ay: [0.62, 0.96], az: [0.95, 1.3] },
      { want: 14, minS: 0.52, maxS: 1.24, ax: [0.85, 1.2], ay: [0.78, 1.22], az: [0.85, 1.18] },
    ];
    rocksGroup = new THREE.Group();
    rocksGroup.name = 'planet-rocks';
    const rockMinH = def.water + 0.15 * hScale;
    const rockMaxH = 5.5 * hScale;

    for (let v = 0; v < rockPoolSpecs.length; v += 1) {
      const spec = rockPoolSpecs[v];
      const rMesh = new THREE.InstancedMesh(rockVariants[v], rockMat, spec.want);
      rMesh.name = `planet-rocks-${v}`;
      rMesh.castShadow = false;
      rMesh.receiveShadow = true;
      rMesh.userData.rockVariant = v;

      let rCount = 0;
      let rGuard = 0;
      const maxRockGuard = spec.want * 36;
      while (rCount < spec.want && rGuard < maxRockGuard) {
        rGuard += 1;
        const p = unitOnSphere(r);
        const h = planetHeight(def, p);
        if (h < rockMinH || h > rockMaxH) continue;
        if (rGuard < maxRockGuard * 0.85) {
          const scree =
            noise3D(p.x * 3.6, p.y * 3.6, p.z * 3.6, def.seed + 89) - groveNoiseAt(p) * 0.2;
          if (r() > THREE.MathUtils.smoothstep(scree, 0.0, 0.36)) continue;
        }
        const t = anyTangent(p);
        const baseScale = (spec.minS + r() * (spec.maxS - spec.minS)) * propScale;
        const sx = baseScale * (spec.ax[0] + r() * (spec.ax[1] - spec.ax[0]));
        const sy = baseScale * (spec.ay[0] + r() * (spec.ay[1] - spec.ay[0]));
        const sz = baseScale * (spec.az[0] + r() * (spec.az[1] - spec.az[0]));
        const yaw = r() * Math.PI * 2;
        const tiltX = (r() - 0.5) * 0.64;
        const tiltZ = (r() - 0.5) * 0.64;
        const baseH = R + h - 0.12 * propScale;
        rMesh.setMatrixAt(
          rCount,
          standRockMatrix(p, t, baseH, sx, sy, sz, yaw, tiltX, tiltZ, _m4)
        );

        surfaceProps.push({
          dir: { x: p.x, y: p.y, z: p.z },
          tangent: { x: t.x, y: t.y, z: t.z },
          radius: 0.72 * Math.max(sx, sz),
          height: 0.78 * sy,
          kind: 'rock',
          variant: v,
          baseH,
          scale: baseScale,
          sx,
          sy,
          sz,
          yaw,
          tiltX,
          tiltZ,
          index: rCount,
        });
        rCount += 1;
      }
      rMesh.count = rCount;
      rMesh.userData.fullCount = rCount;
      rMesh.instanceMatrix.needsUpdate = true;
      rocksGroup.add(rMesh);
    }
    detailGroup.add(rocksGroup);

    // Multi-spire mineral crystal clusters (minable nodes)
    crystalMesh = scatter(
      sharedCrystalClusterGeo,
      gemMat,
      14,
      1.2 * hScale,
      6.0 * hScale,
      0.8,
      1.45,
      'crystal',
      0.62,
      1.75
    );
    crystalMesh.name = 'planet-crystals';

    // Lush wildflowers, grass & ground weeds from WeedsJS clustered around groves & clearings
    const weedGeos = getBiomeWeedGeometries(pal.name);
    if (weedGeos.length > 0) {
      weedsGroup = new THREE.Group();
      weedsGroup.name = 'planet-weeds';
      const weedMat = createWeedMaterial(planetSunUniform, planetTimeUniform);
      applyPlanetDayNight(weedMat, planetSunUniform, {
        nightFloor: 0.08,
        twilight: 0.24,
        timeUniform: planetTimeUniform,
        cloudDapple: 0.1,
      });
      const perKind = 44;
      const maxWeedGuard = perKind * 38;
      for (let g = 0; g < weedGeos.length; g += 1) {
        const wMesh = new THREE.InstancedMesh(weedGeos[g], weedMat, perKind);
        wMesh.name = `planet-weeds-${g}`;
        wMesh.receiveShadow = true;
        let wCount = 0;
        let wGuard = 0;
        while (wCount < perKind && wGuard < maxWeedGuard) {
          wGuard += 1;
          const p = unitOnSphere(r);
          const h = planetHeight(def, p);
          if (h < def.water + 0.22 * hScale || h > 2.35 * hScale) continue;
          const wSlope = computeSurfaceSlope(def, p, h);
          if (wSlope > 0.32) continue;
          if (wGuard < maxWeedGuard * 0.85) {
            const weedMask =
              groveNoiseAt(p) * 0.65 +
              noise3D(p.x * 7.2, p.y * 7.2, p.z * 7.2, def.seed + 67) * 0.35;
            if (r() > THREE.MathUtils.smoothstep(weedMask, -0.02, 0.34)) continue;
          }
          const t = anyTangent(p);
          const s = (0.75 + r() * 0.65) * propScale;
          const baseH = R + h - (0.06 + wSlope * 0.22) * propScale;
          wMesh.setMatrixAt(wCount, standMatrix(p, t, baseH, s, _m4));
          weedEntries.push({
            dir: { x: p.x, y: p.y, z: p.z },
            tangent: { x: t.x, y: t.y, z: t.z },
            scale: s,
            slope: wSlope,
            baseH,
            poolIndex: g,
            index: wCount,
            _clearedBySite: false,
          });
          wCount += 1;
        }
        wMesh.count = wCount;
        wMesh.userData.fullCount = wCount;
        wMesh.instanceMatrix.needsUpdate = true;
        weedsGroup.add(wMesh);
      }
      weedsGroup.visible = false;
      detailGroup.add(weedsGroup);
    }

    spinGroup.add(detailGroup);
    if (Array.isArray(def.baseSites) && def.baseSites.length > 0) {
      syncPropsToBaseSites();
    }

    if (!label && typeof document !== 'undefined') {
      const isEnemyBase = def.id === 'brimstone';
      const labelText = isEnemyBase
        ? `${def.name} · Enemy Main Base · ${def.gravityRatio.toFixed(2)}g`
        : `${def.name} · ${def.gravityRatio.toFixed(2)}g`;
      label = new TextSprite(
        new TextTexture(labelText, { color: isEnemyBase ? '#fb4d6d' : pal.radar })
      );
      label.position.y = def.atmoRadius + 2.8;
      label.setScale(0.014);
      group.add(label);
    }
  };

  return {
    def,
    group,
    spinGroup,
    ground,
    waterMat,
    ringMesh,
    ringMat,
    atmoMat,
    innerAtmoMat,
    surfaceProps,
    miningNodes,
    miningProfile,
    ensureDetails: buildDetails,
    rebuildTerrain,
    syncPropsToBaseSites,
    syncMiningNodeVisual,
    updateMiningRespawns,
    update(dt, playerDist, playerPos = null) {
      // Sync orbital position, axial spin, ocean clock, and starward light direction each frame
      group.position.set(def.position.x, def.position.y, def.position.z);
      spinGroup.rotation.y = def.spinAngle || 0;
      waterElapsed += Math.min(Math.max(Number(dt) || 0, 0), 0.1);
      computeLocalSunDir(def, sunDir, _sunTmp);
      planetSunUniform.value.copy(_sunTmp);
      planetTimeUniform.value = waterElapsed;
      waterMat.uniforms.uTime.value = waterElapsed;
      waterMat.uniforms.uSunDir.value.copy(_sunTmp);
      atmoMat.uniforms.uSun.value.copy(_sunTmp);
      innerAtmoMat.uniforms.uSun.value.copy(_sunTmp);

      // Update AllWeatherJS volumetric cloud deck visibility & seamless distant cloud blend
      const cloudFade = THREE.MathUtils.clamp(
        (cloudVisibleRange - playerDist) / Math.max(24, cloudVisibleRange * 0.25),
        0,
        1
      );
      distantBlendUniform.value = 1.0 - cloudFade;
      cloudShell.mesh.visible = cloudFade > 0.01;
      if (cloudShell.mesh.visible) {
        cloudShell.syncSun(_sunTmp, def.spinAngle || 0);
        cloudShell.material.uniforms.uOpacity.value = 0.92 * cloudFade;
      }

      // Lazily swap in high-resolution terrain (detail 32) on approach so walking matches mountains exactly
      const wantHiRes = playerDist < def.atmoRadius * 1.65;
      if (wantHiRes && !hiResGround) {
        hiResGround = new THREE.Mesh(buildTerrainGeo(def, 32), groundMat);
        hiResGround.name = 'planet-ground-hires';
        hiResGround.userData.detail = 32;
        hiResGround.castShadow = false;
        hiResGround.receiveShadow = true;
        spinGroup.add(hiResGround);
      }
      if (hiResGround) {
        const useHi = wantHiRes || (hiResGround.visible && playerDist < def.atmoRadius * 1.85);
        hiResGround.visible = useHi;
        ground.visible = !useHi;
      }

      const inDetailRange = playerDist < DETAIL_RANGE;
      if (inDetailRange && !detailGroup) {
        buildDetails();
      }
      if (detailGroup) {
        detailGroup.visible = inDetailRange;
        // Distance-based instanced thinning on ground weeds & rock outcrops:
        // full density on surface (< 1.9R), smoothly thinned to 45% across medium orbit (1.9R..3.5R), hidden beyond
        const thinInner = R * 1.9;
        const thinOuter = R * 3.5;
        const thinVisible = inDetailRange && playerDist < thinOuter;
        let keepFrac = 0;
        if (thinVisible) {
          if (playerDist < thinInner) {
            keepFrac = 1.0;
          } else {
            const t = THREE.MathUtils.clamp(
              (playerDist - thinInner) / Math.max(0.001, thinOuter - thinInner),
              0,
              1
            );
            keepFrac = THREE.MathUtils.lerp(1.0, 0.45, t);
          }
        }
        applyDistanceThinning(weedsGroup, thinVisible, keepFrac);
        applyDistanceThinning(rocksGroup, thinVisible, keepFrac);
      }
      if (label) {
        label.visible = inDetailRange;
      }

      // Smoothly engage the inner sky dome from outer atmosphere entry down to the surface
      const fadeOuter = def.atmoRadius * 1.45;
      const fadeInner = def.radius + 4;
      const insideT = THREE.MathUtils.clamp(
        (fadeOuter - playerDist) / Math.max(0.001, fadeOuter - fadeInner),
        0,
        1
      );
      const inside = insideT * insideT * (3 - 2 * insideT);
      innerAtmoMat.uniforms.uInside.value = inside;
      innerAtmo.visible = inside > 0.005;
      atmoMat.uniforms.k.value = THREE.MathUtils.lerp(1.05, 0.72, inside);

      // Apply local atmospheric aerial haze ONLY on the planet the player is actually inside
      localFogDensityUniform.value = inside > 0.01 ? 0.0022 * inside : 0.0;
      if (inside > 0.01) {
        let dayAmt = 0.75;
        if (playerPos && playerDist > 0.001) {
          const elev =
            ((playerPos.x - def.position.x) * _sunTmp.x +
              (playerPos.y - def.position.y) * _sunTmp.y +
              (playerPos.z - def.position.z) * _sunTmp.z) /
            playerDist;
          dayAmt = THREE.MathUtils.smoothstep(elev, -0.18, 0.25);
        }
        localFogColorUniform.value.copy(nightFogBase).lerp(horizonColor, dayAmt * 0.74);
      }
    },
  };
}

/** Manages all 56 planets in the scene. */
export class PlanetSystem {
  constructor(scene) {
    this.sunDir = new THREE.Vector3(120, 200, 100).normalize();
    this.byId = new Map();
    this.items = PLANET_DEFS.map((def) => {
      const item = buildPlanetObject(def, this.sunDir);
      scene.add(item.group);
      this.byId.set(def.id, item);
      return item;
    });
  }

  get defs() {
    return PLANET_DEFS;
  }

  _getItem(planetOrId) {
    const id = typeof planetOrId === 'string' ? planetOrId : planetOrId?.id;
    return id ? this.byId.get(id) || null : null;
  }

  getSurfaceProps(planetId) {
    const item = this._getItem(planetId);
    if (!item) return [];
    item.ensureDetails();
    return item.surfaceProps;
  }

  getMiningNodes(planetId) {
    const item = this._getItem(planetId);
    if (!item) return [];
    item.ensureDetails();
    return item.miningNodes;
  }

  syncMiningNodeVisual(planetId, node, now = Date.now()) {
    const item = this._getItem(planetId);
    if (!item) return;
    item.ensureDetails();
    item.syncMiningNodeVisual(node, now);
  }

  /** Rebuilds terrain meshes and clears overlapping props for any graded base sites on `planetId`. */
  syncBaseSites(planetId) {
    const item = this._getItem(planetId);
    if (!item) return;
    item.rebuildTerrain();
  }

  updateMiningRespawns(now = Date.now()) {
    for (const item of this.items) {
      if (item.miningNodes.length > 0) {
        item.updateMiningRespawns(now);
      }
    }
  }

  update(dt, playerPos) {
    updatePlanetOrbits(dt);
    const now = Date.now();
    for (const item of this.items) {
      const d = playerPos
        ? Math.hypot(
            playerPos.x - item.def.position.x,
            playerPos.y - item.def.position.y,
            playerPos.z - item.def.position.z
          )
        : Infinity;
      item.update(dt, d, playerPos);
      if (item.miningNodes.length > 0) {
        item.updateMiningRespawns(now);
      }
    }
  }
}
