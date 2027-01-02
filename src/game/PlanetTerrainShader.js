/*
 * Procedural 3D planet terrain micro-relief & Rayleigh/Mie atmosphere shaders
 * for nostrSpace (pure three@0.188.0 WebGLRenderer).
 *
 * 3D fractal/ridged bump normal perturbation, smooth elevation/slope biome
 * blending, shoreline/snow transitions, and Rayleigh/Mie atmospheric limb
 * scattering inspired by and adapted from:
 *   threejs-procedural-planets
 *   Copyright (c) Dan Greenheck — MIT License
 *   https://github.com/dgreenheck/threejs-procedural-planets
 */
import * as THREE from 'three';

function resolveUniform(input, fallbackValue) {
  if (input && typeof input === 'object' && 'value' in input) {
    return input;
  }
  return { value: input !== undefined ? input : fallbackValue };
}

function isVolcanicPalette(pal) {
  if (!pal) return false;
  return pal.name === 'Volcanic' || pal.water === 0xff5a1f || pal.water === 0xff6a1a;
}

function getBiomeTerrainProfile(def) {
  const pal = def?.palette || {};
  const radius = Number.isFinite(def?.radius) && def.radius > 0 ? def.radius : 24;
  const water = Number.isFinite(def?.water) ? def.water : -0.38;
  const seed = Number.isFinite(def?.seed) ? def.seed : 1;
  const hScale = radius / 26;
  const volcanic = isVolcanicPalette(pal);
  const name = pal.name || 'Meadow';

  let ridgeStrength = 0.58;
  let grainStrength = 0.44;
  let duneStrength = 0.16;
  let snowStart = 3.1 * hScale;
  let snowStrength = 0.52;
  let wetSandStrength = volcanic ? 0.0 : 0.85;

  if (name === 'Desert') {
    ridgeStrength = 0.46;
    grainStrength = 0.52;
    duneStrength = 0.88;
    snowStart = 99.0;
    snowStrength = 0.0;
    wetSandStrength = 0.65;
  } else if (name === 'Rust') {
    ridgeStrength = 0.72;
    grainStrength = 0.56;
    duneStrength = 0.48;
    snowStart = 3.8 * hScale;
    snowStrength = 0.28;
    wetSandStrength = 0.55;
  } else if (name === 'Glacier') {
    ridgeStrength = 0.64;
    grainStrength = 0.36;
    duneStrength = 0.32;
    snowStart = 0.8 * hScale;
    snowStrength = 0.78;
    wetSandStrength = 0.45;
  } else if (volcanic) {
    ridgeStrength = 0.82;
    grainStrength = 0.62;
    duneStrength = 0.08;
    snowStart = 99.0;
    snowStrength = 0.0;
    wetSandStrength = 0.0;
  } else if (name === 'Amethyst') {
    ridgeStrength = 0.68;
    grainStrength = 0.48;
    duneStrength = 0.18;
    snowStart = 3.2 * hScale;
    snowStrength = 0.44;
    wetSandStrength = 0.72;
  } else if (name === 'Oceanic') {
    ridgeStrength = 0.48;
    grainStrength = 0.38;
    duneStrength = 0.26;
    snowStart = 3.4 * hScale;
    snowStrength = 0.42;
    wetSandStrength = 0.96;
  }

  return {
    radius,
    water,
    hScale,
    seedOffset: new THREE.Vector3(
      ((seed * 17) % 97) * 0.37,
      ((seed * 31) % 89) * 0.41,
      ((seed * 53) % 83) * 0.29
    ),
    rockColor: new THREE.Color(pal.rock ?? 0x7b828a),
    sandColor: new THREE.Color(pal.sand ?? 0xe8cf94),
    peakColor: new THREE.Color(pal.peak ?? 0xedf2f7),
    ridgeStrength,
    grainStrength,
    duneStrength,
    snowStart,
    snowStrength,
    wetSandStrength,
    volcanic: volcanic ? 1.0 : 0.0,
  };
}

/**
 * Chains real-time 3D local-space multi-octave fractal/ridged bump normal
 * perturbation, rock micro-grain, wind-sculpted dune ripples, coastal wet-sand
 * specular sheen, high-altitude snow/frost transitions, and slope-based
 * rock/cliff exposure onto a Three.js MeshStandardMaterial or
 * CustomShaderMaterial.
 *
 * Preserves existing `onBeforeCompile` and `customProgramCacheKey` hooks so it
 * composes cleanly with `createRockyPlanetMaterial`, `applyPlanetDayNight`, and
 * `applyGlacierSnowShader`. Never modifies vertex positions so `planetHeight()`
 * walking and ship collision physics stay 100% exact.
 */
export function applyProceduralPlanetTerrain(
  material,
  def,
  { sunUniform, timeUniform } = {}
) {
  if (!material) return material;

  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  const profile = getBiomeTerrainProfile(def);

  const resolvedSun = resolveUniform(sunUniform, new THREE.Vector3(0.5, 0.7, 0.4).normalize());
  const resolvedTime = resolveUniform(timeUniform, 0);

  material.customProgramCacheKey = function () {
    const base = prevCacheKey ? prevCacheKey.call(this) : '';
    return `${base}_procedural-planet-terrain-v1`;
  };

  material.onBeforeCompile = function (shader, renderer) {
    if (prevOnBeforeCompile) prevOnBeforeCompile.call(this, shader, renderer);

    shader.uniforms.uTerrainSunDir = resolvedSun;
    shader.uniforms.uTerrainTime = resolvedTime;
    shader.uniforms.uTerrainRadius = { value: profile.radius };
    shader.uniforms.uTerrainWater = { value: profile.water };
    shader.uniforms.uTerrainHScale = { value: profile.hScale };
    shader.uniforms.uTerrainSeedOffset = { value: profile.seedOffset };
    shader.uniforms.uTerrainRockColor = { value: profile.rockColor };
    shader.uniforms.uTerrainSandColor = { value: profile.sandColor };
    shader.uniforms.uTerrainPeakColor = { value: profile.peakColor };
    shader.uniforms.uTerrainRidgeStrength = { value: profile.ridgeStrength };
    shader.uniforms.uTerrainGrainStrength = { value: profile.grainStrength };
    shader.uniforms.uTerrainDuneStrength = { value: profile.duneStrength };
    shader.uniforms.uTerrainSnowStart = { value: profile.snowStart };
    shader.uniforms.uTerrainSnowStrength = { value: profile.snowStrength };
    shader.uniforms.uTerrainWetSand = { value: profile.wetSandStrength };
    shader.uniforms.uTerrainIsVolcanic = { value: profile.volcanic };

    if (!shader.vertexShader.includes('varying vec3 vTerrainObjPos;')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTerrainObjPos;
          varying vec3 vTerrainObjNormal;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          // Read-only local coordinates (vertex positions untouched)
          vTerrainObjPos = transformed;
          vTerrainObjNormal = normalize(normal + vec3(1e-5));`
        );
    }

    if (!shader.fragmentShader.includes('uniform float uTerrainRadius;')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uTerrainSunDir;
        uniform float uTerrainTime;
        uniform float uTerrainRadius;
        uniform float uTerrainWater;
        uniform float uTerrainHScale;
        uniform vec3 uTerrainSeedOffset;
        uniform vec3 uTerrainRockColor;
        uniform vec3 uTerrainSandColor;
        uniform vec3 uTerrainPeakColor;
        uniform float uTerrainRidgeStrength;
        uniform float uTerrainGrainStrength;
        uniform float uTerrainDuneStrength;
        uniform float uTerrainSnowStart;
        uniform float uTerrainSnowStrength;
        uniform float uTerrainWetSand;
        uniform float uTerrainIsVolcanic;

        varying vec3 vTerrainObjPos;
        varying vec3 vTerrainObjNormal;

        // Fast scalar 3D value noise in [-1, 1] (single hash per corner, GPU-friendly)
        float _ptHash1(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float _ptNoise3(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          vec3 u = f * f * (3.0 - 2.0 * f);

          float n000 = _ptHash1(i);
          float n100 = _ptHash1(i + vec3(1.0, 0.0, 0.0));
          float n010 = _ptHash1(i + vec3(0.0, 1.0, 0.0));
          float n110 = _ptHash1(i + vec3(1.0, 1.0, 0.0));
          float n001 = _ptHash1(i + vec3(0.0, 0.0, 1.0));
          float n101 = _ptHash1(i + vec3(1.0, 0.0, 1.0));
          float n011 = _ptHash1(i + vec3(0.0, 1.0, 1.0));
          float n111 = _ptHash1(i + vec3(1.0, 1.0, 1.0));

          float nx00 = mix(n000, n100, u.x);
          float nx10 = mix(n010, n110, u.x);
          float nx01 = mix(n001, n101, u.x);
          float nx11 = mix(n011, n111, u.x);
          return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z) * 2.0 - 1.0;
        }

        // Fast single-pass procedural bump heightfield (macro ridges + meso grain + dunes + close micro-grain)
        float _ptTerrainBumpHeight(vec3 objPos, float closeWeight, float sandBand, float slopeMask, out float biomeN) {
          vec3 p = objPos + uTerrainSeedOffset;
          float invScale = 1.0 / max(uTerrainHScale, 0.25);

          float nMacro = _ptNoise3(p * (0.32 * invScale));
          biomeN = nMacro;
          float ridge = (1.0 - abs(nMacro));
          ridge = ridge * ridge * uTerrainRidgeStrength;

          float meso = _ptNoise3(p * (1.35 * invScale)) * uTerrainGrainStrength * (0.55 + 0.45 * slopeMask);

          float duneWave = sin((p.x * 2.8 + p.z * 2.1 - p.y * 0.9) * invScale + nMacro * 2.1);
          float dunes = (0.5 + 0.5 * duneWave) * (0.35 + 0.65 * closeWeight)
                      * max(uTerrainDuneStrength, sandBand * 0.62) * (1.0 - slopeMask * 0.75) * 0.34;

          float micro = closeWeight > 0.04
            ? _ptNoise3(p * (5.2 * invScale)) * 0.16 * uTerrainGrainStrength * closeWeight
            : 0.0;

          return ridge * 0.68 + meso * 0.44 + dunes + micro;
        }`
      );
    }

    if (!shader.fragmentShader.includes('_ptBumpStrength')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 _ptObjPos = vTerrainObjPos;
          vec3 _ptRadial = normalize(_ptObjPos + vec3(1e-5));
          vec3 _ptObjN = normalize(vTerrainObjNormal + vec3(1e-5));
          float _ptElev = length(_ptObjPos) - uTerrainRadius;
          float _ptAboveWater = _ptElev - uTerrainWater;
          float _ptSlope = 1.0 - clamp(dot(_ptRadial, _ptObjN), 0.0, 1.0);

          float _ptViewDist = length(vViewPosition);
          float _ptCloseWeight = smoothstep(uTerrainRadius * 3.0, uTerrainRadius * 0.35, _ptViewDist);
          float _ptOrbitFade = smoothstep(uTerrainRadius * 24.0, uTerrainRadius * 2.2, _ptViewDist);

          float _ptBiomeNoise = 0.0;
          float _ptSandApprox = 1.0 - smoothstep(-0.08 * uTerrainHScale, 0.68 * uTerrainHScale, _ptAboveWater);
          float _ptCliffApprox = smoothstep(0.14, 0.44, _ptSlope);
          float _ptH0 = _ptTerrainBumpHeight(_ptObjPos, _ptCloseWeight, _ptSandApprox, _ptCliffApprox, _ptBiomeNoise);

          float _ptCliffMask = smoothstep(0.14, 0.44, _ptSlope + _ptBiomeNoise * 0.05);
          float _ptSandBand = 1.0 - smoothstep(-0.08 * uTerrainHScale, 0.68 * uTerrainHScale, _ptAboveWater + _ptBiomeNoise * 0.14 * uTerrainHScale);
          float _ptWetBand = (1.0 - smoothstep(-0.06 * uTerrainHScale, 0.34 * uTerrainHScale, _ptAboveWater + _ptBiomeNoise * 0.06 * uTerrainHScale))
                           * smoothstep(-0.35 * uTerrainHScale, -0.02 * uTerrainHScale, _ptAboveWater)
                           * (1.0 - _ptCliffMask * 0.72)
                           * uTerrainWetSand;
          float _ptSnowMask = smoothstep(
            uTerrainSnowStart - 0.55 * uTerrainHScale,
            uTerrainSnowStart + 0.95 * uTerrainHScale,
            _ptElev + _ptBiomeNoise * 0.48 * uTerrainHScale
          ) * (1.0 - _ptCliffMask * 0.68) * uTerrainSnowStrength;

          // Single-pass hardware screen-space surface-gradient bump perturbation (40x faster than 4x 3D finite diff)
          float _ptBumpStrength = mix(0.12, 0.28, _ptCloseWeight) * (0.45 + 0.55 * _ptOrbitFade) * (1.0 - _ptWetBand * 0.48);
          vec3 _ptDPosX = dFdx(-vViewPosition);
          vec3 _ptDPosY = dFdy(-vViewPosition);
          vec3 _ptR1 = cross(_ptDPosY, normal);
          vec3 _ptR2 = cross(normal, _ptDPosX);
          float _ptDet = dot(_ptDPosX, _ptR1);
          vec3 _ptSurfGrad = sign(_ptDet) * (dFdx(_ptH0) * _ptR1 + dFdy(_ptH0) * _ptR2);
          normal = normalize(max(abs(_ptDet), 1e-6) * normal - _ptBumpStrength * _ptSurfGrad);

          float _ptCavity = clamp(0.88 + _ptH0 * 0.24, 0.78, 1.12);
          diffuseColor.rgb *= mix(1.0, _ptCavity, 0.45 + 0.40 * _ptCloseWeight);

          vec3 _ptCliffTint = uTerrainRockColor * mix(0.82, 1.10, clamp(_ptH0, 0.0, 1.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, _ptCliffTint, _ptCliffMask * 0.52);

          if (uTerrainIsVolcanic < 0.5 && _ptWetBand > 0.005) {
            vec3 _ptWetSandColor = mix(diffuseColor.rgb, uTerrainSandColor, 0.45) * 0.64;
            diffuseColor.rgb = mix(diffuseColor.rgb, _ptWetSandColor, _ptWetBand * 0.78);
            roughnessFactor = mix(roughnessFactor, 0.19, _ptWetBand * 0.85);
          } else if (uTerrainIsVolcanic > 0.5 && _ptSandBand > 0.05) {
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.74, _ptSandBand * 0.42);
            roughnessFactor = mix(roughnessFactor, 0.58, _ptSandBand * 0.35);
          }

          if (_ptSnowMask > 0.005) {
            diffuseColor.rgb = mix(diffuseColor.rgb, uTerrainPeakColor, _ptSnowMask * 0.68);
            roughnessFactor = mix(roughnessFactor, 0.62, _ptSnowMask * 0.55);
          }

          roughnessFactor = clamp(mix(roughnessFactor, 0.92, _ptCliffMask * 0.32), 0.12, 1.0);
        }`
      );
    }
  };

  material.needsUpdate = true;
  return material;
}

// ---------------------------------------------------------------------------
// Rayleigh + Mie Limb-Scattering Outer Planet Atmosphere Shader
// ---------------------------------------------------------------------------

const PLANET_ATMO_VERT = /* glsl */ `
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;

  void main() {
    vLocalDir = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vec4 mvPos = viewMatrix * worldPos;
    vViewNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PLANET_ATMO_FRAG = /* glsl */ `
  uniform vec3 c;
  uniform vec3 uSun;
  uniform float k;
  uniform vec3 uSunsetColor;
  uniform float uRayleighStrength;
  uniform float uMieStrength;
  uniform float uMieG;
  uniform float uDensity;

  varying vec3 vLocalDir;
  varying vec3 vWorldPos;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;

  void main() {
    vec3 N = normalize(vLocalDir);
    vec3 L = normalize(uSun);
    vec3 V = normalize(cameraPosition - vWorldPos);

    // BackSide shell limb thickness (0 at outer edge, 1 toward inner limb behind planet)
    float ndotv = clamp(-dot(normalize(vViewNormal), normalize(vViewDir)), 0.0, 1.0);

    // Crisp horizon glow rim + soft exponential exosphere halo
    float opticalDepth = 1.0 - exp(-ndotv * uDensity);
    float innerRim = pow(max(ndotv, 0.0001), 3.1);
    float outerHalo = pow(max(ndotv, 0.0001), 1.65);
    float limbProfile = mix(outerHalo, innerRim, 0.56) * (0.52 + 0.48 * opticalDepth);

    // Solar terminator alignment around the sphere
    float sunDot = dot(N, L);
    float dayAmt = smoothstep(-0.32, 0.38, sunDot);
    float twX = (sunDot + 0.03) * 4.5;
    float twilight = exp(-(twX * twX));

    // Rayleigh scattering phase: 3/4 * (1 + cos^2(theta))
    float cosTheta = dot(-V, L);
    float rayleighPhase = 0.75 * (1.0 + cosTheta * cosTheta);

    // Henyey-Greenstein Mie forward-scattering halo (bright solar crescent when backlit)
    float g = uMieG;
    float g2 = g * g;
    float mieDenom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.055);
    float miePhase = (1.0 - g2) / (12.5663706 * pow(mieDenom, 1.5));
    float mieHalo = clamp(miePhase * 0.52, 0.0, 2.2) * uMieStrength * smoothstep(-0.42, 0.25, sunDot);

    // Wavelength-shifted day Rayleigh glow -> warm sunset reddening at terminator -> faint night airglow
    vec3 zenithScatter = mix(c, c * vec3(0.76, 0.90, 1.18), 0.32);
    vec3 horizonScatter = mix(c, vec3(0.95, 0.98, 1.0), 0.22);
    vec3 rayleighCol = mix(zenithScatter, horizonScatter, innerRim) * rayleighPhase * uRayleighStrength;

    vec3 twilightCol = mix(uSunsetColor, vec3(1.0, 0.62, 0.26), innerRim * 0.55);
    vec3 nightAirglow = c * vec3(0.32, 0.46, 0.78) * 0.14;
    vec3 mieTint = mix(uSunsetColor, vec3(1.0, 0.94, 0.82), 0.52 + 0.38 * dayAmt);

    vec3 scatterCol = mix(nightAirglow, rayleighCol, dayAmt);
    scatterCol = mix(scatterCol, twilightCol * (0.95 + 0.45 * rayleighPhase), twilight * 0.78);
    scatterCol += mieTint * mieHalo * (0.45 + 0.55 * outerHalo);

    // Crisp horizon highlight along the sunlit & twilight limb
    float sunVisibility = 0.06 + 0.94 * dayAmt + twilight * 0.38;
    float alpha = clamp(
      (limbProfile * 1.18 * sunVisibility + mieHalo * outerHalo * 0.34) * k,
      0.0,
      1.0
    );

    gl_FragColor = vec4(scatterCol, alpha);
  }
`;

/**
 * Creates an upgraded Rayleigh + Mie limb-scattering outer atmosphere
 * ShaderMaterial inspired by `dgreenheck/threejs-procedural-planets`, with
 * physically plausible twilight/sunset reddening, forward-scattered solar halo,
 * and crisp horizon glow.
 */
export function createPlanetAtmosphereMaterial(def, sunUniform) {
  const pal = def?.palette || {};
  const horizonColor = new THREE.Color(pal.horizon ?? 0x7fd8ff);
  const volcanic = isVolcanicPalette(pal);

  const sunsetColor = volcanic
    ? new THREE.Color(0xff521b)
    : pal.name === 'Amethyst'
      ? new THREE.Color(0xff6b9d)
      : pal.name === 'Glacier'
        ? new THREE.Color(0xff8e6e)
        : new THREE.Color(0xff682b);

  const resolvedSun = resolveUniform(sunUniform, new THREE.Vector3(0.5, 0.7, 0.4).normalize());

  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      c: { value: horizonColor },
      uSun: resolvedSun,
      k: { value: 1.05 },
      uSunsetColor: { value: sunsetColor },
      uRayleighStrength: { value: volcanic ? 1.08 : 1.16 },
      uMieStrength: { value: volcanic ? 0.85 : 0.72 },
      uMieG: { value: 0.76 },
      uDensity: { value: volcanic ? 2.6 : 2.2 },
    },
    vertexShader: PLANET_ATMO_VERT,
    fragmentShader: PLANET_ATMO_FRAG,
  });
}
