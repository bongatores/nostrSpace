import { THREE, FLAT } from '@enable3d/phaser-extension';
import {
  PLANET_DEFS,
  anyTangent,
  noise3D,
  planetHeight,
  rng,
  unitOnSphere,
} from './planets';

const _X = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _m4 = new THREE.Matrix4();

function standMatrix(p, f, h, s, out = new THREE.Matrix4()) {
  const pv = new THREE.Vector3(p.x, p.y, p.z);
  const fv = new THREE.Vector3(f.x, f.y, f.z);
  _X.crossVectors(pv, fv).normalize();
  _Z.crossVectors(_X, pv);
  out.makeBasis(_X, pv, _Z);
  const e = out.elements;
  e[0] *= s;
  e[1] *= s;
  e[2] *= s;
  e[4] *= s;
  e[5] *= s;
  e[6] *= s;
  e[8] *= s;
  e[9] *= s;
  e[10] *= s;
  e[12] = p.x * h;
  e[13] = p.y * h;
  e[14] = p.z * h;
  return out;
}

function buildTreeGeo() {
  // Simple low-poly pine crown merged manually via vertices or two child meshes via group?
  // For InstancedMesh we use a crisp faceted cone canopy.
  const geo = new THREE.ConeGeometry(0.68, 2.35, 6);
  geo.translate(0, 1.35, 0);
  return geo;
}

function buildRockGeo() {
  const geo = new THREE.DodecahedronGeometry(0.65, 0);
  geo.scale(1.15, 0.72, 1.0);
  geo.translate(0, 0.28, 0);
  return geo;
}

function buildCrystalGeo() {
  const geo = new THREE.OctahedronGeometry(0.55, 0);
  geo.scale(0.65, 1.8, 0.65);
  geo.translate(0, 0.75, 0);
  return geo;
}

function buildCloudGeo() {
  const geo = new THREE.IcosahedronGeometry(1.9, 0);
  geo.scale(1.9, 0.52, 1.2);
  return geo;
}

/** Builds a single nostrPlanet-style world with mountains, ocean, atmosphere, clouds, and props. */
export function buildPlanetObject(def, sunDir) {
  const pal = def.palette;
  const R = def.radius;
  const group = new THREE.Group();
  group.position.set(def.position.x, def.position.y, def.position.z);

  // 1) Spherical terrain mesh with vertex-colored continents, beaches, mountains & snow peaks
  const geo = new THREE.IcosahedronGeometry(1, 34);
  const posAttr = geo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const q = new THREE.Vector3();
  const avgDir = new THREE.Vector3();
  const col = new THREE.Color();
  const tmp = new THREE.Color();

  for (let i = 0; i < posAttr.count; i += 3) {
    let avgH = 0;
    avgDir.set(0, 0, 0);
    for (let j = 0; j < 3; j += 1) {
      q.fromBufferAttribute(posAttr, i + j).normalize();
      avgDir.add(q);
      const h = planetHeight(def, q);
      avgH += h / 3;
      const rad = R + h;
      posAttr.setXYZ(i + j, q.x * rad, q.y * rad, q.z * rad);
    }
    avgDir.normalize();
    const biome = noise3D(avgDir.x * 4, avgDir.y * 4, avgDir.z * 4, def.seed + 5);
    const fine = noise3D(avgDir.x * 20, avgDir.y * 20, avgDir.z * 20, def.seed + 9);

    col
      .setHex(pal.low)
      .lerp(tmp.setHex(pal.mid), THREE.MathUtils.smoothstep(avgH, -0.4, 1.0))
      .lerp(tmp.setHex(pal.high), THREE.MathUtils.smoothstep(avgH, 1.4, 3.0))
      .lerp(tmp.setHex(pal.peak), THREE.MathUtils.smoothstep(avgH, 3.6, 5.4));
    col.lerp(tmp.setHex(pal.alt), THREE.MathUtils.smoothstep(biome, 0.0, 0.45) * 0.65);
    col.lerp(
      tmp.setHex(pal.sand),
      1 - THREE.MathUtils.smoothstep(avgH + fine * 0.1, def.water + 0.08, def.water + 0.72)
    );
    col.multiplyScalar(1 + fine * 0.08);

    for (let j = 0; j < 3; j += 1) {
      colors[(i + j) * 3] = col.r;
      colors[(i + j) * 3 + 1] = col.g;
      colors[(i + j) * 3 + 2] = col.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const groundMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.05,
    flatShading: true,
  });
  const ground = new THREE.Mesh(geo, groundMat);
  group.add(ground);

  // 2) Ocean sphere
  const waterGeo = new THREE.IcosahedronGeometry(R + def.water, 20);
  const waterMat = new THREE.MeshPhongMaterial({
    color: pal.water,
    transparent: true,
    opacity: 0.8,
    shininess: 90,
    specular: 0x99ccff,
    flatShading: true,
  });
  group.add(new THREE.Mesh(waterGeo, waterMat));

  // 3) Glowing Fresnel atmosphere shell (BackSide additive glow like nostrPlanet)
  const atmoMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      c: { value: new THREE.Color(pal.horizon) },
      uSun: { value: sunDir.clone() },
      k: { value: 1.05 },
    },
    vertexShader: `
      varying vec3 vNormal, vEye;
      varying float vSun;
      uniform vec3 uSun;
      void main() {
        vSun = smoothstep(-0.35, 0.35, dot(normalize(position), uSun));
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vEye = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec3 vNormal, vEye;
      varying float vSun;
      uniform vec3 c;
      uniform float k;
      void main() {
        float fresnel = max(0.0, -dot(vNormal, vEye));
        float twilight = 1.0 - abs(vSun * 2.0 - 1.0);
        vec3 col = mix(c, vec3(1.0, 0.52, 0.28), twilight * 0.52);
        float alpha = pow(fresnel, 2.4) * 1.15 * k * (0.28 + 0.72 * vSun);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const atmo = new THREE.Mesh(new THREE.IcosahedronGeometry(def.atmoRadius, 16), atmoMat);
  group.add(atmo);

  // Subtle inner atmosphere haze visible from inside the shell
  const innerAtmoMat = new THREE.MeshBasicMaterial({
    color: pal.horizon,
    side: THREE.FrontSide,
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const innerAtmo = new THREE.Mesh(new THREE.IcosahedronGeometry(def.atmoRadius * 0.99, 14), innerAtmoMat);
  group.add(innerAtmo);

  // 4) Low-poly trees, rocks, and crystals scattered across land
  const r = rng(def.seed + 31);
  const treeMat = new THREE.MeshStandardMaterial({
    color: pal.leafA,
    roughness: 0.85,
    flatShading: true,
  });
  const rockMat = new THREE.MeshStandardMaterial({
    color: pal.rock,
    roughness: 0.92,
    flatShading: true,
  });
  const gemMat = new THREE.MeshStandardMaterial({
    color: pal.gem,
    emissive: pal.gem,
    emissiveIntensity: 0.35,
    roughness: 0.25,
    metalness: 0.4,
    flatShading: true,
  });

  const scatter = (geometry, material, want, minH, maxH, scaleMin, scaleMax) => {
    const mesh = new THREE.InstancedMesh(geometry, material, want);
    let count = 0;
    let guard = 0;
    while (count < want && guard < want * 12) {
      guard += 1;
      const p = unitOnSphere(r);
      const h = planetHeight(def, p);
      if (h < minH || h > maxH) continue;
      const t = anyTangent(p);
      const s = scaleMin + r() * (scaleMax - scaleMin);
      mesh.setMatrixAt(count, standMatrix(p, t, R + h - 0.1, s, _m4));
      count += 1;
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  };

  scatter(buildTreeGeo(), treeMat, 140, def.water + 0.35, 2.5, 0.75, 1.35);
  scatter(buildRockGeo(), rockMat, 90, def.water + 0.15, 5.5, 0.7, 1.5);
  scatter(buildCrystalGeo(), gemMat, 30, 1.2, 6.0, 0.8, 1.45);

  // 5) Floating low-poly clouds orbiting around the planet
  const cloudCount = 18;
  const cloudMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.82,
    flatShading: true,
  });
  const clouds = new THREE.InstancedMesh(buildCloudGeo(), cloudMat, cloudCount);
  const cloudData = [];
  for (let i = 0; i < cloudCount; i += 1) {
    const p = unitOnSphere(r);
    const axis = unitOnSphere(r);
    cloudData.push({
      p: new THREE.Vector3(p.x, p.y, p.z),
      axis: new THREE.Vector3(axis.x, axis.y, axis.z),
      alt: R + 9.5 + (i % 4) * 1.4,
      scale: 0.7 + r() * 1.1,
      speed: 0.015 + r() * 0.015,
    });
  }
  group.add(clouds);

  // 6) Orbital nameplate floating cleanly above the north pole
  const label = new FLAT.TextSprite(
    new FLAT.TextTexture(`${def.name} · ${def.gravityRatio.toFixed(2)}g`, { color: pal.radar })
  );
  label.position.y = def.atmoRadius + 5;
  label.setScale(0.018);
  group.add(label);

  return {
    def,
    group,
    clouds,
    cloudData,
    atmoMat,
    innerAtmoMat,
    update(dt, playerDist) {
      for (let i = 0; i < cloudData.length; i += 1) {
        const c = cloudData[i];
        c.p.applyAxisAngle(c.axis, c.speed * dt);
        const t = anyTangent(c.p);
        clouds.setMatrixAt(i, standMatrix(c.p, t, c.alt, c.scale, _m4));
      }
      clouds.instanceMatrix.needsUpdate = true;

      // Boost inner haze softly when inside the atmosphere
      const inside = playerDist < def.atmoRadius;
      innerAtmoMat.opacity = inside ? 0.14 : 0.06;
      atmoMat.uniforms.k.value = inside ? 0.72 : 1.05;
    },
  };
}

/** Manages all three planets in the scene. */
export class PlanetSystem {
  constructor(scene) {
    this.sunDir = new THREE.Vector3(120, 200, 100).normalize();
    this.items = PLANET_DEFS.map((def) => {
      const item = buildPlanetObject(def, this.sunDir);
      scene.add(item.group);
      return item;
    });
  }

  get defs() {
    return PLANET_DEFS;
  }

  update(dt, playerPos) {
    for (const item of this.items) {
      const d = playerPos
        ? Math.hypot(
            playerPos.x - item.def.position.x,
            playerPos.y - item.def.position.y,
            playerPos.z - item.def.position.z
          )
        : Infinity;
      item.update(dt, d);
    }
  }
}
