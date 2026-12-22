import { THREE } from '@enable3d/phaser-extension';
import { GAME_CONSTANTS as G } from './constants';
import { WORLD_CENTER } from './world';

/*
 * Rock fields to mine for alloy. Their places come from a fixed seed, so every
 * pilot sees the same fields. What is left of a rock is each pilot's own business.
 */
const FIELDS = 12;
const PER_FIELD = 9;
const REGROW_MS = 90000;

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function rockGeometry(random) {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.attributes.position;
  const bumps = Array.from({ length: 9 }, () => [
    new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
    random() * 0.95 - 0.5,
  ]);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 1) {
    v.fromBufferAttribute(p, i).normalize();
    // Chips shared corners alike, so the facets stay joined
    let r = 0.92 + Math.sin(v.x * 37 + v.y * 61 + v.z * 23) * 0.09;
    for (const [dir, h] of bumps) r += h * Math.max(0, v.dot(dir)) ** 3;
    p.setXYZ(i, v.x * r, v.y * r, v.z * r);
  }
  geo.computeVertexNormals();
  return geo;
}

export class Asteroids {
  constructor(scene) {
    const random = seeded(7331);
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
        const radius = 1.8 + random() ** 2 * 4.5;
        this.rocks.push({
          position: new THREE.Vector3(random() - 0.5, (random() - 0.5) * 0.6, random() - 0.5)
            .multiplyScalar(70)
            .add(center)
            .add(WORLD_CENTER),
          radius,
          maxHp: Math.round(2 + radius),
          hp: Math.round(2 + radius),
          regrowAt: 0,
          quaternion: new THREE.Quaternion().setFromEuler(
            new THREE.Euler(random() * 6, random() * 6, random() * 6)
          ),
        });
      }
    }

    this.mesh = new THREE.InstancedMesh(
      rockGeometry(random),
      new THREE.MeshStandardMaterial({
        color: 0x9a8573,
        emissive: 0x17120f,
        roughness: 0.95,
        metalness: 0.1,
        flatShading: true,
      }),
      this.rocks.length
    );
    this.mesh.frustumCulled = false;
    this.rocks.forEach((r, i) => {
      r.index = i;
      this.draw(r);
    });
    scene.add(this.mesh);
  }

  draw(rock) {
    const size = rock.hp <= 0 ? 0 : rock.radius * (0.7 + 0.3 * (rock.hp / rock.maxHp));
    this.mesh.setMatrixAt(
      rock.index,
      new THREE.Matrix4().compose(rock.position, rock.quaternion, new THREE.Vector3(size, size, size))
    );
    this.mesh.instanceMatrix.needsUpdate = true;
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

  /** Rocks grow back once nobody is watching, and make way for bases. */
  update(now, playerPosition, bases) {
    for (const r of this.rocks) {
      const inTheWay = bases.some((b) => b.distanceTo(r.position) < r.radius + 18);
      if (inTheWay) {
        if (r.hp > 0) {
          r.hp = 0;
          this.draw(r);
        }
        continue;
      }
      if (r.hp <= 0 && now > r.regrowAt && r.position.distanceTo(playerPosition) > 40) {
        r.hp = r.maxHp;
        this.draw(r);
      }
    }
  }
}
