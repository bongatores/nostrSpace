import { THREE, FLAT } from '@enable3d/phaser-extension';
import {
  PLANET_DEFS,
  anyTangent,
  noise3D,
  planetHeight,
  rng,
  unitOnSphere,
  updatePlanetOrbits,
} from './planets';
import { getPlanetMiningProfile } from './planetMining';
import {
  getTerrainPBRMaps,
  applySubsurfaceScattering,
  applyFresnelRim,
} from './ProceduralMaterials.js';

const DETAIL_RANGE = 210;

const _X = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _sunTmp = new THREE.Vector3();
const _zenithDeep = new THREE.Color(0x0c1a40);
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _faceN = new THREE.Vector3();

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
 * Applies a real-time per-planet solar terminator to a Three.js material so each of the
 * 56 planets has a bright sunlit day side, warm twilight band, and dark night side
 * aligned toward its own parent star as it orbits and spins.
 * Chains safely with existing onBeforeCompile / customProgramCacheKey hooks.
 */
function applyPlanetDayNight(material, sunUniform, { nightFloor = 0.08, twilight = 0.16 } = {}) {
  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;

  material.customProgramCacheKey = function () {
    const base = prevCacheKey ? prevCacheKey.call(this) : '';
    return `${base}_planet-daynight-${nightFloor}-${twilight}`;
  };

  material.onBeforeCompile = function (shader, renderer) {
    if (prevOnBeforeCompile) prevOnBeforeCompile.call(this, shader, renderer);

    shader.uniforms.uPlanetSunDir = sunUniform;
    shader.uniforms.uNightFloor = { value: nightFloor };
    shader.uniforms.uTwilight = { value: twilight };

    if (!shader.vertexShader.includes('varying vec3 vPlanetRadial;')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vPlanetRadial;`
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
          vPlanetRadial = normalize(_pWorldPos - _pCenter);`
        );
    }

    if (!shader.fragmentShader.includes('uniform vec3 uPlanetSunDir;')) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uPlanetSunDir;
          uniform float uNightFloor;
          uniform float uTwilight;
          varying vec3 vPlanetRadial;`
        )
        .replace(
          '#include <tonemapping_fragment>',
          `float _pNdl = dot(normalize(vPlanetRadial), normalize(uPlanetSunDir));
          float _pDay = smoothstep(-0.16, 0.28, _pNdl);
          float _pTwX = (_pNdl + 0.02) * 5.2;
          float _pTw = exp(-(_pTwX * _pTwX));
          vec3 _pNightTint = vec3(0.70, 0.82, 1.18);
          vec3 _pShade = mix(_pNightTint * uNightFloor, vec3(1.08), _pDay);
          gl_FragColor.rgb = gl_FragColor.rgb * _pShade + vec3(1.0, 0.42, 0.16) * (_pTw * uTwilight) * gl_FragColor.rgb;
          #include <tonemapping_fragment>`
        );
    }
  };
  material.needsUpdate = true;
}

function standMatrix(p, f, h, s, out = new THREE.Matrix4()) {
  const pv = new THREE.Vector3(p.x, p.y, p.z);
  const fv = new THREE.Vector3(f.x, f.y, f.z);
  _X.crossVectors(pv, fv).normalize();
  _Z.crossVectors(_X, pv);
  out.makeBasis(_X, pv, _Z);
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

function buildTreeGeo() {
  // Simple low-poly pine crown merged manually via vertices or two child meshes via group?
  // For InstancedMesh we use a crisp faceted cone canopy.
  const geo = new THREE.ConeGeometry(0.68, 2.35, 6);
  geo.translate(0, 1.35, 0);
  return geo;
}

function buildRockGeo() {
  const geo = new THREE.DodecahedronGeometry(0.65, 0);
  geo.scale(1.15, 0.72, 1.0);
  geo.translate(0, 0.28, 0);
  return geo;
}

function buildCrystalGeo() {
  const geo = new THREE.OctahedronGeometry(0.55, 0);
  geo.scale(0.65, 1.8, 0.65);
  geo.translate(0, 0.75, 0);
  return geo;
}

function buildCloudGeo() {
  const geo = new THREE.IcosahedronGeometry(1.9, 0);
  geo.scale(1.9, 0.52, 1.2);
  return geo;
}

// Shared unit geometries created once for all 56 planets
const sharedOceanGeo = new THREE.IcosahedronGeometry(1, 10);
const sharedAtmoGeo = new THREE.IcosahedronGeometry(1, 10);
const sharedTreeGeo = buildTreeGeo();
const sharedRockGeo = buildRockGeo();
const sharedCrystalGeo = buildCrystalGeo();
const sharedCloudGeo = buildCloudGeo();

const PLANET_WATER_VERT = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  #include <fog_pars_vertex>

  void main() {
    vLocalPos = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec3 planetCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(wp.xyz - planetCenter);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

// Spherical ocean shader ported from rio-gta:
// dual-octave wave normals, 2-step iterative causticLayer, Fresnel sky reflection,
// dual-lobe specular sun sparkle, animated foam crests, and full per-planet day/night.
const PLANET_WATER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uRadius;
  uniform vec3 uSunDir;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uHorizonColor;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  #include <fog_pars_fragment>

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

    float alpha = clamp(0.82 + fresnel * 0.14 + crestFoam * 0.10, 0.80, 0.96);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

// Fierce animated volcanic magma ocean shader (pulsing incandescent lava veins even at night)
const PLANET_MAGMA_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uRadius;
  uniform vec3 uSunDir;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  #include <fog_pars_fragment>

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

    gl_FragColor = vec4(col, 0.98);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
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

function buildTerrainGeo(def, detail) {
  const pal = def.palette;
  const R = def.radius;
  const hScale = def.radius / 26;
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const posAttr = geo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const q = new THREE.Vector3();
  const avgDir = new THREE.Vector3();
  const col = new THREE.Color();
  const tmp = new THREE.Color();
  const vertH = [0, 0, 0];

  for (let i = 0; i < posAttr.count; i += 3) {
    let avgH = 0;
    avgDir.set(0, 0, 0);
    for (let j = 0; j < 3; j += 1) {
      q.fromBufferAttribute(posAttr, i + j).normalize();
      avgDir.add(q);
      const h = planetHeight(def, q);
      vertH[j] = h;
      avgH += h / 3;
      const rad = R + h;
      const px = q.x * rad;
      const py = q.y * rad;
      const pz = q.z * rad;
      posAttr.setXYZ(i + j, px, py, pz);
      if (j === 0) _v0.set(px, py, pz);
      else if (j === 1) _v1.set(px, py, pz);
      else _v2.set(px, py, pz);
    }
    avgDir.normalize();

    // Compute triangle slope relative to outward sphere radial for cliff/crater crevice AO
    _e1.subVectors(_v1, _v0);
    _e2.subVectors(_v2, _v0);
    _faceN.crossVectors(_e1, _e2);
    const faceLen = _faceN.length();
    const upDot =
      faceLen > 1e-6 ? THREE.MathUtils.clamp(Math.abs(_faceN.dot(avgDir)) / faceLen, 0, 1) : 1;
    const slope = 1.0 - upDot;

    const biome = noise3D(avgDir.x * 4, avgDir.y * 4, avgDir.z * 4, def.seed + 5);
    const fine = noise3D(avgDir.x * 20, avgDir.y * 20, avgDir.z * 20, def.seed + 9);
    // Align valley/canyon crease darkening directly with planetHeight's mountain ridge valleys
    const ridgeNoise = Math.abs(
      noise3D(avgDir.x * 3.4, avgDir.y * 3.4, avgDir.z * 3.4, def.seed + 7)
    );
    const canyonCrease = THREE.MathUtils.smoothstep(ridgeNoise, 0.54, 0.96);

    col
      .setHex(pal.low)
      .lerp(tmp.setHex(pal.mid), THREE.MathUtils.smoothstep(avgH, -0.4 * hScale, 1.0 * hScale))
      .lerp(tmp.setHex(pal.high), THREE.MathUtils.smoothstep(avgH, 1.4 * hScale, 3.0 * hScale))
      .lerp(tmp.setHex(pal.peak), THREE.MathUtils.smoothstep(avgH, 3.6 * hScale, 5.4 * hScale));
    col.lerp(tmp.setHex(pal.alt), THREE.MathUtils.smoothstep(biome, 0.0, 0.45) * 0.65);
    col.lerp(
      tmp.setHex(pal.sand),
      1 -
        THREE.MathUtils.smoothstep(
          avgH + fine * 0.1 * hScale,
          def.water + 0.08 * hScale,
          def.water + 0.72 * hScale
        )
    );
    col.multiplyScalar(1 + fine * 0.08);

    // Baked per-vertex crevice/valley/cliff/shoreline trough AO strictly in [0.68, 1.0]
    for (let j = 0; j < 3; j += 1) {
      const vh = vertH[j];
      const valleyFactor = 1.0 - THREE.MathUtils.smoothstep(vh, -1.1 * hScale, 1.65 * hScale);
      const shoreDiff = (vh - (def.water - 0.1 * hScale)) / Math.max(0.08, 0.46 * hScale);
      const shoreTrough = Math.exp(-(shoreDiff * shoreDiff));
      const cliffCrevice = THREE.MathUtils.clamp(slope * 1.45, 0, 1) * (0.45 + 0.55 * valleyFactor);
      const localDip = THREE.MathUtils.clamp((avgH - vh) / Math.max(0.08, 0.45 * hScale), 0, 1);
      const fineHollow = fine < 0 ? -fine * 0.045 : 0;

      const aoLoss =
        valleyFactor * 0.14 +
        canyonCrease * 0.11 +
        cliffCrevice * 0.12 +
        shoreTrough * 0.10 +
        localDip * 0.06 +
        fineHollow;
      const ao = THREE.MathUtils.clamp(1.0 - aoLoss, 0.68, 1.0);

      colors[(i + j) * 3] = col.r * ao;
      colors[(i + j) * 3 + 1] = col.g * ao;
      colors[(i + j) * 3 + 2] = col.b * ao;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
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
  const terrainMaps = getPlanetTerrainMaps();
  const terrainNormalScale = new THREE.Vector2(0.62, 0.62);

  // 1) Fast low-poly terrain mesh for orbital view; lazily swapped to hi-res (detail 32) on approach
  const groundMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: terrainMaps.ground.roughnessMap ? 0.96 : 0.9,
    metalness: 0.05,
    envMapIntensity: 0.55,
    flatShading: true,
    ...(terrainMaps.ground.normalMap
      ? {
          normalMap: terrainMaps.ground.normalMap,
          normalScale: terrainNormalScale,
          roughnessMap: terrainMaps.ground.roughnessMap,
          aoMap: terrainMaps.ground.aoMap,
          aoMapIntensity: 0.52,
        }
      : {}),
  });
  applyPlanetDayNight(groundMat, planetSunUniform, { nightFloor: 0.08, twilight: 0.24 });
  const ground = new THREE.Mesh(buildTerrainGeo(def, 8), groundMat);
  ground.castShadow = true;
  ground.receiveShadow = true;
  spinGroup.add(ground);
  let hiResGround = null;

  // 2) Ocean sphere (rio-gta causticLayer + dual-octave waves + Fresnel + dual-lobe specular; magma glow on volcanic worlds)
  const isVolcanic =
    pal.name === 'Volcanic' || pal.water === 0xff5a1f || pal.water === 0xff6a1a;
  const horizonColor = new THREE.Color(pal.horizon);
  const zenithColor = horizonColor.clone().lerp(_zenithDeep, 0.58);
  const baseWaterColor = new THREE.Color(pal.water);
  const deepWaterColor = baseWaterColor.clone().multiplyScalar(isVolcanic ? 0.28 : 0.42);
  const shallowWaterColor = isVolcanic
    ? baseWaterColor.clone()
    : baseWaterColor.clone().lerp(new THREE.Color(0x22d3ee), 0.26);

  const waterMat = new THREE.ShaderMaterial({
    transparent: true,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uRadius: { value: R + def.water },
        uSunDir: { value: localSunDir.clone() },
        uDeepColor: { value: deepWaterColor },
        uShallowColor: { value: shallowWaterColor },
        uHorizonColor: { value: horizonColor.clone() },
      },
    ]),
    vertexShader: PLANET_WATER_VERT,
    fragmentShader: isVolcanic ? PLANET_MAGMA_FRAG : PLANET_WATER_FRAG,
  });
  const waterMesh = new THREE.Mesh(sharedOceanGeo, waterMat);
  waterMesh.scale.setScalar(R + def.water);
  spinGroup.add(waterMesh);
  let waterElapsed = 0;

  // 3) Glowing Fresnel atmosphere shell aligned toward the planet's parent star
  const atmoMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      c: { value: horizonColor },
      uSun: { value: localSunDir },
      k: { value: 1.05 },
    },
    vertexShader: `
      varying vec3 vNormal, vEye;
      varying float vSun;
      uniform vec3 uSun;
      void main() {
        vSun = smoothstep(-0.35, 0.35, dot(normalize(position), uSun));
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vEye = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec3 vNormal, vEye;
      varying float vSun;
      uniform vec3 c;
      uniform float k;
      void main() {
        float fresnel = max(0.0001, -dot(vNormal, vEye));
        float twilight = 1.0 - abs(vSun * 2.0 - 1.0);
        vec3 col = mix(c, vec3(1.0, 0.52, 0.28), twilight * 0.52);
        float alpha = pow(fresnel, 2.4) * 1.15 * k * (0.05 + 0.95 * vSun);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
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

  // 4) Optional planetary rings
  if (def.ring) {
    const ringGeo = new THREE.RingGeometry(def.ring.inner, def.ring.outer, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: def.ring.color,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = Math.PI / 2 + def.ring.tilt;
    ringMesh.rotation.z = ((def.seed % 7) - 3) * 0.07;
    group.add(ringMesh);
  }

  // 5) Lazy-built & distance-culled surface details (trees, rocks, crystals, clouds, nameplate)
  let detailGroup = null;
  let clouds = null;
  let cloudData = null;
  let label = null;
  let crystalMesh = null;
  const surfaceProps = [];
  const miningNodes = [];
  const miningProfile = getPlanetMiningProfile(def);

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

    const treeMat = new THREE.MeshStandardMaterial({
      color: pal.leafA,
      roughness: terrainMaps.prop.roughnessMap ? 0.92 : 0.85,
      metalness: 0.02,
      envMapIntensity: 0.55,
      flatShading: true,
      ...propPBR,
    });
    applySubsurfaceScattering(treeMat, planetSunUniform, {
      color: pal.leafB || pal.leafA,
      intensity: 0.58,
      power: 2.8,
    });
    applyPlanetDayNight(treeMat, planetSunUniform, { nightFloor: 0.08, twilight: 0.22 });

    const rockMat = new THREE.MeshStandardMaterial({
      color: pal.rock,
      roughness: terrainMaps.prop.roughnessMap ? 0.96 : 0.92,
      metalness: 0.08,
      envMapIntensity: 0.55,
      flatShading: true,
      ...propPBR,
    });
    applyPlanetDayNight(rockMat, planetSunUniform, { nightFloor: 0.08, twilight: 0.22 });

    const gemMat = new THREE.MeshStandardMaterial({
      color: pal.gem,
      emissive: pal.gem,
      emissiveIntensity: 0.38,
      roughness: 0.24,
      metalness: 0.4,
      envMapIntensity: 1.25,
      flatShading: true,
    });
    applySubsurfaceScattering(gemMat, planetSunUniform, {
      color: pal.gem,
      intensity: 0.72,
      power: 2.6,
    });
    applyFresnelRim(gemMat, { color: pal.gem, intensity: 0.42, power: 2.6 });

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
      heightMult
    ) => {
      const mesh = new THREE.InstancedMesh(geometry, material, want);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      let count = 0;
      let guard = 0;
      while (count < want && guard < want * 12) {
        guard += 1;
        const p = unitOnSphere(r);
        const h = planetHeight(def, p);
        if (h < minH || h > maxH) continue;
        const t = anyTangent(p);
        const s = (scaleMin + r() * (scaleMax - scaleMin)) * propScale;
        const baseH = R + h - 0.1 * propScale;
        mesh.setMatrixAt(count, standMatrix(p, t, baseH, s, _m4));

        const propEntry = {
          dir: { x: p.x, y: p.y, z: p.z },
          tangent: { x: t.x, y: t.y, z: t.z },
          radius: radiusMult * s,
          height: heightMult * s,
          kind,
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
      mesh.instanceMatrix.needsUpdate = true;
      detailGroup.add(mesh);
      return mesh;
    };

    scatter(sharedTreeGeo, treeMat, 55, def.water + 0.35 * hScale, 2.5 * hScale, 0.75, 1.35, 'tree', 0.55, 2.4);
    scatter(sharedRockGeo, rockMat, 36, def.water + 0.15 * hScale, 5.5 * hScale, 0.7, 1.5, 'rock', 0.72, 0.78);
    crystalMesh = scatter(
      sharedCrystalGeo,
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

    const cloudCount = 10;
    const cloudMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
      flatShading: true,
    });
    applyPlanetDayNight(cloudMat, planetSunUniform, { nightFloor: 0.07, twilight: 0.28 });
    clouds = new THREE.InstancedMesh(sharedCloudGeo, cloudMat, cloudCount);
    cloudData = [];
    for (let i = 0; i < cloudCount; i += 1) {
      const p = unitOnSphere(r);
      const axis = unitOnSphere(r);
      const entry = {
        p: new THREE.Vector3(p.x, p.y, p.z),
        axis: new THREE.Vector3(axis.x, axis.y, axis.z),
        alt: R + Math.max(2.6, R * 0.28) + (i % 3) * 0.6,
        scale: (0.7 + r() * 1.1) * propScale,
        speed: 0.015 + r() * 0.015,
      };
      cloudData.push(entry);
      clouds.setMatrixAt(i, standMatrix(entry.p, anyTangent(entry.p), entry.alt, entry.scale, _m4));
    }
    clouds.instanceMatrix.needsUpdate = true;
    detailGroup.add(clouds);

    spinGroup.add(detailGroup);

    if (!label) {
      const isEnemyBase = def.id === 'brimstone';
      const labelText = isEnemyBase
        ? `${def.name} · Enemy Main Base · ${def.gravityRatio.toFixed(2)}g`
        : `${def.name} · ${def.gravityRatio.toFixed(2)}g`;
      label = new FLAT.TextSprite(
        new FLAT.TextTexture(labelText, { color: isEnemyBase ? '#fb4d6d' : pal.radar })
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
    atmoMat,
    innerAtmoMat,
    surfaceProps,
    miningNodes,
    miningProfile,
    ensureDetails: buildDetails,
    syncMiningNodeVisual,
    updateMiningRespawns,
    update(dt, playerDist) {
      // Sync orbital position, axial spin, ocean clock, and starward light direction each frame
      group.position.set(def.position.x, def.position.y, def.position.z);
      spinGroup.rotation.y = def.spinAngle || 0;
      waterElapsed += Math.min(Math.max(Number(dt) || 0, 0), 0.1);
      computeLocalSunDir(def, sunDir, _sunTmp);
      planetSunUniform.value.copy(_sunTmp);
      waterMat.uniforms.uTime.value = waterElapsed;
      waterMat.uniforms.uSunDir.value.copy(_sunTmp);
      atmoMat.uniforms.uSun.value.copy(_sunTmp);
      innerAtmoMat.uniforms.uSun.value.copy(_sunTmp);

      // Lazily swap in high-resolution terrain (detail 32) on approach so walking matches mountains exactly
      const wantHiRes = playerDist < def.atmoRadius * 1.65;
      if (wantHiRes && !hiResGround) {
        hiResGround = new THREE.Mesh(buildTerrainGeo(def, 32), groundMat);
        hiResGround.castShadow = true;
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
        if (detailGroup.visible && clouds && cloudData) {
          for (let i = 0; i < cloudData.length; i += 1) {
            const c = cloudData[i];
            c.p.applyAxisAngle(c.axis, c.speed * dt);
            const t = anyTangent(c.p);
            clouds.setMatrixAt(i, standMatrix(c.p, t, c.alt, c.scale, _m4));
          }
          clouds.instanceMatrix.needsUpdate = true;
        }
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
      item.update(dt, d);
      if (item.miningNodes.length > 0) {
        item.updateMiningRespawns(now);
      }
    }
  }
}
