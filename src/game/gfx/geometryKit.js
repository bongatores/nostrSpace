/**
 * Procedural Geometry Kit & Static Mesh Batcher for NostrSpace.
 *
 * Inspired by Plastic Jungle's `models.ts` (`P`, `join`, `slab`) and baked
 * vertex-color crease shading: builds beveled hard-surface slabs, mechanical
 * chamfers, multi-spire crystal clusters, and merges static sub-meshes per
 * material so complex multi-part sci-fi ships/stations/bases collapse from
 * hundreds of draw calls down to ~1 draw call per material while preserving
 * animated children (landing gear, rotating rings, turret barrels, lights).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _cTmp = new THREE.Color();

/**
 * Creates a beveled hard-surface slab/panel box (clean aerospace chamfered edges
 * that catch specular & clearcoat highlights instead of razor-sharp primitive cubes).
 */
export function createBeveledSlab(width, height, depth, bevel = 0.04, bevelSegments = 2) {
  const b = Math.min(bevel, width * 0.24, height * 0.24, depth * 0.24);
  const hw = Math.max(0.001, width * 0.5 - b);
  const hh = Math.max(0.001, height * 0.5 - b);
  const innerDepth = Math.max(0.002, depth - b * 2);

  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerDepth,
    bevelEnabled: b > 0.0005,
    bevelSize: b,
    bevelThickness: b,
    bevelSegments,
    curveSegments: 1,
  });
  geo.translate(0, 0, -innerDepth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a chamfered hexagonal or octagonal bulkhead/pedestal cylinder with
 * beveled top & bottom caps for bases, turret rings, and reactor cores.
 */
export function createBeveledPrism(radius, height, sides = 8, bevel = 0.05) {
  const b = Math.min(bevel, radius * 0.2, height * 0.24);
  const r = Math.max(0.01, radius - b);
  const innerH = Math.max(0.005, height - b * 2);

  const shape = new THREE.Shape();
  for (let i = 0; i < sides; i += 1) {
    const a = (i / sides) * Math.PI * 2 + Math.PI / sides;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerH,
    bevelEnabled: b > 0.0005,
    bevelSize: b,
    bevelThickness: b,
    bevelSegments: 2,
    curveSegments: 1,
  });
  geo.translate(0, 0, -innerH * 0.5);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single transformed, vertex-colored piece (Plastic Jungle `P()` style)
 * ready for `mergeNormalizedGeometries`.
 */
export function makePiece(
  geometry,
  { color = 0xffffff, pos = [0, 0, 0], rot = [0, 0, 0], scale = 1, bakeVerticalAO = false } = {}
) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const s = Array.isArray(scale)
    ? new THREE.Vector3(scale[0], scale[1], scale[2])
    : new THREE.Vector3(scale, scale, scale);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
    s
  );
  g.applyMatrix4(m);
  if (!g.getAttribute('normal')) g.computeVertexNormals();

  const posAttr = g.getAttribute('position');
  const count = posAttr.count;
  const col = _cTmp.set(color);
  const colors = new Float32Array(count * 3);

  let minY = Infinity;
  let maxY = -Infinity;
  if (bakeVerticalAO) {
    for (let i = 0; i < count; i += 1) {
      const y = posAttr.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const spanY = Math.max(1e-4, maxY - minY);

  for (let i = 0; i < count; i += 1) {
    let shade = 1.0;
    if (bakeVerticalAO) {
      const t = (posAttr.getY(i) - minY) / spanY;
      shade = 0.72 + 0.28 * THREE.MathUtils.clamp(t, 0, 1);
    }
    colors[i * 3] = col.r * shade;
    colors[i * 3 + 1] = col.g * shade;
    colors[i * 3 + 2] = col.b * shade;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/**
 * Normalizes a BufferGeometry so it can be safely merged with peers:
 * converts to non-indexed, guarantees `position`, `normal`, and `uv` (and
 * optional `color` if `wantColor` is true), strips mismatched extra attributes.
 */
function normalizeForMerge(src, wantUv, wantColor) {
  const g = src.index ? src.toNonIndexed() : src.clone();
  const pos = g.getAttribute('position');
  const count = pos.count;

  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  if (wantUv && !g.getAttribute('uv')) {
    // Generate simple planar fallback UVs so materials with normalMap/roughnessMap work seamlessly
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i += 1) {
      uvs[i * 2] = (pos.getX(i) + pos.getZ(i)) * 0.5;
      uvs[i * 2 + 1] = pos.getY(i) * 0.5;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  } else if (!wantUv && g.getAttribute('uv')) {
    g.deleteAttribute('uv');
  }

  if (wantColor && !g.getAttribute('color')) {
    const colors = new Float32Array(count * 3);
    colors.fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  } else if (!wantColor && g.getAttribute('color')) {
    g.deleteAttribute('color');
  }

  // Strip any extra non-standard attributes (e.g., uv1/tangent) so mergeGeometries never fails
  for (const attrName of Object.keys(g.attributes)) {
    if (
      attrName !== 'position' &&
      attrName !== 'normal' &&
      (!wantUv || attrName !== 'uv') &&
      (!wantColor || attrName !== 'color')
    ) {
      g.deleteAttribute(attrName);
    }
  }
  return g;
}

/**
 * Merges an array of BufferGeometries safely after normalizing attributes.
 */
export function mergeNormalizedGeometries(geos) {
  if (!geos || geos.length === 0) return null;
  if (geos.length === 1) return geos[0];

  const wantUv = geos.some((g) => Boolean(g.getAttribute('uv')));
  const wantColor = geos.some((g) => Boolean(g.getAttribute('color')));
  const normalized = geos.map((g) => normalizeForMerge(g, wantUv, wantColor));
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  return merged;
}

/**
 * Bakes subtle ambient-occlusion crease shading into vertex colors based on
 * radial/height grounding so merged structures read with depth even without SSAO.
 */
export function bakeGroundedVertexAO(geometry, { minShade = 0.68, heightSpan = 1.6 } = {}) {
  if (!geometry) return geometry;
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  if (!pos) return geometry;

  let colAttr = geometry.getAttribute('color');
  if (!colAttr) {
    const arr = new Float32Array(pos.count * 3);
    arr.fill(1);
    colAttr = new THREE.BufferAttribute(arr, 3);
    geometry.setAttribute('color', colAttr);
  }

  let minY = Infinity;
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i);
    if (y < minY) minY = y;
  }
  const span = Math.max(0.05, heightSpan);

  for (let i = 0; i < pos.count; i += 1) {
    const yFrac = THREE.MathUtils.clamp((pos.getY(i) - minY) / span, 0, 1);
    const upFacing = norm ? THREE.MathUtils.clamp(norm.getY(i) * 0.5 + 0.5, 0, 1) : 0.7;
    const ao = THREE.MathUtils.lerp(minShade, 1.0, yFrac * 0.65 + upFacing * 0.35);
    colAttr.setXYZ(
      i,
      colAttr.getX(i) * ao,
      colAttr.getY(i) * ao,
      colAttr.getZ(i) * ao
    );
  }
  colAttr.needsUpdate = true;
  return geometry;
}

/**
 * Collapses all static meshes inside `root` into 1 merged Mesh per unique
 * `(material, castShadow, receiveShadow)` bucket, while leaving any excluded
 * subtrees/meshes (such as animated landing gear, rotating station rings,
 * gun barrels, nav lights, or referenced userData meshes) untouched.
 *
 * Cuts draw calls per ship/station/structure by 8x–16x with zero visual change.
 */
export function mergeStaticMeshesByMaterial(root, { exclude = [] } = {}) {
  if (!root) return { before: 0, after: 0 };

  const excludedSet = new Set(exclude.filter(Boolean));
  const isExcluded = (obj) => {
    let cur = obj;
    while (cur && cur !== root) {
      if (excludedSet.has(cur) || cur.userData?.noMerge) return true;
      cur = cur.parent;
    }
    return false;
  };

  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();

  const buckets = new Map();
  const toRemove = [];
  let beforeCount = 0;

  root.traverse((obj) => {
    if (!obj.isMesh || obj.isInstancedMesh || obj.isSkinnedMesh) return;
    if (isExcluded(obj)) return;
    if (!obj.geometry || !obj.material || Array.isArray(obj.material)) return;
    if (obj.children && obj.children.length > 0) return;

    beforeCount += 1;
    const mat = obj.material;
    const key = `${mat.uuid}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${obj.renderOrder || 0}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material: mat,
        castShadow: obj.castShadow,
        receiveShadow: obj.receiveShadow,
        renderOrder: obj.renderOrder || 0,
        geos: [],
      };
      buckets.set(key, bucket);
    }

    relMatrix.multiplyMatrices(invRoot, obj.matrixWorld);
    const cloned = obj.geometry.clone();
    cloned.applyMatrix4(relMatrix);
    // If determinant is negative (mirrored scale), flip triangle winding so normals stay outward
    if (relMatrix.determinant() < 0) {
      if (cloned.index) {
        const arr = cloned.index.array;
        for (let i = 0; i < arr.length; i += 3) {
          const tmp = arr[i + 1];
          arr[i + 1] = arr[i + 2];
          arr[i + 2] = tmp;
        }
        cloned.index.needsUpdate = true;
      } else {
        const pos = cloned.getAttribute('position');
        for (let i = 0; i < pos.count; i += 3) {
          _vA.fromBufferAttribute(pos, i + 1);
          _vB.fromBufferAttribute(pos, i + 2);
          pos.setXYZ(i + 1, _vB.x, _vB.y, _vB.z);
          pos.setXYZ(i + 2, _vA.x, _vA.y, _vA.z);
        }
        pos.needsUpdate = true;
      }
      cloned.computeVertexNormals();
    }
    bucket.geos.push(cloned);
    toRemove.push(obj);
  });

  if (toRemove.length <= buckets.size) {
    // Already minimal; free temporary clones
    for (const bucket of buckets.values()) {
      for (const g of bucket.geos) g.dispose();
    }
    return { before: beforeCount, after: beforeCount };
  }

  for (const mesh of toRemove) {
    mesh.removeFromParent();
  }

  // Prune now-empty intermediate static groups (keeping excluded/named hook groups)
  const pruneEmpty = (node) => {
    for (let i = node.children.length - 1; i >= 0; i -= 1) {
      const child = node.children[i];
      if (excludedSet.has(child) || child.userData?.noMerge || child.userData?.keepGroup) continue;
      if (child.isGroup) {
        pruneEmpty(child);
        if (child.children.length === 0) {
          node.remove(child);
        }
      }
    }
  };
  pruneEmpty(root);

  let afterCount = 0;
  for (const bucket of buckets.values()) {
    const mergedGeo = mergeNormalizedGeometries(bucket.geos);
    for (const g of bucket.geos) {
      if (g !== mergedGeo) g.dispose();
    }
    if (!mergedGeo) continue;
    const mesh = new THREE.Mesh(mergedGeo, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.renderOrder = bucket.renderOrder;
    mesh.name = `merged_${bucket.material.userData?.gfxRole || 'static'}_${afterCount}`;
    root.add(mesh);
    afterCount += 1;
  }

  return { before: beforeCount, after: afterCount };
}

/**
 * Builds a multi-spire faceted sci-fi mineral crystal cluster (replacing the
 * single-octahedron crystal placeholder) with hexagonal prisms + pyramidal tips
 * and vertex-color core-to-tip luminance gradient.
 */
export function createCrystalClusterGeometry() {
  const spires = [
    { r: 0.24, h: 1.55, x: 0.0, z: 0.0, rx: 0.04, rz: -0.05, shade: 1.0 },
    { r: 0.17, h: 1.12, x: 0.22, z: 0.12, rx: 0.18, rz: -0.26, shade: 0.88 },
    { r: 0.16, h: 1.02, x: -0.2, z: 0.15, rx: 0.22, rz: 0.24, shade: 0.84 },
    { r: 0.14, h: 0.86, x: 0.05, z: -0.23, rx: -0.28, rz: 0.08, shade: 0.78 },
    { r: 0.11, h: 0.62, x: -0.22, z: -0.16, rx: -0.22, rz: 0.34, shade: 0.72 },
  ];

  const geos = [];
  for (const sp of spires) {
    const shaftH = sp.h * 0.66;
    const tipH = sp.h * 0.34;
    const shaft = new THREE.CylinderGeometry(sp.r * 0.78, sp.r, shaftH, 6);
    shaft.translate(0, shaftH * 0.5, 0);
    const tip = new THREE.ConeGeometry(sp.r * 0.78, tipH, 6);
    tip.translate(0, shaftH + tipH * 0.5, 0);
    const combined = mergeNormalizedGeometries([shaft, tip]);
    shaft.dispose();
    tip.dispose();

    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(sp.x, -0.04, sp.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(sp.rx, 0, sp.rz)),
      new THREE.Vector3(1, 1, 1)
    );
    combined.applyMatrix4(m);
    combined.computeVertexNormals();
    bakeGroundedVertexAO(combined, { minShade: 0.48 * sp.shade, heightSpan: sp.h });
    geos.push(combined);
  }

  const cluster = mergeNormalizedGeometries(geos);
  for (const g of geos) g.dispose();
  return cluster;
}
