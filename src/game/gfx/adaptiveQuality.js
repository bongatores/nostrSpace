/**
 * Adaptive Quality & Texel-Snapped Shadow Controller for NostrSpace.
 *
 * Inspired by Plastic Jungle's `view.ts` quality stepping & shadow-texel snapping:
 * - Snaps the directional light's shadow frustum to shadow-texel increments around
 *   the active observer so shadows never crawl or shimmer while flying/walking
 * - Uses a tighter frustum (±64 instead of ±95) for 2.2x sharper shadow resolution
 *   at the same 1024x1024 shadow map cost
 * - On live desktop gameplay (disabled in demo/benchmark mode for deterministic runs),
 *   tracks smoothed frame time and steps shadow update cadence / near-field AO / DPR
 *   gracefully when a weak GPU drops below target frame rate.
 */
import * as THREE from 'three';

export const QUALITY_TIERS = Object.freeze({
  high: Object.freeze({
    name: 'high',
    shadowEvery: 1,
    aoEnabled: false,
    dprCap: 1.5,
  }),
  medium: Object.freeze({
    name: 'medium',
    shadowEvery: 2,
    aoEnabled: false,
    dprCap: 1.25,
  }),
  low: Object.freeze({
    name: 'low',
    shadowEvery: 3,
    aoEnabled: false,
    dprCap: 1.0,
  }),
  mobile: Object.freeze({
    name: 'mobile',
    shadowEvery: 0,
    aoEnabled: false,
    dprCap: 1.0,
  }),
});

const _sunNorm = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _refUp = new THREE.Vector3(0, 1, 0);
const _altUp = new THREE.Vector3(1, 0, 0);
const _snapped = new THREE.Vector3();

/**
 * Aligns a directional light's shadow camera around `focusPos` along `sunDir`,
 * snapping the focus point to the shadow map's texel grid to prevent shadow swimming.
 */
export function snapDirectionalShadow(
  dirLight,
  focusPos,
  sunDir,
  { radius = 64, distance = 220, mapSize = 1024 } = {}
) {
  if (!dirLight || !focusPos || !sunDir) return;
  _sunNorm.copy(sunDir);
  if (_sunNorm.lengthSq() < 1e-6) _sunNorm.set(0.5, 0.8, 0.4);
  _sunNorm.normalize();

  const sc = dirLight.shadow?.camera;
  if (sc && sc.right !== radius) {
    sc.left = -radius;
    sc.right = radius;
    sc.top = radius;
    sc.bottom = -radius;
    sc.near = Math.max(8, distance - radius * 2.2);
    sc.far = distance + radius * 2.4;
    sc.updateProjectionMatrix();
  }

  // Build light-space basis & snap focus coordinates to texel multiples
  const ref = Math.abs(_sunNorm.y) > 0.94 ? _altUp : _refUp;
  _right.crossVectors(ref, _sunNorm).normalize();
  _up.crossVectors(_sunNorm, _right).normalize();

  const texelWorld = (radius * 2) / Math.max(256, mapSize);
  const px = Math.round(focusPos.dot(_right) / texelWorld) * texelWorld;
  const py = Math.round(focusPos.dot(_up) / texelWorld) * texelWorld;
  const pz = focusPos.dot(_sunNorm);

  _snapped
    .set(0, 0, 0)
    .addScaledVector(_right, px)
    .addScaledVector(_up, py)
    .addScaledVector(_sunNorm, pz);

  dirLight.target.position.copy(_snapped);
  dirLight.target.updateMatrixWorld();
  dirLight.position.copy(_snapped).addScaledVector(_sunNorm, distance);
}

export class AdaptiveQuality {
  constructor({ isMobile = false, locked = false, renderer = null, pipeline = null } = {}) {
    this.isMobile = Boolean(isMobile);
    this.locked = Boolean(locked);
    this.renderer = renderer;
    this.pipeline = pipeline;
    this.tier = this.isMobile ? QUALITY_TIERS.mobile : QUALITY_TIERS.high;
    this.avgFrameMs = 16.7;
    this._slowAccumMs = 0;
    this._fastAccumMs = 0;
    this._frameCounter = 0;
  }

  applyTier(tierName) {
    const next = QUALITY_TIERS[tierName];
    if (!next || next === this.tier) return;
    this.tier = next;

    if (this.pipeline?.setAoEnabled) {
      this.pipeline.setAoEnabled(next.aoEnabled);
    }
    if (this.renderer?.shadowMap && !this.isMobile) {
      this.renderer.shadowMap.autoUpdate = next.shadowEvery <= 1;
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.renderer && typeof window !== 'undefined' && !this.locked) {
      const dpr = Math.min(window.devicePixelRatio || 1, next.dprCap);
      if (Math.abs(this.renderer.getPixelRatio() - dpr) > 0.01) {
        this.renderer.setPixelRatio(dpr);
      }
    }
  }

  /**
   * Call once per frame with deltaMs. Triggers throttled shadow-map updates
   * and steps down/up quality when sustained frame times cross thresholds.
   */
  tick(deltaMs) {
    const dt = Math.min(Math.max(Number(deltaMs) || 16.7, 1), 150);
    this.avgFrameMs = this.avgFrameMs * 0.92 + dt * 0.08;
    this._frameCounter += 1;

    if (
      !this.isMobile &&
      this.renderer?.shadowMap?.enabled &&
      this.tier.shadowEvery > 1 &&
      this._frameCounter % this.tier.shadowEvery === 0
    ) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (this.locked || this.isMobile) return this.tier;

    if (this.avgFrameMs > 30) {
      this._slowAccumMs += dt;
      this._fastAccumMs = 0;
      if (this._slowAccumMs > 2200) {
        this._slowAccumMs = 0;
        if (this.tier.name === 'high') this.applyTier('medium');
        else if (this.tier.name === 'medium' && this.avgFrameMs > 40) this.applyTier('low');
      }
    } else if (this.avgFrameMs < 20) {
      this._fastAccumMs += dt;
      this._slowAccumMs = 0;
      if (this._fastAccumMs > 5000) {
        this._fastAccumMs = 0;
        if (this.tier.name === 'low') this.applyTier('medium');
        else if (this.tier.name === 'medium') this.applyTier('high');
      }
    } else {
      this._slowAccumMs = Math.max(0, this._slowAccumMs - dt * 0.5);
      this._fastAccumMs = Math.max(0, this._fastAccumMs - dt * 0.5);
    }

    return this.tier;
  }
}
