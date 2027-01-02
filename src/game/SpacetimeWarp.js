import * as THREE from 'three';
import { GAME_CONSTANTS as G } from './constants';
import { WORLD_CENTER } from './world';

/*
 * The look of space stretching near the rim of the universe:
 *   - a boundary membrane whose grid rings pour away from the pilot
 *   - a screen pass that swells the view toward the rim, with ripples and colour split
 * Both cost nothing in open space: the membrane is hidden and the pass is skipped.
 */
const membraneVertex = /* glsl */ `
  varying vec3 vLocal;
  void main() {
    vLocal = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const membraneFragment = /* glsl */ `
  uniform vec3 uDir;
  uniform float uEdge;
  uniform float uTime;
  uniform float uRadius;
  varying vec3 vLocal;

  float gridLine(float v) {
    float w = fwidth(v) * 1.2 + 0.006;
    float d = abs(fract(v - 0.5) - 0.5);
    return 1.0 - smoothstep(w * 0.4, w, d);
  }

  void main() {
    vec3 w = normalize(vLocal);
    float arc = acos(clamp(dot(w, uDir), -1.0, 1.0)) * uRadius;
    vec3 ref = abs(uDir.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 a = normalize(cross(ref, uDir));
    vec3 b = cross(uDir, a);
    float angle = atan(dot(w, b), dot(w, a));

    // Log spacing: rings keep spreading apart, as if space were poured between them
    float rings = gridLine(log(1.0 + arc / 14.0) * 5.0 - uTime * 0.35);
    float spokes = gridLine(angle * 24.0 / 6.2831853 + sin(arc * 0.03 - uTime) * 0.12);
    spokes *= 0.4 * smoothstep(12.0, 60.0, arc);
    rings *= smoothstep(5.0, 22.0, arc);

    float reach = mix(90.0, 210.0, uEdge);
    float fade = exp(-arc / reach) * smoothstep(0.0, 0.35, uEdge);
    float glow = exp(-arc / (reach * 0.5)) * 0.03;
    vec3 color = mix(vec3(0.30, 0.85, 1.0), vec3(0.62, 0.36, 1.0), clamp(arc / 160.0, 0.0, 1.0));
    gl_FragColor = vec4(color * (max(rings, spokes) * 0.30 + glow) * fade, 1.0);
    #include <colorspace_fragment>
  }
`;

const passVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const passFragment = /* glsl */ `
  uniform sampler2D uScene;
  uniform vec2 uFocus;
  uniform float uWarp;
  uniform float uRipple;
  uniform float uAspect;
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    vec2 d = vUv - uFocus;
    vec2 round = vec2(d.x * uAspect, d.y);
    float r = length(round);

    // Sampling closer to the focus makes everything around it look stretched apart
    float swell = uWarp * 0.62 * exp(-r * r * 2.2);
    float ripple = sin(r * 34.0 - uTime * 2.6) * 0.016 * uRipple * smoothstep(0.02, 0.25, r);
    float k = 1.0 - swell + ripple;
    float smear = uWarp * 0.11 * smoothstep(0.04, 0.8, r);

    // Smear along the stretch, red leading and blue trailing, so points pull into streaks
    vec3 color = vec3(0.0);
    vec3 total = vec3(0.0);
    float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    for (int i = 0; i < 12; i++) {
      float t = (float(i) + jitter) / 12.0;
      vec3 weight = vec3(1.4 - t, 1.0 - abs(t - 0.5), 0.4 + t);
      vec3 texel = min(texture2D(uScene, uFocus + d * (k - smear * t)).rgb, vec3(4.0));
      // Bright points keep their punch instead of being averaged into the dark
      weight *= 1.0 + 3.0 * dot(texel, vec3(0.33));
      color += texel * weight;
      total += weight;
    }
    color /= total;

    // Light climbing out of the stretch loses energy toward the corners
    float corner = smoothstep(0.35, 1.0, length(vUv - 0.5) * 1.35);
    color *= mix(vec3(1.0), vec3(0.62, 0.42, 0.85), corner * uWarp);
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class SpacetimeWarp {
  constructor(third) {
    this.third = third;
    this.edge = 0;
    this.time = 0;
    this.outward = new THREE.Vector3(0, 0, 1);
    this.calm =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    this.membrane = new THREE.Mesh(
      new THREE.SphereGeometry(G.WORLD_RADIUS + 8, 96, 64),
      new THREE.ShaderMaterial({
        vertexShader: membraneVertex,
        fragmentShader: membraneFragment,
        uniforms: {
          uDir: { value: this.outward },
          uEdge: { value: 0 },
          uTime: { value: 0 },
          uRadius: { value: G.WORLD_RADIUS + 8 },
        },
        side: THREE.BackSide,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.membrane.position.set(WORLD_CENTER.x, WORLD_CENTER.y, WORLD_CENTER.z);
    this.membrane.frustumCulled = false;
    this.membrane.visible = false;
    third.scene.add(this.membrane);

    this.target = null;
    this.size = new THREE.Vector2();
    this.passMaterial = new THREE.ShaderMaterial({
      vertexShader: passVertex,
      fragmentShader: passFragment,
      uniforms: {
        uScene: { value: null },
        uFocus: { value: new THREE.Vector2(0.5, 0.5) },
        uWarp: { value: 0 },
        uRipple: { value: 0 },
        uAspect: { value: 1 },
        uTime: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.passScene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.passMaterial);
    quad.frustumCulled = false;
    this.passScene.add(quad);
    this.passCamera = new THREE.Camera();

    this._v = new THREE.Vector3();
    this._focus = new THREE.Vector2();
  }

  update(dt, edge, playerPos, camera) {
    this.edge = edge;
    this.membrane.visible = edge > 0.001;
    if (!this.membrane.visible) return;
    this.time += dt * (this.calm ? 0.25 : 1);

    this.outward.copy(playerPos).sub(this.membrane.position).normalize();
    this.membrane.material.uniforms.uEdge.value = edge;
    this.membrane.material.uniforms.uTime.value = this.time;

    // Looking out, the swell sits on the rim. Looking back home it recentres and softens.
    const facing = camera.getWorldDirection(this._v).dot(this.outward);
    const lookingOut = THREE.MathUtils.smoothstep(facing, 0.1, 0.6);
    this._focus.set(0.5, 0.5);
    if (lookingOut > 0) {
      this._v.copy(camera.position).addScaledVector(this.outward, 200).project(camera);
      this._focus.x += THREE.MathUtils.clamp(this._v.x * 0.5, -0.45, 0.45) * lookingOut;
      this._focus.y += THREE.MathUtils.clamp(this._v.y * 0.5, -0.45, 0.45) * lookingOut;
    }
    const u = this.passMaterial.uniforms;
    u.uFocus.value.copy(this._focus);
    u.uWarp.value = edge * (0.45 + 0.55 * lookingOut) * (this.calm ? 0.4 : 1);
    u.uRipple.value = this.calm ? 0 : edge;
    u.uTime.value = this.time;
  }

  render(baseComposer = null) {
    const { renderer, scene, camera } = this.third;
    if (this.edge <= 0.001) {
      if (baseComposer) baseComposer.render();
      else renderer.render(scene, camera);
      return;
    }
    renderer.getDrawingBufferSize(this.size);
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(this.size.x, this.size.y, {
        type: THREE.HalfFloatType,
        samples: 4,
      });
    } else {
      this.target.setSize(this.size.x, this.size.y);
    }
    this.passMaterial.uniforms.uScene.value = this.target.texture;
    this.passMaterial.uniforms.uAspect.value = this.size.x / this.size.y;
    const prevToneMapping = renderer.toneMapping;
    const prevExposure = renderer.toneMappingExposure;
    if (prevToneMapping === THREE.NoToneMapping) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.04;
    }
    renderer.setRenderTarget(this.target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(this.passScene, this.passCamera);
    renderer.toneMapping = prevToneMapping;
    renderer.toneMappingExposure = prevExposure;
  }

  dispose() {
    this.target?.dispose();
    this.passMaterial.dispose();
    this.membrane.geometry.dispose();
    this.membrane.material.dispose();
  }
}
