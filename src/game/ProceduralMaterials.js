/**
 * Procedural PBR materials, cosmic PMREM IBL environment, and HDR linear-space
 * shader enhancers (Fresnel rim & subsurface scattering) ported from rio-gta.
 *
 * Guarded against missing DOM / Three.js so pure noise & shader-chaining unit
 * tests run cleanly in Node without browser globals.
 */

let _THREE = null;
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  try {
    const mod = await import('@enable3d/phaser-extension');
    _THREE = mod?.THREE || null;
  } catch {
    _THREE = null;
  }
}

// ---------------------------------------------------------------------------
// Deterministic Tileable 2D Noise & Heightfield Processing (Pure JS, Node-safe)
// ---------------------------------------------------------------------------

function hash2D(ix, iy, seed) {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

function quintic(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function periodicValueNoise2D(u, v, period, seed) {
  const p = Math.max(1, Math.round(period));
  const fx = u * p;
  const fy = v * p;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = quintic(fx - x0);
  const ty = quintic(fy - y0);

  const ix0 = ((x0 % p) + p) % p;
  const iy0 = ((y0 % p) + p) % p;
  const ix1 = (ix0 + 1) % p;
  const iy1 = (iy0 + 1) % p;

  const v00 = hash2D(ix0, iy0, seed);
  const v10 = hash2D(ix1, iy0, seed);
  const v01 = hash2D(ix0, iy1, seed);
  const v11 = hash2D(ix1, iy1, seed);

  const nx0 = v00 + (v10 - v00) * tx;
  const nx1 = v01 + (v11 - v01) * tx;
  return nx0 + (nx1 - nx0) * ty;
}

/**
 * Deterministic, strictly periodic 2D fractal Brownian motion on [0, 1) x [0, 1).
 * Always returns a finite value in [0, 1] with exact wraparound at integer boundaries.
 */
export function fbm2D(u, v, options = {}) {
  const opts = typeof options === 'number' ? { seed: options } : options || {};
  const octaves = Math.max(1, Math.floor(opts.octaves ?? 4));
  const basePeriod = Math.max(1, Math.round(opts.period ?? 8));
  const seed = Math.floor(opts.seed ?? 17);
  const persistence = opts.persistence ?? 0.5;
  const lacunarity = Math.max(1, Math.round(opts.lacunarity ?? 2));

  let sum = 0;
  let amp = 1;
  let ampSum = 0;
  let period = basePeriod;

  for (let o = 0; o < octaves; o += 1) {
    sum += periodicValueNoise2D(u, v, period, seed + o * 31) * amp;
    ampSum += amp;
    amp *= persistence;
    period *= lacunarity;
  }

  return ampSum > 0 ? Math.max(0, Math.min(1, sum / ampSum)) : 0.5;
}

/**
 * Generates a tileable deterministic heightfield Float32Array(size * size) in [0, 1].
 */
export function generateHeightField(
  size = 256,
  { octaves = 4, period = 8, seed = 17, persistence = 0.5, ridgeWeight = 0.18 } = {}
) {
  const n = Math.max(2, Math.floor(size));
  const field = new Float32Array(n * n);
  const rw = Math.max(0, Math.min(1, ridgeWeight));

  for (let y = 0; y < n; y += 1) {
    const v = y / n;
    for (let x = 0; x < n; x += 1) {
      const u = x / n;
      const base = fbm2D(u, v, { octaves, period, seed, persistence });
      if (rw > 0) {
        const ridgeSrc = periodicValueNoise2D(u, v, Math.max(2, Math.round(period)), seed + 97);
        const ridge = 1.0 - Math.abs(ridgeSrc * 2.0 - 1.0);
        field[y * n + x] = Math.max(0, Math.min(1, base * (1 - rw) + ridge * rw));
      } else {
        field[y * n + x] = base;
      }
    }
  }

  return field;
}

/**
 * Applies a tileable 3x3 box blur with periodic wraparound to pre-filter heightfields
 * before Sobel normal extraction so surfaces never shimmer or crawl at oblique angles.
 * Does not mutate the source field.
 */
export function blurHeightField(field, width, height = width, passes = 1) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const count = w * h;
  let src = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    src[i] = field[i] ?? 0;
  }

  const numPasses = Math.max(0, Math.floor(passes));
  if (numPasses === 0) return src;

  let dst = new Float32Array(count);
  for (let pass = 0; pass < numPasses; pass += 1) {
    for (let y = 0; y < h; y += 1) {
      const ym = y === 0 ? h - 1 : y - 1;
      const yp = y === h - 1 ? 0 : y + 1;
      const rowM = ym * w;
      const row0 = y * w;
      const rowP = yp * w;

      for (let x = 0; x < w; x += 1) {
        const xm = x === 0 ? w - 1 : x - 1;
        const xp = x === w - 1 ? 0 : x + 1;

        const avg =
          (src[rowM + xm] +
            src[rowM + x] +
            src[rowM + xp] +
            src[row0 + xm] +
            src[row0 + x] +
            src[row0 + xp] +
            src[rowP + xm] +
            src[rowP + x] +
            src[rowP + xp]) /
          9;
        dst[row0 + x] = avg;
      }
    }
    const tmp = src;
    src = dst;
    dst = tmp;
  }

  return src;
}

// ---------------------------------------------------------------------------
// Internal DOM / Canvas / Texture Helpers
// ---------------------------------------------------------------------------

function createRng(seed = 1337) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hasBrowserCanvas() {
  return (
    Boolean(_THREE) &&
    typeof document !== 'undefined' &&
    typeof document.createElement === 'function'
  );
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function finalizeTexture(canvas, { linear = true, repeatX = 1, repeatY = 1, channel = 0 } = {}) {
  const tex = new _THREE.CanvasTexture(canvas);
  tex.wrapS = _THREE.RepeatWrapping;
  tex.wrapT = _THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.colorSpace = linear ? _THREE.NoColorSpace : _THREE.SRGBColorSpace;
  tex.channel = channel;
  tex.userData = { ...(tex.userData || {}), sharedPBR: true };
  tex.needsUpdate = true;
  return tex;
}

function heightFieldToNormalCanvas(field, size, strength = 2.6) {
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const dst = img.data;

  const sample = (x, y) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return field[wy * size + wx];
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

function grayscaleFieldToCanvas(field, size) {
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const dst = img.data;

  for (let i = 0; i < size * size; i += 1) {
    const v = Math.max(0, Math.min(255, Math.round(field[i] * 255)));
    const idx = i * 4;
    dst[idx] = v;
    dst[idx + 1] = v;
    dst[idx + 2] = v;
    dst[idx + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

function canvasToHeightField(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    out[i] = data[i * 4] / 255;
  }
  return out;
}

function toUniformColor(color) {
  if (_THREE?.Color) {
    return color instanceof _THREE.Color ? color.clone() : new _THREE.Color(color);
  }
  if (typeof color === 'number') {
    return {
      r: ((color >> 16) & 255) / 255,
      g: ((color >> 8) & 255) / 255,
      b: (color & 255) / 255,
      isColor: true,
    };
  }
  if (color && typeof color === 'object' && 'r' in color && 'g' in color && 'b' in color) {
    return { r: Number(color.r) || 0, g: Number(color.g) || 0, b: Number(color.b) || 0, isColor: true };
  }
  return { r: 1, g: 1, b: 1, isColor: true };
}

function normalizeColorKey(color) {
  if (typeof color === 'number') return color.toString(16);
  if (typeof color === 'string') return color;
  if (color && typeof color.getHexString === 'function') return color.getHexString();
  if (color && typeof color === 'object') return `${color.r}_${color.g}_${color.b}`;
  return 'default';
}

// ---------------------------------------------------------------------------
// 1. Cosmic PMREM IBL Environment (Zero Per-Frame Cost, Mobile + Desktop)
// ---------------------------------------------------------------------------

/**
 * Bakes a rich cosmic PBR environment map once at boot via THREE.PMREMGenerator:
 * deep indigo-black space, luminous cyan/violet nebula bands, warm galactic core glow,
 * and two sharp star specular hotspots (pow(dot, 160) * 3.8) so metallic hulls, canopies,
 * bases, and fortress towers have crisp reflections on both mobile and desktop.
 */
export function initSpaceEnvironment(renderer, scene) {
  if (!renderer || !scene || !_THREE?.PMREMGenerator) return null;

  if (scene.userData?._spaceEnvRT) {
    scene.userData._spaceEnvRT.dispose();
    scene.userData._spaceEnvRT = null;
  }

  const pmrem = new _THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();

  const envScene = new _THREE.Scene();
  const envGeo = new _THREE.SphereGeometry(60, 32, 20);
  const envMat = new _THREE.ShaderMaterial({
    side: _THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);

        // Deep indigo-black cosmic base with gentle vertical luminance gradient
        float upT = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 spaceLow = vec3(0.018, 0.028, 0.068);
        vec3 spaceMid = vec3(0.032, 0.052, 0.118);
        vec3 spaceHigh = vec3(0.050, 0.072, 0.165);
        vec3 col = mix(spaceLow, spaceMid, smoothstep(0.0, 0.55, upT));
        col = mix(col, spaceHigh, smoothstep(0.45, 1.0, upT));

        // Tilted luminous cyan & violet galactic nebula ribbon for lively metallic reflections
        vec3 bandAxis = normalize(vec3(0.28, 0.88, -0.38));
        float planeDist = abs(dot(d, bandAxis));
        float ribbon = exp(-planeDist * planeDist * 9.5);
        float waveA = 0.5 + 0.5 * sin(d.x * 5.2 + d.z * 3.8 + d.y * 2.4);
        float waveB = 0.5 + 0.5 * cos(d.z * 4.6 - d.x * 3.1 + d.y * 3.5);
        vec3 cyanNeb = vec3(0.14, 0.52, 0.88);
        vec3 violetNeb = vec3(0.44, 0.20, 0.82);
        vec3 nebCol = mix(violetNeb, cyanNeb, smoothstep(0.22, 0.78, waveA));
        col += nebCol * ribbon * (0.42 + 0.58 * waveB) * 0.62;

        // Secondary off-axis teal/indigo sheen band for underside & flank readability
        float rimBand = exp(-pow(d.y + 0.25, 2.0) * 6.0);
        col += vec3(0.08, 0.24, 0.44) * rimBand * (0.45 + 0.55 * waveA) * 0.35;

        // Warm amber-gold galactic core bounce glow
        vec3 coreDir = normalize(vec3(-0.48, -0.20, 0.85));
        float coreDot = max(dot(d, coreDir), 0.0);
        col += vec3(1.0, 0.68, 0.34) * pow(max(coreDot, 0.0001), 5.0) * 0.52;
        col += vec3(1.0, 0.84, 0.56) * pow(max(coreDot, 0.0001), 24.0) * 0.45;

        // Two sharp bright star specular hotspots for dramatic glints on ships, canopies & bases
        vec3 star1Dir = normalize(vec3(0.54, 0.72, 0.43));
        float star1Dot = max(dot(d, star1Dir), 0.0);
        col += vec3(1.0, 0.96, 0.86) * pow(max(star1Dot, 0.0001), 14.0) * 0.50;
        col += vec3(1.0, 0.98, 0.92) * pow(max(star1Dot, 0.0001), 160.0) * 3.8;

        vec3 star2Dir = normalize(vec3(-0.68, 0.34, -0.65));
        float star2Dot = max(dot(d, star2Dir), 0.0);
        col += vec3(0.62, 0.88, 1.0) * pow(max(star2Dot, 0.0001), 16.0) * 0.42;
        col += vec3(0.76, 0.94, 1.0) * pow(max(star2Dot, 0.0001), 160.0) * 3.8;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const envSphere = new _THREE.Mesh(envGeo, envMat);
  envScene.add(envSphere);

  const envRT = pmrem.fromScene(envScene, 0.03);
  scene.environment = envRT.texture;
  scene.userData = { ...(scene.userData || {}), _spaceEnvRT: envRT };

  envGeo.dispose();
  envMat.dispose();
  pmrem.dispose();
  return envRT.texture;
}

// ---------------------------------------------------------------------------
// 2. Cached Procedural PBR Texture Sets (256x256, Mobile-Friendly, Node-Safe)
// ---------------------------------------------------------------------------

let _terrainPBRCache = null;
let _hullPBRCache = null;
let _citadelFacadeCache = null;

/**
 * Returns 256x256 linear procedural terrain PBR maps (`normalMap`, `roughnessMap`, `aoMap`),
 * pre-blurred with a tileable 3x3 box filter before Sobel normal extraction so surfaces
 * never crawl or shimmer. Returns null maps safely in Node / headless environments.
 */
export function getTerrainPBRMaps() {
  if (!hasBrowserCanvas()) {
    return { normalMap: null, roughnessMap: null, aoMap: null };
  }
  if (_terrainPBRCache) return _terrainPBRCache;

  const size = 256;
  const raw = generateHeightField(size, {
    octaves: 5,
    period: 6,
    seed: 41,
    persistence: 0.52,
    ridgeWeight: 0.22,
  });
  // Tileable 3x3 box blur prior to Sobel normals prevents pixel shimmer/crawl
  const blurred = blurHeightField(raw, size, size, 1);
  const wideBlurred = blurHeightField(blurred, size, size, 3);

  const roughField = new Float32Array(size * size);
  const aoField = new Float32Array(size * size);

  for (let i = 0; i < size * size; i += 1) {
    const h = blurred[i];
    const localAvg = wideBlurred[i];
    // Exposed stone ridges slightly smoother (~0.70), dusty basins matte (~0.96)
    roughField[i] = Math.max(0.70, Math.min(0.96, 0.94 - h * 0.22 + (localAvg - h) * 0.12));
    // Cavity AO: crevices darker (~0.74), ridges open (1.0)
    const cavity = Math.max(0, localAvg - h);
    aoField[i] = Math.max(0.74, Math.min(1.0, 0.88 + h * 0.12 - cavity * 0.95));
  }

  const normalCanvas = heightFieldToNormalCanvas(blurred, size, 2.7);
  const roughCanvas = grayscaleFieldToCanvas(roughField, size);
  const aoCanvas = grayscaleFieldToCanvas(aoField, size);

  _terrainPBRCache = {
    normalMap: finalizeTexture(normalCanvas, { linear: true }),
    roughnessMap: finalizeTexture(roughCanvas, { linear: true }),
    aoMap: finalizeTexture(aoCanvas, { linear: true, channel: 0 }),
  };
  return _terrainPBRCache;
}

/**
 * Returns 256x256 aerospace metal plating PBR maps (`map`, `normalMap`, `roughnessMap`, `aoMap`)
 * with crisp panel seams, subtle plate tonal contrast, blurred Sobel normals, roughness in
 * [0.28, 0.58], and seam AO in [0.72, 1.0]. Null-safe in Node.
 */
export function getHullPBRMaps() {
  if (!hasBrowserCanvas()) {
    return { map: null, normalMap: null, roughnessMap: null, aoMap: null };
  }
  if (_hullPBRCache) return _hullPBRCache;

  const size = 256;
  const rng = createRng(7079);

  const albedoCanvas = makeCanvas(size, size);
  const heightCanvas = makeCanvas(size, size);
  const roughCanvas = makeCanvas(size, size);
  const aoCanvas = makeCanvas(size, size);

  const aCtx = albedoCanvas.getContext('2d');
  const hCtx = heightCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const oCtx = aoCanvas.getContext('2d');

  // Neutral-bright aerospace alloy base (preserves material color tint cleanly)
  aCtx.fillStyle = '#e5ebf2';
  aCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(184,184,184)';
  hCtx.fillRect(0, 0, size, size);
  // Mid-sheen metal roughness (~0.38 -> byte 97, strictly inside [0.28, 0.58])
  rCtx.fillStyle = 'rgb(98,98,98)';
  rCtx.fillRect(0, 0, size, size);
  // Open armor face AO = 1.0
  oCtx.fillStyle = 'rgb(255,255,255)';
  oCtx.fillRect(0, 0, size, size);

  // Asymmetric aerospace hull plates (tileable 4x4 grid with subdivided accent panels)
  const xSplits = [0, 64, 144, 200, 256];
  const ySplits = [0, 56, 128, 196, 256];

  for (let ry = 0; ry < ySplits.length - 1; ry += 1) {
    const y0 = ySplits[ry];
    const ph = ySplits[ry + 1] - y0;
    for (let rx = 0; rx < xSplits.length - 1; rx += 1) {
      const x0 = xSplits[rx];
      const pw = xSplits[rx + 1] - x0;

      // Subtle per-plate tonal contrast [222..250] so plating reads crisply without muddying color
      const toneShift = Math.floor((rng() - 0.5) * 26);
      const ar = Math.max(216, Math.min(252, 236 + toneShift));
      const ag = Math.max(218, Math.min(252, 239 + toneShift));
      const ab = Math.max(222, Math.min(254, 243 + toneShift));
      aCtx.fillStyle = `rgb(${ar},${ag},${ab})`;
      aCtx.fillRect(x0 + 2, y0 + 2, pw - 4, ph - 4);

      // Subtle height variation per armor tile
      const plateH = 176 + Math.floor(rng() * 34);
      hCtx.fillStyle = `rgb(${plateH},${plateH},${plateH})`;
      hCtx.fillRect(x0 + 2, y0 + 2, pw - 4, ph - 4);

      // Brushed metal roughness variation inside [0.28, 0.44] (bytes 72..112)
      const plateRough = Math.round((0.29 + rng() * 0.14) * 255);
      rCtx.fillStyle = `rgb(${plateRough},${plateRough},${plateRough})`;
      rCtx.fillRect(x0 + 2, y0 + 2, pw - 4, ph - 4);

      // Fine directional brushed-alloy streaks inside each plate
      for (let s = 0; s < 14; s += 1) {
        const sy = y0 + 3 + rng() * (ph - 6);
        const sx = x0 + 3 + rng() * (pw - 14);
        const sw = 8 + rng() * Math.max(8, pw * 0.45);
        const light = rng() > 0.5;
        aCtx.fillStyle = light ? 'rgba(255,255,255,0.08)' : 'rgba(120,136,156,0.08)';
        aCtx.fillRect(sx, sy, Math.min(sw, x0 + pw - 3 - sx), 1);
        const rStreak = light ? 76 : 118;
        rCtx.fillStyle = `rgba(${rStreak},${rStreak},${rStreak},0.35)`;
        rCtx.fillRect(sx, sy, Math.min(sw, x0 + pw - 3 - sx), 1.5);
      }

      // Bevel catchlight along top/left edge of each panel
      aCtx.fillStyle = 'rgba(255,255,255,0.22)';
      aCtx.fillRect(x0 + 2, y0 + 2, pw - 4, 1.5);
      aCtx.fillRect(x0 + 2, y0 + 2, 1.5, ph - 4);
      hCtx.fillStyle = 'rgb(222,222,222)';
      hCtx.fillRect(x0 + 2, y0 + 2, pw - 4, 1.5);
      hCtx.fillRect(x0 + 2, y0 + 2, 1.5, ph - 4);

      // Corner micro-rivets / access latches
      const inset = 6;
      const rivets = [
        [x0 + inset, y0 + inset],
        [x0 + pw - inset, y0 + inset],
        [x0 + inset, y0 + ph - inset],
        [x0 + pw - inset, y0 + ph - inset],
      ];
      for (const [cx, cy] of rivets) {
        aCtx.fillStyle = 'rgba(154,166,182,0.55)';
        aCtx.fillRect(cx - 1, cy - 1, 2, 2);
        hCtx.fillStyle = 'rgb(112,112,112)';
        hCtx.fillRect(cx - 1, cy - 1, 2, 2);
        oCtx.fillStyle = 'rgb(206,206,206)';
        oCtx.fillRect(cx - 1, cy - 1, 2, 2);
      }

      // Occasional recessed service louver / maintenance hatch detail
      if ((rx + ry) % 3 === 1 && pw >= 56 && ph >= 52) {
        const vx = x0 + Math.floor(pw * 0.22);
        const vy = y0 + Math.floor(ph * 0.34);
        const vw = Math.floor(pw * 0.56);
        const vh = 14;
        aCtx.fillStyle = 'rgba(165,176,190,0.45)';
        aCtx.fillRect(vx, vy, vw, vh);
        hCtx.fillStyle = 'rgb(122,122,122)';
        hCtx.fillRect(vx, vy, vw, vh);
        oCtx.fillStyle = 'rgb(198,198,198)';
        oCtx.fillRect(vx, vy, vw, vh);
        rCtx.fillStyle = 'rgb(138,138,138)';
        rCtx.fillRect(vx, vy, vw, vh);

        for (let sl = 2; sl < vh - 2; sl += 4) {
          hCtx.fillStyle = 'rgb(64,64,64)';
          hCtx.fillRect(vx + 2, vy + sl, vw - 4, 1.5);
          oCtx.fillStyle = 'rgb(186,186,186)';
          oCtx.fillRect(vx + 2, vy + sl, vw - 4, 1.5);
        }
      }
    }
  }

  // Crisp recessed panel seam lines with soft AO halo and higher seam roughness [0.54..0.58]
  const drawHorizontalSeam = (y) => {
    // Soft AO feather around seam [0.72..1.0] -> bytes [184..255]
    oCtx.fillStyle = 'rgba(210,210,210,0.75)';
    oCtx.fillRect(0, (y - 2 + size) % size, size, 5);
    oCtx.fillStyle = 'rgb(184,184,184)';
    oCtx.fillRect(0, y, size, 2);

    aCtx.fillStyle = 'rgba(150,162,178,0.72)';
    aCtx.fillRect(0, y, size, 2);

    hCtx.fillStyle = 'rgb(42,42,42)';
    hCtx.fillRect(0, y, size, 2);

    rCtx.fillStyle = 'rgb(146,146,146)'; // ~0.57
    rCtx.fillRect(0, y, size, 2);
  };

  const drawVerticalSeam = (x) => {
    oCtx.fillStyle = 'rgba(210,210,210,0.75)';
    oCtx.fillRect((x - 2 + size) % size, 0, 5, size);
    oCtx.fillStyle = 'rgb(184,184,184)';
    oCtx.fillRect(x, 0, 2, size);

    aCtx.fillStyle = 'rgba(150,162,178,0.72)';
    aCtx.fillRect(x, 0, 2, size);

    hCtx.fillStyle = 'rgb(42,42,42)';
    hCtx.fillRect(x, 0, 2, size);

    rCtx.fillStyle = 'rgb(146,146,146)'; // ~0.57
    rCtx.fillRect(x, 0, 2, size);
  };

  for (let i = 0; i < ySplits.length - 1; i += 1) drawHorizontalSeam(ySplits[i]);
  for (let i = 0; i < xSplits.length - 1; i += 1) drawVerticalSeam(xSplits[i]);

  // Subtle tileable micro-grain blended into heightfield, then 3x3 box blur before Sobel normals
  const rawHullHeight = canvasToHeightField(heightCanvas);
  const grain = generateHeightField(size, { octaves: 3, period: 16, seed: 83, ridgeWeight: 0 });
  for (let i = 0; i < size * size; i += 1) {
    rawHullHeight[i] = Math.max(0, Math.min(1, rawHullHeight[i] * 0.92 + grain[i] * 0.08));
  }
  const blurredHullHeight = blurHeightField(rawHullHeight, size, size, 1);

  // Clamp roughness and AO pixel buffers strictly to [0.28, 0.58] and [0.72, 1.0]
  const rImg = rCtx.getImageData(0, 0, size, size);
  const rData = rImg.data;
  for (let i = 0; i < size * size; i += 1) {
    const idx = i * 4;
    const rawR = rData[idx] / 255 + (grain[i] - 0.5) * 0.05;
    const clamped = Math.max(0.28, Math.min(0.58, rawR));
    const b = Math.round(clamped * 255);
    rData[idx] = b;
    rData[idx + 1] = b;
    rData[idx + 2] = b;
    rData[idx + 3] = 255;
  }
  rCtx.putImageData(rImg, 0, 0);

  const oImg = oCtx.getImageData(0, 0, size, size);
  const oData = oImg.data;
  for (let i = 0; i < size * size; i += 1) {
    const idx = i * 4;
    const clamped = Math.max(0.72, Math.min(1.0, oData[idx] / 255));
    const b = Math.round(clamped * 255);
    oData[idx] = b;
    oData[idx + 1] = b;
    oData[idx + 2] = b;
    oData[idx + 3] = 255;
  }
  oCtx.putImageData(oImg, 0, 0);

  const normalCanvas = heightFieldToNormalCanvas(blurredHullHeight, size, 2.4);

  _hullPBRCache = {
    map: finalizeTexture(albedoCanvas, { linear: false }),
    normalMap: finalizeTexture(normalCanvas, { linear: true }),
    roughnessMap: finalizeTexture(roughCanvas, { linear: true }),
    aoMap: finalizeTexture(aoCanvas, { linear: true, channel: 0 }),
  };
  return _hullPBRCache;
}

/**
 * Returns 256x256 dark crimson-obsidian fortress plating maps (`map`, `emissiveMap`,
 * `normalMap`, `roughnessMap`) inspired by rio-gta's createApartmentFacadeTextures(),
 * with armored horizontal ribs, vertical piers, and glowing orange/red reactor window strips.
 * Null-safe in Node.
 */
export function getCitadelFacadeMaps() {
  if (!hasBrowserCanvas()) {
    return { map: null, emissiveMap: null, normalMap: null, roughnessMap: null };
  }
  if (_citadelFacadeCache) return _citadelFacadeCache;

  const size = 256;
  const rng = createRng(6661);

  const diffuseCanvas = makeCanvas(size, size);
  const emissiveCanvas = makeCanvas(size, size);
  const heightCanvas = makeCanvas(size, size);
  const roughCanvas = makeCanvas(size, size);

  const dCtx = diffuseCanvas.getContext('2d');
  const eCtx = emissiveCanvas.getContext('2d');
  const hCtx = heightCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');

  // Deep obsidian-crimson citadel armor plating
  dCtx.fillStyle = '#1b1d28';
  dCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(154,154,154)';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(142,142,142)'; // ~0.56 semi-matte obsidian plating
  rCtx.fillRect(0, 0, size, size);

  // Weathered dark basalt/obsidian armor mottling
  for (let i = 0; i < 64; i += 1) {
    const x = rng() * size;
    const y = rng() * size;
    const w = 12 + rng() * 38;
    const h = 10 + rng() * 28;
    dCtx.fillStyle = rng() > 0.5 ? 'rgba(54,40,56,0.22)' : 'rgba(12,13,20,0.28)';
    dCtx.fillRect(x, y, w, h);
    const rv = 124 + Math.floor(rng() * 48);
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.28)`;
    rCtx.fillRect(x, y, w, h);
  }

  const cols = 4;
  const rows = 8;
  const cw = size / cols;
  const rh = size / rows;
  const reactorGlows = ['#ff3b1f', '#ff5e1a', '#ff2442', '#ff8c2b', '#ff4d24'];

  for (let r = 0; r < rows; r += 1) {
    const slabY = r * rh;

    // Protruding beveled armored blast rib across each citadel deck
    dCtx.fillStyle = '#3b3e4f';
    dCtx.fillRect(0, slabY, size, 2);
    dCtx.fillStyle = '#2a2b38';
    dCtx.fillRect(0, slabY + 2, size, 4);
    dCtx.fillStyle = '#5c1828'; // subtle crimson armor trim stripe
    dCtx.fillRect(0, slabY + 6, size, 1.5);
    dCtx.fillStyle = '#0d0e15';
    dCtx.fillRect(0, slabY + 7.5, size, 2);

    hCtx.fillStyle = 'rgb(236,236,236)';
    hCtx.fillRect(0, slabY, size, 6);
    hCtx.fillStyle = 'rgb(76,76,76)';
    hCtx.fillRect(0, slabY + 6, size, 3);

    rCtx.fillStyle = 'rgb(104,104,104)'; // brushed metallic rib ~0.41
    rCtx.fillRect(0, slabY, size, 6);

    // Subtle overhang contact shadow beneath armor rib
    const aoGrad = dCtx.createLinearGradient(0, slabY + 9, 0, slabY + 15);
    aoGrad.addColorStop(0, 'rgba(6, 5, 10, 0.55)');
    aoGrad.addColorStop(1, 'rgba(6, 5, 10, 0.0)');
    dCtx.fillStyle = aoGrad;
    dCtx.fillRect(0, slabY + 9, size, 6);

    for (let c = 0; c < cols; c += 1) {
      const px = c * cw;

      // Vertical fortified buttress pier between reactor slit bays
      dCtx.fillStyle = '#2f3242';
      dCtx.fillRect(px, slabY, 6, rh);
      dCtx.fillStyle = '#474a5e';
      dCtx.fillRect(px + 1, slabY, 2, rh);
      hCtx.fillStyle = 'rgb(220,220,220)';
      hCtx.fillRect(px, slabY, 6, rh);
      rCtx.fillStyle = 'rgb(112,112,112)';
      rCtx.fillRect(px, slabY, 6, rh);

      // Recessed citadel viewport / reactor window strip
      const wx = px + 10;
      const wy = slabY + 12;
      const ww = cw - 16;
      const wh = rh - 17;

      // Deep armored embrasure cavity
      dCtx.fillStyle = '#0c0d14';
      dCtx.fillRect(wx - 2, wy - 1, ww + 4, wh + 2);
      dCtx.fillStyle = '#19131c';
      dCtx.fillRect(wx, wy, ww, wh);

      hCtx.fillStyle = 'rgb(34,34,34)';
      hCtx.fillRect(wx, wy, ww, wh);
      rCtx.fillStyle = 'rgb(46,46,46)'; // glossy dark armored glass ~0.18
      rCtx.fillRect(wx, wy, ww, wh);

      // Glowing orange/red reactor window strips (~62% lit decks for dramatic silhouette)
      const lit = rng() < 0.62 || (r % 3 === 1 && c % 2 === 0);
      if (lit) {
        const glowColor = reactorGlows[Math.floor(rng() * reactorGlows.length)];
        eCtx.fillStyle = glowColor;
        eCtx.fillRect(wx + 1, wy + 2, ww - 2, wh - 4);

        // Bright incandescent core slit inside window
        eCtx.fillStyle = '#ffd180';
        eCtx.fillRect(wx + 3, wy + Math.floor(wh * 0.42), ww - 6, Math.max(2, Math.floor(wh * 0.22)));

        // Subtle warm bounce on diffuse glass so lit bays read in bright sunlight too
        dCtx.fillStyle = 'rgba(255, 92, 34, 0.34)';
        dCtx.fillRect(wx + 1, wy + 2, ww - 2, wh - 4);
      }

      // Vertical blast shutter mullions cutting across reactor strip
      for (const frac of [0.33, 0.67]) {
        const mx = Math.round(wx + ww * frac);
        dCtx.fillStyle = '#262836';
        dCtx.fillRect(mx - 1, wy, 2, wh);
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(mx - 1, wy, 2, wh);
        hCtx.fillStyle = 'rgb(148,148,148)';
        hCtx.fillRect(mx - 1, wy, 2, wh);
      }
    }
  }

  // Subtle vertical magma power conduit stripe along one column
  const conduitX = Math.floor(size * 0.5) - 2;
  dCtx.fillStyle = '#3d1520';
  dCtx.fillRect(conduitX, 0, 4, size);
  eCtx.fillStyle = '#ff381e';
  for (let y = 4; y < size; y += 16) {
    eCtx.fillRect(conduitX + 1, y, 2, 8);
  }

  const rawHeight = canvasToHeightField(heightCanvas);
  const blurredHeight = blurHeightField(rawHeight, size, size, 1);
  const normalCanvas = heightFieldToNormalCanvas(blurredHeight, size, 2.8);

  _citadelFacadeCache = {
    map: finalizeTexture(diffuseCanvas, { linear: false }),
    emissiveMap: finalizeTexture(emissiveCanvas, { linear: false }),
    normalMap: finalizeTexture(normalCanvas, { linear: true }),
    roughnessMap: finalizeTexture(roughCanvas, { linear: true }),
  };
  return _citadelFacadeCache;
}

// ---------------------------------------------------------------------------
// 3. Linear HDR Shader Enhancers (Fresnel Rim & Subsurface Scattering)
// ---------------------------------------------------------------------------

/**
 * Injects view-dependent Fresnel rim lighting into `#include <opaque_fragment>`
 * modifying `outgoingLight` in linear HDR (ported from rio-gta/src/world/atmosphere.js).
 * Safely chains with existing `onBeforeCompile` and `customProgramCacheKey`.
 */
export function applyFresnelRim(
  material,
  { color = 0x93c5fd, intensity = 0.45, power = 3.0 } = {}
) {
  if (!material) return material;

  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  const colorKey = normalizeColorKey(color);

  material.customProgramCacheKey = function () {
    const base = prevCacheKey ? prevCacheKey.call(this) : '';
    return `${base}_fresnelRim_${colorKey}_${intensity}_${power}`;
  };

  material.onBeforeCompile = function (shader, renderer) {
    if (prevOnBeforeCompile) prevOnBeforeCompile.call(this, shader, renderer);

    shader.uniforms.uRimColor = { value: toUniformColor(color) };
    shader.uniforms.uRimIntensity = { value: intensity };
    shader.uniforms.uRimPower = { value: power };

    if (!shader.fragmentShader.includes('uniform vec3 uRimColor;')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uRimColor;
        uniform float uRimIntensity;
        uniform float uRimPower;`
      );
    }

    if (!shader.fragmentShader.includes('_fresnelRimFactor')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `vec3 _fresnelViewDir = normalize(vViewPosition);
        float _fresnelNdotV = clamp(dot(normalize(normal), _fresnelViewDir), 0.0, 1.0);
        float _fresnelRimFactor = pow(max(1.0 - _fresnelNdotV, 0.0001), uRimPower);
        outgoingLight += uRimColor * _fresnelRimFactor * uRimIntensity;
        #include <opaque_fragment>`
      );
    }
  };

  material.needsUpdate = true;
  return material;
}

/**
 * Injects sun-backlit wrap Subsurface Scattering into `#include <opaque_fragment>`
 * modifying `outgoingLight` in linear HDR (ported from rio-gta/src/world/atmosphere.js).
 * Safely chains with existing `onBeforeCompile` and `customProgramCacheKey`.
 */
export function applySubsurfaceScattering(
  material,
  sunUniform,
  { color = 0x7df9ff, intensity = 0.65, power = 2.8 } = {}
) {
  if (!material) return material;

  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  const colorKey = normalizeColorKey(color);
  const resolvedSunUniform =
    sunUniform && typeof sunUniform === 'object' && 'value' in sunUniform
      ? sunUniform
      : { value: sunUniform || { x: 0.5, y: 0.7, z: 0.4 } };

  material.customProgramCacheKey = function () {
    const base = prevCacheKey ? prevCacheKey.call(this) : '';
    return `${base}_sss_${colorKey}_${intensity}_${power}`;
  };

  material.onBeforeCompile = function (shader, renderer) {
    if (prevOnBeforeCompile) prevOnBeforeCompile.call(this, shader, renderer);

    shader.uniforms.uSssColor = { value: toUniformColor(color) };
    shader.uniforms.uSssIntensity = { value: intensity };
    shader.uniforms.uSssPower = { value: power };
    shader.uniforms.uSssSunDir = resolvedSunUniform;

    if (!shader.fragmentShader.includes('uniform vec3 uSssColor;')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSssColor;
        uniform float uSssIntensity;
        uniform float uSssPower;
        uniform vec3 uSssSunDir;`
      );
    }

    if (!shader.fragmentShader.includes('_sssBacklit')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `vec3 _sssViewDir = normalize(vViewPosition);
        vec3 _sssSunView = normalize((viewMatrix * vec4(uSssSunDir, 0.0)).xyz);
        float _sssBacklit = pow(max(clamp(dot(_sssViewDir, -_sssSunView), 0.0, 1.0), 0.0001), uSssPower);
        float _sssWrap = clamp(dot(normalize(normal), _sssSunView) * 0.5 + 0.5, 0.0, 1.0);
        outgoingLight += uSssColor * diffuseColor.rgb * (_sssBacklit * 0.95 + _sssWrap * 0.24) * uSssIntensity;
        #include <opaque_fragment>`
      );
    }
  };

  material.needsUpdate = true;
  return material;
}
