import * as THREE from 'three';
import {
  BatchedRenderer,
  Bezier,
  ColorOverLife,
  ColorRange,
  ConeEmitter,
  ConstantColor,
  ConstantValue,
  Gradient,
  IntervalValue,
  ParticleSystem,
  PiecewiseBezier,
  RenderMode,
  SizeOverLife,
  SphereEmitter,
  Vector3 as QuarksVector3,
  Vector4 as QuarksVector4,
} from 'three.quarks';

const DEFAULT_DESKTOP_MAX_BURSTS = 24;
const DEFAULT_MOBILE_MAX_BURSTS = 12;
const FORWARD_Z = new THREE.Vector3(0, 0, 1);
const DEFAULT_THRUSTER_DIR = new THREE.Vector3(0, 0, -1);

/**
 * Generates a procedural radial soft-glow sprite texture so additive particles
 * render as glowing plasma/sparks/fire instead of flat quads.
 * Falls back cleanly to a radial RGBA DataTexture under Node (no `document`).
 */
export function createSoftGlowTexture(size = 64) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size * 0.5;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.22, 'rgba(255, 255, 255, 0.88)');
      grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.32)');
      grad.addColorStop(0.8, 'rgba(255, 255, 255, 0.06)');
      grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      ctx.clearRect(0, 0, size, size);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      const tex = new THREE.CanvasTexture(canvas);
      tex.needsUpdate = true;
      return tex;
    }
  }

  // Node / headless fallback: mathematically equivalent radial falloff DataTexture
  const dataSize = Math.min(size, 32);
  const data = new Uint8Array(dataSize * dataSize * 4);
  const half = (dataSize - 1) * 0.5;
  for (let y = 0; y < dataSize; y += 1) {
    for (let x = 0; x < dataSize; x += 1) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const dist = Math.min(1, Math.sqrt(dx * dx + dy * dy));
      // Smooth incandescent core + soft halo falloff
      const alpha = Math.pow(1 - dist, 2.2);
      const idx = (y * dataSize + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, dataSize, dataSize, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/**
 * GPU-batched combat and flight VFX manager built on `three.quarks` BatchedRenderer.
 * All active billboard and stretched-billboard bursts share a single procedural
 * additive sprite material so big space battles stay within 1-2 GPU draw calls.
 */
export class CombatVFX {
  constructor(scene, { isMobile = false, maxActiveBursts } = {}) {
    this.scene = scene;
    this.isMobile = Boolean(isMobile);
    this.maxActiveBursts =
      typeof maxActiveBursts === 'number' && maxActiveBursts > 0
        ? Math.floor(maxActiveBursts)
        : this.isMobile
          ? DEFAULT_MOBILE_MAX_BURSTS
          : DEFAULT_DESKTOP_MAX_BURSTS;

    this.disposed = false;
    this.activeBursts = [];

    this._tmpColor = new THREE.Color();
    this._tmpPos = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();

    this.glowTexture = createSoftGlowTexture(64);
    this.spriteMaterial = new THREE.MeshBasicMaterial({
      map: this.glowTexture,
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.batchRenderer = new BatchedRenderer();
    this.batchRenderer.name = 'CombatVFXBatchedRenderer';
    if (this.scene) {
      this.scene.add(this.batchRenderer);
    }
  }

  get activeBurstCount() {
    return this.activeBursts.length;
  }

  _colorToVec3(colorHex) {
    this._tmpColor.set(colorHex);
    return new QuarksVector3(this._tmpColor.r, this._tmpColor.g, this._tmpColor.b);
  }

  _colorToVec4(colorHex, alpha = 1) {
    this._tmpColor.set(colorHex);
    return new QuarksVector4(this._tmpColor.r, this._tmpColor.g, this._tmpColor.b, alpha);
  }

  _hotTintVec3(colorHex, whiteness = 0.65) {
    this._tmpColor.set(colorHex);
    const r = this._tmpColor.r + (1 - this._tmpColor.r) * whiteness;
    const g = this._tmpColor.g + (1 - this._tmpColor.g) * whiteness;
    const b = this._tmpColor.b + (1 - this._tmpColor.b) * whiteness;
    return new QuarksVector3(r, g, b);
  }

  _copyPosition(position, out) {
    if (position && typeof position.x === 'number') {
      out.set(position.x, position.y || 0, position.z || 0);
    } else {
      out.set(0, 0, 0);
    }
    return out;
  }

  _scaleCount(count, minCount = 1) {
    const raw = Math.max(minCount, Math.round(count));
    if (!this.isMobile) return raw;
    return Math.max(minCount, Math.round(raw * 0.6));
  }

  _placeEmitter(system, position, direction = null) {
    this._copyPosition(position, this._tmpPos);
    system.emitter.position.copy(this._tmpPos);
    if (direction) {
      this._tmpDir.set(direction.x || 0, direction.y || 0, direction.z || 0);
      if (this._tmpDir.lengthSq() > 1e-8) {
        this._tmpDir.normalize();
      } else {
        this._tmpDir.copy(DEFAULT_THRUSTER_DIR);
      }
      system.emitter.quaternion.setFromUnitVectors(FORWARD_Z, this._tmpDir);
    }
  }

  _registerBurst(systems, maxDuration) {
    if (this.disposed) {
      for (const sys of systems) {
        sys.dispose();
      }
      return null;
    }

    while (this.activeBursts.length >= this.maxActiveBursts) {
      const oldest = this.activeBursts.shift();
      this._cleanupBurst(oldest);
    }

    for (const sys of systems) {
      if (this.scene) {
        this.scene.add(sys.emitter);
      }
      sys.emitter.updateMatrixWorld(true);
      this.batchRenderer.addSystem(sys);
    }

    const entry = {
      systems,
      elapsed: 0,
      maxDuration,
    };
    this.activeBursts.push(entry);
    return entry;
  }

  _cleanupBurst(burst) {
    if (!burst || !burst.systems) return;
    for (const sys of burst.systems) {
      if (this.batchRenderer) {
        this.batchRenderer.deleteSystem(sys);
      }
      if (sys.emitter && sys.emitter.parent) {
        sys.emitter.parent.remove(sys.emitter);
      }
      sys.dispose();
    }
    burst.systems.length = 0;
  }

  /**
   * Bright hot core flash + expanding stretched plasma sparks with size/opacity fade.
   */
  spawnExplosion(position, colorHex = 0xff9f1c, count = 14) {
    if (this.disposed) return null;

    const sparkCount = this._scaleCount(count, 4);
    const coreCount = this.isMobile ? 2 : 3;

    const hotCore = this._hotTintVec3(colorHex, 0.72);
    const baseCol = this._colorToVec3(colorHex);
    const emberCol = new QuarksVector3(baseCol.x * 0.55, baseCol.y * 0.35, baseCol.z * 0.25);

    // Layer 1: Incandescent core flash
    const flashSystem = new ParticleSystem({
      duration: 0.35,
      looping: false,
      autoDestroy: false,
      startLife: new IntervalValue(0.18, 0.34),
      startSpeed: new IntervalValue(0.5, 3.0),
      startSize: new IntervalValue(3.2, 5.6),
      startColor: new ConstantColor(new QuarksVector4(1, 1, 1, 1)),
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(coreCount),
          cycle: 1,
          interval: 0.01,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 0.3, thickness: 1 }),
      material: this.spriteMaterial,
      renderMode: RenderMode.BillBoard,
      behaviors: [
        new SizeOverLife(new PiecewiseBezier([[new Bezier(0.65, 1.35, 0.9, 0.0), 0]])),
        new ColorOverLife(
          new Gradient(
            [
              [hotCore, 0],
              [baseCol, 0.45],
              [emberCol, 1],
            ],
            [
              [1.0, 0],
              [0.75, 0.35],
              [0.0, 1],
            ]
          )
        ),
      ],
    });
    this._placeEmitter(flashSystem, position);

    // Layer 2: Expanding stretched plasma sparks
    const sparksSystem = new ParticleSystem({
      duration: 0.75,
      looping: false,
      autoDestroy: false,
      startLife: new IntervalValue(0.35, 0.72),
      startSpeed: new IntervalValue(12, 34),
      startSize: new IntervalValue(0.55, 1.35),
      startColor: new ConstantColor(new QuarksVector4(1, 1, 1, 1)),
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(sparkCount),
          cycle: 1,
          interval: 0.01,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 0.45, thickness: 1 }),
      material: this.spriteMaterial,
      renderMode: RenderMode.StretchedBillBoard,
      rendererEmitterSettings: {
        speedFactor: 0.22,
        lengthFactor: 1.4,
      },
      behaviors: [
        new SizeOverLife(new PiecewiseBezier([[new Bezier(1.0, 0.85, 0.4, 0.0), 0]])),
        new ColorOverLife(
          new Gradient(
            [
              [hotCore, 0],
              [baseCol, 0.35],
              [emberCol, 1],
            ],
            [
              [1.0, 0],
              [0.85, 0.5],
              [0.0, 1],
            ]
          )
        ),
      ],
    });
    this._placeEmitter(sparksSystem, position);

    return this._registerBurst([flashSystem, sparksSystem], 0.85);
  }

  /**
   * Multi-layered fiery (or violet singularity) burst + bright flash + debris sparks.
   */
  spawnShipDestruction(position, isBlackHole = false) {
    if (this.disposed) return null;

    const coreHex = isBlackHole ? 0xf5d0fe : 0xfff3c4;
    const primaryHex = isBlackHole ? 0xc084fc : 0xff5e3a;
    const secondaryHex = isBlackHole ? 0x7c3aed : 0xffb703;
    const tailHex = isBlackHole ? 0x3b0764 : 0x991b1b;

    const coreCol = this._colorToVec3(coreHex);
    const primaryCol = this._colorToVec3(primaryHex);
    const secondaryCol = this._colorToVec3(secondaryHex);
    const tailCol = this._colorToVec3(tailHex);

    const flashCount = this.isMobile ? 2 : 4;
    const cloudCount = this._scaleCount(14, 6);
    const debrisCount = this._scaleCount(26, 10);

    // Layer 1: High-intensity flash
    const flashSystem = new ParticleSystem({
      duration: 0.45,
      looping: false,
      autoDestroy: false,
      startLife: new IntervalValue(0.22, 0.42),
      startSpeed: new IntervalValue(0.5, 4.0),
      startSize: new IntervalValue(5.5, 9.5),
      startColor: new ConstantColor(new QuarksVector4(1, 1, 1, 1)),
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(flashCount),
          cycle: 1,
          interval: 0.01,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 0.4, thickness: 1 }),
      material: this.spriteMaterial,
      renderMode: RenderMode.BillBoard,
      behaviors: [
        new SizeOverLife(new PiecewiseBezier([[new Bezier(0.5, 1.4, 0.85, 0.0), 0]])),
        new ColorOverLife(
          new Gradient(
            [
              [coreCol, 0],
              [primaryCol, 0.5],
              [tailCol, 1],
            ],
            [
              [1.0, 0],
              [0.8, 0.3],
              [0.0, 1],
            ]
          )
        ),
      ],
    });
    this._placeEmitter(flashSystem, position);

    // Layer 2: Expanding fiery / violet plasma cloud
    const cloudSystem = new ParticleSystem({
      duration: 0.95,
      looping: false,
      autoDestroy: false,
      startLife: new IntervalValue(0.45, 0.95),
      startSpeed: new IntervalValue(6, 20),
      startSize: new IntervalValue(2.2, 4.8),
      startColor: new ConstantColor(new QuarksVector4(1, 1, 1, 1)),
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(cloudCount),
          cycle: 1,
          interval: 0.01,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 0.8, thickness: 1 }),
      material: this.spriteMaterial,
      renderMode: RenderMode.BillBoard,
      behaviors: [
        new SizeOverLife(new PiecewiseBezier([[new Bezier(0.6, 1.25, 0.95, 0.1), 0]])),
        new ColorOverLife(
          new Gradient(
            [
              [secondaryCol, 0],
              [primaryCol, 0.4],
              [tailCol, 1],
            ],
            [
              [0.95, 0],
              [0.7, 0.45],
              [0.0, 1],
            ]
          )
        ),
      ],
    });
    this._placeEmitter(cloudSystem, position);

    // Layer 3: High-velocity stretched debris sparks
    const debrisSystem = new ParticleSystem({
      duration: 1.15,
      looping: false,
      autoDestroy: false,
      startLife: new IntervalValue(0.5, 1.15),
      startSpeed: new IntervalValue(18, 48),
      startSize: new IntervalValue(0.5, 1.3),
      startColor: new ConstantColor(new QuarksVector4(1, 1, 1, 1)),
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(debrisCount),
          cycle: 1,
          interval: 0.01,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 0.6, thickness: 1 }),
      material: this.spriteMaterial,
      renderMode: RenderMode.StretchedBillBoard,
      rendererEmitterSettings: {
        speedFactor: 0.28,
        lengthFactor: 1.8,
      },
      behaviors: [
        new SizeOverLife(new PiecewiseBezier([[new Bezier(1.0, 0.8, 0.35, 0.0), 0]])),
        new ColorOverLife(
          new Gradient(
            [
              [coreCol, 0],
              [secondaryCol, 0.35],
              [primaryCol, 0.75],
              [tailCol, 1],
            ],
            [
              [1.0, 0],
              [0.9, 0.55],
              [0.0, 1],
            ]
          )
        ),
      ],
    });
    this._placeEmitter(debrisSystem, position);

    return this._registerBurst([flashSystem, cloudSystem, debrisSystem], 1.25);
  }

  /**
   * Crisp quick spark burst for laser hits, shield bumps, and asteroid mining.
   */
  spawnImpactSparks(position, colorHex = 0x38f9d7, count = 6) {
    if (this.disposed) return null;

    const sparkCount = this._scaleCount(count, 3);
    const startCol = this._colorToVec4(colorHex, 1.0);
    const hotStart = new QuarksVector4(
      Math.min(1, startCol.x + 0.35),
      Math.min(1, startCol.y + 0.35),
      Math.min(1, startCol.z + 0.35),
      1.0
    );
    const fadeEnd = new QuarksVector4(startCol.x, startCol.y, startCol.z, 0.0);

    // Stretched crisp sparks
    const sparksSystem = new ParticleSystem({
      duration: 0.32,
      looping: false,
      autoDestroy: false,
      startLife: new IntervalValue(0.14, 0.3),
      startSpeed: new IntervalValue(10, 26),
      startSize: new IntervalValue(0.32, 0.75),
      startColor: new ConstantColor(new QuarksVector4(1, 1, 1, 1)),
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(sparkCount),
          cycle: 1,
          interval: 0.01,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 0.15, thickness: 1 }),
      material: this.spriteMaterial,
      renderMode: RenderMode.StretchedBillBoard,
      rendererEmitterSettings: {
        speedFactor: 0.2,
        lengthFactor: 1.2,
      },
      behaviors: [
        new SizeOverLife(new PiecewiseBezier([[new Bezier(1.0, 0.7, 0.25, 0.0), 0]])),
        new ColorOverLife(new ColorRange(hotStart, fadeEnd)),
      ],
    });
    this._placeEmitter(sparksSystem, position);

    // Quick hit glint
    const glintSystem = new ParticleSystem({
      duration: 0.16,
      looping: false,
      autoDestroy: false,
      startLife: new ConstantValue(0.14),
      startSpeed: new ConstantValue(0.2),
      startSize: new IntervalValue(1.1, 1.9),
      startColor: new ConstantColor(new QuarksVector4(1, 1, 1, 1)),
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(1),
          cycle: 1,
          interval: 0.01,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 0.05, thickness: 1 }),
      material: this.spriteMaterial,
      renderMode: RenderMode.BillBoard,
      behaviors: [
        new SizeOverLife(new PiecewiseBezier([[new Bezier(0.8, 1.2, 0.4, 0.0), 0]])),
        new ColorOverLife(new ColorRange(hotStart, fadeEnd)),
      ],
    });
    this._placeEmitter(glintSystem, position);

    return this._registerBurst([sparksSystem, glintSystem], 0.38);
  }

  /**
   * Lightweight additive engine wake / boost streak emitted along `direction`.
   */
  spawnThrusterPuff(position, direction = DEFAULT_THRUSTER_DIR, boosting = false) {
    if (this.disposed) return null;

    const count = boosting ? (this.isMobile ? 2 : 4) : this.isMobile ? 1 : 2;
    const startCol = boosting
      ? this._colorToVec4(0x7dd3fc, 0.95)
      : this._colorToVec4(0xbae6fd, 0.72);
    const endCol = boosting
      ? this._colorToVec4(0x2563eb, 0.0)
      : this._colorToVec4(0x38bdf8, 0.0);

    const puffSystem = new ParticleSystem({
      duration: boosting ? 0.28 : 0.24,
      looping: false,
      autoDestroy: false,
      startLife: boosting ? new IntervalValue(0.14, 0.26) : new IntervalValue(0.12, 0.22),
      startSpeed: boosting ? new IntervalValue(14, 24) : new IntervalValue(6, 12),
      startSize: boosting ? new IntervalValue(0.35, 0.75) : new IntervalValue(0.35, 0.65),
      startColor: new ConstantColor(new QuarksVector4(1, 1, 1, 1)),
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(count),
          cycle: 1,
          interval: 0.01,
          probability: 1,
        },
      ],
      shape: new ConeEmitter({
        radius: boosting ? 0.26 : 0.18,
        angle: boosting ? 0.2 : 0.32,
        thickness: 1,
      }),
      material: this.spriteMaterial,
      renderMode: boosting ? RenderMode.StretchedBillBoard : RenderMode.BillBoard,
      rendererEmitterSettings: boosting
        ? { speedFactor: 0.18, lengthFactor: 1.6 }
        : undefined,
      behaviors: [
        new SizeOverLife(new PiecewiseBezier([[new Bezier(0.9, 1.0, 0.45, 0.0), 0]])),
        new ColorOverLife(new ColorRange(startCol, endCol)),
      ],
    });
    this._placeEmitter(puffSystem, position, direction);

    return this._registerBurst([puffSystem], boosting ? 0.34 : 0.3);
  }

  /**
   * Advances the GPU-batched particle renderer and cleans up expired one-shot systems.
   */
  update(dt) {
    if (this.disposed) return;
    if (!Number.isFinite(dt) || dt <= 0) return;

    this.batchRenderer.update(dt);

    for (let i = this.activeBursts.length - 1; i >= 0; i -= 1) {
      const burst = this.activeBursts[i];
      burst.elapsed += dt;

      const allFinished = burst.systems.every(
        (sys) => sys.time >= sys.duration && sys.particleNum === 0
      );

      if (burst.elapsed >= burst.maxDuration || allFinished) {
        this._cleanupBurst(burst);
        this.activeBursts.splice(i, 1);
      }
    }
  }

  /**
   * Cleanly removes and disposes all active particle systems, batches, materials, and textures.
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    for (const burst of this.activeBursts) {
      this._cleanupBurst(burst);
    }
    this.activeBursts.length = 0;

    if (this.batchRenderer) {
      for (const batch of this.batchRenderer.batches) {
        if (typeof batch.dispose === 'function') {
          batch.dispose();
        }
      }
      if (this.batchRenderer.parent) {
        this.batchRenderer.parent.remove(this.batchRenderer);
      }
    }

    if (this.spriteMaterial) {
      this.spriteMaterial.dispose();
    }
    if (this.glowTexture) {
      this.glowTexture.dispose();
    }
  }
}
