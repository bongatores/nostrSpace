// Volumetric spherical planet clouds adapted from AllWeatherJS (MIT License)
// Copyright (c) 2026 Max Liebscher and AllWeatherJS contributors
// https://github.com/maxliebscher/AllWeatherJS
//
// Ports AllWeatherJS's 3D tileable Worley-Perlin RG8 volume noise (lattice /
// makeCloudNoise) and multi-order Beer-Lambert + dual-lobe Henyey-Greenstein
// cloud illumination onto a seamless spherical volumetric raymarched shell
// around each planet (visible from orbit, fly-through, and planetary surface).

import * as THREE from 'three';

export const BIOME_CLOUD_PROFILES = Object.freeze({
  Meadow: Object.freeze({
    coverage: 0.48,
    density: 1.4,
    tint: 0xffffff,
    windSpeed: 0.018,
    noiseScale: 2.35,
    altMinFrac: 0.14,
    altMaxFrac: 0.27,
    emberGlow: 0.0,
  }),
  Ocean: Object.freeze({
    coverage: 0.56,
    density: 1.48,
    tint: 0xf4faff,
    windSpeed: 0.024,
    noiseScale: 2.2,
    altMinFrac: 0.13,
    altMaxFrac: 0.27,
    emberGlow: 0.0,
  }),
  Glacier: Object.freeze({
    coverage: 0.54,
    density: 1.35,
    tint: 0xe6f3ff,
    windSpeed: 0.026,
    noiseScale: 2.45,
    altMinFrac: 0.12,
    altMaxFrac: 0.25,
    emberGlow: 0.0,
  }),
  Coral: Object.freeze({
    coverage: 0.49,
    density: 1.32,
    tint: 0xfff5ec,
    windSpeed: 0.02,
    noiseScale: 2.35,
    altMinFrac: 0.14,
    altMaxFrac: 0.27,
    emberGlow: 0.0,
  }),
  Dune: Object.freeze({
    coverage: 0.3,
    density: 0.98,
    tint: 0xffead0,
    windSpeed: 0.022,
    noiseScale: 2.6,
    altMinFrac: 0.15,
    altMaxFrac: 0.26,
    emberGlow: 0.0,
  }),
  Rust: Object.freeze({
    coverage: 0.38,
    density: 1.12,
    tint: 0xf2c6a0,
    windSpeed: 0.025,
    noiseScale: 2.5,
    altMinFrac: 0.13,
    altMaxFrac: 0.25,
    emberGlow: 0.0,
  }),
  Volcanic: Object.freeze({
    coverage: 0.62,
    density: 1.65,
    tint: 0x9b8278,
    windSpeed: 0.028,
    noiseScale: 2.15,
    altMinFrac: 0.12,
    altMaxFrac: 0.26,
    emberGlow: 0.42,
  }),
});

export function getBiomeCloudProfile(biomeName) {
  return BIOME_CLOUD_PROFILES[biomeName] || BIOME_CLOUD_PROFILES.Meadow;
}

/**
 * Tileable 3D Worley cellular + Perlin gradient lattice adapted from
 * AllWeatherJS (`src/clouds/noise.js`).
 */
function buildLattice(n, seed) {
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const pitch = n + 2;
  const slice = pitch * pitch;
  const count = pitch * slice;
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const z = new Float32Array(count);
  const a = new Float32Array(count);
  const b = new Float32Array(count);
  const c = new Float32Array(count);

  for (let k = 1; k <= n; k += 1) {
    for (let j = 1; j <= n; j += 1) {
      for (let i = 1; i <= n; i += 1) {
        const u = i + j * pitch + k * slice;
        x[u] = 0.08 + 0.84 * random();
        y[u] = 0.08 + 0.84 * random();
        z[u] = 0.08 + 0.84 * random();
        const p = random() * Math.PI * 2;
        const t = random() * 2 - 1;
        const r = Math.sqrt(1 - t * t);
        a[u] = Math.cos(p) * r;
        b[u] = Math.sin(p) * r;
        c[u] = t;
      }
    }
  }

  const wrap = (i) => (i === 0 ? n : i > n ? 1 : i);
  for (let k = 0; k < pitch; k += 1) {
    for (let j = 0; j < pitch; j += 1) {
      for (let i = 0; i < pitch; i += 1) {
        const u = i + j * pitch + k * slice;
        const v = wrap(i) + wrap(j) * pitch + wrap(k) * slice;
        x[u] = x[v];
        y[u] = y[v];
        z[u] = z[v];
        a[u] = a[v];
        b[u] = b[v];
        c[u] = c[v];
      }
    }
  }

  function cells(u, v, w) {
    u *= n;
    v *= n;
    w *= n;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const k = Math.floor(w);
    u -= i;
    v -= j;
    w -= k;
    const base = i + 1 + (j + 1) * pitch + (k + 1) * slice;
    let d = 2;
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const row = base + dz * slice + dy * pitch;
        for (let dx = -1; dx <= 1; dx += 1) {
          const id = row + dx;
          const ex = dx + x[id] - u;
          const ey = dy + y[id] - v;
          const ez = dz + z[id] - w;
          const dd = ex * ex + ey * ey + ez * ez;
          if (dd < d) d = dd;
        }
      }
    }
    return 1 - Math.sqrt(d);
  }

  const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  function waves(u, v, w) {
    u *= n;
    v *= n;
    w *= n;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const k = Math.floor(w);
    u -= i;
    v -= j;
    w -= k;
    const base = i + 1 + (j + 1) * pitch + (k + 1) * slice;
    const s = smooth(u);
    const t = smooth(v);
    const r = smooth(w);
    let sum = 0;
    for (let dz = 0; dz < 2; dz += 1) {
      for (let dy = 0; dy < 2; dy += 1) {
        const row = base + dz * slice + dy * pitch;
        const weight = (dy ? t : 1 - t) * (dz ? r : 1 - r);
        const p = u * a[row] + (v - dy) * b[row] + (w - dz) * c[row];
        const q = (u - 1) * a[row + 1] + (v - dy) * b[row + 1] + (w - dz) * c[row + 1];
        sum += weight * (p + (q - p) * s);
      }
    }
    return sum;
  }

  return { cells, waves };
}

/**
 * Generates a tileable 3D RG8 Worley-Perlin cloud volume buffer
 * (R = rounded Worley cumulus lobes, G = cohesive Perlin billows/erosion).
 */
export function generateCloudNoiseBytes(width = 48) {
  const fine = buildLattice(13, 621);
  const mid = buildLattice(7, 1701);
  const broad = buildLattice(4, 1982);
  const bytes = new Uint8Array(width * width * width * 2);
  const pack = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  let idx = 0;
  for (let z = 0; z < width; z += 1) {
    const w = (z + 0.5) / width;
    for (let y = 0; y < width; y += 1) {
      const v = (y + 0.5) / width;
      for (let x = 0; x < width; x += 1) {
        const u = (x + 0.5) / width;
        const low = broad.waves(u, v, w);
        const medium = mid.waves(u, v, w);
        const lobes =
          0.59 * broad.cells(u, v, w) +
          0.29 * mid.cells(u, v, w) +
          0.12 * fine.cells(u, v, w);
        bytes[idx] = pack(0.48 + 1.3 * (lobes - 0.5) + 0.19 * medium);
        bytes[idx + 1] = pack(0.5 + 0.83 * low + 0.3 * medium + 0.15 * fine.waves(u, v, w));
        idx += 2;
      }
    }
  }
  return bytes;
}

let _sharedCloudNoiseTex = null;
export function getSharedCloudNoiseTexture(width = 48) {
  if (_sharedCloudNoiseTex) return _sharedCloudNoiseTex;
  const data = generateCloudNoiseBytes(width);
  const tex = new THREE.Data3DTexture(data, width, width, width);
  tex.format = THREE.RGFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  _sharedCloudNoiseTex = tex;
  return tex;
}

const sharedCloudShellGeo = new THREE.IcosahedronGeometry(1, 5);

const PLANET_CLOUD_VERT = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vCamLocal;

  void main() {
    vLocalPos = position;
    vec3 planetCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vec3 axisX = modelMatrix[0].xyz;
    float invScale2 = 1.0 / max(dot(axisX, axisX), 1e-8);
    vec3 dCam = cameraPosition - planetCenter;
    vCamLocal = vec3(
      dot(dCam, modelMatrix[0].xyz),
      dot(dCam, modelMatrix[1].xyz),
      dot(dCam, modelMatrix[2].xyz)
    ) * invScale2;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const PLANET_CLOUD_FRAG = /* glsl */ `
  uniform highp sampler3D uCloudNoise;
  uniform vec3 uSunDir;
  uniform vec3 uCloudTint;
  uniform vec3 uHorizonColor;
  uniform float uTime;
  uniform float uInnerR;
  uniform float uPlanetR;
  uniform float uCoverage;
  uniform float uDensity;
  uniform float uNoiseScale;
  uniform float uWindSpeed;
  uniform float uSeed;
  uniform float uEmberGlow;
  uniform float uOpacity;

  varying vec3 vLocalPos;
  varying vec3 vCamLocal;

  vec2 raySphere(vec3 ro, vec3 rd, float r) {
    float b = dot(ro, rd);
    float c = dot(ro, ro) - r * r;
    float h = b * b - c;
    if (h < 0.0) return vec2(-1.0);
    h = sqrt(h);
    return vec2(-b - h, -b + h);
  }

  // Henyey-Greenstein phase lobe (AllWeatherJS cloudPhase)
  float hgPhase(float mu, float g) {
    float g2 = g * g;
    float denom = max(1.0 + g2 - 2.0 * g * mu, 0.06);
    return (1.0 - g2) / (12.5663706 * denom * sqrt(denom));
  }

  // Dual-lobe forward + back scattering adapted from AllWeatherJS
  float cloudPhase(float mu) {
    float forward = 0.87 * hgPhase(mu, 0.64) + 0.13 * hgPhase(mu, -0.24);
    float silver = pow(max(0.0, mu), 6.0) * 0.42;
    return clamp(forward * 2.2 + silver, 0.18, 2.35);
  }

  // Sample volumetric cloud density at normalized planet-local position p
  float sampleCloud(vec3 p, float tDrift, bool detailed) {
    float r = length(p);
    float h = (r - uInnerR) / max(1.0 - uInnerR, 0.001);
    if (h <= 0.0 || h >= 1.0) return 0.0;

    // Flat condensation base + rounded convective towers
    float heightProfile = smoothstep(0.0, 0.22, h) * (1.0 - smoothstep(0.56, 1.0, h));
    if (heightProfile <= 0.001) return 0.0;

    // Swirl advection around planet Y-axis so bands drift smoothly across the globe
    float ca = cos(tDrift);
    float sa = sin(tDrift);
    vec3 sp = vec3(p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca);

    // Seamless 3D Worley-Perlin lookup (R = Worley lobes, G = Perlin waves)
    vec3 q = sp * uNoiseScale + vec3(uSeed * 0.137, uSeed * 0.293, uSeed * 0.419);
    vec2 baseGrain = texture(uCloudNoise, q * 0.42 + vec3(0.0, tDrift * 0.18, 0.0)).rg;
    vec2 billow = texture(uCloudNoise, q * 0.88 + vec3(baseGrain.g * 0.14, h * 0.24, baseGrain.r * 0.14)).rg;

    float shape = 0.56 * baseGrain.g + 0.44 * billow.r;
    // Slight latitude banding so planets read with recognizable weather belts
    float belt = 0.05 * sin(sp.y * 7.5 + baseGrain.g * 2.6);
    float mass = (shape + belt) * heightProfile - (1.0 - uCoverage);
    if (mass <= 0.0) return 0.0;

    if (detailed) {
      vec2 erode = texture(uCloudNoise, q * 2.35 + vec3(tDrift * 0.35, -h * 0.4, 0.17)).rg;
      float shred = (erode.r - 0.5) * 0.22 + (erode.g - 0.5) * 0.14;
      mass += shred * (0.45 + 0.55 * h);
    }

    return smoothstep(0.0, 0.26, mass) * uDensity;
  }

  void main() {
    if (uOpacity <= 0.005) discard;

    vec3 ro = vCamLocal;
    vec3 rd = normalize(vLocalPos - ro);
    float camR = length(ro);

    vec2 outerHit = raySphere(ro, rd, 1.0);
    if (outerHit.y <= 0.0) discard;

    vec2 innerHit = raySphere(ro, rd, uInnerR);
    vec2 planetHit = raySphere(ro, rd, uPlanetR);

    float tStart = max(0.0, outerHit.x);
    float tEnd = outerHit.y;

    if (camR > 1.0) {
      // Viewing from space: stop at inner cloud base or solid planet
      if (innerHit.x > tStart) tEnd = min(tEnd, innerHit.x);
      if (planetHit.x > tStart) tEnd = min(tEnd, planetHit.x);
    } else if (camR < uInnerR) {
      // Viewing from planet surface looking up: start at inner cloud base
      if (planetHit.x > 0.0 && planetHit.x < innerHit.y) discard;
      tStart = max(0.0, innerHit.y);
      tEnd = outerHit.y;
    } else {
      // Flying directly through the cloud deck
      tStart = 0.0;
      if (innerHit.x > 0.0) tEnd = min(tEnd, innerHit.x);
    }

    float segLen = tEnd - tStart;
    if (segLen <= 0.001) discard;

    // Limit march span on grazing chords for smooth 60fps performance
    float maxSpan = min(segLen, 0.78);
    const int STEPS = 6;
    float dt = maxSpan / float(STEPS);

    // Subtle screen-space dither to eliminate banding with 6 steps
    float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    float t = tStart + dt * dither;

    vec3 sunDir = normalize(uSunDir);
    float mu = dot(rd, sunDir);
    float phase = cloudPhase(mu);
    float tDrift = uTime * uWindSpeed;
    bool useFineDetail = camR < 1.32;

    vec3 accumLight = vec3(0.0);
    float transmittance = 1.0;

    for (int i = 0; i < STEPS; i++) {
      vec3 pos = ro + rd * t;
      float dens = sampleCloud(pos, tDrift, useFineDetail);
      if (dens > 0.006) {
        vec3 upDir = normalize(pos);
        float ndl = dot(upDir, sunDir);
        float dayAmt = smoothstep(-0.22, 0.30, ndl);
        float twX = (ndl + 0.02) * 4.8;
        float twilight = exp(-(twX * twX));

        // Fast single-tap directional Beer-Lambert self-shadow toward parent star
        float lStep = (1.0 - uInnerR) * 0.42;
        float lightDepth = sampleCloud(pos + sunDir * lStep, tDrift, false) * lStep * 8.5;

        // Multi-order Beer-Lambert penetration from AllWeatherJS (bankLight)
        vec3 penetration = exp(-lightDepth * vec3(1.0, 0.376, 0.098));
        float h = clamp((length(pos) - uInnerR) / max(1.0 - uInnerR, 0.001), 0.0, 1.0);
        float sunEnergy = penetration.x * phase * 0.62
                        + penetration.y * 0.42
                        + penetration.z * 0.16;

        vec3 sunCol = mix(vec3(1.0, 0.97, 0.92), vec3(1.0, 0.46, 0.16), twilight * 0.85);
        vec3 direct = sunCol * sunEnergy * (dayAmt + twilight * 0.55);

        // Ambient sky & shadowed underside scattering + night starlight floor
        vec3 skyAmbient = mix(uHorizonColor * 0.48, vec3(0.86, 0.92, 1.0), 0.35 + 0.45 * h)
                        * (0.28 + 0.42 * h) * dayAmt;
        vec3 nightCol = vec3(0.035, 0.055, 0.105) * (0.55 + 0.45 * h);
        vec3 ember = vec3(1.0, 0.32, 0.06) * uEmberGlow * (1.0 - h) * (0.45 + 0.55 * (1.0 - dayAmt));

        vec3 sampleCol = (direct + skyAmbient + nightCol) * uCloudTint + ember;

        float stepExt = dens * dt * 5.6;
        float stepTrans = exp(-stepExt);
        accumLight += transmittance * sampleCol * (1.0 - stepTrans);
        transmittance *= stepTrans;

        if (transmittance < 0.035) {
          transmittance = 0.0;
          break;
        }
      }
      t += dt;
    }

    float alpha = (1.0 - transmittance) * uOpacity;
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(accumLight * uOpacity, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Builds a seamless volumetric spherical cloud shell for a planet, driven by
 * AllWeatherJS's 3D Worley-Perlin noise and multi-scattering optical model.
 */
export function createPlanetCloudShell(def, sunUniform, timeUniform) {
  const pal = def.palette || {};
  const profile = getBiomeCloudProfile(pal.name);
  const R = def.radius || 26;
  const innerRadius = R + Math.max(2.2, R * profile.altMinFrac);
  const outerRadius = R + Math.max(4.4, R * profile.altMaxFrac);
  const planetRadius = R + (def.water || 0) * 0.5;

  const noiseTex = getSharedCloudNoiseTexture();
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    fog: false,
    uniforms: {
      uCloudNoise: { value: noiseTex },
      uSunDir: { value: sunUniform?.value ? sunUniform.value.clone() : new THREE.Vector3(0.4, 0.8, 0.4).normalize() },
      uCloudTint: { value: new THREE.Color(profile.tint) },
      uHorizonColor: { value: new THREE.Color(pal.horizon ?? 0x7dd3fc) },
      uTime: timeUniform || { value: 0 },
      uInnerR: { value: innerRadius / outerRadius },
      uPlanetR: { value: planetRadius / outerRadius },
      uCoverage: { value: profile.coverage },
      uDensity: { value: profile.density },
      uNoiseScale: { value: profile.noiseScale },
      uWindSpeed: { value: profile.windSpeed },
      uSeed: { value: Number(def.seed) || 1 },
      uEmberGlow: { value: profile.emberGlow },
      uOpacity: { value: 0.92 },
    },
    vertexShader: PLANET_CLOUD_VERT,
    fragmentShader: PLANET_CLOUD_FRAG,
  });

  const mesh = new THREE.Mesh(sharedCloudShellGeo, mat);
  mesh.scale.setScalar(outerRadius);
  mesh.renderOrder = 2;
  mesh.frustumCulled = true;

  return {
    mesh,
    material: mat,
    innerRadius,
    outerRadius,
    profile,
    syncSun(worldSunDir, spinAngle = 0) {
      // Transform world sun direction into spinGroup's local frame (inverse Y rotation)
      const c = Math.cos(spinAngle);
      const s = Math.sin(spinAngle);
      const sx = worldSunDir.x * c - worldSunDir.z * s;
      const sz = worldSunDir.x * s + worldSunDir.z * c;
      mat.uniforms.uSunDir.value.set(sx, worldSunDir.y, sz).normalize();
    },
  };
}
