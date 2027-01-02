/**
 * Cohesive Desktop Post-Processing Pipeline for NostrSpace.
 *
 * Inspired by Plastic Jungle's `Post` class (`src/post.ts`), engineered for
 * NostrSpace's hard-vacuum sci-fi depth range (0.08..9600) AND fast frame times
 * on integrated/laptop GPUs:
 * - Single HalfFloat scene render target with DepthTexture (no expensive 4x MSAA
 *   HalfFloat resolve or full-res 10-level mipmap generation every frame)
 * - Quarter-res (1/4 W x 1/4 H) dual-pass Kawase soft bloom (wide smooth glow
 *   halos at ~1/16th the pixel count of full-res bloom)
 * - Optional strictly near-field (z < 65) half-res depth-reconstructed SSAO
 *   (6 golden-angle taps, instant raw-depth early exit for space/distant planets)
 * - Final composite: 5-tap bilateral depth-aware AO blur + bloom combine +
 *   single ACES Filmic tone mapping + Cosmic Film grade + subtle lens vignette.
 */
import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const DEPTH_HELPER = /* glsl */ `
  uniform sampler2D tDepth;
  uniform float uNear;
  uniform float uFar;
  float linearDepth(vec2 uv) {
    float d = texture2D(tDepth, uv).r;
    return (uNear * uFar) / max(uFar - d * (uFar - uNear), 1e-5);
  }
`;

const BLOOM_EXTRACT_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tColor;
  uniform vec2 uInvRes;
  uniform float uBloomThreshold;

  vec3 softThreshold(vec3 col) {
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float soft = smoothstep(uBloomThreshold - 0.14, uBloomThreshold + 0.36, lum);
    return min(col * soft, vec3(4.2));
  }

  void main() {
    vec2 o = uInvRes * 1.25;
    vec3 c = softThreshold(texture2D(tColor, vUv + vec2(-o.x, -o.y)).rgb)
           + softThreshold(texture2D(tColor, vUv + vec2( o.x, -o.y)).rgb)
           + softThreshold(texture2D(tColor, vUv + vec2(-o.x,  o.y)).rgb)
           + softThreshold(texture2D(tColor, vUv + vec2( o.x,  o.y)).rgb);
    gl_FragColor = vec4(c * 0.25, 1.0);
  }
`;

const BLOOM_BLUR_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tBloom;
  uniform vec2 uBloomInvRes;

  void main() {
    vec2 d = uBloomInvRes * 1.6;
    vec3 c = texture2D(tBloom, vUv).rgb * 0.24
           + texture2D(tBloom, vUv + vec2( d.x,  d.y)).rgb * 0.14
           + texture2D(tBloom, vUv + vec2(-d.x,  d.y)).rgb * 0.14
           + texture2D(tBloom, vUv + vec2( d.x, -d.y)).rgb * 0.14
           + texture2D(tBloom, vUv + vec2(-d.x, -d.y)).rgb * 0.14
           + texture2D(tBloom, vUv + vec2( d.x * 2.1, 0.0)).rgb * 0.05
           + texture2D(tBloom, vUv + vec2(-d.x * 2.1, 0.0)).rgb * 0.05
           + texture2D(tBloom, vUv + vec2(0.0,  d.y * 2.1)).rgb * 0.05
           + texture2D(tBloom, vUv + vec2(0.0, -d.y * 2.1)).rgb * 0.05;
    gl_FragColor = vec4(c, 1.0);
  }
`;

const SSAO_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform vec2 uProjScale;
  uniform vec2 uInvRes;
  uniform float uAoMaxDist;
  ${DEPTH_HELPER}

  vec3 viewPosAt(vec2 uv) {
    float z = linearDepth(uv);
    return vec3((uv * 2.0 - 1.0) * uProjScale * z, -z);
  }

  void main() {
    float rawD = texture2D(tDepth, vUv).r;
    if (rawD >= 0.9995) {
      gl_FragColor = vec4(1.0, uFar, 0.0, 1.0);
      return;
    }
    float z = (uNear * uFar) / max(uFar - rawD * (uFar - uNear), 1e-5);
    // Strict near-field cutoff: stars, distant planets & deep space exit immediately
    if (z >= uAoMaxDist || z <= uNear * 1.5) {
      gl_FragColor = vec4(1.0, z, 0.0, 1.0);
      return;
    }
    vec3 p = vec3((vUv * 2.0 - 1.0) * uProjScale * z, -z);

    vec3 r = viewPosAt(vUv + vec2(uInvRes.x, 0.0));
    vec3 l = viewPosAt(vUv - vec2(uInvRes.x, 0.0));
    vec3 t = viewPosAt(vUv + vec2(0.0, uInvRes.y));
    vec3 b = viewPosAt(vUv - vec2(0.0, uInvRes.y));

    vec3 dx = abs(r.z - p.z) < abs(l.z - p.z) ? (r - p) : (p - l);
    vec3 dy = abs(t.z - p.z) < abs(b.z - p.z) ? (t - p) : (p - b);
    vec3 n = normalize(cross(dx, dy));

    float radius = mix(0.52, 1.9, smoothstep(4.0, 42.0, z));
    float a0 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
    vec2 k = min(
      vec2(radius / (z * uProjScale.x), radius / (z * uProjScale.y)) * 0.5,
      vec2(0.068, 0.068 * (uProjScale.x / max(uProjScale.y, 0.001)))
    );
    vec2 dir = vec2(cos(a0), sin(a0));
    mat2 rot = mat2(-0.73736888, 0.67549029, -0.67549029, -0.73736888);

    float occ = 0.0;
    float bias = 0.24 + z * 0.0045;
    for (int i = 0; i < 6; i++) {
      float f = (float(i) + 0.5) / 6.0;
      dir = rot * dir;
      vec3 v = viewPosAt(vUv + dir * k * f) - p;
      float d = length(v);
      float nd = dot(v, n) / max(d, 0.001);
      occ += smoothstep(bias, bias + 0.42, nd) * smoothstep(radius * 1.45, radius * 0.22, d);
    }

    float fade = 1.0 - smoothstep(uAoMaxDist * 0.42, uAoMaxDist, z);
    float ao = clamp(1.0 - (occ / 6.0) * 1.35 * fade, 0.32, 1.0);
    gl_FragColor = vec4(ao, z, 0.0, 1.0);
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tColor;
  uniform sampler2D tBloom;
  uniform sampler2D tAo;
  uniform vec2 uInvRes;
  uniform float uAoEnabled;
  uniform float uAoStrength;
  uniform float uAoMaxDist;
  uniform float uBloomStrength;
  uniform float uExposure;
  uniform float uContrast;
  uniform float uSaturation;
  uniform float uVignette;
  ${DEPTH_HELPER}

  vec3 acesFilm(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    vec4 baseSample = texture2D(tColor, vUv);
    vec3 col = baseSample.rgb;

    // Near-field 5-tap bilateral depth-aware AO (instant skip for deep space & distant planets)
    if (uAoEnabled > 0.5 && uAoStrength > 0.005) {
      float rawD = texture2D(tDepth, vUv).r;
      if (rawD < 0.9995) {
        float z = (uNear * uFar) / max(uFar - rawD * (uFar - uNear), 1e-5);
        if (z < uAoMaxDist && z > uNear * 1.5) {
          vec2 step2 = uInvRes * 2.0;
          vec2 q0 = texture2D(tAo, vUv).rg;
          vec2 q1 = texture2D(tAo, vUv + vec2( step2.x, 0.0)).rg;
          vec2 q2 = texture2D(tAo, vUv + vec2(-step2.x, 0.0)).rg;
          vec2 q3 = texture2D(tAo, vUv + vec2(0.0,  step2.y)).rg;
          vec2 q4 = texture2D(tAo, vUv + vec2(0.0, -step2.y)).rg;

          float invZ = 9.0 / max(z, 0.1);
          float w0 = 2.0 / (0.025 + abs(q0.g - z) * invZ);
          float w1 = 1.0 / (0.025 + abs(q1.g - z) * invZ);
          float w2 = 1.0 / (0.025 + abs(q2.g - z) * invZ);
          float w3 = 1.0 / (0.025 + abs(q3.g - z) * invZ);
          float w4 = 1.0 / (0.025 + abs(q4.g - z) * invZ);

          float aoAvg = (q0.r * w0 + q1.r * w1 + q2.r * w2 + q3.r * w3 + q4.r * w4)
                      / max(w0 + w1 + w2 + w3 + w4, 0.0001);
          float ao = mix(1.0, aoAvg, uAoStrength);
          vec3 aoTint = mix(vec3(0.88, 0.93, 1.04), vec3(1.0), ao);
          col *= mix(ao * ao * 0.45 + ao * 0.55, 1.0, 0.12) * aoTint;
        }
      }
    }

    // Quarter-res blurred soft bloom combine (1 texture fetch per full-res pixel!)
    if (uBloomStrength > 0.005) {
      col += texture2D(tBloom, vUv).rgb * uBloomStrength;
    }

    // Single ACES Filmic tone mapping pass
    vec3 mapped = acesFilm(col * uExposure);

    // Display-space sRGB + Cosmic Film grade
    vec3 outCol = pow(mapped, vec3(1.0 / 2.2));
    float luma = dot(outCol, vec3(0.2126, 0.7152, 0.0722));
    outCol = mix(vec3(luma), outCol, uSaturation);
    outCol = (outCol - 0.5) * uContrast + 0.5;
    outCol += vec3(0.007, 0.013, 0.026) * (1.0 - smoothstep(0.0, 0.45, luma));
    outCol *= mix(vec3(1.0), vec3(1.032, 1.005, 0.968), smoothstep(0.45, 0.95, luma));

    // Gentle lens vignette
    vec2 vig = vUv - 0.5;
    outCol *= 1.0 - dot(vig, vig) * uVignette;

    gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), baseSample.a);
  }
`;

export class PostPipeline {
  constructor(
    renderer,
    scene,
    camera,
    {
      width = 1280,
      height = 720,
      samples = 0,
      aoEnabled = true,
      aoMaxDist = 68.0,
      aoStrength = 0.62,
      bloomStrength = 0.38,
      bloomThreshold = 0.95,
      exposure = 1.05,
    } = {}
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.aoEnabled = Boolean(aoEnabled);
    this._disposed = false;

    const w = Math.max(4, Math.floor(width));
    const h = Math.max(4, Math.floor(height));
    const bw = Math.max(2, Math.ceil(w / 4));
    const bh = Math.max(2, Math.ceil(h / 4));
    const isWebGL2 = Boolean(renderer?.capabilities?.isWebGL2);
    const msaaSamples = isWebGL2 ? Math.max(0, Math.min(4, samples)) : 0;

    this.sceneTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: msaaSamples,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType),
    });

    this.bloomExtractTarget = new THREE.WebGLRenderTarget(bw, bh, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.bloomBlurTarget = new THREE.WebGLRenderTarget(bw, bh, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.aoTarget = new THREE.WebGLRenderTarget(
      Math.max(2, Math.ceil(w / 2)),
      Math.max(2, Math.ceil(h / 2)),
      {
        type: THREE.HalfFloatType,
        format: THREE.RGFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
      }
    );

    const sharedDepth = {
      tDepth: { value: this.sceneTarget.depthTexture },
      uNear: { value: camera?.near || 0.1 },
      uFar: { value: camera?.far || 9600 },
    };

    this.bloomExtractMaterial = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: this.sceneTarget.texture },
        uInvRes: { value: new THREE.Vector2(1 / w, 1 / h) },
        uBloomThreshold: { value: bloomThreshold },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLOOM_EXTRACT_FRAG,
    });

    this.bloomBlurMaterial = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tBloom: { value: this.bloomExtractTarget.texture },
        uBloomInvRes: { value: new THREE.Vector2(1 / bw, 1 / bh) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLOOM_BLUR_FRAG,
    });

    this.aoMaterial = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        ...sharedDepth,
        uProjScale: { value: new THREE.Vector2(1, 1) },
        uInvRes: { value: new THREE.Vector2(1 / w, 1 / h) },
        uAoMaxDist: { value: aoMaxDist },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: SSAO_FRAG,
    });

    this.compositeMaterial = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        ...sharedDepth,
        tColor: { value: this.sceneTarget.texture },
        tBloom: { value: this.bloomBlurTarget.texture },
        tAo: { value: this.aoTarget.texture },
        uInvRes: { value: new THREE.Vector2(1 / w, 1 / h) },
        uResolution: { value: new THREE.Vector2(w, h) },
        uAoEnabled: { value: this.aoEnabled ? 1.0 : 0.0 },
        uAoStrength: { value: aoStrength },
        uAoMaxDist: { value: aoMaxDist },
        uBloomStrength: { value: bloomStrength },
        uExposure: { value: exposure },
        uContrast: { value: 1.05 },
        uSaturation: { value: 1.1 },
        uVignette: { value: 0.22 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
    });

    // Expose uniforms directly so LightingRig.setBloomPass(pipeline) works seamlessly
    this.uniforms = this.compositeMaterial.uniforms;

    this._postScene = new THREE.Scene();
    this._postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this._quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMaterial);
    this._quad.frustumCulled = false;
    this._postScene.add(this._quad);
  }

  setAoEnabled(enabled) {
    this.aoEnabled = Boolean(enabled);
    this.compositeMaterial.uniforms.uAoEnabled.value = this.aoEnabled ? 1.0 : 0.0;
  }

  setSize(width, height) {
    if (this._disposed) return;
    const w = Math.max(4, Math.floor(width));
    const h = Math.max(4, Math.floor(height));
    const bw = Math.max(2, Math.ceil(w / 4));
    const bh = Math.max(2, Math.ceil(h / 4));
    this.sceneTarget.setSize(w, h);
    this.bloomExtractTarget.setSize(bw, bh);
    this.bloomBlurTarget.setSize(bw, bh);
    this.aoTarget.setSize(Math.max(2, Math.ceil(w / 2)), Math.max(2, Math.ceil(h / 2)));
    this.bloomExtractMaterial.uniforms.uInvRes.value.set(1 / w, 1 / h);
    this.bloomBlurMaterial.uniforms.uBloomInvRes.value.set(1 / bw, 1 / bh);
    this.aoMaterial.uniforms.uInvRes.value.set(1 / w, 1 / h);
    this.compositeMaterial.uniforms.uInvRes.value.set(1 / w, 1 / h);
    this.compositeMaterial.uniforms.uResolution.value.set(w, h);
  }

  render() {
    if (this._disposed || !this.renderer || !this.scene || !this.camera) return;
    const r = this.renderer;
    const cam = this.camera;

    const near = cam.near || 0.1;
    const far = cam.far || 9600;
    this.aoMaterial.uniforms.uNear.value = near;
    this.aoMaterial.uniforms.uFar.value = far;
    this.compositeMaterial.uniforms.uNear.value = near;
    this.compositeMaterial.uniforms.uFar.value = far;

    // 1. Render main 3D scene into HalfFloat + Depth target
    r.setRenderTarget(this.sceneTarget);
    r.render(this.scene, cam);

    // 2. Quarter-res bright extract + wide Kawase blur (1/16th pixel cost)
    this._quad.material = this.bloomExtractMaterial;
    r.setRenderTarget(this.bloomExtractTarget);
    r.render(this._postScene, this._postCamera);

    this._quad.material = this.bloomBlurMaterial;
    r.setRenderTarget(this.bloomBlurTarget);
    r.render(this._postScene, this._postCamera);

    // 3. Optional near-field half-res SSAO pass
    if (this.aoEnabled) {
      const tanHalfFov = Math.tan(((cam.fov || 56) * Math.PI) / 360);
      this.aoMaterial.uniforms.uProjScale.value.set(tanHalfFov * (cam.aspect || 1), tanHalfFov);
      this._quad.material = this.aoMaterial;
      r.setRenderTarget(this.aoTarget);
      r.render(this._postScene, this._postCamera);
    }

    // 4. Final 5-tap bilateral AO + bloom + ACES + Cosmic Film composite to screen
    this._quad.material = this.compositeMaterial;
    r.setRenderTarget(null);
    r.render(this._postScene, this._postCamera);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.sceneTarget?.depthTexture?.dispose?.();
    this.sceneTarget?.dispose?.();
    this.bloomExtractTarget?.dispose?.();
    this.bloomBlurTarget?.dispose?.();
    this.aoTarget?.dispose?.();
    this.bloomExtractMaterial?.dispose?.();
    this.bloomBlurMaterial?.dispose?.();
    this.aoMaterial?.dispose?.();
    this.compositeMaterial?.dispose?.();
    this._quad?.geometry?.dispose?.();
  }
}
