import * as THREE from 'three';
import { GAME_CONSTANTS as G } from './constants.js';
import { WORLD_CENTER, distanceFromCenter } from './world.js';
import { GALAXY_LAYOUT } from './galaxy.js';
import {
  blackHoleGravityAt,
  evaluateDominantGravityWell,
  stabilizePlayerOrbit,
  starGravityAt,
} from './celestialGravity.js';
import { gravityAt } from './planets.js';
import { getFracturedRockGeometries } from './PlanetFoliage.js';
import { getMaterial } from './gfx/index.js';

/*
 * Rock fields to mine for alloy. Their places come from a fixed seed, so every
 * pilot sees the same fields. What is left of a rock is each pilot's own business.
 */
const FIELDS = 12;
const PER_FIELD = 9;
const REGROW_MS = 90000;

const _mat4 = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _spinQuat = new THREE.Quaternion();
const _mid = new THREE.Vector3();

function distSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class Asteroids {
  constructor(scene) {
    const random = seeded(7331);
        const attractors = [
      ...(GALAXY_LAYOUT.blackHoles || []).map((bh) => ({
        type: 'blackhole',
        ref: bh,
        pos: new THREE.Vector3(bh.position.x, bh.position.y, bh.position.z),
        minSafe: Math.max(bh.dangerRadius || 84, bh.horizonRadius * 3.1) + 12,
        maxWell: Math.max(bh.gravityRange || 200, bh.horizonRadius * 7.5) * 0.88,
      })),
      ...(GALAXY_LAYOUT.systems || []).map((sys) => ({
        type: 'star',
        ref: sys,
        pos: new THREE.Vector3(sys.position.x, sys.position.y, sys.position.z),
        minSafe: sys.sunRadius * 2.45 + 14,
        maxWell: sys.sunRadius * 4.5 * 0.88,
      })),
    ];

    this.rocks = [];
    for (let f = 0; f < FIELDS; f += 1) {
      const center = new THREE.Vector3();
      if (f === 0) {
        center.set(-75, 12, 30); // ahead of new pilots, so there is something to shoot at
      } else {
        const a = random() * Math.PI * 2;
        const y = random() * 2 - 1;
        const s = Math.sqrt(1 - y * y);
        center
          .set(Math.cos(a) * s, y * 0.7, Math.sin(a) * s)
          .multiplyScalar(G.WORLD_RADIUS * (0.25 + random() * 0.5));
      }
      for (let i = 0; i < PER_FIELD; i += 1) {
        const radius = 1.1 + random() ** 2 * 2.8;
        const seedPos = new THREE.Vector3(random() - 0.5, (random() - 0.5) * 0.6, random() - 0.5)
          .multiplyScalar(70)
          .add(center)
          .add(WORLD_CENTER);

        // Find nearest black hole or star attractor
        let nearest = attractors[0];
        let bestDistSq = Infinity;
        for (let k = 0; k < attractors.length; k += 1) {
          const d2 = seedPos.distanceToSquared(attractors[k].pos);
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            nearest = attractors[k];
          }
        }

        const orbitCenter = nearest ? nearest.pos.clone() : new THREE.Vector3().copy(WORLD_CENTER);
        const minSafe = nearest ? nearest.minSafe : 38;
        const maxWell = nearest ? nearest.maxWell : minSafe + 220;
        const rawRadius = Math.sqrt(bestDistSq);
        const orbitRadius = Math.min(maxWell, Math.max(minSafe + 14, rawRadius));
        const orbitEcc = 0.02 + random() * 0.08;
        const orbitAngle = random() * Math.PI * 2;
        const orbitDir = random() < 0.85 ? 1 : -1;
        const speedFactor = 0.94 + random() * 0.12;

        // Slightly tilted orbital axis (up to ~0.35 rad from +Y) and orthogonal basis
        const tilt = random() * 0.35;
        const tiltPhi = random() * Math.PI * 2;
        const orbitAxis = new THREE.Vector3(
          Math.sin(tilt) * Math.cos(tiltPhi),
          Math.cos(tilt),
          Math.sin(tilt) * Math.sin(tiltPhi)
        ).normalize();
        const ref =
          Math.abs(orbitAxis.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
        const basisU = new THREE.Vector3().crossVectors(orbitAxis, ref).normalize();
        const basisV = new THREE.Vector3().crossVectors(orbitAxis, basisU).normalize();

        const spinAxis = new THREE.Vector3(
          random() - 0.5,
          random() - 0.5,
          random() - 0.5
        );
        if (spinAxis.lengthSq() < 1e-6) spinAxis.set(0, 1, 0);
        else spinAxis.normalize();
        const spinSpeed = 0.2 + random() * 0.7;

        const maxHp = Math.round(2 + radius);
        const rock = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          radius,
          maxHp,
          hp: maxHp,
          regrowAt: 0,
          quaternion: new THREE.Quaternion().setFromEuler(
            new THREE.Euler(random() * 6, random() * 6, random() * 6)
          ),
          attractor: nearest,
          orbitCenter,
          orbitRadius,
          orbitEcc,
          orbitAngle,
          orbitDir,
          speedFactor,
          orbitAxis,
          basisU,
          basisV,
          spinAxis,
          spinSpeed,
        };
        this._resetRockOrbit(rock);
        this.rocks.push(rock);
      }
    }

    const rockGeos = getFracturedRockGeometries();
    const asteroidClasses = [
      {
        name: 'silicate',
        material: getMaterial('rock', { color: 0x6b6f78, flatShading: true }),
      },
      {
        name: 'metallic',
        material: getMaterial('paintedMetal', {
          color: 0x4b5563,
          metalness: 0.78,
          roughness: 0.34,
          flatShading: true,
        }),
      },
      {
        name: 'cryo',
        material: getMaterial('rock', {
          color: 0x5d7a94,
          emissive: 0x164e63,
          emissiveIntensity: 0.18,
          roughness: 0.55,
          flatShading: true,
        }),
      },
    ];

    const variantBuckets = asteroidClasses.map(() => []);
    this.rocks.forEach((r, i) => {
      r.index = i;
      const bucketIdx = i % asteroidClasses.length;
      r.variant = bucketIdx;
      r.asteroidClass = asteroidClasses[bucketIdx].name;
      r.meshIndex = variantBuckets[bucketIdx].length;
      variantBuckets[bucketIdx].push(r);
    });

    this.materials = asteroidClasses.map((cls) => cls.material);
    this.meshes = asteroidClasses.map((cls, bucketIdx) => {
      const geo = rockGeos[bucketIdx % rockGeos.length];
      const mesh = new THREE.InstancedMesh(geo, cls.material, variantBuckets[bucketIdx].length);
      mesh.name = `asteroids_${cls.name}`;
      mesh.frustumCulled = false;
      for (const r of variantBuckets[bucketIdx]) {
        r.mesh = mesh;
        this.draw(r, false);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (scene) scene.add(mesh);
      return mesh;
    });
    this.mesh = this.meshes[0];
  }

  _resetRockOrbit(rock) {
    const cosA = Math.cos(rock.orbitAngle);
    const sinA = Math.sin(rock.orbitAngle);
    rock.position
      .copy(rock.orbitCenter)
      .addScaledVector(rock.basisU, cosA * rock.orbitRadius)
      .addScaledVector(rock.basisV, sinA * rock.orbitRadius);

    // Compute exact Newtonian orbital velocity from the attractor's real gravity pull at this distance
    let vOrb = 12;
    if (rock.attractor?.type === 'star') {
      const g = starGravityAt(rock.attractor.ref, rock.position);
      if (g.orbitalSpeed > 0.5) vOrb = g.orbitalSpeed;
    } else if (rock.attractor?.type === 'blackhole') {
      const g = blackHoleGravityAt(rock.attractor.ref, rock.position);
      if (g.orbitalSpeed > 0.5) vOrb = g.orbitalSpeed;
    }
    const speed = vOrb * (rock.speedFactor || 1) * (rock.orbitDir || 1);
    rock.velocity
      .set(0, 0, 0)
      .addScaledVector(rock.basisU, -sinA * speed)
      .addScaledVector(rock.basisV, cosA * speed);
  }

  draw(rock, markDirty = true) {
    const size = rock.hp <= 0 ? 0 : rock.radius * (0.7 + 0.3 * (rock.hp / rock.maxHp));
    _scale.set(size, size, size);
    _mat4.compose(rock.position, rock.quaternion, _scale);
    const targetMesh = rock.mesh || this.mesh;
    const targetIdx = rock.meshIndex ?? rock.index;
    targetMesh.setMatrixAt(targetIdx, _mat4);
    if (markDirty) targetMesh.instanceMatrix.needsUpdate = true;
  }

  /** The rock a point is inside of, if any. */
  at(position, margin = 0) {
    return this.rocks.find(
      (r) => r.hp > 0 && r.position.distanceToSquared(position) < (r.radius + margin) ** 2
    );
  }

  /** One mining shot. Returns the alloy it knocks loose. */
  mine(rock, now) {
    rock.hp -= 1;
    const broke = rock.hp <= 0;
    if (broke) rock.regrowAt = now + REGROW_MS;
    this.draw(rock);
    return broke ? 5 : 2;
  }

  /** Immediately destroys a rock and schedules regrowth. */
  destroy(rock, now, markDirty = true) {
    rock.hp = 0;
    rock.regrowAt = now + REGROW_MS;
    this.draw(rock, markDirty);
  }

  /** Alias for `destroy` to support callers referencing `destroyRock`. */
  destroyRock(rock, now, markDirty = true) {
    this.destroy(rock, now, markDirty);
  }

  /** Advances asteroid orbits, resolves collisions, and handles regrowth. */
  update(dt, now, playerPosition, bases = [], hazards = {}) {
    const { planets = [], stars = [], blackHoles = [], onDestroy = null } = hazards || {};
    const safeDt = Number.isFinite(dt) ? dt : 0;
    const baseList = Array.isArray(bases) ? bases : [];
    let dirty = false;

    // 1. Integrate live rocks under the exact same 3D gravity pull (planets, stars, black holes)
    const gravBodies = { planets, stars, blackHoles };
    for (let i = 0; i < this.rocks.length; i += 1) {
      const r = this.rocks[i];
      if (r.hp <= 0) continue;

      // Apply gravity pull from all planets, stars, and black holes
      for (let k = 0; k < planets.length; k += 1) {
        const g = gravityAt(planets[k], r.position);
        if (g.inGravity) {
          r.velocity.x -= g.up.x * g.strength * safeDt;
          r.velocity.y -= g.up.y * g.strength * safeDt;
          r.velocity.z -= g.up.z * g.strength * safeDt;
        }
      }
      for (let k = 0; k < stars.length; k += 1) {
        const g = starGravityAt(stars[k], r.position);
        if (g.inGravity) {
          r.velocity.x -= g.up.x * g.strength * safeDt;
          r.velocity.y -= g.up.y * g.strength * safeDt;
          r.velocity.z -= g.up.z * g.strength * safeDt;
        }
      }
      for (let k = 0; k < blackHoles.length; k += 1) {
        const g = blackHoleGravityAt(blackHoles[k], r.position);
        if (g.inGravity) {
          r.velocity.x -= g.up.x * g.strength * safeDt;
          r.velocity.y -= g.up.y * g.strength * safeDt;
          r.velocity.z -= g.up.z * g.strength * safeDt;
        }
      }

      // Preserve healthy Newtonian orbits against discrete timestep drift
      const domWell = evaluateDominantGravityWell(r.position, gravBodies);
      if (domWell) {
        stabilizePlayerOrbit(r.velocity, domWell, safeDt);
      }

      r.position.addScaledVector(r.velocity, safeDt);

      // Recycle rocks flung past the galaxy rim
      if (distanceFromCenter(r.position) > G.WORLD_RADIUS * 0.96) {
        this.destroy(r, now, false);
        dirty = true;
        continue;
      }

      _spinQuat.setFromAxisAngle(r.spinAxis, r.spinSpeed * safeDt);
      r.quaternion.premultiply(_spinQuat);
      dirty = true;
    }

    // 2. Check asteroid vs. bases, stars, black holes, and planets
    for (let i = 0; i < this.rocks.length; i += 1) {
      const r = this.rocks[i];
      if (r.hp <= 0) continue;

      // Bases: quietly clear without explosion
      if (baseList.some((b) => distSq(r.position, b) < (r.radius + 18) ** 2)) {
        this.destroy(r, now, false);
        dirty = true;
        continue;
      }

      // Stars
      let destroyed = false;
      for (let k = 0; k < stars.length; k += 1) {
        const s = stars[k];
        const sp = s.position || s.mesh?.position;
        const sr = s.sunRadius ?? s.radius ?? 0;
        if (sp && distSq(r.position, sp) <= (sr + r.radius) ** 2) {
          this.destroy(r, now, false);
          onDestroy?.(r.position, 'star');
          dirty = true;
          destroyed = true;
          break;
        }
      }
      if (destroyed) continue;

      // Black Holes
      for (let k = 0; k < blackHoles.length; k += 1) {
        const bh = blackHoles[k];
        const bp = bh.position || bh.mesh?.position;
        const br = bh.horizonRadius ?? bh.radius ?? 0;
        if (bp && distSq(r.position, bp) <= (br + r.radius) ** 2) {
          this.destroy(r, now, false);
          onDestroy?.(r.position, 'blackhole');
          dirty = true;
          destroyed = true;
          break;
        }
      }
      if (destroyed) continue;

      // Planets
      for (let k = 0; k < planets.length; k += 1) {
        const pl = planets[k];
        const pp = pl.position || pl.mesh?.position;
        const pr = pl.radius ?? 0;
        if (pp && distSq(r.position, pp) <= (pr + r.radius) ** 2) {
          this.destroy(r, now, false);
          onDestroy?.(r.position, 'planet');
          dirty = true;
          destroyed = true;
          break;
        }
      }
    }

    // 3. Check asteroid vs. asteroid collisions
    for (let i = 0; i < this.rocks.length; i += 1) {
      const ri = this.rocks[i];
      if (ri.hp <= 0) continue;
      for (let j = i + 1; j < this.rocks.length; j += 1) {
        const rj = this.rocks[j];
        if (rj.hp <= 0) continue;
        const sumR = ri.radius + rj.radius;
        if (distSq(ri.position, rj.position) <= sumR * sumR) {
          _mid.addVectors(ri.position, rj.position).multiplyScalar(0.5);
          this.destroy(ri, now, false);
          this.destroy(rj, now, false);
          onDestroy?.(_mid.clone(), 'asteroid');
          dirty = true;
          break;
        }
      }
    }

    // 4. Update matrices for live rocks & regrow eligible destroyed rocks
    for (let i = 0; i < this.rocks.length; i += 1) {
      const r = this.rocks[i];
      if (r.hp > 0) {
        this.draw(r, false);
        continue;
      }

      if (now > r.regrowAt) {
        r.orbitAngle = (r.orbitAngle + 1.61803398875 + (r.index % 7) * 0.43) % (Math.PI * 2);
        this._resetRockOrbit(r);

        const clearOfPlayer =
          !playerPosition || distSq(r.position, playerPosition) > 45 * 45;
        if (!clearOfPlayer) continue;

        if (baseList.some((b) => distSq(r.position, b) < (r.radius + 18) ** 2)) continue;

        let blocked = false;
        for (let k = 0; k < stars.length; k += 1) {
          const s = stars[k];
          const sp = s.position || s.mesh?.position;
          const sr = s.sunRadius ?? s.radius ?? 0;
          if (sp && distSq(r.position, sp) <= (sr + r.radius) ** 2) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        for (let k = 0; k < blackHoles.length; k += 1) {
          const bh = blackHoles[k];
          const bp = bh.position || bh.mesh?.position;
          const br = bh.horizonRadius ?? bh.radius ?? 0;
          if (bp && distSq(r.position, bp) <= (br + r.radius) ** 2) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        for (let k = 0; k < planets.length; k += 1) {
          const pl = planets[k];
          const pp = pl.position || pl.mesh?.position;
          const pr = pl.radius ?? 0;
          if (pp && distSq(r.position, pp) <= (pr + r.radius) ** 2) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        r.hp = r.maxHp;
        this.draw(r, false);
        dirty = true;
      }
    }

    if (dirty) {
      for (let m = 0; m < this.meshes.length; m += 1) {
        this.meshes[m].instanceMatrix.needsUpdate = true;
      }
    }
  }
}
