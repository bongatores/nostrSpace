/**
 * Procedural object-space surface micro-detail shader patch for NostrSpace.
 *
 * Inspired by Plastic Jungle's analytic `tSlope`/`tNoise` distance-faded detail
 * (zero texture memory, zero aliasing at distance), tuned for hard-surface
 * sci-fi materials: satin ceramic armor, painted aerospace metal, brushed
 * titanium, carbon composite, technical polymer, and alien mineral rock.
 */
import * as THREE from 'three';
import { chainShader, injectTurnBasis, injectVaryingVec3 } from './shaderChain.js';

const GFX_NOISE_GLSL = /* glsl */ `
#ifndef NOSTR_GFX_NOISE
#define NOSTR_GFX_NOISE
float _gfxHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.23, 0.37));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float _gfxNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(_gfxHash(i), _gfxHash(i + vec3(1.0, 0.0, 0.0)), u.x),
      mix(_gfxHash(i + vec3(0.0, 1.0, 0.0)), _gfxHash(i + vec3(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(_gfxHash(i + vec3(0.0, 0.0, 1.0)), _gfxHash(i + vec3(1.0, 0.0, 1.0)), u.x),
      mix(_gfxHash(i + vec3(0.0, 1.0, 1.0)), _gfxHash(i + vec3(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}
vec3 _gfxSlope(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  vec3 u = f * f * (3.0 - 2.0 * f);
  vec3 du = 6.0 * f * (1.0 - f);
  float a = _gfxHash(i);
  float b = _gfxHash(i + vec3(1.0, 0.0, 0.0));
  float c = _gfxHash(i + vec3(0.0, 1.0, 0.0));
  float d = _gfxHash(i + vec3(1.0, 1.0, 0.0));
  float e = _gfxHash(i + vec3(0.0, 0.0, 1.0));
  float g = _gfxHash(i + vec3(1.0, 0.0, 1.0));
  float h = _gfxHash(i + vec3(0.0, 1.0, 1.0));
  float k = _gfxHash(i + vec3(1.0, 1.0, 1.0));
  return du * vec3(
    mix(mix(b - a, d - c, u.y), mix(g - e, k - h, u.y), u.z),
    mix(mix(c - a, d - b, u.x), mix(h - e, k - g, u.x), u.z),
    mix(mix(e - a, g - b, u.x), mix(h - c, k - d, u.x), u.y)
  );
}
vec3 _gfxPerturbNormal(vec3 n, vec3 grad) {
  return normalize(n - (grad - n * dot(grad, n)));
}
#endif
`;

export const SURFACE_DETAIL_PRESETS = Object.freeze({
  ceramic: Object.freeze({
    grainScale: [16.0, 16.0, 16.0],
    bumpStrength: 0.045,
    roughVar: 0.14,
    albedoVar: 0.045,
    rimIntensity: 0.24,
    rimPower: 3.1,
    fadeNear: 6.0,
    fadeFar: 36.0,
  }),
  paintedMetal: Object.freeze({
    grainScale: [12.0, 12.0, 12.0],
    bumpStrength: 0.06,
    roughVar: 0.18,
    albedoVar: 0.065,
    rimIntensity: 0.26,
    rimPower: 3.0,
    fadeNear: 6.0,
    fadeFar: 42.0,
  }),
  brushedMetal: Object.freeze({
    grainScale: [6.0, 26.0, 6.0],
    bumpStrength: 0.075,
    roughVar: 0.2,
    albedoVar: 0.055,
    rimIntensity: 0.3,
    rimPower: 2.8,
    fadeNear: 5.0,
    fadeFar: 34.0,
  }),
  carbon: Object.freeze({
    grainScale: [28.0, 28.0, 28.0],
    bumpStrength: 0.065,
    roughVar: 0.15,
    albedoVar: 0.07,
    rimIntensity: 0.22,
    rimPower: 3.2,
    fadeNear: 4.5,
    fadeFar: 28.0,
  }),
  polymer: Object.freeze({
    grainScale: [24.0, 24.0, 24.0],
    bumpStrength: 0.055,
    roughVar: 0.16,
    albedoVar: 0.04,
    rimIntensity: 0.22,
    rimPower: 3.0,
    fadeNear: 4.5,
    fadeFar: 28.0,
  }),
  mineral: Object.freeze({
    grainScale: [7.5, 7.5, 7.5],
    bumpStrength: 0.18,
    roughVar: 0.18,
    albedoVar: 0.14,
    rimIntensity: 0.1,
    rimPower: 3.4,
    fadeNear: 8.0,
    fadeFar: 65.0,
  }),
});

/**
 * Applies distance-faded procedural surface variation (albedo grain, roughness
 * micro-variation, analytic normal perturbation, and subtle sci-fi edge rim)
 * using shared uniforms so materials with different colors/settings reuse one
 * compiled WebGL shader program.
 */
export function applySurfaceDetail(
  material,
  {
    mode = 'paintedMetal',
    rimColor = 0x93c5fd,
    rimIntensity = null,
    bumpStrength = null,
    roughVar = null,
    albedoVar = null,
    enableBump = true,
  } = {}
) {
  if (!material) return material;

  const preset = SURFACE_DETAIL_PRESETS[mode] || SURFACE_DETAIL_PRESETS.paintedMetal;
  const resolvedRimColor = new THREE.Color(rimColor);
  const resolvedRimInt = rimIntensity != null ? rimIntensity : preset.rimIntensity;
  const resolvedBump = enableBump
    ? bumpStrength != null
      ? bumpStrength
      : preset.bumpStrength
    : 0;
  const resolvedRoughVar = roughVar != null ? roughVar : preset.roughVar;
  const resolvedAlbedoVar = albedoVar != null ? albedoVar : preset.albedoVar;
  const scaleVec = new THREE.Vector3(...preset.grainScale);
  const key = enableBump ? 'gfxDetailBump' : 'gfxDetailLite';

  return chainShader(material, key, (shader) => {
    shader.uniforms.uGfxGrainScale = { value: scaleVec };
    shader.uniforms.uGfxBumpStrength = { value: resolvedBump };
    shader.uniforms.uGfxRoughVar = { value: resolvedRoughVar };
    shader.uniforms.uGfxAlbedoVar = { value: resolvedAlbedoVar };
    shader.uniforms.uGfxRimColor = { value: resolvedRimColor };
    shader.uniforms.uGfxRimIntensity = { value: resolvedRimInt };
    shader.uniforms.uGfxRimPower = { value: preset.rimPower };
    shader.uniforms.uGfxFade = { value: new THREE.Vector2(preset.fadeNear, preset.fadeFar) };

    injectVaryingVec3(shader, 'vGfxObjPos', 'position');
    if (enableBump) {
      injectTurnBasis(shader);
    }

    if (!shader.fragmentShader.includes('uniform vec3 uGfxGrainScale;')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        ${GFX_NOISE_GLSL}
        uniform vec3 uGfxGrainScale;
        uniform float uGfxBumpStrength;
        uniform float uGfxRoughVar;
        uniform float uGfxAlbedoVar;
        uniform vec3 uGfxRimColor;
        uniform float uGfxRimIntensity;
        uniform float uGfxRimPower;
        uniform vec2 uGfxFade;`
      );
    }

    if (!shader.fragmentShader.includes('_gfxMacroN')) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float _gfxMacroN = _gfxNoise(vGfxObjPos * (uGfxGrainScale * 0.24) + vec3(1.7, 3.1, 5.3));
          diffuseColor.rgb *= (1.0 + (_gfxMacroN - 0.5) * 2.0 * uGfxAlbedoVar);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor * (1.0 + (_gfxMacroN - 0.5) * 2.0 * uGfxRoughVar), 0.06, 0.98);`
        );

      if (enableBump) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          if (uGfxBumpStrength > 0.001) {
            float _gfxDist = length(vViewPosition);
            float _gfxNearFade = smoothstep(uGfxFade.y, uGfxFade.x, _gfxDist);
            if (_gfxNearFade > 0.01) {
              vec3 _gfxG = _gfxSlope(vGfxObjPos * uGfxGrainScale) * (uGfxBumpStrength * _gfxNearFade);
              normal = _gfxPerturbNormal(normal, vGfxTurn * _gfxG);
            }
          }`
        );
      }

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `if (uGfxRimIntensity > 0.001) {
          float _gfxNdV = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
          float _gfxRim = pow(max(1.0 - _gfxNdV, 0.0001), uGfxRimPower);
          outgoingLight += uGfxRimColor * _gfxRim * uGfxRimIntensity;
        }
        #include <opaque_fragment>`
      );
    }
  });
}
