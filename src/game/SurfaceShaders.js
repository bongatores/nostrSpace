import * as THREE from 'three';
import CustomShaderMaterial from 'three-custom-shader-material/vanilla';

const ROCKY_PLANET_VERTEX_SHADER = /* glsl */ `
varying vec3 vRockObjPos;
varying vec3 vRockObjNormal;

void main() {
  vRockObjPos = position;
  vRockObjNormal = normal;
}
`;

const ROCKY_PLANET_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uCliffColor;
uniform vec3 uStrataColor;
uniform float uStrataScale;
uniform float uLavaGlow;
uniform float uTime;

varying vec3 vRockObjPos;
varying vec3 vRockObjNormal;

float _rockHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float _rockNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = _rockHash(i + vec3(0.0, 0.0, 0.0));
  float n100 = _rockHash(i + vec3(1.0, 0.0, 0.0));
  float n010 = _rockHash(i + vec3(0.0, 1.0, 0.0));
  float n110 = _rockHash(i + vec3(1.0, 1.0, 0.0));
  float n001 = _rockHash(i + vec3(0.0, 0.0, 1.0));
  float n101 = _rockHash(i + vec3(1.0, 0.0, 1.0));
  float n011 = _rockHash(i + vec3(0.0, 1.0, 1.0));
  float n111 = _rockHash(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);

  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);

  return mix(nxy0, nxy1, f.z);
}

float _rockFbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  v += a * _rockNoise(p);
  p = p * 2.03 + vec3(13.7, -7.4, 5.2);
  a *= 0.5;
  v += a * _rockNoise(p);
  return v / 0.75;
}

void main() {
  // Preserve vertex colors and roughnessMap that CSM defaults omit before color/roughness chunks
  #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    csm_DiffuseColor *= vColor;
  #endif
  #ifdef USE_ROUGHNESSMAP
    csm_Roughness *= texture2D( roughnessMap, vRoughnessMapUv ).g;
  #endif

  vec3 radialUp = normalize(vRockObjPos + vec3(1e-5));
  vec3 objNormal = normalize(vRockObjNormal + vec3(1e-5));

  // Steepness relative to spherical planet surface normal
  float slope = 1.0 - clamp(dot(radialUp, objNormal), 0.0, 1.0);
  float cliffMask = smoothstep(0.14, 0.46, slope);

  // Seamless 3D geological strata warped along radial elevation
  float altitude = length(vRockObjPos);
  float warp = _rockFbm(vRockObjPos * (uStrataScale * 0.42)) * 1.45;
  float strataCoord = altitude * uStrataScale * 2.4 + warp * 2.1;
  float primaryBand = 0.5 + 0.5 * sin(strataCoord);
  float fineBand = 0.5 + 0.5 * sin(strataCoord * 3.1 + warp * 1.7);
  float strataMix = clamp(primaryBand * 0.68 + fineBand * 0.32, 0.0, 1.0);

  // Thin dark bedding creases between rock layers
  float beddingCrease = smoothstep(0.06, 0.22, abs(fract(strataCoord * 0.15915494) - 0.5));
  vec3 rockAlbedo = mix(uCliffColor, uStrataColor, strataMix) * mix(0.76, 1.04, beddingCrease);

  csm_DiffuseColor.rgb = mix(csm_DiffuseColor.rgb, rockAlbedo, cliffMask * 0.86);
  csm_Roughness = clamp(
    mix(csm_Roughness, mix(0.84, 0.98, 1.0 - strataMix * 0.45), cliffMask * 0.75),
    0.04,
    1.0
  );

  // Subtle glowing volcanic magma fissures when lavaGlow > 0
  if (uLavaGlow > 0.001) {
    float n1 = _rockFbm(vRockObjPos * (uStrataScale * 0.58) + vec3(0.0, uTime * 0.025, 0.0));
    float n2 = _rockNoise(vRockObjPos * (uStrataScale * 1.35) - vec3(uTime * 0.04, 0.0, uTime * 0.03));
    float ridge = 1.0 - abs(n1 * 2.0 - 1.0);
    float crack = pow(clamp(ridge, 0.0, 1.0), 6.5) * smoothstep(0.28, 0.82, n2);

    // Concentrate glowing fissures along steep fault lines with a slow pulse
    float pulse = 0.78 + 0.22 * sin(uTime * 1.45 + altitude * 2.3 + n2 * 4.0);
    float magmaMask = crack * mix(0.32, 1.0, cliffMask) * pulse;

    vec3 magmaCore = mix(vec3(0.96, 0.14, 0.02), vec3(1.0, 0.68, 0.16), smoothstep(0.22, 0.78, crack));
    csm_Emissive += magmaCore * magmaMask * uLavaGlow * 2.2;
    csm_Roughness = mix(csm_Roughness, 0.32, clamp(magmaMask * uLavaGlow, 0.0, 0.65));
  }
}
`;

const ENERGY_SHIELD_VERTEX_SHADER = /* glsl */ `
varying vec3 vShieldObjPos;
varying vec3 vShieldObjNormal;
varying vec3 vShieldViewNormal;
varying vec3 vShieldViewDir;

void main() {
  vShieldObjPos = position;
  vShieldObjNormal = normalize(normal);
  vShieldViewNormal = normalize(normalMatrix * normal);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vShieldViewDir = -mvPos.xyz;
}
`;

const ENERGY_SHIELD_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uShieldColor;
uniform float uOpacity;
uniform float uTime;
uniform float uImpact;
uniform float uHexScale;

varying vec3 vShieldObjPos;
varying vec3 vShieldObjNormal;
varying vec3 vShieldViewNormal;
varying vec3 vShieldViewDir;

// Exact 2D hexagonal grid edge distance + cell ID
vec4 _shieldHexGrid(vec2 uv) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec2 h = s * 0.5;
  vec2 a = mod(uv, s) - h;
  vec2 b = mod(uv - h, s) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 p = abs(gv);
  float edgeDist = 0.5 - max(dot(p, normalize(s)), p.x);
  vec2 id = uv - gv;
  return vec4(edgeDist, id.x, id.y, length(gv));
}

float _shieldCellHash(vec2 id) {
  return fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec3 objDir = normalize(vShieldObjPos + vec3(1e-5));
  vec3 objN = normalize(vShieldObjNormal + vec3(1e-5));

  // Triplanar hex projection eliminates polar pinching and UV seams
  vec3 blendW = pow(abs(objN), vec3(4.0));
  blendW /= max(blendW.x + blendW.y + blendW.z, 1e-4);

  vec4 hexXY = _shieldHexGrid(objDir.xy * uHexScale);
  vec4 hexYZ = _shieldHexGrid(objDir.yz * uHexScale);
  vec4 hexXZ = _shieldHexGrid(objDir.xz * uHexScale);

  float edgeXY = 1.0 - smoothstep(0.02, 0.085, hexXY.x);
  float edgeYZ = 1.0 - smoothstep(0.02, 0.085, hexYZ.x);
  float edgeXZ = 1.0 - smoothstep(0.02, 0.085, hexXZ.x);
  float hexEdge = edgeXY * blendW.z + edgeYZ * blendW.x + edgeXZ * blendW.y;

  float cellPulse =
    sin(uTime * 1.6 + _shieldCellHash(hexXY.yz) * 6.28318) * blendW.z +
    sin(uTime * 1.6 + _shieldCellHash(hexYZ.yz) * 6.28318) * blendW.x +
    sin(uTime * 1.6 + _shieldCellHash(hexXZ.yz) * 6.28318) * blendW.y;
  cellPulse = 0.5 + 0.5 * cellPulse;

  // Fresnel grazing edge glow
  vec3 viewN = normalize(vShieldViewNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 viewV = normalize(vShieldViewDir + vec3(1e-5));
  float ndotv = clamp(abs(dot(viewN, viewV)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.5);

  // Animated horizontal scanline shimmer + travelling energy sweep
  float scanLines = 0.5 + 0.5 * sin(objDir.y * 28.0 - uTime * 3.6);
  float sweepBand = pow(0.5 + 0.5 * sin(objDir.y * 4.2 - uTime * 1.4), 7.0);
  float shimmer = scanLines * 0.14 + sweepBand * 0.42 + cellPulse * 0.12;

  // Impact hit flash (0..1)
  float impact = clamp(uImpact, 0.0, 1.0);
  float impactRipple = 0.5 + 0.5 * sin(objDir.y * 18.0 - uTime * 14.0);
  float impactBoost = impact * (1.35 + hexEdge * 1.15 + impactRipple * 0.45);

  vec3 hotColor = mix(uShieldColor, vec3(1.0, 0.98, 1.0), clamp(impact * 0.65 + fresnel * 0.25, 0.0, 1.0));
  float pattern = 0.22 + fresnel * 0.85 + hexEdge * (0.58 + sweepBand * 0.35) + shimmer;
  float alpha = clamp(uOpacity * pattern + impact * 0.52, 0.0, 1.0);

  csm_DiffuseColor = vec4(hotColor, alpha);
  csm_Emissive = hotColor * (0.55 + fresnel * 1.35 + hexEdge * 0.95 + shimmer * 0.65 + impactBoost * 1.85);
  csm_Roughness = clamp(mix(0.24, 0.06, clamp(fresnel + impact * 0.5, 0.0, 1.0)), 0.04, 1.0);
}
`;

/**
 * Builds a PBR rocky planet terrain material using three-custom-shader-material
 * extending MeshStandardMaterial. Preserves vertexColors, flatShading, normalMap,
 * roughnessMap, aoMap, shadows, and PMREM IBL while layering 3D procedural cliff
 * rock strata on steep slopes and optional volcanic magma fissures.
 */
export function createRockyPlanetMaterial(
  baseOptions = {},
  {
    cliffColor = 0x5c3c2e,
    strataColor = 0x8a5a44,
    strataScale = 1.6,
    lavaGlow = 0,
    timeUniform,
  } = {}
) {
  const sharedTimeUniform = timeUniform ?? { value: 0 };

  return new CustomShaderMaterial({
    baseMaterial: THREE.MeshStandardMaterial,
    vertexColors: true,
    ...baseOptions,
    vertexShader: ROCKY_PLANET_VERTEX_SHADER,
    fragmentShader: ROCKY_PLANET_FRAGMENT_SHADER,
    uniforms: {
      uCliffColor: { value: new THREE.Color(cliffColor) },
      uStrataColor: { value: new THREE.Color(strataColor) },
      uStrataScale: { value: strataScale },
      uLavaGlow: { value: lavaGlow },
      uTime: sharedTimeUniform,
    },
    cacheKey: () => 'csm-rocky-planet-v1',
  });
}

/**
 * Builds an additive PBR orbital energy shield material using three-custom-shader-material
 * extending MeshStandardMaterial with a triplanar procedural hex grid, Fresnel edge glow,
 * animated scanline shimmer, and a hit-flash uImpact uniform (0..1).
 */
export function createEnergyShieldMaterial({
  color = 0x7df9ff,
  opacity = 0.28,
  timeUniform,
} = {}) {
  const sharedTimeUniform = timeUniform ?? { value: 0 };
  const shieldColor = new THREE.Color(color);

  return new CustomShaderMaterial({
    baseMaterial: THREE.MeshStandardMaterial,
    color: shieldColor.clone(),
    opacity,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    roughness: 0.18,
    metalness: 0.05,
    vertexShader: ENERGY_SHIELD_VERTEX_SHADER,
    fragmentShader: ENERGY_SHIELD_FRAGMENT_SHADER,
    uniforms: {
      uShieldColor: { value: shieldColor },
      uOpacity: { value: opacity },
      uTime: sharedTimeUniform,
      uImpact: { value: 0 },
      uHexScale: { value: 14.0 },
    },
    cacheKey: () => 'csm-energy-shield-v1',
  });
}
