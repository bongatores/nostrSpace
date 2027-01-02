/**
 * Cohesive Desktop Post-Processing Pipeline for NostrSpace.
 *
 * Inspired by Plastic Jungle's `Post` class (`src/post.ts`), adapted for
 * NostrSpace's hard-vacuum sci-fi universe (0.08..9600 depth range):
 * - Single HalfFloat 4x MSAA scene render target with DepthTexture + hardware mipmaps
 * - Pass 1: Optional strictly near-field (z < 85) half-res depth-reconstructed SSAO
 *   so spacecraft crevices, cockpits, bases, and planetary surfaces get crisp contact
 *   shading while distant planets/stars take 0 taps and suffer zero depth halos
 * - Pass 2: 3x3 depth-aware bilateral AO blur + 3-tap hardware multi-mip soft bloom
 *   (replacing 16 full-res taps) + ACES Filmic tone mapping + Cosmic Film grade +
 *   subtle lens vignette.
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
    float d = textureLod(tDepth, uv, 0.0).r;
    return (uNear * uFar) / max(uFar - d * (uFar - uNear), 1e-5);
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
    vec3 p = viewPosAt(vUv);
    float z = -p.z;
    // Strict near-field cutoff: stars, distant planets & deep space exit with 0 taps
    if (z >= uAoMaxDist || z <= uNear * 1.5) {
      gl_FragColor = vec4(1.0, z, 0.0, 1.0);
      return;
    }

    vec3 r = viewPosAt(vUv + vec2(uInvRes.x, 0.0));
    vec3 l = viewPosAt(vUv - vec2(uInvRes.x, 0.0));
    vec3 t = viewPosAt(vUv + vec2(0.0, uInvRes.y));
    vec3 b = viewPosAt(vUv - vec2(0.0, uInvRes.y));

    vec3 dx = abs(r.z - p.z) < abs(l.z - p.z) ? (r - p) : (p - l);
    vec3 dy = abs(t.z - p.z) < abs(b.z - p.z) ? (t - p) : (p - b);
    vec3 n = normalize(cross(dx, dy));

    float radius = mix(0.55, 2.2, smoothstep(4.0, 50.0, z));
    float a0 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
    vec2 k = min(
      vec2(radius / (z * uProjScale.x), radius / (z * uProjScale.y)) * 0.5,
      vec2(0.075, 0.075 * (uProjScale.x / max(uProjScale.y, 0.001)))
    );
    vec2 dir = vec2(cos(a0), sin(a0));
    mat2 rot = mat2(-0.73736888, 0.67549029, -0.67549029, -0.73736888);

    float occ = 0.0;
    for (int i = 0; i < 8; i++) {
      float f = (float(i) + 0.5) / 8.0;
      dir = rot * dir;
      vec3 v = viewPosAt(vUv + dir * k * f) - p;
      float d = length(v);
      float nd = dot(v, n) / max(d, 0.001);
      occ += max(0.0, nd - 0.14 - z * 0.0015) * smoothstep(radius * 1.45, radius * 0.18, d);
    }

    float fade = 1.0 - smoothstep(uAoMaxDist * 0.45, uAoMaxDist, z);
    float ao = clamp(1.0 - (occ / 8.0) * 1.85 * fade, 0.18, 1.0);
    gl_FragColor = vec4(ao, z, 0.0, 1.0);
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tColor;
  uniform sampler2D tAo;
  uniform vec2 uInvRes;
  uniform float uAoEnabled;
  uniform float uAoStrength;
  uniform float uAoMaxDist;
  uniform float uBloomStrength;
  uniform float uBloomThreshold;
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

  vec3 softThreshold(vec3 col) {
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float soft = smoothstep(uBloomThreshold - 0.14, uBloomThreshold + 0.36, lum);
    return min(col * soft, vec3(4.2));
  }

  void main() {
    vec4 baseSample = textureLod(tColor, vUv, 0.0);
    vec3 col = baseSample.rgb;

    // Near-field bilateral depth-aware AO (0 cost for space/distant planets)
    if (uAoEnabled > 0.5 && uAoStrength > 0.005) {
      float z = linearDepth(vUv);
      if (z < uAoMaxDist && z > uNear * 1.5) {
        float sum = 0.0;
        float weight = 0.0;
        for (int y = -1; y <= 1; y++) {
          for (int x = -1; x <= 1; x++) {
            vec2 q = texture2D(tAo, vUv + vec2(float(x), float(y)) * uInvRes * 2.0).rg;
            float k = 1.0 / (0.025 + abs(q.g - z) / max(z, 0.1) * 9.0);
            sum += q.r * k;
            weight += k;
          }
        }
        float ao = mix(1.0, sum / max(weight, 0.0001), uAoStrength);
        // Cool crevice tint (subtle sci-fi shadow lift, never muddy black)
        vec3 aoTint = mix(vec3(0.88, 0.93, 1.04), vec3(1.0), ao);
        col *= mix(ao * ao * 0.45 + ao * 0.55, 1.0, 0.12) * aoTint;
      }
    }

    // 3-tap hardware multi-mip soft bloom (replaces 16 full-res taps)
    if (uBloomStrength > 0.005) {
      vec3 mip1 = textureLod(tColor, vUv, 2.4).rgb;
      vec3 mip2 = textureLod(tColor, vUv, 4.0).rgb;
      vec3 mip3 = textureLod(tColor, vUv, 5.6).rgb;
      vec3 bloom = softThreshold(mip1) * 0.44
                 + softThreshold(mip2) * 0.36
                 + softThreshold(mip3) * 0.24;
      col += bloom * uBloomStrength;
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
      samples = 4,
      aoEnabled = true,
      aoMaxDist = 85.0,
      aoStrength = 0.65,
      bloomStrength = 0.34,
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
    const isWebGL2 = Boolean(renderer?.capabilities?.isWebGL2);
    const msaaSamples = isWebGL2 ? Math.max(0, Math.min(4, samples)) : 0;

    this.sceneTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: msaaSamples,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType),
    });

    this.aoTarget = new THREE.WebGLRenderTarget(Math.max(2, Math.ceil(w / 2)), Math.max(2, Math.ceil(h / 2)), {
      type: THREE.HalfFloatType,
      format: THREE.RGFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    const sharedDepth = {
      tDepth: { value: this.sceneTarget.depthTexture },
      uNear: { value: camera?.near || 0.1 },
      uFar: { value: camera?.far || 9600 },
    };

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
        tAo: { value: this.aoTarget.texture },
        uInvRes: { value: new THREE.Vector2(1 / w, 1 / h) },
        uResolution: { value: new THREE.Vector2(w, h) },
        uAoEnabled: { value: this.aoEnabled ? 1.0 : 0.0 },
        uAoStrength: { value: aoStrength },
        uAoMaxDist: { value: aoMaxDist },
        uBloomStrength: { value: bloomStrength },
        uBloomThreshold: { value: bloomThreshold },
        uExposure: { value: exposure },
        uContrast: { value: 1.05 },
        uSaturation: { value: 1.1 },
        uVignette: { value: 0.24 },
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
    this.sceneTarget.setSize(w, h);
    this.aoTarget.setSize(Math.max(2, Math.ceil(w / 2)), Math.max(2, Math.ceil(h / 2)));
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

    // 1. Render main 3D scene into HalfFloat MSAA target (generates hardware mipmaps on resolve)
    r.setRenderTarget(this.sceneTarget);
    r.render(this.scene, cam);

    // 2. Optional near-field half-res SSAO pass
    if (this.aoEnabled) {
      const tanHalfFov = Math.tan(((cam.fov || 56) * Math.PI) / 360);
      this.aoMaterial.uniforms.uProjScale.value.set(tanHalfFov * (cam.aspect || 1), tanHalfFov);
      this._quad.material = this.aoMaterial;
      r.setRenderTarget(this.aoTarget);
      r.render(this._postScene, this._postCamera);
    }

    // 3. Final bilateral AO + multi-mip bloom + ACES + grade composite to screen
    this._quad.material = this.compositeMaterial;
    r.setRenderTarget(null);
    r.render(this._postScene, this._postCamera);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.sceneTarget?.depthTexture?.dispose?.();
    this.sceneTarget?.dispose?.();
    this.aoTarget?.dispose?.();
    this.aoMaterial?.dispose?.();
    this.compositeMaterial?.dispose?.();
    this._quad?.geometry?.dispose?.();
  }
}
