import * as THREE from 'three';

/**
 * Relativistic Kerr Black Hole Shaders for nostrSpace (Three.js 0.188 WebGLRenderer).
 *
 * Ported & adapted from MIT-licensed GLSL techniques in `ibra-kdbra/black-hole`
 * (https://github.com/ibra-kdbra/black-hole, MIT License):
 *   - Keplerian differential angular velocity + Lense-Thirring frame dragging
 *     with dual-phase flow-map shear crossfading (prevents long-runtime filament lock)
 *   - Relativistic Doppler beaming (delta^3) and blue/red spectral shift
 *   - Gravitational + orbital redshift near the Innermost Stable Circular Orbit (ISCO)
 *   - Orbiting relativistic plasma hot spot flare
 *   - Simmering Einstein photon ring with asymmetric Kerr D-shaped shadow displacement
 *     and view-tilt-responsive Interstellar/Gargantua lensed accretion arches
 *   - Helical collimated relativistic polar synchrotron plasma jets
 *
 * All shaders are GLSL ES 1.00 compatible (WebGL1/WebGL2), use seamless periodic
 * procedural noise (no external noise textures required), set `fog: false`, and emit
 * linear HDR values calibrated for `COSMIC_BLOOM_ACES_GRADE_SHADER` with standard
 * `#include <tonemapping_fragment>` and `#include <colorspace_fragment>` endings.
 */

const GLSL_NOISE_CHUNK = /* glsl */ `
  float bhHash31(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float bhNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);

    float n000 = bhHash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = bhHash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = bhHash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = bhHash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = bhHash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = bhHash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = bhHash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = bhHash31(i + vec3(1.0, 1.0, 1.0));

    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);

    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
  }

  float bhFbm3(vec3 p) {
    float sum = 0.0;
    float amp = 0.54;
    sum += bhNoise3(p) * amp;
    p = p * 2.03 + vec3(11.3, 5.7, 17.1);
    amp *= 0.5;
    sum += bhNoise3(p) * amp;
    p = p * 2.07 + vec3(3.9, 13.4, 7.2);
    amp *= 0.5;
    sum += bhNoise3(p) * amp;
    return sum;
  }
`;

// -----------------------------------------------------------------------------
// 1. Relativistic Accretion Disk Shader
// -----------------------------------------------------------------------------

const BLACK_HOLE_DISK_VERT = /* glsl */ `
  varying vec2 vLocalXZ;
  varying vec3 vWorldPos;
  varying vec3 vTangentWorld;

  void main() {
    vLocalXZ = position.xz;

    // Prograde tangential direction in local disk plane (matches increasing azimuth)
    float rLocal = length(position.xz);
    vec3 localTan = rLocal > 0.0001
      ? vec3(position.z / rLocal, 0.0, -position.x / rLocal)
      : vec3(1.0, 0.0, 0.0);

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vec3 worldTan = (modelMatrix * vec4(localTan, 0.0)).xyz;
    vTangentWorld = worldTan / max(length(worldTan), 0.0001);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const BLACK_HOLE_DISK_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCamPos;
  uniform float uInner;
  uniform float uOuter;
  uniform float uSpin;
  uniform float uIsCore;
  uniform vec3 uColorInner;
  uniform vec3 uColorOuter;
  uniform float uDoppler;
  uniform float uRedshift;
  uniform float uTurbulence;
  uniform float uFlowSpeed;
  uniform float uBrightness;

  varying vec2 vLocalXZ;
  varying vec3 vWorldPos;
  varying vec3 vTangentWorld;

  ${GLSL_NOISE_CHUNK}

  // Sample seamless periodic spiral plasma turbulence on the unit circle
  float sampleDiskPlasma(float angle, float vRadial, float inflow, float spiralTwist) {
    float phi = angle + spiralTwist;
    vec2 ring1 = vec2(cos(phi), sin(phi));
    vec2 ring2 = vec2(cos(phi * 2.0 + 1.3), sin(phi * 2.0 + 1.3));

    float n1 = bhFbm3(vec3(ring1 * 2.1, vRadial * 4.8 - inflow * 0.42));
    float n2 = bhNoise3(vec3(ring2 * 3.4, vRadial * 9.2 - inflow * 0.68));
    float filaments = smoothstep(0.22, 0.88, n1 * 0.68 + n2 * 0.32);
    return filaments;
  }

  void main() {
    float r = length(vLocalXZ);
    float innerR = max(0.001, uInner);
    float outerR = max(innerR + 0.001, uOuter);

    // Normalized radial coordinate: uNorm = 0 at inner ISCO edge, 1 at outer edge
    // vRadial = 1 at inner edge -> 0 at outer edge (matches ibra-kdbra/black-hole)
    float uNorm = clamp((r - innerR) / (outerR - innerR), 0.0, 1.0);
    float vRadial = 1.0 - uNorm;

    // Dimensionless radius in Schwarzschild units (rs ~ 0.68 * innerR for spinning Kerr)
    float rs = innerR * mix(0.36, 0.62, uSpin);
    float rGeom = max(r, innerR);
    float rRatio = rGeom / innerR;
    float r3 = rRatio * rRatio * rRatio;

    // Keplerian angular velocity + Lense-Thirring frame dragging (ibra-kdbra/black-hole)
    float mNorm = 0.5 * (rs / innerR);
    float omega = sqrt(mNorm / r3) + uSpin * 2.0 * mNorm * mNorm / r3;

    // Split rotation into rigid part + bounded dual-phase differential shear crossfade
    float rRef = 1.35;
    float rRef3 = rRef * rRef * rRef;
    float omegaRef = sqrt(mNorm / rRef3) + uSpin * 2.0 * mNorm * mNorm / rRef3;
    float rigid = omegaRef * uTime * 1.45;
    float shear = (omega - omegaRef) * 1.45;

    float cycle = 28.0;
    float cycT = uTime / cycle;
    float offsetA = (fract(cycT) - 0.5) * cycle;
    float offsetB = (fract(cycT + 0.5) - 0.5) * cycle;
    float weightB = abs(2.0 * fract(cycT) - 1.0);

    float ang = atan(vLocalXZ.y, vLocalXZ.x + 1e-6);
    float shiftA = (rigid + shear * offsetA) * uFlowSpeed;
    float shiftB = (rigid + shear * offsetB) * uFlowSpeed;
    float inflow = uTime * uFlowSpeed * 0.55;
    float spiralTwist = log(max(rRatio, 0.05)) * (5.2 + 2.4 * uSpin);

    float plasmaA = sampleDiskPlasma(ang - shiftA, vRadial, inflow, spiralTwist);
    float plasmaB = sampleDiskPlasma(ang - shiftB, vRadial, inflow, spiralTwist);
    float plasma = mix(plasmaA, plasmaB, weightB);

    // Fine concentric shear rings & magneto-rotational wisps
    float fineRings = 0.78 + 0.22 * sin(vRadial * 28.0 - uTime * 1.85 + plasma * 3.2);
    float density = mix(0.62, 1.38, plasma) * fineRings;

    // Sharp inner ISCO cutoff (tightens slightly with Kerr spin) + soft outer dissipation
    float iscoCut = smoothstep(0.0, mix(0.11, 0.065, uSpin), uNorm);
    float outerFade = 1.0 - smoothstep(0.28, 1.0, uNorm);
    float radialEnv = iscoCut * pow(max(outerFade, 0.0001), 1.35);

    // Thermal blackbody-inspired gradient: white-hot ISCO -> inner color -> outer color
    float temp = clamp(vRadial + (plasma - 0.45) * 0.34 * uTurbulence, 0.0, 1.0);
    vec3 whiteHot = vec3(1.0, 0.96, 0.88);
    vec3 midCol = mix(uColorOuter, uColorInner, smoothstep(0.12, 0.74, temp));
    vec3 col = mix(midCol, whiteHot, smoothstep(0.68, 0.98, temp) * (0.72 + 0.28 * uIsCore));

    // Orbiting relativistic hot spot flare just outside the ISCO
    float spotPhase = uTime * (0.48 + 0.22 * uSpin) * uFlowSpeed;
    float dAng = abs(fract((ang - spotPhase) / 6.2831853 + 0.5) - 0.5);
    float dRad = (uNorm - 0.16) / 0.11;
    float hotSpot = exp(-(pow(dAng / 0.055, 2.0) + dRad * dRad)) * radialEnv;
    col += vec3(1.0, 0.94, 0.82) * hotSpot * (0.95 + 0.35 * uIsCore);

    // Relativistic Doppler beaming (approaching side brighter & bluer, receding redder & dimmer)
    float beta = clamp(sqrt(rs / (2.0 * rGeom)), 0.0, 0.68);
    vec3 viewVec = uCamPos - vWorldPos;
    vec3 viewDir = viewVec / max(length(viewVec), 0.0001);
    float gammaFactor = 1.0 / sqrt(max(0.05, 1.0 - beta * beta));
    float cosTheta = dot(vTangentWorld, viewDir);
    float doppler = clamp(1.0 / (gammaFactor * max(0.22, 1.0 - beta * cosTheta)), 0.35, 2.15);

    float beaming = clamp(pow(doppler, 3.0), 0.22, 2.35);
    col *= mix(1.0, beaming, uDoppler);

    // Relativistic spectral shift: blueshift approaching plasma, redden receding plasma
    vec3 spectralShift = vec3(
      pow(doppler, -1.10),
      pow(doppler, 0.08),
      pow(doppler, 1.25)
    );
    col *= mix(vec3(1.0), spectralShift, uDoppler * 0.65);

    // Gravitational + orbital redshift near the inner ISCO edge
    float gravFactor = sqrt(max(0.08, 1.0 - 1.35 * rs / rGeom));
    col *= mix(1.0, pow(gravFactor, 1.25), uRedshift);
    col.r *= mix(1.0, 1.0 / max(gravFactor, 0.55), uRedshift * 0.32);

    float alpha = clamp(radialEnv * density * 0.92, 0.0, 1.0);
    vec3 finalCol = col * density * radialEnv * uBrightness;

    gl_FragColor = vec4(finalCol, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// -----------------------------------------------------------------------------
// 2. Billboard Gravitational-Lensing Halo & Asymmetric Kerr Photon Ring Shader
// -----------------------------------------------------------------------------

const BLACK_HOLE_HALO_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BLACK_HOLE_HALO_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uViewTilt;
  uniform float uSpin;
  uniform float uIsCore;
  uniform vec3 uColor;
  uniform vec3 uCamPos;
  uniform float uIntensity;

  varying vec2 vUv;

  ${GLSL_NOISE_CHUNK}

  void main() {
    // Matches GalaxyView billboard quad (7.6 * horizonRadius): r = 1.0 is the event horizon edge
    vec2 p = (vUv - 0.5) * 7.6;
    float rRaw = length(p);
    if (rRaw > 3.76) discard;

    // Edge-on factor: 1.0 when viewing near the equatorial plane (full Gargantua arches),
    // tapering toward 0.15 when looking down the spin pole
    float sinTilt = abs(sin(uViewTilt));
    float cosTilt = clamp(cos(uViewTilt), 0.0, 1.0);
    float edgeOn = clamp(1.0 - sinTilt * 0.85, 0.15, 1.0);

    // Kerr spin displaces the shadow center away from the approaching prograde limb
    // and flattens the approaching side into the characteristic Kerr "D" shape.
    float kerrShift = uSpin * 0.13 * cosTilt;
    vec2 pk = vec2(p.x - kerrShift, p.y);
    float r = length(pk);
    float invR = 1.0 / max(r, 0.0001);
    float ang = atan(pk.y, pk.x + 1e-6);

    // Prograde (left / -x) flattening for D-shaped Kerr photon sphere silhouette
    float progradeSide = smoothstep(-0.15, 0.95, -pk.x * invR);
    float dFlatten = 1.0 - 0.095 * uSpin * cosTilt * progradeSide;
    float rPhoton = 1.04 * dFlatten;

    // Seamless periodic simmering along the photon ring (ibra-kdbra/black-hole/photonRing)
    vec2 ringDir = vec2(cos(ang - uTime * 0.42), sin(ang - uTime * 0.42));
    float shimmer = 0.72 + 0.42 * bhFbm3(vec3(ringDir * 3.2, uTime * 0.25));

    // Doppler asymmetry across the lensed photon ring & arches (prograde limb brighter & bluer)
    float dopplerAxis = clamp(-pk.x * invR * cosTilt, -1.0, 1.0);
    float dopplerBoost = 0.76 + 0.44 * dopplerAxis * (0.45 + 0.55 * uSpin);
    vec3 dopplerTint = mix(
      vec3(1.08, 0.84, 0.68),
      vec3(0.86, 0.96, 1.18),
      0.5 + 0.5 * dopplerAxis
    );

    // Keep the interior of the event horizon shadow completely void-black (AdditiveBlending)
    float outsideShadow = smoothstep(rPhoton - 0.08, rPhoton + 0.015, r);

    // 1. Crisp bright primary Einstein / Kerr photon ring (n = 1) + inner sub-ring (n = 2)
    float pDist = (r - rPhoton) / 0.038;
    float photonRing = exp(-pDist * pDist) * 1.85 * shimmer;

    float sDist = (r - (rPhoton + 0.11)) / 0.088;
    float subRing = exp(-sDist * sDist) * 0.56 * shimmer;

    // 2. Gravitationally lensed upper & lower accretion arches (Interstellar / Gargantua)
    float poleWeight = pow(max(0.0001, abs(pk.y) * invR), 1.48);
    float eqWeight = pow(max(0.0001, abs(pk.x) * invR), 2.25);

    // Upper arch is the primary lensed far-side disk; lower arch is the tighter inverted image
    float isUpper = step(0.0, pk.y);
    float archRadius = mix(
      mix(rPhoton + 0.04, rPhoton + 0.34, poleWeight),
      mix(rPhoton + 0.06, rPhoton + 0.54, poleWeight),
      isUpper
    );
    float archWidth = mix(0.09, mix(0.24, 0.36, isUpper), poleWeight);
    float archD = (r - archRadius) / archWidth;

    vec2 archFlowDir = vec2(cos(ang * 2.0 - uTime * 0.68), sin(ang * 2.0 - uTime * 0.68));
    float archTurbulence = 0.58 + 0.54 * bhFbm3(vec3(archFlowDir * 2.6, r * 2.8 - uTime * 0.35));
    float archBoost = mix(0.74, 1.28, isUpper) * edgeOn;
    float lensedArch = exp(-archD * archD) * poleWeight * archBoost * archTurbulence * outsideShadow;

    // 3. Equatorial bridge flare connecting seamlessly into the 3D accretion disk
    float eqD = (r - (rPhoton + 0.34)) / 0.38;
    float eqFlare = exp(-eqD * eqD) * eqWeight * edgeOn * archTurbulence * 0.42 * outsideShadow;

    // 4. Faint outer refractive Einstein halo & secondary caustic
    float haloD = (r - (rPhoton + 0.55)) / 0.68;
    float refractHalo = exp(-haloD * haloD) * (1.0 - smoothstep(1.25, 3.55, r)) * shimmer * 0.28 * outsideShadow;
    float causticD = (r - (rPhoton + 1.18)) / 0.16;
    float outerCaustic = exp(-causticD * causticD) * shimmer * 0.14 * outsideShadow;

    // Color composition: blazing white-gold photon ring -> warm/accent lensed arches -> halo tint
    vec3 whiteHot = vec3(1.0, 0.96, 0.88);
    vec3 innerGlow = mix(uColor, vec3(1.0, 0.56, 0.18), 0.45 * uIsCore);
    vec3 outerTint = mix(vec3(0.38, 0.64, 1.0), uColor, 0.62);

    vec3 col = vec3(0.0);
    col += whiteHot * photonRing * dopplerBoost * dopplerTint;
    col += mix(whiteHot, innerGlow, 0.48) * subRing * dopplerBoost * dopplerTint;
    col += mix(innerGlow, whiteHot, 1.0 - smoothstep(rPhoton, rPhoton + 0.58, r))
         * (lensedArch * (1.18 + 0.26 * uIsCore) + eqFlare) * dopplerBoost * dopplerTint;
    col += mix(innerGlow, outerTint, smoothstep(1.30, 2.55, r)) * (refractHalo + outerCaustic);

    // Smooth boundary fade before quad edge so billboard frame is never visible
    float quadFade = 1.0 - smoothstep(2.85, 3.72, rRaw);
    col *= quadFade * uIntensity;

    float alpha = clamp(
      (photonRing * 0.92 + subRing * 0.62 + lensedArch * 0.84 + eqFlare * 0.55 + refractHalo + outerCaustic)
      * quadFade * uIntensity,
      0.0,
      1.0
    );

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// -----------------------------------------------------------------------------
// 3. Relativistic Polar Plasma Jet Shader
// -----------------------------------------------------------------------------

const RELATIVISTIC_JET_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vAxisWorld;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;

    vec3 worldN = (modelMatrix * vec4(normal, 0.0)).xyz;
    vWorldNormal = worldN / max(length(worldN), 0.0001);

    vec3 axisW = (modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    vAxisWorld = axisW / max(length(axisW), 0.0001);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const RELATIVISTIC_JET_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform vec3 uCamPos;
  uniform float uTwist;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vAxisWorld;

  ${GLSL_NOISE_CHUNK}

  void main() {
    // vUv.y runs 0 at the polar launch base -> 1 at the far tip
    float along = clamp(vUv.y, 0.0, 1.0);

    // Seamless helical plasma filaments twisted around the spin axis (ibra-kdbra/black-hole/jet)
    float phi1 = vUv.x * 6.2831853 + along * uTwist - uTime * 1.15;
    float phi2 = vUv.x * 12.5663706 - along * (uTwist * 1.45) - uTime * 1.85;

    float stream1 = bhFbm3(vec3(cos(phi1) * 1.65, sin(phi1) * 1.65, along * 3.8 - uTime * 1.45));
    float stream2 = bhNoise3(vec3(cos(phi2) * 2.4, sin(phi2) * 2.4, along * 6.5 - uTime * 2.35));
    float helixRidge = 0.5 + 0.5 * sin(phi1 * 2.0 + stream1 * 2.4);
    float plasma = 0.45 + stream1 * 0.58 + stream2 * 0.32 + helixRidge * 0.28;

    // Collimated bright launch core fading smoothly toward the tip
    float baseFade = smoothstep(0.0, 0.07, along);
    float lengthFalloff = pow(max(1.0 - along, 0.0001), 2.15);

    // Soft cylindrical edge + fade out when looking straight down the jet axis (Jets.js)
    vec3 viewVec = uCamPos - vWorldPos;
    vec3 viewDir = viewVec / max(length(viewVec), 0.0001);
    float rimSoft = pow(max(0.0001, abs(dot(normalize(vWorldNormal), viewDir))), 0.65);
    float alongAxis = abs(dot(normalize(vAxisWorld), viewDir));
    float axisFade = 1.0 - smoothstep(0.72, 0.96, alongAxis);

    float strength = baseFade * lengthFalloff * plasma * rimSoft * axisFade * uIntensity;

    // Synchrotron blue-white hot launch core blending into uColor along the plume
    vec3 hotCore = mix(uColor, vec3(0.92, 0.97, 1.0), 0.72);
    vec3 col = mix(uColor, hotCore, pow(max(1.0 - along, 0.0001), 1.4));

    vec3 finalCol = col * strength * 1.15;
    float alpha = clamp(strength * 0.48, 0.0, 1.0);

    gl_FragColor = vec4(finalCol, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Computes the prograde Kerr Innermost Stable Circular Orbit (ISCO) in units of M = rs/2
 * using the Bardeen-Press-Teukolsky formula (6M at a=0, shrinking toward 1M as a->1).
 *
 * @param {number} [spin=0.82] Dimensionless Kerr spin parameter a* in [0, 0.998].
 * @returns {number} ISCO radius in units of M.
 */
export function computeKerrIscoM(spin = 0.82) {
  const a = THREE.MathUtils.clamp(Number.isFinite(spin) ? spin : 0.82, 0, 0.998);
  const z1 = 1 + Math.cbrt(1 - a * a) * (Math.cbrt(1 + a) + Math.cbrt(1 - a));
  const z2 = Math.sqrt(3 * a * a + z1 * z1);
  return 3 + z2 - Math.sqrt((3 - z1) * (3 + z1 + 2 * z2));
}

/**
 * Creates a relativistic swirling accretion disk ShaderMaterial with Doppler beaming,
 * turbulent spiral plasma filaments, Lense-Thirring frame dragging, inner ISCO cutoff,
 * and linear HDR additive output compatible with `COSMIC_BLOOM_ACES_GRADE_SHADER`.
 *
 * @param {object} [options]
 * @param {boolean} [options.isCore=false] Whether this is the galactic core supermassive black hole.
 * @param {THREE.ColorRepresentation} [options.colorInner] Inner hot plasma color.
 * @param {THREE.ColorRepresentation} [options.colorOuter] Outer cooler plasma color.
 * @param {number} [options.spin=0.82] Dimensionless Kerr spin parameter in [0, 0.998].
 * @param {number} [options.innerRadius] Inner disk radius in mesh-local units.
 * @param {number} [options.outerRadius] Outer disk radius in mesh-local units.
 * @param {number} [options.flowSpeed] Plasma angular/inflow speed multiplier.
 * @param {number} [options.doppler=0.85] Doppler beaming & spectral shift strength.
 * @param {number} [options.redshift=0.55] Gravitational redshift strength near the ISCO.
 * @param {number} [options.turbulence=1.0] Plasma filament turbulence amplitude.
 * @param {number} [options.brightness] Overall HDR emissive brightness multiplier.
 * @returns {THREE.ShaderMaterial}
 */
export function createBlackHoleDiskMaterial({
  isCore = false,
  colorInner,
  colorOuter,
  spin = 0.82,
  innerRadius,
  outerRadius,
  flowSpeed,
  doppler = 0.85,
  redshift = 0.55,
  turbulence = 1.0,
  brightness,
} = {}) {
  const safeSpin = THREE.MathUtils.clamp(Number.isFinite(spin) ? spin : 0.82, 0, 0.998);
  const innerCol = new THREE.Color(colorInner ?? (isCore ? 0xffd89b : 0xe9d5ff));
  const outerCol = new THREE.Color(colorOuter ?? (isCore ? 0xff6b1a : 0x9333ea));

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3(0, 40, 120) },
      uInner: { value: Number.isFinite(innerRadius) ? innerRadius : 13.44 },
      uOuter: { value: Number.isFinite(outerRadius) ? outerRadius : 40.2 },
      uSpin: { value: safeSpin },
      uIsCore: { value: isCore ? 1.0 : 0.0 },
      uColorInner: { value: innerCol },
      uColorOuter: { value: outerCol },
      uDoppler: { value: Number.isFinite(doppler) ? doppler : 0.85 },
      uRedshift: { value: Number.isFinite(redshift) ? redshift : 0.55 },
      uTurbulence: { value: Number.isFinite(turbulence) ? turbulence : 1.0 },
      uFlowSpeed: { value: Number.isFinite(flowSpeed) ? flowSpeed : (isCore ? 1.15 : 0.95) },
      uBrightness: { value: Number.isFinite(brightness) ? brightness : (isCore ? 1.52 : 1.32) },
    },
    vertexShader: BLACK_HOLE_DISK_VERT,
    fragmentShader: BLACK_HOLE_DISK_FRAG,
  });
}

/**
 * Creates a billboard gravitational-lensing halo & crisp asymmetric Kerr D-shaped
 * Einstein/photon ring ShaderMaterial with view-tilt-driven upper/lower lensed arches.
 *
 * @param {object} [options]
 * @param {boolean} [options.isCore=false] Whether this is the galactic core supermassive black hole.
 * @param {THREE.ColorRepresentation} [options.color] Accent plasma/lensing tint.
 * @param {number} [options.spin=0.82] Dimensionless Kerr spin parameter in [0, 0.998].
 * @param {number} [options.viewTilt=0.22] Camera inclination angle (radians) relative to disk plane.
 * @param {number} [options.intensity] Overall HDR emissive intensity multiplier.
 * @returns {THREE.ShaderMaterial}
 */
export function createBlackHoleHaloMaterial({
  isCore = false,
  color,
  spin = 0.82,
  viewTilt = 0.22,
  intensity,
} = {}) {
  const safeSpin = THREE.MathUtils.clamp(Number.isFinite(spin) ? spin : 0.82, 0, 0.998);
  const accent = new THREE.Color(color ?? (isCore ? 0xff9f43 : 0xa855f7));

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uViewTilt: { value: Number.isFinite(viewTilt) ? viewTilt : 0.22 },
      uSpin: { value: safeSpin },
      uIsCore: { value: isCore ? 1.0 : 0.0 },
      uColor: { value: accent },
      uCamPos: { value: new THREE.Vector3(0, 40, 120) },
      uIntensity: { value: Number.isFinite(intensity) ? intensity : (isCore ? 1.32 : 1.12) },
    },
    vertexShader: BLACK_HOLE_HALO_VERT,
    fragmentShader: BLACK_HOLE_HALO_FRAG,
  });
}

/**
 * Creates a translucent conical relativistic polar plasma jet ShaderMaterial with
 * animated helical synchrotron flow along the spin axis (ideal for galactic core BH).
 *
 * @param {object} [options]
 * @param {THREE.ColorRepresentation} [options.color=0x60a5fa] Synchrotron plasma jet color.
 * @param {number} [options.intensity=0.72] Overall emissive intensity.
 * @param {number} [options.twist=3.4] Helical magnetic field twist factor along the jet axis.
 * @returns {THREE.ShaderMaterial}
 */
export function createRelativisticJetMaterial({
  color = 0x60a5fa,
  intensity = 0.72,
  twist = 3.4,
} = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: Number.isFinite(intensity) ? intensity : 0.72 },
      uCamPos: { value: new THREE.Vector3(0, 40, 120) },
      uTwist: { value: Number.isFinite(twist) ? twist : 3.4 },
    },
    vertexShader: RELATIVISTIC_JET_VERT,
    fragmentShader: RELATIVISTIC_JET_FRAG,
  });
}
