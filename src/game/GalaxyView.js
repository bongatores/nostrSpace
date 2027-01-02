import * as THREE from 'three';
import { GALAXY_LAYOUT } from './galaxy.js';
import {
  createBlackHoleDiskMaterial,
  createBlackHoleHaloMaterial,
  createRelativisticJetMaterial,
} from './BlackHoleShader';

const _cosTmp = new THREE.Vector3();

/** Deterministic fast PRNG (Mulberry32) so galaxy geometry is stable across runs. */
function createRng(seed = 2026) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Converts a hex number, CSS string, or THREE.Color to a canonical `#rrggbb` string. */
function toCssHex(color) {
  return `#${new THREE.Color(color).getHexString()}`;
}

/** Builds a soft 128x128 radial glow texture for stars, coronas, and Keplerian streams. */
function makeGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    grad.addColorStop(0.16, 'rgba(255,255,255,0.88)');
    grad.addColorStop(0.4, 'rgba(225,240,255,0.42)');
    grad.addColorStop(0.7, 'rgba(175,210,255,0.11)');
    grad.addColorStop(1.0, 'rgba(0,0,0,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Builds a soft organic 128x128 nebula puff texture that fades cleanly to 0 before edges. */
function makeDustTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const lobes = [
      { x: 64, y: 64, r: 58, a0: 0.44, a1: 0.16 },
      { x: 52, y: 58, r: 40, a0: 0.24, a1: 0.08 },
      { x: 78, y: 68, r: 38, a0: 0.22, a1: 0.07 },
      { x: 60, y: 76, r: 34, a0: 0.18, a1: 0.05 },
      { x: 70, y: 49, r: 32, a0: 0.16, a1: 0.04 },
    ];
    for (const l of lobes) {
      const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
      g.addColorStop(0.0, `rgba(255,255,255,${l.a0})`);
      g.addColorStop(0.45, `rgba(220,232,255,${l.a1})`);
      g.addColorStop(1.0, 'rgba(0,0,0,0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function getViewportPointScale() {
  if (typeof window === 'undefined') return 400;
  const h = Math.max(1, window.innerHeight || 720);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  return h * dpr * 0.5;
}

// -----------------------------------------------------------------------------
// Shaders (GLSL ES 1.00 compatible for WebGL1/WebGL2 via Three.js 0.171)
// All smoothstep calls strictly satisfy edge0 < edge1.
// -----------------------------------------------------------------------------

const SKY_DOME_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    // Pin just inside far plane so sky never clips regardless of camera.far
    gl_Position = vec4(clip.xy, clip.w * 0.999999, clip.w);
  }
`;

const SKY_DOME_FRAG = /* glsl */ `
  varying vec3 vDir;
  uniform float uTime;

  float hash31(vec3 p) {
    return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
  }

  vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
  }

  float starLayer(vec3 d, float scale, float threshold, float size, float twinkleSpeed, out vec3 tint) {
    vec3 g = d * scale;
    vec3 cell = floor(g);
    vec3 local = fract(g);
    vec3 h = hash33(cell);
    float keep = step(threshold, h.x);
    // Independent hash for center so stars distribute across the cell and never clip borders
    vec3 cHash = hash33(cell + vec3(19.37, 43.13, 7.91));
    vec3 center = 0.26 + 0.48 * cHash;
    float dist = length(local - center);
    float core = 1.0 - smoothstep(0.0, size, dist);
    core = core * core;
    float twinkle = 0.72 + 0.28 * sin(uTime * twinkleSpeed + h.y * 62.8318);
    // Spectral mix: ice-blue, pure white, warm amber, faint amethyst
    vec3 cool = vec3(0.55, 0.78, 1.0);
    vec3 warm = vec3(1.0, 0.80, 0.52);
    vec3 violet = vec3(0.76, 0.62, 1.0);
    tint = mix(cool, warm, smoothstep(0.25, 0.85, h.z));
    tint = mix(tint, violet, step(0.88, h.y) * 0.45);
    return keep * core * twinkle;
  }

  void main() {
    vec3 d = normalize(vDir);

    // Rich deep-space linear gradient (converts to obsidian-indigo in sRGB)
    float elev = smoothstep(-0.65, 0.85, d.y);
    vec3 voidLow = vec3(0.0007, 0.0010, 0.0030);
    vec3 voidMid = vec3(0.0016, 0.0022, 0.0072);
    vec3 voidHigh = vec3(0.0026, 0.0028, 0.0108);
    vec3 col = mix(voidLow, voidMid, smoothstep(0.0, 0.52, elev));
    col = mix(col, voidHigh, smoothstep(0.42, 1.0, elev));

    // Tilted extragalactic cosmic dust band for subtle depth and orientation cues
    vec3 bandAxis = normalize(vec3(0.32, 0.89, -0.32));
    float planeDist = abs(dot(d, bandAxis));
    float band = exp(-planeDist * planeDist * 14.0);
    float n1 = noise3(d * 4.2);
    float n2 = noise3(d * 9.5 + vec3(3.1, 1.7, 5.4));
    float wisp = smoothstep(0.28, 0.86, n1 * 0.65 + n2 * 0.35);
    float rift = smoothstep(0.44, 0.78, noise3(d * 7.2 + vec3(8.2, -2.4, 1.9))) * exp(-planeDist * planeDist * 48.0);
    vec3 bandViolet = vec3(0.0052, 0.0028, 0.0145);
    vec3 bandCyan = vec3(0.0018, 0.0068, 0.0135);
    vec3 bandWarm = vec3(0.0075, 0.0040, 0.0022);
    vec3 bandCol = mix(bandViolet, bandCyan, smoothstep(0.32, 0.74, n2));
    bandCol = mix(bandCol, bandWarm, smoothstep(0.68, 0.96, n1) * 0.45);
    col += band * wisp * bandCol * (1.0 - rift * 0.55);

    // Subtle deep-field magenta/blue cloud patches off-plane
    float patchN = smoothstep(0.58, 0.92, noise3(d * 2.8 + vec3(-4.0, 2.3, 6.1)));
    col += patchN * vec3(0.0026, 0.0014, 0.0058);

    // 3-scale crisp procedural twinkling starfield (sparse, deep-space feel)
    vec3 t1, t2, t3;
    float s1 = starLayer(d, 260.0, 0.987, 0.24, 1.05, t1);
    float s2 = starLayer(d, 155.0, 0.993, 0.22, 1.65, t2);
    float s3 = starLayer(d, 82.0,  0.997, 0.19, 2.15, t3);
    col += s1 * t1 * 0.42;
    col += s2 * t2 * 0.92;
    col += s3 * t3 * 1.45;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const DISTANT_GALAXY_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DISTANT_GALAXY_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uType;
  uniform float uTilt;
  uniform float uArms;
  uniform float uBrightness;
  uniform float uSeed;
  uniform vec3 uCoreColor;
  uniform vec3 uArmColor;
  uniform vec3 uKnotColor;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += amp * vnoise(p);
      p = rot * p * 2.04 + vec2(11.3, 7.1);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 0.98) discard;

    float edgeFade = 1.0 - smoothstep(0.66, 0.96, r);
    float shimmer = 0.94 + 0.06 * sin(uTime * 0.45 + uSeed * 6.2831);
    float bright = uBrightness * shimmer;

    vec3 outCol = vec3(0.0);
    float outAlpha = 0.0;

    if (uType < 0.5) {
      // Type 0: Grand-design logarithmic spiral galaxy (Andromeda / Whirlpool)
      float tiltScale = clamp(abs(cos(uTilt)), 0.28, 1.0);
      vec2 pd = vec2(p.x, p.y / tiltScale);
      float dr = length(pd);
      float ang = atan(pd.y, pd.x + 1e-6);

      float wind = log(max(dr, 0.04)) * 3.85;
      float warp = (fbm3(pd * 3.1 + vec2(uSeed * 3.7, uSeed * 1.9)) - 0.5) * 0.92;
      float armCount = max(2.0, uArms);
      float armPhase = ang * armCount - wind + warp;
      float armRidge = pow(max(0.0001, 0.5 + 0.5 * cos(armPhase)), 2.8);
      float spur = pow(max(0.0001, 0.5 + 0.5 * cos(ang * armCount * 2.0 - wind * 1.15 + warp * 1.4)), 4.2) * 0.34;
      float clump = fbm3(pd * 7.8 + vec2(uSeed * 2.3, -uSeed * 4.1));

      float diskEnv = exp(-dr * 2.8) * smoothstep(0.04, 0.18, dr) * (1.0 - smoothstep(0.62, 0.92, dr));
      float innerDust = pow(max(0.0001, 0.5 + 0.5 * cos(armPhase + 0.68)), 5.0) * diskEnv;
      float armGlow = (armRidge * (0.58 + 0.80 * clump) + spur * clump) * diskEnv * (1.0 - innerDust * 0.52);
      float knots = pow(max(0.0001, armRidge), 5.0) * smoothstep(0.47, 0.80, clump) * diskEnv * 1.45;

      float bulgeR = length(vec2(p.x, p.y / mix(tiltScale, 1.0, 0.68)));
      float bulge = exp(-bulgeR * 6.5) * 0.65 + exp(-bulgeR * 18.0) * 0.95;
      float haze = exp(-dr * 2.25) * (1.0 - smoothstep(0.45, 0.94, dr)) * 0.14;

      outCol = (uCoreColor * bulge + uArmColor * (armGlow * 1.1 + haze) + uKnotColor * knots) * bright;
      float lum = max(outCol.r, max(outCol.g, outCol.b));
      outAlpha = edgeFade * smoothstep(0.002, 0.06, lum);
    } else if (uType < 1.5) {
      // Type 1: Barred spiral galaxy (NGC 1300 / Milky Way)
      float tiltScale = clamp(abs(cos(uTilt)), 0.30, 1.0);
      vec2 pd = vec2(p.x, p.y / tiltScale);
      float dr = length(pd);
      float ang = atan(pd.y, pd.x + 1e-6);

      float barLen = 0.24;
      vec2 bp = vec2(max(abs(pd.x) - barLen, 0.0), pd.y * 1.8);
      float bar = exp(-length(bp) * 11.2) * 0.68;
      float ringD = (dr - 0.27) / 0.062;
      float innerRing = exp(-ringD * ringD) * 0.32;

      float armStart = smoothstep(0.16, 0.33, dr);
      float wind = log(max(dr / 0.26, 0.20)) * 3.25;
      float warp = (fbm3(pd * 3.0 + vec2(uSeed * 2.9, -uSeed * 1.4)) - 0.5) * 0.78;
      float armRidge = pow(max(0.0001, 0.5 + 0.5 * cos((ang - 0.16) * 2.0 - wind + warp)), 3.0);
      float clump = fbm3(pd * 8.2 + vec2(uSeed * 4.7, uSeed * 2.2));
      float armEnv = armStart * exp(-dr * 2.7) * (1.0 - smoothstep(0.60, 0.92, dr));
      float armGlow = armRidge * armEnv * (0.56 + 0.82 * clump);
      float ansae = exp(-length(vec2(abs(pd.x) - barLen, pd.y) * 9.5)) * 0.52;
      float knots = pow(max(0.0001, armRidge), 5.0) * smoothstep(0.45, 0.79, clump) * armEnv * 1.40 + ansae * 0.45;

      float bulgeR = length(vec2(p.x, p.y / mix(tiltScale, 1.0, 0.65)));
      float bulge = exp(-bulgeR * 7.4) * 0.62 + exp(-bulgeR * 18.5) * 0.92;
      float haze = exp(-dr * 2.35) * (1.0 - smoothstep(0.48, 0.94, dr)) * 0.12;

      outCol = (uCoreColor * (bulge + bar * 0.75) + uArmColor * (armGlow * 1.15 + innerRing * 0.65 + haze) + uKnotColor * knots) * bright;
      float lum = max(outCol.r, max(outCol.g, outCol.b));
      outAlpha = edgeFade * smoothstep(0.002, 0.06, lum);
    } else if (uType < 2.5) {
      // Type 2: Edge-on disk with glowing bulge & dark absorbing dust lane (Sombrero / Needle)
      // Rendered with NormalBlending so the dark dust lane occludes both bulge & sky stars.
      float diskX = exp(-pow(max(abs(p.x) / 0.62, 0.0001), 2.1));
      float diskY = exp(-pow(max(abs(p.y) / 0.062, 0.0001), 1.55));
      float texN = fbm3(vec2(p.x * 10.5 + uSeed * 3.1, p.y * 22.0 - uSeed));
      float disk = diskX * diskY * (0.82 + 0.36 * texN);
      float flare = diskX * exp(-pow(max(abs(p.y) / 0.15, 0.0001), 1.4)) * 0.24;

      float bulgeR = length(vec2(p.x, p.y * 2.15));
      float bulge = exp(-bulgeR * 4.8) * 0.72 + exp(-bulgeR * 14.2) * 1.05;

      float dustNoise = fbm3(vec2(p.x * 9.5 + uSeed, p.y * 28.0 - uSeed * 0.7));
      float dustY = p.y + 0.008 + (dustNoise - 0.5) * 0.022;
      float dustBand = exp(-pow(max(abs(dustY) / 0.028, 0.0001), 2.05)) * exp(-pow(max(abs(p.x) / 0.60, 0.0001), 2.6)) * (0.68 + 0.56 * dustNoise);
      float rimD = (abs(dustY) - 0.032) / 0.015;
      float knotRim = exp(-rimD * rimD) * diskX * smoothstep(0.50, 0.82, dustNoise) * 0.80;

      vec3 lightCol = (uCoreColor * bulge + uArmColor * (disk * 1.05 + flare) + uKnotColor * knotRim) * bright * edgeFade;
      float lightAlpha = clamp((bulge * 0.82 + disk * 0.90 + flare + knotRim * 0.60) * edgeFade * min(bright, 1.35), 0.0, 1.0);
      float dustOcc = clamp(pow(max(0.0001, dustBand), 0.82) * 1.18 * edgeFade, 0.0, 0.97);

      outCol = lightCol * (1.0 - dustOcc) + vec3(0.0005, 0.0006, 0.0018) * dustOcc;
      outAlpha = max(lightAlpha, dustOcc * 0.92);
      gl_FragColor = vec4(outCol, outAlpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    } else {
      // Type 3: Soft luminous elliptical galaxy (M87 / Virgo Cluster)
      float er = length(vec2(p.x, p.y * 1.36));
      float halo = exp(-pow(max(er * 3.15, 0.0001), 0.78)) * 0.62;
      float core = exp(-er * 11.8) * 0.92;
      float mottling = (fbm3(p * 12.5 + uSeed * 4.3) - 0.5) * 0.14 * halo;
      vec3 envCol = mix(uArmColor, uKnotColor, smoothstep(0.18, 0.62, er) * 0.25);

      outCol = (uCoreColor * (core + halo * 0.62) + envCol * max(0.0, halo * 0.48 + mottling)) * bright;
      float lum = max(outCol.r, max(outCol.g, outCol.b));
      outAlpha = edgeFade * smoothstep(0.002, 0.05, lum);
    }

    outCol *= edgeFade;
    gl_FragColor = vec4(outCol, outAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SPIRAL_STARS_VERT = /* glsl */ `
  attribute vec3 color;
  attribute float aSize;
  attribute float aPhase;
  uniform float uTime;
  uniform float uScale;
  uniform float uRadius;
  varying vec3 vColor;
  varying float vTwinkle;
  varying float vNearFade;

  void main() {
    vColor = color;
    float r = length(position.xz);
    float normR = clamp((r - 28.0) / max(100.0, uRadius), 0.0, 1.0);
    // Gentle differential galactic swirl: faster near the core bulge, tapering out along arms
    float omega = mix(0.018, 0.0095, pow(max(0.0001, normR), 0.65));
    float d = omega * uTime;
    float c = cos(d);
    float s = sin(d);
    vec3 p = vec3(
      position.x * c - position.z * s,
      position.y,
      position.x * s + position.z * c
    );
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    float dist = max(1.0, -mvPosition.z);
    vNearFade = smoothstep(8.0, 32.0, dist);
    vTwinkle = 0.84 + 0.16 * sin(uTime * 1.9 + aPhase);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = clamp(aSize * 2.75 * (uScale / dist), 1.0, 14.0);
  }
`;

const SPIRAL_STARS_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vTwinkle;
  varying float vNearFade;

  void main() {
    vec4 tex = texture2D(uMap, gl_PointCoord);
    if (tex.a < 0.01) discard;
    gl_FragColor = vec4(vColor * tex.rgb * vTwinkle, tex.a * vNearFade * 0.68);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const ACCRETION_DISK_VERT = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ACCRETION_DISK_FRAG = /* glsl */ `
  varying vec2 vPos;
  uniform float uTime;
  uniform float uInner;
  uniform float uOuter;
  uniform vec3 uAccent;

  void main() {
    float r = length(vPos);
    float t = clamp((r - uInner) / max(0.001, uOuter - uInner), 0.0, 1.0);
    float ang = atan(vPos.y, vPos.x + 1e-6);

    float shear = log(max(r / max(0.001, uInner), 0.01)) * 11.5;
    float w1 = sin(ang * 4.0 - uTime * 3.4 + shear);
    float w2 = sin(ang * 9.0 - uTime * 5.2 + shear * 1.65);
    float swirl = 0.56 + 0.28 * w1 + 0.16 * w2;
    float rings = 0.78 + 0.22 * sin(t * 26.0 - uTime * 2.1);
    float doppler = 0.80 + 0.30 * cos(ang - 0.65);

    vec3 hot = vec3(1.0, 0.92, 0.66);
    vec3 amber = vec3(0.96, 0.36, 0.06);
    vec3 magenta = vec3(0.72, 0.10, 0.56);
    vec3 outer = mix(uAccent, magenta, 0.42);

    vec3 col = mix(hot, amber, smoothstep(0.0, 0.42, t));
    col = mix(col, outer, smoothstep(0.38, 0.95, t));

    float fadeIn = smoothstep(0.0, 0.14, t);
    float fadeOut = 1.0 - smoothstep(0.35, 1.0, t);
    float alpha = fadeIn * fadeOut * swirl * rings * 0.96;

    gl_FragColor = vec4(col * 1.38 * doppler, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const LENSING_HALO_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LENSING_HALO_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uIsCore;
  uniform vec3 uAccent;

  void main() {
    // Quad width = 7.6 * horizonRadius, so r = 1.0 matches the event horizon edge
    vec2 p = (vUv - 0.5) * 7.6;
    float r = length(p);
    if (r > 3.75) discard;

    float ang = atan(p.y, p.x + 1e-6);
    float invR = 1.0 / max(r, 0.0001);
    float poleWeight = pow(max(0.0001, abs(p.y) * invR), 1.52);
    float eqWeight = pow(max(0.0001, abs(p.x) * invR), 2.35);
    float doppler = 0.82 + 0.28 * cos(ang - 0.55);

    // 1. Pitch-black event horizon shadow cutout
    float shadowMask = 1.0 - smoothstep(0.94, 1.06, r);

    // 2. Razor-sharp Einstein photon ring + inner sub-ring
    float pD = (r - 1.05) / 0.052;
    float photonRing = exp(-pD * pD) * 1.72;
    float sD = (r - 1.17) / 0.095;
    float subRing = exp(-sD * sD) * 0.62;

    // 3. Warped upper & lower bent-light arches (Gargantua lensing signature)
    float archCenter = mix(1.08, 1.50, poleWeight);
    float archWidth = mix(0.11, 0.36, poleWeight);
    float aD = (r - archCenter) / archWidth;
    float archEnv = exp(-aD * aD) * smoothstep(0.98, 1.11, r);
    float topBoost = p.y >= 0.0 ? 1.24 : 0.80;
    float filaments = 0.62 + 0.38 * sin(ang * 7.0 - uTime * 2.55 + r * 8.5)
                    * (0.74 + 0.26 * sin(ang * 13.0 + uTime * 1.85 - r * 12.0));
    float bentArch = archEnv * poleWeight * topBoost * filaments * (1.06 + 0.26 * uIsCore);

    // 4. Equatorial flare bridging cleanly into the 3D accretion disk
    float eD = (r - 1.40) / 0.38;
    float eqGlow = exp(-eD * eD) * eqWeight * (0.55 + 0.45 * filaments) * 0.44;

    // 5. Outer refractive Einstein halo shimmer & caustic ring
    float shimmer = 0.72 + 0.28 * sin(ang * 5.0 + uTime * 1.45 - r * 3.0);
    float hD = (r - 1.62) / 0.64;
    float refractHalo = exp(-hD * hD) * (1.0 - smoothstep(1.2, 3.6, r)) * shimmer * 0.36;
    float cD = (r - 2.24) / 0.15;
    float outerCaustic = exp(-cD * cD) * shimmer * 0.18;

    vec3 whiteHot = vec3(1.0, 0.94, 0.78);
    vec3 amberGold = vec3(1.0, 0.42, 0.08);
    vec3 rimTint = mix(vec3(0.32, 0.56, 1.0), uAccent, 0.58);

    vec3 lightCol = vec3(0.0);
    lightCol += whiteHot * photonRing * doppler;
    lightCol += mix(whiteHot, amberGold, 0.52) * subRing * doppler;
    lightCol += mix(amberGold, whiteHot, 1.0 - smoothstep(1.08, 1.56, r)) * (bentArch * 1.38 + eqGlow) * doppler;
    lightCol += mix(amberGold, rimTint, smoothstep(1.32, 2.45, r)) * (refractHalo + outerCaustic);

    float lightAlpha = clamp(photonRing * 0.95 + subRing * 0.72 + bentArch * 0.92 + eqGlow * 0.65 + refractHalo + outerCaustic, 0.0, 1.0);
    float quadFade = 1.0 - smoothstep(2.90, 3.72, r);
    float outAlpha = max(shadowMask, lightAlpha) * quadFade;
    vec3 outCol = mix(lightCol, vec3(0.0), shadowMask * (1.0 - clamp(photonRing * 0.85, 0.0, 1.0)));

    gl_FragColor = vec4(outCol, outAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const BH_STREAM_VERT = /* glsl */ `
  attribute vec3 color;
  attribute float aPhase;
  uniform float uTime;
  uniform float uScale;
  varying vec3 vColor;
  varying float vTwinkle;
  varying float vNearFade;

  void main() {
    vColor = color;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float dist = max(1.0, -mvPosition.z);
    vNearFade = smoothstep(5.0, 20.0, dist);
    vTwinkle = 0.80 + 0.20 * sin(uTime * 3.1 + aPhase);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = clamp(3.5 * (uScale / dist), 1.4, 20.0);
  }
`;

const BH_STREAM_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vTwinkle;
  varying float vNearFade;

  void main() {
    vec4 tex = texture2D(uMap, gl_PointCoord);
    if (tex.a < 0.01) discard;
    gl_FragColor = vec4(vColor * tex.rgb * vTwinkle * 1.15, tex.a * vNearFade * 0.96);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * High-craft Three.js visual renderer for NostrSpace's 3-arm spiral galaxy,
 * Interstellar-style black holes with Keplerian captured star streams,
 * spectral star systems, volumetric nebulae, and extragalactic deep-space sky.
 */
export class GalaxyView {
  constructor(scene, layout = GALAXY_LAYOUT) {
    this.scene = scene;
    this.layout = layout;
    this.rng = createRng(20260403);
    this._elapsed = 0;
    this._lastScale = getViewportPointScale();

    this.glowTex = makeGlowTexture();
    this.dustTex = makeDustTexture();

    this.distantGalaxyMats = [];
    this.blackHoleEntries = [];
    this.bhStarOrbits = [];
    this.starEntries = [];
    this.sunCoronas = [];

    this._buildSkyLayer();
    this._buildGalaxyLayer();
    this._buildBlackHoles();
    this._buildStarSystems();
    this._disableFogOnSpaceBackdrops();
  }

  _disableFogOnSpaceBackdrops() {
    const roots = [this.skyGroup, this.galaxyGroup, this.blackHolesGroup, this.systemsGroup];
    for (const root of roots) {
      if (!root) continue;
      root.traverse((obj) => {
        if (!obj.material) return;
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) {
            if (m) m.fog = false;
          }
        } else {
          obj.material.fog = false;
        }
      });
    }
  }

  _buildSkyLayer() {
    this.skyGroup = new THREE.Group();
    this.skyGroup.name = 'galaxy-sky-group';

    // 1. Deep-space sky dome with gradient, cosmic dust band & 3D-hashed stars
    this.skyDomeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: SKY_DOME_VERT,
      fragmentShader: SKY_DOME_FRAG,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(8400, 32, 20), this.skyDomeMat);
    dome.name = 'galaxy-sky-dome';
    dome.frustumCulled = false;
    dome.renderOrder = -1000;
    this.skyGroup.add(dome);

    // 2. Distant extragalactic layer placed strictly beyond the galaxy diameter (6600..7400 > 4200)
    // and sorted farthest-to-nearest so depth testing keeps galaxies behind all world objects.
    const galaxies = [...(this.layout.distantGalaxies || [])].sort(
      (a, b) => (b.distance || 1800) - (a.distance || 1800)
    );
    const sharedQuadGeo = new THREE.PlaneGeometry(1, 1);
    const rawDists = galaxies.map((dg) => (Number.isFinite(dg.distance) ? dg.distance : 1850));
    const minRawDist = rawDists.length ? Math.min(...rawDists) : 1850;
    const maxRawDist = rawDists.length ? Math.max(...rawDists) : 1850;
    const rawDistSpan = maxRawDist - minRawDist;

    galaxies.forEach((dg, idx) => {
      const type = Number.isFinite(dg.type) ? dg.type : 0;
      const isEdgeOn = type === 2;
      const dir = _cosTmp
        .set(dg.dir?.x || 0, dg.dir?.y || 0, dg.dir?.z || -1)
        .normalize()
        .clone();
      const rawDist = rawDists[idx];
      const distT = rawDistSpan > 1e-3 ? (rawDist - minRawDist) / rawDistSpan : 0.5;
      const targetDist = 6600 + distT * 800;
      const rawQuadSize = (Number.isFinite(dg.size) ? dg.size : 220) * 1.35;
      const quadSize = rawQuadSize * (targetDist / Math.max(1, rawDist));

      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: true,
        fog: false,
        side: THREE.DoubleSide,
        blending: isEdgeOn ? THREE.NormalBlending : THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uType: { value: type },
          uTilt: { value: Number.isFinite(dg.tilt) ? dg.tilt : 0.45 },
          uArms: { value: Number.isFinite(dg.arms) ? dg.arms : 2 },
          uBrightness: { value: Number.isFinite(dg.brightness) ? dg.brightness : 1.0 },
          uSeed: { value: (idx + 1) * 1.37 + this.rng() * 5.0 },
          uCoreColor: { value: new THREE.Color(dg.coreColor ?? 0xfff0cc) },
          uArmColor: { value: new THREE.Color(dg.armColor ?? 0x67b8ff) },
          uKnotColor: { value: new THREE.Color(dg.knotColor ?? 0xf472b6) },
        },
        vertexShader: DISTANT_GALAXY_VERT,
        fragmentShader: DISTANT_GALAXY_FRAG,
      });

      const mesh = new THREE.Mesh(sharedQuadGeo, mat);
      mesh.name = dg.id || `distant-galaxy-${idx}`;
      mesh.position.copy(dir).multiplyScalar(targetDist);
      mesh.scale.set(quadSize, quadSize, 1);
      mesh.lookAt(0, 0, 0);
      mesh.rotateZ(Number.isFinite(dg.roll) ? dg.roll : 0);
      mesh.frustumCulled = false;
      mesh.renderOrder = -995 + idx * 0.01;

      this.distantGalaxyMats.push(mat);
      this.skyGroup.add(mesh);
    });

    this.scene.add(this.skyGroup);
  }

  _buildGalaxyLayer() {
    const r = this.rng;
    const center = this.layout.center || { x: 0, y: 0, z: 0 };
    const radius = Number.isFinite(this.layout.radius) ? this.layout.radius : 520;
    const arms = Math.max(2, this.layout.arms || 3);

    this.galaxyGroup = new THREE.Group();
    this.galaxyGroup.name = 'galaxy-main-group';
    this.galaxyGroup.position.set(center.x, center.y, center.z);

    // 1. 2,100 spiral galaxy stars (420 warm bulge + 1,680 3-arm spiral)
    const starCount = 2100;
    const bulgeCount = 420;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const sizes = new Float32Array(starCount);
    const phases = new Float32Array(starCount);

    const coreLight = new THREE.Color(0xfff0c2);
    const amber = new THREE.Color(0xffb347);
    const copper = new THREE.Color(0xf97316);
    const cyan = new THREE.Color(0x56d8ff);
    const violet = new THREE.Color(0xa78bfa);
    const rose = new THREE.Color(0xf472b6);
    const tmp = new THREE.Color();

    for (let i = 0; i < starCount; i += 1) {
      let x = 0;
      let y = 0;
      let z = 0;

      if (i < bulgeCount) {
        const rad = 14 + Math.pow(r(), 1.55) * 102;
        const ang = r() * Math.PI * 2;
        const bx = Math.cos(ang) * rad * 1.24;
        const bz = Math.sin(ang) * rad * 0.9;
        // Subtle 22-degree galactic bar orientation
        const cb = Math.cos(0.38);
        const sb = Math.sin(0.38);
        x = bx * cb - bz * sb;
        z = bx * sb + bz * cb;
        y = (r() + r() - 1) * 26 * (1 - rad / 140);
        const bt = rad / 116;
        tmp.copy(coreLight).lerp(amber, Math.min(1, bt * 1.08));
        if (bt > 0.65) tmp.lerp(copper, (bt - 0.65) * 0.7);
        sizes[i] = 0.75 + r() * 0.95 + (bt < 0.25 ? 0.3 : 0);
      } else {
        const arm = i % arms;
        const isInterArm = r() < 0.08;
        const t = Math.pow(r(), 0.78);
        const dist = 54 + t * (radius + 95);
        const twist = t * 2.55;
        const spread = isInterArm
          ? (r() - 0.5) * (Math.PI * 2) / arms
          : (r() + r() - 1) * (0.14 + t * 0.42);
        const angle = (arm / arms) * Math.PI * 2 + twist + spread;
        x = Math.cos(angle) * dist;
        z = Math.sin(angle) * dist;
        y = (r() + r() - 1) * (24 * (1 - t * 0.55) + 9);

        if (r() < 0.09 && t > 0.12 && t < 0.88 && !isInterArm) {
          tmp.copy(rose);
          sizes[i] = 1.0 + r() * 1.15;
        } else {
          tmp.copy(amber).lerp(cyan, Math.min(1, t * 1.25)).lerp(violet, Math.max(0, (t - 0.42) / 0.58));
          if (t < 0.18) tmp.lerp(coreLight, (0.18 - t) * 2.8);
          sizes[i] = 0.68 + r() * 0.92 + (r() < 0.03 ? 0.65 : 0);
        }
      }

      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
      phases[i] = r() * Math.PI * 2;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.galaxyStarsMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: this._lastScale },
        uRadius: { value: radius + 95 },
        uMap: { value: this.glowTex },
      },
      vertexShader: SPIRAL_STARS_VERT,
      fragmentShader: SPIRAL_STARS_FRAG,
    });
    this.galaxyStars = new THREE.Points(starGeo, this.galaxyStarsMat);
    this.galaxyStars.name = 'galaxy-spiral-stars';
    this.galaxyStars.frustumCulled = false;
    this.galaxyGroup.add(this.galaxyStars);

    // 2. Volumetric nebula clouds (3 arms x 14 sprites, inner & outer groups)
    this.nebulaGroup = new THREE.Group();
    this.nebulaInnerGroup = new THREE.Group();
    this.nebulaOuterGroup = new THREE.Group();
    this.nebulaGroup.add(this.nebulaInnerGroup, this.nebulaOuterGroup);
    this.galaxyGroup.add(this.nebulaGroup);

    const nebPalette = [0x38bdf8, 0x8b5cf6, 0xec4899, 0xfbbf24, 0x0ea5e9, 0xa855f7];
    for (let arm = 0; arm < arms; arm += 1) {
      for (let s = 0; s < 14; s += 1) {
        const t = s / 13;
        const dist = 78 + t * (radius - 32);
        const angle = (arm / arms) * Math.PI * 2 + t * 2.45 + (r() - 0.5) * 0.18;
        const colorHex =
          t < 0.22 && s % 2 === 0
            ? 0xfbbf24
            : nebPalette[(arm * 2 + s) % nebPalette.length];
        const opacity = Math.min(0.14, Math.max(0.07, 0.075 + (1 - t) * 0.055 + (r() - 0.5) * 0.015));

        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.dustTex,
            color: colorHex,
            transparent: true,
            opacity,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
          })
        );
        sprite.position.set(
          Math.cos(angle) * dist,
          (r() - 0.5) * 18,
          Math.sin(angle) * dist
        );
        sprite.scale.setScalar(230 + r() * 170);

        if (t < 0.48) this.nebulaInnerGroup.add(sprite);
        else this.nebulaOuterGroup.add(sprite);
      }
    }

    // 3. Warm amber-gold galactic core PointLight
    this.coreLight = new THREE.PointLight(0xffbe73, 3.2, 3400, 0.45);
    this.coreLight.position.set(0, 8, 0);
    this.galaxyGroup.add(this.coreLight);

    this.scene.add(this.galaxyGroup);
  }

  _buildBlackHoles() {
    const r = this.rng;
    const blackHoles = this.layout.blackHoles || [];

    this.blackHolesGroup = new THREE.Group();
    this.blackHolesGroup.name = 'galaxy-black-holes';

    const bhStarPositions = [];
    const bhStarColors = [];
    const bhStarPhases = [];
    const hotCol = new THREE.Color(0xfff5d6);
    const cyanCol = new THREE.Color(0x7dd3fc);
    const amberCol = new THREE.Color(0xff9f43);
    const roseCol = new THREE.Color(0xf472b6);
    const tmp = new THREE.Color();

    blackHoles.forEach((bh, bhIdx) => {
      const grp = new THREE.Group();
      grp.name = bh.id || `blackhole-${bhIdx}`;
      grp.position.set(bh.position?.x || 0, bh.position?.y || 0, bh.position?.z || 0);

      const horizonRadius = Number.isFinite(bh.horizonRadius) ? bh.horizonRadius : 12;
      const dangerRadius = Number.isFinite(bh.dangerRadius) ? bh.dangerRadius : horizonRadius * 3.1;
      const accentColor = new THREE.Color(bh.accentHex ?? (bh.isCore ? 0xff9f43 : 0xa855f7));
      const tilt = Number.isFinite(bh.tilt) ? bh.tilt : bh.isCore ? 0.14 : 0.25;

      // 1. Pitch-black Event Horizon sphere
      const horizon = new THREE.Mesh(
        new THREE.SphereGeometry(horizonRadius, 28, 28),
        new THREE.MeshBasicMaterial({ color: 0x000000, fog: false })
      );
      horizon.renderOrder = 2;
      grp.add(horizon);

      // 2. Relativistic Kerr swirling accretion disk with Doppler beaming (ibra-kdbra/black-hole MIT)
      const diskInner = horizonRadius * 1.12;
      const diskOuter = horizonRadius * 3.35;
      const bhSpin = bh.isCore ? 0.92 : 0.78;
      const diskMat = createBlackHoleDiskMaterial({
        isCore: Boolean(bh.isCore),
        colorInner: bh.isCore ? 0xfff0d4 : 0xe0f2fe,
        colorOuter: accentColor.getHex(),
        innerRadius: diskInner,
        outerRadius: diskOuter,
        spin: bhSpin,
      });
      const disk = new THREE.Mesh(
        new THREE.RingGeometry(diskInner, diskOuter, 80, 4).rotateX(-Math.PI / 2),
        diskMat
      );
      disk.rotation.x = tilt;
      disk.rotation.z = bh.isCore ? 0.06 : (bhIdx % 2 === 0 ? 0.22 : -0.26);
      disk.renderOrder = 3;
      grp.add(disk);

      // 3. Billboarded relativistic Kerr photon ring & Gargantua lensed arches
      const haloMat = createBlackHoleHaloMaterial({
        isCore: Boolean(bh.isCore),
        color: accentColor.getHex(),
        spin: bhSpin,
      });
      const halo = new THREE.Mesh(
        new THREE.PlaneGeometry(horizonRadius * 7.6, horizonRadius * 7.6),
        haloMat
      );
      halo.renderOrder = 3;
      grp.add(halo);

      // 3b. Twin helical relativistic polar jets on the galactic core black hole
      let jetMat = null;
      if (bh.isCore) {
        jetMat = createRelativisticJetMaterial({ color: 0x60a5fa, intensity: 0.62 });
        const jetLen = horizonRadius * 5.6;
        const jetGeoNorth = new THREE.CylinderGeometry(
          horizonRadius * 1.05,
          horizonRadius * 0.16,
          jetLen,
          24,
          1,
          true
        );
        jetGeoNorth.translate(0, horizonRadius * 0.95 + jetLen * 0.5, 0);
        const jetNorth = new THREE.Mesh(jetGeoNorth, jetMat);
        jetNorth.rotation.x = tilt;
        jetNorth.rotation.z = 0.06;
        jetNorth.renderOrder = 3;
        grp.add(jetNorth);

        const jetGeoSouth = jetGeoNorth.clone();
        jetGeoSouth.rotateX(Math.PI);
        const jetSouth = new THREE.Mesh(jetGeoSouth, jetMat);
        jetSouth.rotation.x = tilt;
        jetSouth.rotation.z = 0.06;
        jetSouth.renderOrder = 3;
        grp.add(jetSouth);
      }

      // 4. Subtle crimson/violet danger-zone ring
      const dangerColor = bh.isCore
        ? 0xf43f5e
        : new THREE.Color(0xf43f5e).lerp(accentColor, 0.45).getHex();
      const danger = new THREE.Mesh(
        new THREE.RingGeometry(Math.max(1, dangerRadius - 0.85), dangerRadius, 72).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: dangerColor,
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
          depthWrite: false,
          fog: false,
        })
      );
      grp.add(danger);

      this.blackHoleEntries.push({
        def: bh,
        group: grp,
        disk,
        diskMat,
        halo,
        haloMat,
        jetMat,
      });
      this.blackHolesGroup.add(grp);

      // 5. Seed Keplerian captured stellar streams around this black hole
      const streamCount = bh.isCore ? 80 : 32;
      const maxSemiMajor = Math.max(horizonRadius * 2.8, dangerRadius * 1.38);
      for (let i = 0; i < streamCount; i += 1) {
        const u = Math.pow(r(), 0.72);
        const a = horizonRadius * 1.9 + u * (maxSemiMajor - horizonRadius * 1.9);
        const e = 0.22 + r() * 0.4;
        const incl = (r() - 0.5) * (bh.isCore ? 0.54 : 0.74);
        const omega = r() * Math.PI * 2;
        const lan = r() * Math.PI * 2;
        const m0 = r() * Math.PI * 2;
        const gravScale = bh.isCore ? 90 : 42;
        const dirSign = bh.isCore ? 1 : i % 5 === 0 ? -1 : 1;
        const n = (gravScale / Math.pow(a, 1.42)) * dirSign;

        this.bhStarOrbits.push({ bhIdx, a, e, incl, omega, lan, m0, n });
        bhStarPositions.push(grp.position.x, grp.position.y, grp.position.z);

        const cPick = r();
        if (u < 0.24) tmp.copy(hotCol);
        else if (cPick < 0.44) tmp.copy(cyanCol);
        else if (cPick < 0.78) tmp.copy(amberCol);
        else tmp.copy(roseCol);
        bhStarColors.push(tmp.r, tmp.g, tmp.b);
        bhStarPhases.push(r() * Math.PI * 2);
      }
    });

    this.scene.add(this.blackHolesGroup);

    if (this.bhStarOrbits.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bhStarPositions), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(bhStarColors), 3));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(bhStarPhases), 1));

      this.bhOrbitStarsMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uScale: { value: this._lastScale },
          uMap: { value: this.glowTex },
        },
        vertexShader: BH_STREAM_VERT,
        fragmentShader: BH_STREAM_FRAG,
      });
      this.bhOrbitStars = new THREE.Points(geo, this.bhOrbitStarsMat);
      this.bhOrbitStars.name = 'galaxy-bh-streams';
      this.bhOrbitStars.frustumCulled = false;
      this.blackHolesGroup.add(this.bhOrbitStars);
    }
  }

  _buildStarSystems() {
    const systems = this.layout.systems || [];
    this.systemsGroup = new THREE.Group();
    this.systemsGroup.name = 'galaxy-star-systems';

    const orbitMat = new THREE.LineBasicMaterial({
      color: 0xbfe8ff,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      fog: false,
    });

    systems.forEach((sys, idx) => {
      const sysGroup = new THREE.Group();
      sysGroup.name = sys.id || `system-${idx}`;
      const px = sys.position?.x || 0;
      const py = sys.position?.y || 0;
      const pz = sys.position?.z || 0;
      sysGroup.position.set(px, py, pz);

      const sunRadius = Number.isFinite(sys.sunRadius) ? sys.sunRadius : 4.2;
      const coreColor = sys.coreColor ?? 0xfff0c2;
      const coronaColor = sys.coronaColor ?? coreColor;

      const sun = new THREE.Mesh(
        new THREE.IcosahedronGeometry(sunRadius, 3),
        new THREE.MeshBasicMaterial({ color: coreColor, toneMapped: false, fog: false })
      );
      sysGroup.add(sun);

      const baseScale = sunRadius * 3.8;
      const corona = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glowTex,
          color: coronaColor,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      corona.scale.setScalar(baseScale);
      sysGroup.add(corona);
      this.sunCoronas.push({ sprite: corona, baseScale, phase: idx * 1.13 });

      const orbitRadii = Array.isArray(sys.orbitRadii) ? sys.orbitRadii : [];
      for (const orbR of orbitRadii) {
        if (!Number.isFinite(orbR) || orbR <= 0) continue;
        const pts = [];
        const segs = 64;
        for (let k = 0; k < segs; k += 1) {
          const ang = (k / segs) * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.cos(ang) * orbR, 0, Math.sin(ang) * orbR));
        }
        sysGroup.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), orbitMat));
      }

      this.starEntries.push({
        id: sys.id,
        name: sys.name,
        position: new THREE.Vector3(px, py, pz),
        color: toCssHex(coreColor),
      });
      this.systemsGroup.add(sysGroup);
    });

    this.scene.add(this.systemsGroup);
  }

  /** Returns black-hole hazard objects compatible with MainScene's `this.hazards`. */
  getBlackHoleHazards() {
    return this.blackHoleEntries.map(({ def, group }) => ({
      id: def.id,
      name: def.name,
      isCore: Boolean(def.isCore),
      permanent: true,
      type: 'blackhole',
      mesh: group,
      radius: def.horizonRadius,
      gravityRange: def.gravityRange,
      pullStrength: def.pullStrength,
      orbitSwirl: def.orbitSwirl,
      velocity: new THREE.Vector3(),
      expiresAt: Infinity,
      lastWarnAt: 0,
    }));
  }

  /** Returns radar contact descriptors for all spectral star systems. */
  getStarContacts() {
    return this.starEntries.map((s) => ({
      id: s.id,
      name: s.name,
      position: s.position.clone(),
      color: s.color,
    }));
  }

  update(dt, elapsedSec, camera) {
    const safeDt = Number.isFinite(dt) ? dt : 0;
    const elapsed = Number.isFinite(elapsedSec) ? elapsedSec : (this._elapsed += safeDt);
    this._elapsed = elapsed;

    // Zero-parallax camera lock on sky dome & distant extragalactic sky
    if (camera?.position && this.skyGroup) {
      this.skyGroup.position.copy(camera.position);
    }

    // Update viewport point scale cleanly if resized
    const ptScale = getViewportPointScale();
    if (Math.abs(ptScale - this._lastScale) > 1) {
      this._lastScale = ptScale;
      if (this.galaxyStarsMat) this.galaxyStarsMat.uniforms.uScale.value = ptScale;
      if (this.bhOrbitStarsMat) this.bhOrbitStarsMat.uniforms.uScale.value = ptScale;
    }

    // Time uniforms across all animated galaxy shaders
    if (this.skyDomeMat) this.skyDomeMat.uniforms.uTime.value = elapsed;
    if (this.galaxyStarsMat) this.galaxyStarsMat.uniforms.uTime.value = elapsed;
    if (this.bhOrbitStarsMat) this.bhOrbitStarsMat.uniforms.uTime.value = elapsed;
    for (let i = 0; i < this.distantGalaxyMats.length; i += 1) {
      this.distantGalaxyMats[i].uniforms.uTime.value = elapsed;
    }

    // Differential rotation on volumetric nebula arm groups
    if (this.nebulaInnerGroup) this.nebulaInnerGroup.rotation.y = -elapsed * 0.0155;
    if (this.nebulaOuterGroup) this.nebulaOuterGroup.rotation.y = -elapsed * 0.0102;

    // Black holes: update relativistic accretion disks, lensing halos, polar jets, and billboard facing camera
    for (let i = 0; i < this.blackHoleEntries.length; i += 1) {
      const entry = this.blackHoleEntries[i];
      entry.diskMat.uniforms.uTime.value = elapsed;
      entry.haloMat.uniforms.uTime.value = elapsed;
      if (entry.jetMat) entry.jetMat.uniforms.uTime.value = elapsed;
      if (camera?.position) {
        entry.diskMat.uniforms.uCamPos.value.copy(camera.position);
        entry.haloMat.uniforms.uCamPos.value.copy(camera.position);
        if (entry.jetMat) entry.jetMat.uniforms.uCamPos.value.copy(camera.position);
        const toCamX = camera.position.x - entry.group.position.x;
        const toCamY = camera.position.y - entry.group.position.y;
        const toCamZ = camera.position.z - entry.group.position.z;
        const dist = Math.hypot(toCamX, toCamY, toCamZ) || 1;
        entry.haloMat.uniforms.uViewTilt.value = Math.abs(toCamY / dist);
      }
      if (camera?.quaternion) entry.halo.quaternion.copy(camera.quaternion);
    }

    // Gentle living shimmer on star coronas
    for (let i = 0; i < this.sunCoronas.length; i += 1) {
      const sc = this.sunCoronas[i];
      const pulse = 0.97 + 0.035 * Math.sin(elapsed * 1.4 + sc.phase);
      sc.sprite.scale.setScalar(sc.baseScale * pulse);
    }

    // Step Keplerian captured stellar streams around each black hole (2-step Newton solver)
    if (this.bhOrbitStars && this.bhStarOrbits.length > 0) {
      const posAttr = this.bhOrbitStars.geometry.attributes.position;
      for (let i = 0; i < this.bhStarOrbits.length; i += 1) {
        const st = this.bhStarOrbits[i];
        const bhPos = this.blackHoleEntries[st.bhIdx]?.group.position;
        if (!bhPos) continue;

        const M = st.m0 + elapsed * st.n;
        let E = M + st.e * Math.sin(M);
        E -= (E - st.e * Math.sin(E) - M) / Math.max(0.15, 1 - st.e * Math.cos(E));
        E -= (E - st.e * Math.sin(E) - M) / Math.max(0.15, 1 - st.e * Math.cos(E));

        const cosE = Math.cos(E);
        const sinE = Math.sin(E);
        const b = st.a * Math.sqrt(1 - st.e * st.e);
        const ox = st.a * (cosE - st.e);
        const oz = b * sinE;

        const cosW = Math.cos(st.omega);
        const sinW = Math.sin(st.omega);
        const rx = ox * cosW - oz * sinW;
        const rz = ox * sinW + oz * cosW;

        const cosI = Math.cos(st.incl);
        const sinI = Math.sin(st.incl);
        const iy = rz * sinI;
        const iz = rz * cosI;

        const cosL = Math.cos(st.lan);
        const sinL = Math.sin(st.lan);
        const wx = rx * cosL - iz * sinL;
        const wz = rx * sinL + iz * cosL;

        posAttr.setXYZ(i, bhPos.x + wx, bhPos.y + iy, bhPos.z + wz);
      }
      posAttr.needsUpdate = true;
    }
  }

  dispose() {
    const geometries = new Set();
    const materials = new Set();
    const roots = [this.skyGroup, this.galaxyGroup, this.blackHolesGroup, this.systemsGroup];

    for (const root of roots) {
      if (!root) continue;
      root.traverse((obj) => {
        if (obj.geometry) geometries.add(obj.geometry);
        if (obj.material) {
          if (Array.isArray(obj.material)) {
            for (const m of obj.material) {
              if (m) materials.add(m);
            }
          } else {
            materials.add(obj.material);
          }
        }
      });
      this.scene?.remove(root);
    }

    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    this.glowTex?.dispose();
    this.dustTex?.dispose();

    this.distantGalaxyMats = [];
    this.blackHoleEntries = [];
    this.bhStarOrbits = [];
    this.starEntries = [];
    this.sunCoronas = [];
    this.skyGroup = null;
    this.galaxyGroup = null;
    this.blackHolesGroup = null;
    this.systemsGroup = null;
    this.skyDomeMat = null;
    this.galaxyStars = null;
    this.galaxyStarsMat = null;
    this.bhOrbitStars = null;
    this.bhOrbitStarsMat = null;
    this.nebulaGroup = null;
    this.nebulaInnerGroup = null;
    this.nebulaOuterGroup = null;
    this.coreLight = null;
    this.glowTex = null;
    this.dustTex = null;
  }
}
