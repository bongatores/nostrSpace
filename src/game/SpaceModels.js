import { THREE } from '@enable3d/phaser-extension';
import { getHullPBRMaps, applyFresnelRim } from './ProceduralMaterials.js';

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Builds a closed, watertight lofted BufferGeometry from cross-sections ordered
 * from rear (-Z) to front (+Z). Each section's ring points must wind CCW in XY
 * when looking from +Z toward -Z so all outward normals face away from center.
 * Generates clean, seam-free cylindrical UVs so procedural hull PBR maps wrap smoothly.
 */
function createLoftedHull(sections, { flat = false, closeRear = true, closeFront = true } = {}) {
  const ringCount = sections[0].points.length;
  const ringStride = ringCount + 1; // Duplicate closing seam vertex so UV u reaches perimeterScale cleanly
  const positions = [];
  const uvs = [];
  const indices = [];

  const zMin = sections[0].z;
  let maxPerimeter = 0;
  const sectionArcs = sections.map((s) => {
    const oy = s.yOffset || 0;
    const cum = [0];
    for (let i = 0; i < ringCount; i += 1) {
      const p0 = s.points[i];
      const p1 = s.points[(i + 1) % ringCount];
      const dx = p1[0] - p0[0];
      const dy = p1[1] + oy - (p0[1] + oy);
      cum.push(cum[i] + Math.hypot(dx, dy));
    }
    const perim = cum[ringCount];
    if (perim > maxPerimeter) maxPerimeter = perim;
    return cum;
  });
  const uScale = Math.max(1.0, maxPerimeter * 0.85);

  for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
    const s = sections[sIdx];
    const oy = s.yOffset || 0;
    const cum = sectionArcs[sIdx];
    const perim = cum[ringCount] > 1e-5 ? cum[ringCount] : 1;
    const vCoord = (s.z - zMin) * 0.85;
    for (let i = 0; i <= ringCount; i += 1) {
      const pt = s.points[i % ringCount];
      positions.push(pt[0], pt[1] + oy, s.z);
      uvs.push((cum[i] / perim) * uScale, vCoord);
    }
  }

  for (let s = 0; s < sections.length - 1; s += 1) {
    const baseA = s * ringStride;
    const baseB = (s + 1) * ringStride;
    for (let i = 0; i < ringCount; i += 1) {
      const a = baseA + i;
      const b = baseA + i + 1;
      const c = baseB + i + 1;
      const d = baseB + i;
      // Verified outward winding for z1 > z0 and CCW XY ring: (A, B, D) and (B, C, D)
      indices.push(a, b, d, b, c, d);
    }
  }

  if (closeRear) {
    const first = sections[0];
    const centerIdx = positions.length / 3;
    positions.push(0, first.yOffset || 0, first.z);
    uvs.push(0.5, 0.5);
    for (let i = 0; i < ringCount; i += 1) {
      indices.push(centerIdx, i + 1, i);
    }
  }

  if (closeFront) {
    const last = sections[sections.length - 1];
    const base = (sections.length - 1) * ringStride;
    const centerIdx = positions.length / 3;
    positions.push(0, last.yOffset || 0, last.z);
    uvs.push(0.5, 0.5);
    for (let i = 0; i < ringCount; i += 1) {
      indices.push(centerIdx, base + i, base + i + 1);
    }
  }

  let geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  if (flat) {
    geo = geo.toNonIndexed();
  }
  geo.computeVertexNormals();

  // Weld smooth vertex normals across the duplicated UV seam vertex when not flat-shaded
  if (!flat) {
    const norm = geo.getAttribute('normal');
    for (let s = 0; s < sections.length; s += 1) {
      const i0 = s * ringStride;
      const i1 = i0 + ringCount;
      const nx = norm.getX(i0) + norm.getX(i1);
      const ny = norm.getY(i0) + norm.getY(i1);
      const nz = norm.getZ(i0) + norm.getZ(i1);
      const len = Math.hypot(nx, ny, nz) || 1;
      norm.setXYZ(i0, nx / len, ny / len, nz / len);
      norm.setXYZ(i1, nx / len, ny / len, nz / len);
    }
    norm.needsUpdate = true;
  }

  return geo;
}

/**
 * Generates a mirrored copy of a geometry across the YZ plane (X -> -X) with
 * reversed triangle winding so front faces and normals remain outward without
 * relying on negative mesh scales.
 */
function mirrorGeometryX(src) {
  const geo = src.clone();
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i += 1) {
    pos.setX(i, -pos.getX(i));
  }
  pos.needsUpdate = true;

  if (geo.index) {
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = tmp;
    }
    geo.index.needsUpdate = true;
  } else {
    const uv = geo.getAttribute('uv');
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1);
      const y1 = pos.getY(i + 1);
      const z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
      if (uv) {
        const u1 = uv.getX(i + 1);
        const v1 = uv.getY(i + 1);
        uv.setXY(i + 1, uv.getX(i + 2), uv.getY(i + 2));
        uv.setXY(i + 2, u1, v1);
      }
    }
    pos.needsUpdate = true;
    if (uv) uv.needsUpdate = true;
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Extrudes a horizontal XZ polygon centered vertically at Y = 0.
 * Shape coords are [x, z] so positive z runs forward (+Z).
 */
function createHorizontalPlate(pointsXZ, thickness, bevelThickness = 0.012, bevelSize = 0.016, bevelSegments = 2) {
  const shape = new THREE.Shape();
  shape.moveTo(pointsXZ[0][0], pointsXZ[0][1]);
  for (let i = 1; i < pointsXZ.length; i += 1) {
    shape.lineTo(pointsXZ[i][0], pointsXZ[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevelThickness > 0 && bevelSize > 0,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments: 6,
  });
  geo.translate(0, 0, -thickness / 2);
  // rotateX(+PI/2): (x, y, z) -> (x, -z, y) so shape Y maps to +Z forward
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Extrudes a vertical YZ fin polygon centered across X = 0.
 * Shape coords are [z, y] so positive z runs forward (+Z) and positive y is up (+Y).
 */
function createVerticalFin(pointsZY, thickness, bevelThickness = 0.008, bevelSize = 0.01, bevelSegments = 1) {
  const shape = new THREE.Shape();
  shape.moveTo(pointsZY[0][0], pointsZY[0][1]);
  for (let i = 1; i < pointsZY.length; i += 1) {
    shape.lineTo(pointsZY[i][0], pointsZY[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevelThickness > 0 && bevelSize > 0,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments: 6,
  });
  geo.translate(0, 0, -thickness / 2);
  // rotateY(-PI/2): (x, y, z) -> (-z, y, x) so shape X maps to +Z forward
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Helper to create a symmetric chamfered octagonal-like fuselage ring in XY.
 * Winding is CCW looking from +Z toward -Z.
 */
function hullRing(halfW, topY, botY, shoulderRatio = 0.72, chinRatio = 0.56, midY = -0.02) {
  const sw = halfW * shoulderRatio;
  const cw = halfW * chinRatio;
  const upperY = midY + (topY - midY) * 0.62;
  const lowerY = midY + (botY - midY) * 0.68;
  return [
    [halfW, midY],         // 0: starboard/port mid (+X)
    [sw, upperY],          // 1: upper chine (+X)
    [halfW * 0.24, topY],  // 2: right dorsal edge
    [-halfW * 0.24, topY], // 3: left dorsal edge
    [-sw, upperY],         // 4: upper chine (-X)
    [-halfW, midY],        // 5: mid (-X)
    [-cw, lowerY],         // 6: lower chine (-X)
    [-halfW * 0.30, botY], // 7: left belly edge
    [halfW * 0.30, botY],  // 8: right belly edge
    [cw, lowerY],          // 9: lower chine (+X)
  ];
}

/**
 * Helper to create a crisp 6-point stealth diamond cross-section (CCW in XY).
 */
function stealthRing(halfW, topY, botY, chineY = 0, ridgeW = 0.14) {
  return [
    [halfW, chineY],
    [halfW * ridgeW, topY],
    [-halfW * ridgeW, topY],
    [-halfW, chineY],
    [-halfW * 0.42, botY],
    [halfW * 0.42, botY],
  ];
}

function makeMesh(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
  if (!mat?.transparent) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  return mesh;
}

function createStrutMesh(p1, p2, geo, mat) {
  const a = p1 instanceof THREE.Vector3 ? p1 : new THREE.Vector3(p1[0], p1[1], p1[2]);
  const b = p2 instanceof THREE.Vector3 ? p2 : new THREE.Vector3(p2[0], p2[1], p2[2]);
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  if (len > 1e-5) {
    mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
    mesh.scale.set(1, len, 1);
  }
  if (!mat?.transparent) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  return mesh;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Shared Material & Geometry Caches
// ---------------------------------------------------------------------------

let _sharedMats = null;
const _accentMatCache = new Map();

function getSharedMaterials() {
  if (_sharedMats) return _sharedMats;
  const hullPBR = getHullPBRMaps();
  const hullNormalScale = new THREE.Vector2(0.72, 0.72);
  const hullFullPBR = hullPBR.normalMap
    ? {
        map: hullPBR.map,
        normalMap: hullPBR.normalMap,
        normalScale: hullNormalScale,
        roughnessMap: hullPBR.roughnessMap,
        aoMap: hullPBR.aoMap,
        aoMapIntensity: 0.65,
      }
    : {};
  const hullReliefPBR = hullPBR.normalMap
    ? {
        normalMap: hullPBR.normalMap,
        normalScale: hullNormalScale,
        roughnessMap: hullPBR.roughnessMap,
        aoMap: hullPBR.aoMap,
        aoMapIntensity: 0.58,
      }
    : {};

  _sharedMats = {
    ceramic: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0xe6ebf2,
        metalness: 0.16,
        roughness: hullPBR.roughnessMap ? 0.94 : 0.42,
        envMapIntensity: 1.25,
        ...hullFullPBR,
      }),
      { color: 0x93c5fd, intensity: 0.45, power: 3.0 }
    ),
    ceramicShade: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0xc8d2e0,
        metalness: 0.24,
        roughness: hullPBR.roughnessMap ? 0.92 : 0.48,
        envMapIntensity: 1.25,
        ...hullFullPBR,
      }),
      { color: 0x93c5fd, intensity: 0.42, power: 3.0 }
    ),
    titanium: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x8b98ac,
        metalness: 0.80,
        roughness: hullPBR.roughnessMap ? 0.78 : 0.30,
        envMapIntensity: 1.25,
        ...hullFullPBR,
      }),
      { color: 0x93c5fd, intensity: 0.48, power: 3.0 }
    ),
    gunmetal: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x2c3648,
        metalness: 0.76,
        roughness: hullPBR.roughnessMap ? 0.84 : 0.34,
        envMapIntensity: 1.25,
        ...hullFullPBR,
      }),
      { color: 0x93c5fd, intensity: 0.42, power: 3.0 }
    ),
    darkInterior: new THREE.MeshStandardMaterial({
      color: 0x101622,
      metalness: 0.35,
      roughness: 0.85,
      envMapIntensity: 0.6,
    }),
    chrome: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0xdbe4ef,
        metalness: 0.90,
        roughness: hullPBR.roughnessMap ? 0.48 : 0.18,
        envMapIntensity: 1.35,
        ...hullReliefPBR,
      }),
      { color: 0xe0f2fe, intensity: 0.45, power: 2.8 }
    ),
    rubber: new THREE.MeshStandardMaterial({
      color: 0x1b222e,
      metalness: 0.12,
      roughness: 0.84,
      envMapIntensity: 0.5,
    }),
    canopyGlass: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x0b1f33,
        metalness: 0.92,
        roughness: 0.10,
        envMapIntensity: 1.5,
        transparent: true,
        opacity: 0.74,
        emissive: 0x0a4a6e,
        emissiveIntensity: 0.28,
      }),
      { color: 0xbae6fd, intensity: 0.62, power: 2.6 }
    ),
    hudGlow: new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.85,
      metalness: 0.1,
      roughness: 0.2,
    }),
    exhaustCyan: new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.1,
      metalness: 0.15,
      roughness: 0.18,
      side: THREE.DoubleSide,
    }),
    exhaustCore: new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x38bdf8,
      emissiveIntensity: 2.5,
      metalness: 0.05,
      roughness: 0.12,
    }),
    navRed: new THREE.MeshStandardMaterial({
      color: 0xff3b30,
      emissive: 0xff3b30,
      emissiveIntensity: 2.2,
      metalness: 0.1,
      roughness: 0.2,
    }),
    navGreen: new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x34d399,
      emissiveIntensity: 2.2,
      metalness: 0.1,
      roughness: 0.2,
    }),
    navWhite: new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xe2e8f0,
      emissiveIntensity: 1.7,
      metalness: 0.1,
      roughness: 0.2,
    }),
    // Enemy stealth palette
    obsidian: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x1b2130,
        metalness: 0.80,
        roughness: hullPBR.roughnessMap ? 0.78 : 0.30,
        envMapIntensity: 1.25,
        flatShading: true,
        ...hullFullPBR,
      }),
      { color: 0xf43f5e, intensity: 0.52, power: 2.8 }
    ),
    enemySlate: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x333f54,
        metalness: 0.74,
        roughness: hullPBR.roughnessMap ? 0.82 : 0.32,
        envMapIntensity: 1.25,
        flatShading: true,
        ...hullFullPBR,
      }),
      { color: 0xf43f5e, intensity: 0.46, power: 2.9 }
    ),
    enemyCrimson: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0xe11d48,
        metalness: 0.54,
        roughness: hullPBR.roughnessMap ? 0.78 : 0.32,
        envMapIntensity: 1.25,
        emissive: 0x5c0920,
        emissiveIntensity: 0.24,
        flatShading: true,
        ...hullReliefPBR,
      }),
      { color: 0xff6b8b, intensity: 0.55, power: 2.7 }
    ),
    enemyVisor: new THREE.MeshStandardMaterial({
      color: 0xff3b5c,
      emissive: 0xff2244,
      emissiveIntensity: 2.3,
      metalness: 0.15,
      roughness: 0.14,
    }),
    enemyExhaustOuter: new THREE.MeshStandardMaterial({
      color: 0xff4d6d,
      emissive: 0xff2a55,
      emissiveIntensity: 2.2,
      metalness: 0.1,
      roughness: 0.18,
    }),
    enemyExhaustCore: new THREE.MeshStandardMaterial({
      color: 0xff8a3d,
      emissive: 0xff7020,
      emissiveIntensity: 2.5,
      metalness: 0.05,
      roughness: 0.14,
    }),
    // Station palette
    goldTruss: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0xd4a948,
        metalness: 0.82,
        roughness: hullPBR.roughnessMap ? 0.74 : 0.28,
        envMapIntensity: 1.15,
        ...hullReliefPBR,
      }),
      { color: 0xfde68a, intensity: 0.40, power: 3.0 }
    ),
    solarPanel: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x172554,
        metalness: 0.86,
        roughness: hullPBR.roughnessMap ? 0.52 : 0.18,
        envMapIntensity: 1.15,
        emissive: 0x0e2a66,
        emissiveIntensity: 0.28,
        ...hullReliefPBR,
      }),
      { color: 0x60a5fa, intensity: 0.48, power: 2.8 }
    ),
    solarBusbar: new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      metalness: 0.75,
      roughness: 0.25,
      envMapIntensity: 1.15,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.18,
    }),
    stationWindowWarm: new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xfcd34d,
      emissiveIntensity: 1.5,
      metalness: 0.1,
      roughness: 0.22,
    }),
    stationWindowCyan: new THREE.MeshStandardMaterial({
      color: 0xa5f3fc,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.5,
      metalness: 0.1,
      roughness: 0.22,
    }),
    stationDockGreen: new THREE.MeshStandardMaterial({
      color: 0x6ee7b7,
      emissive: 0x10b981,
      emissiveIntensity: 1.8,
      metalness: 0.1,
      roughness: 0.2,
    }),
    beaconRed: new THREE.MeshStandardMaterial({
      color: 0xff2d20,
      emissive: 0xff2d20,
      emissiveIntensity: 2.6,
      metalness: 0.05,
      roughness: 0.18,
    }),
  };
  return _sharedMats;
}

function getAccentMaterials(accentHex) {
  const key = Number(accentHex) >>> 0;
  const cached = _accentMatCache.get(key);
  if (cached) return cached;
  const hullPBR = getHullPBRMaps();
  const hullReliefPBR = hullPBR.normalMap
    ? {
        normalMap: hullPBR.normalMap,
        normalScale: new THREE.Vector2(0.72, 0.72),
        roughnessMap: hullPBR.roughnessMap,
        aoMap: hullPBR.aoMap,
        aoMapIntensity: 0.55,
      }
    : {};
  const entry = {
    paint: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: key,
        metalness: 0.48,
        roughness: hullPBR.roughnessMap ? 0.76 : 0.30,
        envMapIntensity: 1.25,
        emissive: key,
        emissiveIntensity: 0.18,
        ...hullReliefPBR,
      }),
      { color: key, intensity: 0.45, power: 3.0 }
    ),
    glow: new THREE.MeshStandardMaterial({
      color: key,
      emissive: key,
      emissiveIntensity: 1.85,
      metalness: 0.12,
      roughness: 0.18,
    }),
  };
  _accentMatCache.set(key, entry);
  return entry;
}

let _sharedGeo = null;

function getSharedGeometries() {
  if (_sharedGeo) return _sharedGeo;

  // Generic unit cylinder aligned along +Y for truss struts and gear braces
  const unitStrut = new THREE.CylinderGeometry(0.022, 0.022, 1, 6);
  const unitThinStrut = new THREE.CylinderGeometry(0.015, 0.015, 1, 5);
  const unitThickStrut = new THREE.CylinderGeometry(0.032, 0.032, 1, 6);

  // ---- PLAYER STARSHIP GEOMETRIES (+Z nose, +Y top) ----
  const playerFuselage = createLoftedHull([
    { z: -0.96, points: hullRing(0.32, 0.16, -0.32, 0.72, 0.65, -0.06) },
    { z: -0.58, points: hullRing(0.42, 0.21, -0.35, 0.76, 0.64, -0.07) },
    { z: -0.08, points: hullRing(0.44, 0.22, -0.35, 0.78, 0.62, -0.07) },
    { z: 0.38,  points: hullRing(0.38, 0.20, -0.34, 0.76, 0.60, -0.07) },
    { z: 0.74,  points: hullRing(0.29, 0.14, -0.29, 0.74, 0.56, -0.08) },
    { z: 1.04,  points: hullRing(0.18, 0.04, -0.22, 0.72, 0.54, -0.09) },
  ]);

  const playerNoseCone = createLoftedHull([
    { z: 1.02, points: hullRing(0.175, 0.038, -0.215, 0.72, 0.54, -0.09) },
    { z: 1.22, points: hullRing(0.095, -0.025, -0.17, 0.70, 0.58, -0.10) },
    { z: 1.36, points: hullRing(0.024, -0.082, -0.125, 0.70, 0.70, -0.105) },
  ]);

  const playerPitot = new THREE.CylinderGeometry(0.004, 0.011, 0.08, 6).rotateX(Math.PI / 2);

  // Dorsal ceramic spine plate
  const playerDorsalPlate = createHorizontalPlate([
    [-0.14, -0.92],
    [0.14, -0.92],
    [0.18, -0.50],
    [0.17, -0.02],
    [0.10, 0.12],
    [-0.10, 0.12],
    [-0.17, -0.02],
    [-0.18, -0.50],
  ], 0.045, 0.012, 0.018, 2);

  const playerDorsalVent = new THREE.BoxGeometry(0.18, 0.025, 0.28);
  const playerBellyKeel = createHorizontalPlate([
    [-0.15, -0.82],
    [0.15, -0.82],
    [0.24, -0.35],
    [0.22, 0.35],
    [0.14, 0.78],
    [0.08, 1.02],
    [-0.08, 1.02],
    [-0.14, 0.78],
    [-0.22, 0.35],
    [-0.24, -0.35],
  ], 0.042, 0.010, 0.014, 1);

  const playerAccentSpineStripe = createHorizontalPlate([
    [-0.055, -0.84],
    [0.055, -0.84],
    [0.068, -0.05],
    [-0.068, -0.05],
  ], 0.018, 0.004, 0.005, 1);

  const playerNoseStripe = createHorizontalPlate([
    [-0.058, -0.22],
    [0.058, -0.22],
    [0.026, 0.22],
    [-0.026, 0.22],
  ], 0.014, 0.004, 0.004, 1);

  // Sculpted teardrop canopy glass + interior tub
  const playerCanopy = createLoftedHull([
    { z: 0.02, yOffset: 0.145, points: hullRing(0.155, 0.145, 0.0, 0.76, 0.72, 0.04) },
    { z: 0.22, yOffset: 0.145, points: hullRing(0.168, 0.155, -0.01, 0.78, 0.74, 0.04) },
    { z: 0.44, yOffset: 0.125, points: hullRing(0.145, 0.128, -0.02, 0.76, 0.72, 0.03) },
    { z: 0.64, yOffset: 0.085, points: hullRing(0.106, 0.078, -0.03, 0.74, 0.70, 0.01) },
    { z: 0.78, yOffset: 0.045, points: hullRing(0.046, 0.020, -0.02, 0.74, 0.70, 0.0) },
  ]);
  const playerCockpitTub = new THREE.BoxGeometry(0.22, 0.09, 0.56);
  const playerSeat = new THREE.BoxGeometry(0.12, 0.13, 0.08);
  const playerHudStrip = new THREE.BoxGeometry(0.13, 0.026, 0.035);
  const playerSideConsole = new THREE.BoxGeometry(0.035, 0.02, 0.26);
  const playerCanopyBow = new THREE.TorusGeometry(0.162, 0.012, 6, 16, Math.PI);
  const playerCanopyFrameFront = new THREE.TorusGeometry(0.130, 0.011, 6, 14, Math.PI);

  // Swept delta wings (port +X, mirrored -X)
  const playerWingR = createHorizontalPlate([
    [0.24, 0.58],
    [0.52, 0.26],
    [1.10, -0.38],
    [1.12, -0.66],
    [0.56, -0.78],
    [0.24, -0.76],
  ], 0.048, 0.016, 0.024, 2);
  const playerWingL = mirrorGeometryX(playerWingR);

  // Leading-edge dark gunmetal armor strakes (thicker than wing to avoid z-fighting)
  const playerStrakeR = createHorizontalPlate([
    [0.28, 0.59],
    [0.54, 0.29],
    [1.12, -0.36],
    [1.06, -0.44],
    [0.48, 0.20],
    [0.24, 0.48],
  ], 0.068, 0.010, 0.012, 1);
  const playerStrakeL = mirrorGeometryX(playerStrakeR);

  // Wing dorsal accent stripe
  const playerWingStripeR = createHorizontalPlate([
    [0.44, -0.02],
    [0.98, -0.50],
    [0.98, -0.60],
    [0.44, -0.18],
  ], 0.014, 0.003, 0.004, 1);
  const playerWingStripeL = mirrorGeometryX(playerWingStripeR);

  // Wing rear elevon panel trim
  const playerElevonR = createHorizontalPlate([
    [0.50, -0.67],
    [1.02, -0.58],
    [1.02, -0.69],
    [0.50, -0.79],
  ], 0.028, 0.005, 0.006, 1);
  const playerElevonL = mirrorGeometryX(playerElevonR);

  // Wingtip nav pods (+X port red, -X starboard green)
  const playerNavPod = new THREE.CylinderGeometry(0.036, 0.036, 0.44, 10).rotateX(Math.PI / 2);
  const playerNavLens = new THREE.SphereGeometry(0.034, 10, 8);
  const playerStrobeLens = new THREE.SphereGeometry(0.018, 8, 6);

  // Canted vertical tail stabilizers
  const playerTailFin = createVerticalFin([
    [-0.94, 0.0],
    [-0.40, 0.0],
    [-0.78, 0.34],
    [-0.98, 0.32],
  ], 0.028, 0.008, 0.01, 1);
  const playerTailCap = new THREE.BoxGeometry(0.036, 0.035, 0.22);

  // Twin ventral laser cannons (x = ±0.48)
  const playerCannonPylon = new THREE.BoxGeometry(0.055, 0.095, 0.28);
  const playerCannonBreech = new THREE.CylinderGeometry(0.034, 0.042, 0.38, 8).rotateX(Math.PI / 2);
  const playerCannonBarrel = new THREE.CylinderGeometry(0.014, 0.020, 0.48, 8).rotateX(Math.PI / 2);
  const playerCannonCollar = new THREE.CylinderGeometry(0.028, 0.028, 0.055, 8).rotateX(Math.PI / 2);
  const playerCannonMuzzle = new THREE.TorusGeometry(0.018, 0.006, 6, 10);

  // Twin rear vector-thrust engine nacelles (centered at x=±0.28, y=-0.26, z=-0.95)
  const playerNacelleCowl = new THREE.CylinderGeometry(0.155, 0.168, 0.86, 14).rotateX(Math.PI / 2);
  const playerIntakeLip = new THREE.BoxGeometry(0.24, 0.16, 0.22);
  const playerIntakeDark = new THREE.BoxGeometry(0.18, 0.11, 0.08);
  const playerNozzleRing = new THREE.CylinderGeometry(0.132, 0.158, 0.14, 14, 1, true).rotateX(Math.PI / 2);
  const playerNozzlePetal = new THREE.BoxGeometry(0.068, 0.016, 0.22);
  const playerExhaustLiner = new THREE.CylinderGeometry(0.098, 0.116, 0.18, 14, 1, true).rotateX(Math.PI / 2);
  playerExhaustLiner.computeVertexNormals();
  const playerExhaustBellDisk = new THREE.CircleGeometry(0.104, 16);
  const playerExhaustCoreRing = new THREE.TorusGeometry(0.078, 0.014, 6, 16);
  const playerShoulderFairing = new THREE.CylinderGeometry(0.07, 0.11, 0.56, 8).rotateX(Math.PI / 2);

  // Landing gear components
  const gearDoorHalf = new THREE.BoxGeometry(0.075, 0.014, 0.26);
  const gearNoseUpper = new THREE.CylinderGeometry(0.028, 0.024, 0.22, 8);
  const gearNosePiston = new THREE.CylinderGeometry(0.016, 0.016, 0.22, 8);
  const gearNosePad = new THREE.BoxGeometry(0.14, 0.032, 0.19);
  const gearNoseSole = new THREE.BoxGeometry(0.148, 0.012, 0.198);
  const gearMainUpper = new THREE.CylinderGeometry(0.034, 0.028, 0.30, 8);
  const gearMainPiston = new THREE.CylinderGeometry(0.020, 0.020, 0.29, 8);
  const gearMainPad = new THREE.BoxGeometry(0.17, 0.036, 0.23);
  const gearMainSole = new THREE.BoxGeometry(0.178, 0.014, 0.238);
  const gearAnkleJoint = new THREE.BoxGeometry(0.07, 0.045, 0.07);
  const gearBayDarkNose = new THREE.BoxGeometry(0.14, 0.018, 0.26);
  const gearBayDarkMain = new THREE.BoxGeometry(0.16, 0.018, 0.26);

  // ---- ENEMY INTERCEPTOR GEOMETRIES (+Z nose, +Y top, ~2.6 long, ~2.5 span) ----
  const enemyFuselage = createLoftedHull([
    { z: -1.16, points: stealthRing(0.42, 0.16, -0.18, -0.01, 0.28) },
    { z: -0.68, points: stealthRing(0.56, 0.24, -0.22, -0.02, 0.22) },
    { z: -0.10, points: stealthRing(0.60, 0.26, -0.21, -0.02, 0.18) },
    { z: 0.44,  points: stealthRing(0.42, 0.22, -0.16, 0.00, 0.18) },
    { z: 0.92,  points: stealthRing(0.22, 0.11, -0.10, 0.01, 0.22) },
    { z: 1.35,  points: stealthRing(0.026, -0.01, -0.04, -0.01, 0.35) },
  ], { flat: true });

  const enemyBrowCowl = createHorizontalPlate([
    [-0.19, -0.32],
    [0.19, -0.32],
    [0.29, -0.04],
    [0.13, 0.28],
    [0.0, 0.34],
    [-0.13, 0.28],
    [-0.29, -0.04],
  ], 0.042, 0.010, 0.014, 1);

  const enemyShoulderArmorR = createHorizontalPlate([
    [0.16, -0.82],
    [0.50, -0.44],
    [0.44, 0.16],
    [0.20, 0.32],
    [0.14, -0.12],
  ], 0.048, 0.012, 0.014, 1);
  const enemyShoulderArmorL = mirrorGeometryX(enemyShoulderArmorR);

  const enemySpineVent = new THREE.BoxGeometry(0.16, 0.03, 0.44);

  // Predatory V-shaped crimson visor slit (local coords centered at z = 0.64)
  const enemyVisorR = createHorizontalPlate([
    [0.0, 0.27],
    [0.20, 0.05],
    [0.31, -0.16],
    [0.31, -0.25],
    [0.23, -0.26],
    [0.22, -0.16],
    [0.14, 0.02],
    [0.0, 0.17],
  ], 0.052, 0.008, 0.008, 1);
  const enemyVisorL = mirrorGeometryX(enemyVisorR);
  const enemyVisorCore = new THREE.BoxGeometry(0.12, 0.038, 0.06);

  // Forward-swept split-blade attack wings (~2.5 wingspan!)
  const enemyUpperBladeR = createHorizontalPlate([
    [0.34, -0.78],
    [0.56, -0.72],
    [1.24, 0.34],
    [1.08, 0.16],
    [0.84, -0.12],
    [0.46, -0.26],
  ], 0.048, 0.014, 0.018, 1);
  const enemyUpperBladeL = mirrorGeometryX(enemyUpperBladeR);

  const enemyBladeTrimR = createHorizontalPlate([
    [0.56, -0.68],
    [1.25, 0.35],
    [1.14, 0.28],
    [0.50, -0.58],
  ], 0.024, 0.004, 0.005, 1);
  const enemyBladeTrimL = mirrorGeometryX(enemyBladeTrimR);

  const enemyLowerBladeR = createHorizontalPlate([
    [0.32, -0.70],
    [0.48, -0.62],
    [0.94, 0.18],
    [0.78, -0.02],
    [0.40, -0.34],
  ], 0.036, 0.010, 0.012, 1);
  const enemyLowerBladeL = mirrorGeometryX(enemyLowerBladeR);

  // Dorsal swept fin
  const enemyDorsalFin = createVerticalFin([
    [-1.08, 0.0],
    [-0.14, 0.0],
    [-0.44, 0.36],
    [-0.96, 0.56],
    [-1.12, 0.44],
  ], 0.038, 0.010, 0.012, 1);
  const enemyDorsalEdge = createVerticalFin([
    [-1.02, 0.48],
    [-0.96, 0.57],
    [-0.44, 0.37],
    [-0.54, 0.31],
  ], 0.044, 0.004, 0.005, 1);

  const enemyMiniStrake = createVerticalFin([
    [-1.06, 0.0],
    [-0.64, 0.0],
    [-0.98, 0.22],
  ], 0.024, 0.006, 0.006, 1);

  // Twin underwing plasma cannon pods
  const enemyCannonPod = new THREE.BoxGeometry(0.14, 0.12, 0.72);
  const enemyCannonRail = new THREE.BoxGeometry(0.032, 0.028, 0.58);
  const enemyCannonCore = new THREE.CylinderGeometry(0.022, 0.022, 0.52, 8).rotateX(Math.PI / 2);
  const enemyCannonRing = new THREE.TorusGeometry(0.032, 0.008, 6, 10);

  // Twin rear rectangular-slit stealth exhausts
  const enemyExhaustHood = new THREE.BoxGeometry(0.32, 0.15, 0.28);
  const enemyExhaustSlitOuter = new THREE.BoxGeometry(0.25, 0.072, 0.08);
  const enemyExhaustSlitCore = new THREE.BoxGeometry(0.18, 0.036, 0.09);
  const enemyDeckVent = new THREE.BoxGeometry(0.06, 0.022, 0.34);

  // ---- ORBITAL SPACE STATION GEOMETRIES (local radius ~5.2, height ~6.0) ----
  const stCoreDrum = new THREE.CylinderGeometry(0.88, 0.88, 1.00, 16);
  const stCoreUpper = new THREE.CylinderGeometry(0.76, 0.86, 0.96, 16);
  const stCoreCrown = new THREE.CylinderGeometry(0.46, 0.74, 0.26, 16);
  const stCoreLower = new THREE.CylinderGeometry(0.82, 0.64, 0.76, 16);
  const stBulkheadRing = new THREE.TorusGeometry(0.89, 0.055, 8, 24).rotateX(Math.PI / 2);
  const stUpperBulkhead = new THREE.TorusGeometry(0.82, 0.048, 8, 24).rotateX(Math.PI / 2);
  const stAccentBand = new THREE.CylinderGeometry(0.875, 0.875, 0.12, 20);
  const stCoreRib = new THREE.BoxGeometry(0.09, 2.55, 0.14);
  const stCoreWindow = new THREE.BoxGeometry(0.24, 0.075, 0.05);

  // Upper comms mast + parabolic dish (reaches y ≈ +2.98)
  const stMastBase = new THREE.CylinderGeometry(0.28, 0.42, 0.18, 8);
  const stMastCore = new THREE.CylinderGeometry(0.045, 0.065, 1.24, 8);
  const stWhipAntenna = new THREE.CylinderGeometry(0.009, 0.014, 0.56, 6);
  const stBeaconBase = new THREE.CylinderGeometry(0.08, 0.10, 0.08, 10);
  const stBeaconBulb = new THREE.SphereGeometry(0.075, 12, 10);

  const dishPoints = [];
  for (let i = 0; i <= 10; i += 1) {
    const t = i / 10;
    const r = t * 0.46;
    const y = t * t * 0.19;
    dishPoints.push(new THREE.Vector2(r, y));
  }
  for (let i = 10; i >= 0; i -= 1) {
    const t = i / 10;
    const r = t * 0.46;
    const y = t * t * 0.19 - 0.028;
    dishPoints.push(new THREE.Vector2(r, y));
  }
  const stDish = new THREE.LatheGeometry(dishPoints, 20);
  const stDishFeed = new THREE.CylinderGeometry(0.014, 0.02, 0.30, 6);
  const stDishTip = new THREE.SphereGeometry(0.036, 8, 6);

  // Lower fusion reactor core + 4 containment/radiator fins (reaches y ≈ -2.98)
  const stReactorGlass = new THREE.CylinderGeometry(0.38, 0.34, 1.15, 16);
  const stReactorInner = new THREE.CylinderGeometry(0.22, 0.20, 1.08, 12);
  const stReactorCoil = new THREE.TorusGeometry(0.45, 0.055, 8, 24).rotateX(Math.PI / 2);
  const stReactorCap = new THREE.CylinderGeometry(0.56, 0.32, 0.28, 12);
  const stReactorSpire = new THREE.CylinderGeometry(0.06, 0.18, 0.26, 8);
  const stReactorFin = createVerticalFin([
    [0.24, -1.25],
    [0.98, -1.42],
    [0.90, -2.18],
    [0.42, -2.74],
    [0.22, -2.62],
    [0.36, -1.96],
  ], 0.065, 0.016, 0.018, 1);

  // Outer Habitation Gravity Ring (radius = 3.80)
  const stHabRing = new THREE.TorusGeometry(3.80, 0.33, 16, 64).rotateX(Math.PI / 2);
  // Collars wrap around the ring tube (hole axis along X tangent at angle 0)
  const stHabCollar = new THREE.TorusGeometry(0.365, 0.045, 10, 20).rotateY(Math.PI / 2);
  const stHabAccentCollar = new THREE.TorusGeometry(0.375, 0.038, 8, 20).rotateY(Math.PI / 2);
  const stHabWindow = new THREE.BoxGeometry(0.30, 0.075, 0.04);

  // Radial docking spokes + external airlocks
  const stSpokeTube = new THREE.CylinderGeometry(0.20, 0.20, 2.72, 12).rotateX(Math.PI / 2);
  const stSpokeCollar = new THREE.TorusGeometry(0.23, 0.035, 8, 16);
  const stSpokeRail = new THREE.BoxGeometry(0.05, 0.05, 2.66);
  const stAirlockDrum = new THREE.CylinderGeometry(0.24, 0.27, 0.28, 12).rotateX(Math.PI / 2);
  const stAirlockRing = new THREE.TorusGeometry(0.20, 0.025, 8, 16);
  const stAirlockLight = new THREE.SphereGeometry(0.032, 8, 6);

  // Solar / radiator wing arrays (outer tips reach x = ±5.18)
  const stAlphaGimbal = new THREE.CylinderGeometry(0.18, 0.20, 0.34, 12).rotateZ(Math.PI / 2);
  const stSolarFrame = new THREE.BoxGeometry(1.74, 0.032, 0.96);
  const stSolarCell = new THREE.BoxGeometry(1.66, 0.040, 0.88);
  const stSolarBusLong = new THREE.BoxGeometry(1.66, 0.046, 0.016);
  const stSolarBusCross = new THREE.BoxGeometry(0.016, 0.046, 0.88);
  const stWingtipCap = new THREE.BoxGeometry(0.08, 0.14, 0.56);
  const stLowerVane = new THREE.BoxGeometry(0.68, 0.028, 1.32);
  const stLowerVaneRib = new THREE.BoxGeometry(0.72, 0.042, 0.05);

  _sharedGeo = {
    unitStrut,
    unitThinStrut,
    unitThickStrut,
    // Player
    playerFuselage,
    playerNoseCone,
    playerPitot,
    playerDorsalPlate,
    playerDorsalVent,
    playerBellyKeel,
    playerAccentSpineStripe,
    playerNoseStripe,
    playerCanopy,
    playerCockpitTub,
    playerSeat,
    playerHudStrip,
    playerSideConsole,
    playerCanopyBow,
    playerCanopyFrameFront,
    playerWingR,
    playerWingL,
    playerStrakeR,
    playerStrakeL,
    playerWingStripeR,
    playerWingStripeL,
    playerElevonR,
    playerElevonL,
    playerNavPod,
    playerNavLens,
    playerStrobeLens,
    playerTailFin,
    playerTailCap,
    playerCannonPylon,
    playerCannonBreech,
    playerCannonBarrel,
    playerCannonCollar,
    playerCannonMuzzle,
    playerNacelleCowl,
    playerIntakeLip,
    playerIntakeDark,
    playerNozzleRing,
    playerNozzlePetal,
    playerExhaustLiner,
    playerExhaustBellDisk,
    playerExhaustCoreRing,
    playerShoulderFairing,
    gearDoorHalf,
    gearNoseUpper,
    gearNosePiston,
    gearNosePad,
    gearNoseSole,
    gearMainUpper,
    gearMainPiston,
    gearMainPad,
    gearMainSole,
    gearAnkleJoint,
    gearBayDarkNose,
    gearBayDarkMain,
    // Enemy
    enemyFuselage,
    enemyBrowCowl,
    enemyShoulderArmorR,
    enemyShoulderArmorL,
    enemySpineVent,
    enemyVisorR,
    enemyVisorL,
    enemyVisorCore,
    enemyUpperBladeR,
    enemyUpperBladeL,
    enemyBladeTrimR,
    enemyBladeTrimL,
    enemyLowerBladeR,
    enemyLowerBladeL,
    enemyDorsalFin,
    enemyDorsalEdge,
    enemyMiniStrake,
    enemyCannonPod,
    enemyCannonRail,
    enemyCannonCore,
    enemyCannonRing,
    enemyExhaustHood,
    enemyExhaustSlitOuter,
    enemyExhaustSlitCore,
    enemyDeckVent,
    // Station
    stCoreDrum,
    stCoreUpper,
    stCoreCrown,
    stCoreLower,
    stBulkheadRing,
    stUpperBulkhead,
    stAccentBand,
    stCoreRib,
    stCoreWindow,
    stMastBase,
    stMastCore,
    stWhipAntenna,
    stBeaconBase,
    stBeaconBulb,
    stDish,
    stDishFeed,
    stDishTip,
    stReactorGlass,
    stReactorInner,
    stReactorCoil,
    stReactorCap,
    stReactorSpire,
    stReactorFin,
    stHabRing,
    stHabCollar,
    stHabAccentCollar,
    stHabWindow,
    stSpokeTube,
    stSpokeCollar,
    stSpokeRail,
    stAirlockDrum,
    stAirlockRing,
    stAirlockLight,
    stAlphaGimbal,
    stSolarFrame,
    stSolarCell,
    stSolarBusLong,
    stSolarBusCross,
    stWingtipCap,
    stLowerVane,
    stLowerVaneRib,
  };
  return _sharedGeo;
}

// ---------------------------------------------------------------------------
// 1. Player Starship (+Z nose, +Y top, ~2.6 long, ~2.3 span)
// ---------------------------------------------------------------------------

export function buildPlayerShipModel({ accentHex = 0x38bdf8, withLandingGear = true } = {}) {
  const mat = getSharedMaterials();
  const accent = getAccentMaterials(accentHex);
  const g = getSharedGeometries();

  const group = new THREE.Group();
  group.name = 'player_starship';

  // Core sculpted fuselage + dielectric nose radome + pitot probe (tip at z = +1.40)
  group.add(makeMesh(g.playerFuselage, mat.ceramic));
  group.add(makeMesh(g.playerNoseCone, mat.gunmetal));
  group.add(makeMesh(g.playerPitot, mat.titanium, 0, -0.102, 1.36));

  // Ceramic dorsal spine armor + recessed rear heat vent + accent racing stripes
  group.add(makeMesh(g.playerDorsalPlate, mat.ceramic, 0, 0.215, 0));
  group.add(makeMesh(g.playerDorsalVent, mat.darkInterior, 0, 0.238, -0.68));
  group.add(makeMesh(g.playerAccentSpineStripe, accent.paint, 0, 0.242, 0.04));
  group.add(makeMesh(g.playerNoseStripe, accent.paint, 0, 0.072, 0.96, 0.32, 0, 0));

  // Dark gunmetal belly armor keel (bottom near y = -0.35)
  group.add(makeMesh(g.playerBellyKeel, mat.gunmetal, 0, -0.335, 0));

  // Cockpit interior + recessed dark-glass canopy + titanium arch frames
  const cockpit = new THREE.Group();
  cockpit.add(makeMesh(g.playerCockpitTub, mat.darkInterior, 0, 0.145, 0.36));
  cockpit.add(makeMesh(g.playerSeat, mat.gunmetal, 0, 0.195, 0.20, -0.22, 0, 0));
  cockpit.add(makeMesh(g.playerHudStrip, mat.hudGlow, 0, 0.172, 0.48, -0.45, 0, 0));
  cockpit.add(makeMesh(g.playerSideConsole, mat.hudGlow, 0.085, 0.178, 0.38));
  cockpit.add(makeMesh(g.playerSideConsole, mat.hudGlow, -0.085, 0.178, 0.38));
  cockpit.add(makeMesh(g.playerCanopy, mat.canopyGlass));
  cockpit.add(makeMesh(g.playerCanopyBow, mat.titanium, 0, 0.160, 0.24));
  cockpit.add(makeMesh(g.playerCanopyFrameFront, mat.titanium, 0, 0.138, 0.52));
  group.add(cockpit);

  // Swept delta wings, dark leading-edge armor strakes, elevons, accent stripes
  group.add(makeMesh(g.playerWingR, mat.ceramic, 0, -0.14, 0));
  group.add(makeMesh(g.playerWingL, mat.ceramic, 0, -0.14, 0));
  group.add(makeMesh(g.playerStrakeR, mat.gunmetal, 0, -0.14, 0));
  group.add(makeMesh(g.playerStrakeL, mat.gunmetal, 0, -0.14, 0));
  group.add(makeMesh(g.playerWingStripeR, accent.paint, 0, -0.104, 0));
  group.add(makeMesh(g.playerWingStripeL, accent.paint, 0, -0.104, 0));
  group.add(makeMesh(g.playerElevonR, mat.ceramicShade, 0, -0.145, 0));
  group.add(makeMesh(g.playerElevonL, mat.ceramicShade, 0, -0.145, 0));

  // Wingtip nav pods: port red (0xff3b30) at +X, starboard green (0x34d399) at -X
  for (const side of [1, -1]) {
    const podGroup = new THREE.Group();
    podGroup.position.set(side * 1.13, -0.14, -0.52);
    podGroup.add(makeMesh(g.playerNavPod, mat.gunmetal));
    podGroup.add(makeMesh(g.playerNavLens, side === 1 ? mat.navRed : mat.navGreen, side * 0.02, 0, 0.22));
    podGroup.add(makeMesh(g.playerStrobeLens, mat.navWhite, 0, 0, -0.22));
    group.add(podGroup);
  }

  // Dual canted vertical tail stabilizers
  for (const side of [1, -1]) {
    const finGroup = new THREE.Group();
    finGroup.position.set(side * 0.36, 0.08, 0);
    finGroup.rotation.z = -side * 0.44;
    finGroup.add(makeMesh(g.playerTailFin, mat.ceramicShade));
    finGroup.add(makeMesh(g.playerTailCap, accent.paint, 0, 0.335, -0.88, 0.06, 0, 0));
    finGroup.add(makeMesh(g.playerStrobeLens, mat.navWhite, 0, 0.34, -0.99));
    group.add(finGroup);
  }

  // Twin ventral laser cannons at x = ±0.48
  for (const side of [1, -1]) {
    const gun = new THREE.Group();
    gun.position.set(side * 0.48, -0.22, 0.06);
    gun.add(makeMesh(g.playerCannonPylon, mat.gunmetal, 0, 0.055, -0.06));
    gun.add(makeMesh(g.playerCannonBreech, mat.titanium, 0, 0, -0.04));
    gun.add(makeMesh(g.playerCannonBarrel, mat.gunmetal, 0, 0, 0.29));
    gun.add(makeMesh(g.playerCannonCollar, mat.titanium, 0, 0, 0.16));
    gun.add(makeMesh(g.playerCannonCollar, mat.titanium, 0, 0, 0.36));
    gun.add(makeMesh(g.playerCannonMuzzle, accent.glow, 0, 0, 0.53));
    group.add(gun);
  }

  // Twin rear vector-thrust engine nacelles centered at x = ±0.28, y = -0.26, z = -0.95
  for (const side of [1, -1]) {
    const nacelle = new THREE.Group();
    nacelle.position.set(side * 0.28, -0.26, -0.52);

    nacelle.add(makeMesh(g.playerNacelleCowl, mat.gunmetal, 0, 0, 0));
    nacelle.add(makeMesh(g.playerShoulderFairing, mat.ceramic, side * 0.03, 0.13, 0.04));
    nacelle.add(makeMesh(g.playerIntakeLip, mat.ceramicShade, 0, 0.02, 0.50));
    nacelle.add(makeMesh(g.playerIntakeDark, mat.darkInterior, 0, 0.02, 0.58));

    // Vector-thrust collar centered so inner exhaust bell faces out cleanly at z = -0.95
    const nozzleZ = -0.43; // world local z = -0.52 - 0.43 = -0.95
    nacelle.add(makeMesh(g.playerNozzleRing, mat.titanium, 0, 0, nozzleZ - 0.03));

    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const petal = makeMesh(
        g.playerNozzlePetal,
        i % 2 === 0 ? mat.gunmetal : mat.titanium,
        Math.cos(a) * 0.132,
        Math.sin(a) * 0.132,
        nozzleZ - 0.10
      );
      petal.rotation.z = a + Math.PI / 2;
      petal.rotation.x = 0.08 * Math.sin(a);
      nacelle.add(petal);
    }

    // Glowing cyan-blue inner exhaust bell liner + recessed throat core right at z = -0.95
    const liner = makeMesh(g.playerExhaustLiner, mat.exhaustCyan, 0, 0, nozzleZ - 0.05);
    nacelle.add(liner);
    nacelle.add(makeMesh(g.playerExhaustBellDisk, mat.exhaustCore, 0, 0, nozzleZ + 0.02, 0, Math.PI, 0));
    nacelle.add(makeMesh(g.playerExhaustCoreRing, mat.exhaustCyan, 0, 0, nozzleZ - 0.02));

    group.add(nacelle);
  }

  // ---- Articulated 3-Point Retractable Landing Gear ----
  let setLandingGear = () => {};
  const result = { group, setLandingGear, gearValue: 0 };

  if (withLandingGear) {
    const gearGroup = new THREE.Group();
    gearGroup.name = 'landing_gear';
    group.add(gearGroup);

    // Subtle dark gear bay linings revealed when doors swing open
    gearGroup.add(makeMesh(g.gearBayDarkNose, mat.darkInterior, 0, -0.312, 0.72));
    gearGroup.add(makeMesh(g.gearBayDarkMain, mat.darkInterior, 0.58, -0.175, -0.42));
    gearGroup.add(makeMesh(g.gearBayDarkMain, mat.darkInterior, -0.58, -0.175, -0.42));

    // Nose bay doors
    const noseDoorL = new THREE.Group();
    noseDoorL.position.set(-0.072, -0.322, 0.72);
    noseDoorL.add(makeMesh(g.gearDoorHalf, mat.gunmetal, 0.037, 0, 0));
    gearGroup.add(noseDoorL);

    const noseDoorR = new THREE.Group();
    noseDoorR.position.set(0.072, -0.322, 0.72);
    noseDoorR.add(makeMesh(g.gearDoorHalf, mat.gunmetal, -0.037, 0, 0));
    gearGroup.add(noseDoorR);

    // Forward nose strut (pivot at y = -0.31, z = +0.72; extended pad bottom y = -0.680)
    const nosePivot = new THREE.Group();
    nosePivot.position.set(0, -0.31, 0.72);
    nosePivot.add(makeMesh(g.gearNoseUpper, mat.titanium, 0, -0.11, 0));
    const noseBrace = createStrutMesh([0, -0.16, 0], [0, 0.0, -0.14], g.unitThinStrut, mat.gunmetal);
    nosePivot.add(noseBrace);

    const nosePistonGroup = new THREE.Group();
    nosePistonGroup.add(makeMesh(g.gearNosePiston, mat.chrome, 0, -0.11, 0));
    nosePistonGroup.add(makeMesh(g.gearAnkleJoint, mat.gunmetal, 0, -0.22, 0));
    const nosePadGroup = new THREE.Group();
    nosePadGroup.position.set(0, -0.234, 0);
    nosePadGroup.add(makeMesh(g.gearNosePad, mat.titanium, 0, 0, 0));
    nosePadGroup.add(makeMesh(g.gearNoseSole, mat.rubber, 0, -0.014, 0));
    nosePistonGroup.add(nosePadGroup);
    nosePivot.add(nosePistonGroup);
    gearGroup.add(nosePivot);

    // Aft main wing struts (pivot at x = ±0.58, y = -0.17, z = -0.42; extended pad bottom y = -0.680)
    const mainUnits = [];
    for (const side of [1, -1]) {
      const door = new THREE.Group();
      door.position.set(side * 0.655, -0.175, -0.42);
      door.add(makeMesh(g.gearDoorHalf, mat.gunmetal, -side * 0.038, 0, 0));
      gearGroup.add(door);

      const pivot = new THREE.Group();
      pivot.position.set(side * 0.58, -0.17, -0.42);
      pivot.add(makeMesh(g.gearMainUpper, mat.titanium, 0, -0.15, 0));
      const sideBrace = createStrutMesh([0, -0.20, 0], [-side * 0.14, 0.0, 0.0], g.unitThinStrut, mat.gunmetal);
      pivot.add(sideBrace);

      const pistonGroup = new THREE.Group();
      pistonGroup.add(makeMesh(g.gearMainPiston, mat.chrome, 0, -0.145, 0));
      pistonGroup.add(makeMesh(g.gearAnkleJoint, mat.gunmetal, 0, -0.29, 0));
      const padGroup = new THREE.Group();
      padGroup.position.set(0, -0.304, 0);
      padGroup.add(makeMesh(g.gearMainPad, mat.titanium, 0, 0, 0));
      padGroup.add(makeMesh(g.gearMainSole, mat.rubber, 0, -0.016, 0));
      pistonGroup.add(padGroup);
      pivot.add(pistonGroup);

      gearGroup.add(pivot);
      mainUnits.push({ side, door, pivot, pistonGroup, padGroup });
    }

    setLandingGear = (rawT) => {
      const t = Math.max(0, Math.min(1, Number.isFinite(rawT) ? rawT : 0));
      result.gearValue = t;

      if (t <= 0.01) {
        gearGroup.visible = false;
        return;
      }
      gearGroup.visible = true;

      const doorOpen = smoothstep(0.0, 0.35, t);
      const deploy = smoothstep(0.10, 0.78, t);
      const extend = smoothstep(0.45, 1.0, t);

      // Bay doors swing open outward
      noseDoorL.rotation.z = -doorOpen * 1.45;
      noseDoorR.rotation.z = doorOpen * 1.45;

      // Nose gear: swings down from tucked forward/horizontal (-1.48 rad) to vertical (0)
      const noseAngle = (1 - deploy) * -1.48;
      nosePivot.rotation.x = noseAngle;
      // Piston slides from retracted (-0.01) to extended (-0.116) -> pad sole bottom = -0.31 - 0.116 - 0.234 - 0.014 - 0.006 = -0.680
      nosePistonGroup.position.y = -0.01 - extend * 0.106;
      nosePadGroup.rotation.x = -noseAngle;

      for (const u of mainUnits) {
        u.door.rotation.z = u.side * doorOpen * 1.48;
        // Main legs fold forward cleanly under wings when retracted
        const mainAngle = (1 - deploy) * 1.50;
        u.pivot.rotation.x = mainAngle;
        // Piston slides from retracted (-0.02) to extended (-0.183) -> pad sole bottom = -0.17 - 0.183 - 0.304 - 0.016 - 0.007 = -0.680
        u.pistonGroup.position.y = -0.02 - extend * 0.163;
        u.padGroup.rotation.x = -mainAngle;
      }
    };

    result.setLandingGear = setLandingGear;
    setLandingGear(0);
  }

  return result;
}

// ---------------------------------------------------------------------------
// 2. Hostile Enemy Interceptor (+Z nose, +Y top, ~2.6 long, ~2.5 wingspan)
// ---------------------------------------------------------------------------

export function buildEnemyShipModel() {
  const mat = getSharedMaterials();
  const g = getSharedGeometries();

  const group = new THREE.Group();
  group.name = 'enemy_interceptor';

  // Faceted obsidian-charcoal stealth hull + armored shoulder plates
  group.add(makeMesh(g.enemyFuselage, mat.obsidian));
  group.add(makeMesh(g.enemyBrowCowl, mat.enemySlate, 0, 0.172, 0.62, 0.20, 0, 0));
  group.add(makeMesh(g.enemyShoulderArmorR, mat.enemySlate, 0, 0.145, 0));
  group.add(makeMesh(g.enemyShoulderArmorL, mat.enemySlate, 0, 0.145, 0));
  group.add(makeMesh(g.enemySpineVent, mat.darkInterior, 0, 0.25, -0.58));

  // Predatory glowing crimson-amber sensor visor recessed under brow cowl
  group.add(makeMesh(g.enemyVisorR, mat.enemyVisor, 0, 0.130, 0.64, 0.20, 0, 0));
  group.add(makeMesh(g.enemyVisorL, mat.enemyVisor, 0, 0.130, 0.64, 0.20, 0, 0));
  group.add(makeMesh(g.enemyVisorCore, mat.enemyExhaustCore, 0, 0.086, 0.87, 0.20, 0, 0));

  // Forward-swept split-blade attack wings (~2.5 wingspan) + crimson trim
  const upperR = makeMesh(g.enemyUpperBladeR, mat.obsidian, 0, 0.06, 0);
  upperR.rotation.z = 0.08;
  group.add(upperR);
  const upperL = makeMesh(g.enemyUpperBladeL, mat.obsidian, 0, 0.06, 0);
  upperL.rotation.z = -0.08;
  group.add(upperL);

  const trimR = makeMesh(g.enemyBladeTrimR, mat.enemyCrimson, 0, 0.09, 0);
  trimR.rotation.z = 0.08;
  group.add(trimR);
  const trimL = makeMesh(g.enemyBladeTrimL, mat.enemyCrimson, 0, 0.09, 0);
  trimL.rotation.z = -0.08;
  group.add(trimL);

  const lowerR = makeMesh(g.enemyLowerBladeR, mat.enemySlate, 0, -0.14, 0);
  lowerR.rotation.z = -0.16;
  group.add(lowerR);
  const lowerL = makeMesh(g.enemyLowerBladeL, mat.enemySlate, 0, -0.14, 0);
  lowerL.rotation.z = 0.16;
  group.add(lowerL);

  // Dorsal swept fin + crimson leading edge + twin angled rear mini-strakes
  group.add(makeMesh(g.enemyDorsalFin, mat.obsidian, 0, 0.14, 0));
  group.add(makeMesh(g.enemyDorsalEdge, mat.enemyCrimson, 0, 0.14, 0));

  for (const side of [1, -1]) {
    const strake = makeMesh(g.enemyMiniStrake, mat.enemyCrimson, side * 0.34, 0.12, 0);
    strake.rotation.z = -side * 0.62;
    group.add(strake);
  }

  // Twin underwing plasma cannon pods
  for (const side of [1, -1]) {
    const pod = new THREE.Group();
    pod.position.set(side * 0.54, -0.18, 0.02);
    pod.add(makeMesh(g.enemyCannonPod, mat.enemySlate, 0, 0, 0));
    pod.add(makeMesh(g.enemyCannonRail, mat.obsidian, 0, 0.032, 0.54));
    pod.add(makeMesh(g.enemyCannonRail, mat.obsidian, 0, -0.032, 0.54));
    pod.add(makeMesh(g.enemyCannonCore, mat.enemyVisor, 0, 0, 0.50));
    pod.add(makeMesh(g.enemyCannonRing, mat.enemyExhaustCore, 0, 0, 0.80));
    group.add(pod);
  }

  // Twin glowing crimson-orange rear engine exhaust slits
  for (const side of [1, -1]) {
    const exhaust = new THREE.Group();
    exhaust.position.set(side * 0.25, -0.02, -1.11);
    exhaust.add(makeMesh(g.enemyExhaustHood, mat.enemySlate, 0, 0, 0));
    exhaust.add(makeMesh(g.enemyExhaustSlitOuter, mat.enemyExhaustOuter, 0, 0, -0.11));
    exhaust.add(makeMesh(g.enemyExhaustSlitCore, mat.enemyExhaustCore, 0, 0, -0.12));
    group.add(exhaust);

    group.add(makeMesh(g.enemyDeckVent, mat.enemyExhaustOuter, side * 0.22, 0.215, -0.82));
  }

  return { group };
}

// ---------------------------------------------------------------------------
// 3. Orbital Space Station (local radius ~5.2, local height ~6.0)
// ---------------------------------------------------------------------------

export function buildSpaceStationModel({ accentHex = 0xa78bfa } = {}) {
  const mat = getSharedMaterials();
  const accent = getAccentMaterials(accentHex);
  const g = getSharedGeometries();

  const group = new THREE.Group();
  group.name = 'orbital_space_station';

  // ---- Central Pressurized Titanium Command Hub ----
  group.add(makeMesh(g.stCoreDrum, mat.gunmetal, 0, 0, 0));
  group.add(makeMesh(g.stCoreUpper, mat.ceramic, 0, 0.98, 0));
  group.add(makeMesh(g.stCoreCrown, mat.ceramicShade, 0, 1.56, 0));
  group.add(makeMesh(g.stCoreLower, mat.ceramicShade, 0, -0.86, 0));

  for (const y of [-0.46, 0.46]) {
    group.add(makeMesh(g.stBulkheadRing, mat.titanium, 0, y, 0));
  }
  for (const y of [0.80, 1.18, 1.44]) {
    group.add(makeMesh(g.stUpperBulkhead, mat.titanium, 0, y, 0));
  }
  group.add(makeMesh(g.stAccentBand, accent.paint, 0, 0.56, 0));
  group.add(makeMesh(g.stAccentBand, accent.paint, 0, -0.56, 0));

  // 8 structural longitudinal ribs + viewport strips around command hub
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const rib = makeMesh(g.stCoreRib, mat.titanium, Math.sin(a) * 0.84, 0.16, Math.cos(a) * 0.84);
    rib.rotation.y = a;
    group.add(rib);

    const wa = a + Math.PI / 8;
    const winUpper = makeMesh(
      g.stCoreWindow,
      i % 2 === 0 ? mat.stationWindowCyan : mat.stationWindowWarm,
      Math.sin(wa) * 0.80,
      1.00,
      Math.cos(wa) * 0.80
    );
    winUpper.rotation.y = wa;
    group.add(winUpper);

    const winMid = makeMesh(
      g.stCoreWindow,
      i % 2 === 0 ? mat.stationWindowWarm : mat.stationWindowCyan,
      Math.sin(wa) * 0.77,
      1.30,
      Math.cos(wa) * 0.77
    );
    winMid.rotation.y = wa;
    group.add(winMid);
  }

  // ---- Upper Communications Mast + Parabolic Dish + Red Beacon (y <= +2.98) ----
  const mast = new THREE.Group();
  mast.add(makeMesh(g.stMastBase, mat.gunmetal, 0, 1.72, 0));
  mast.add(makeMesh(g.stMastCore, mat.titanium, 0, 2.34, 0));

  // Lattice cross struts
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const s = createStrutMesh(
      [Math.cos(a) * 0.22, 1.78, Math.sin(a) * 0.22],
      [Math.cos(a) * 0.08, 2.74, Math.sin(a) * 0.08],
      g.unitThinStrut,
      mat.titanium
    );
    mast.add(s);
  }

  // Parabolic communications dish mounted off-axis
  const dishAssembly = new THREE.Group();
  dishAssembly.position.set(0.32, 2.30, 0.24);
  dishAssembly.rotation.set(0.55, 0.72, -0.45);
  dishAssembly.add(makeMesh(g.stDish, mat.ceramic));
  dishAssembly.add(makeMesh(g.stDishFeed, mat.titanium, 0, 0.16, 0));
  dishAssembly.add(makeMesh(g.stDishTip, accent.glow, 0, 0.31, 0));
  mast.add(dishAssembly);
  mast.add(createStrutMesh([0.05, 2.18, 0.05], [0.28, 2.26, 0.20], g.unitStrut, mat.gunmetal));

  // Whip antennas & top red aviation/space beacon (top ~2.98)
  mast.add(makeMesh(g.stWhipAntenna, mat.titanium, -0.16, 2.48, -0.14));
  const shortWhip = makeMesh(g.stWhipAntenna, mat.titanium, 0.14, 2.36, -0.18);
  shortWhip.scale.set(1, 0.72, 1);
  mast.add(shortWhip);
  mast.add(makeMesh(g.stBeaconBase, mat.gunmetal, 0, 2.86, 0));
  const beaconBulb = makeMesh(g.stBeaconBulb, mat.beaconRed, 0, 2.91, 0);
  mast.add(beaconBulb);
  group.add(mast);
  group.userData.beaconMesh = beaconBulb;

  // ---- Lower Glowing Fusion Reactor Core + 4 Containment/Radiator Fins (y >= -2.98) ----
  group.add(makeMesh(g.stReactorGlass, accent.glow, 0, -1.84, 0));
  group.add(makeMesh(g.stReactorInner, mat.ceramic, 0, -1.84, 0));
  for (const y of [-1.46, -1.84, -2.22]) {
    group.add(makeMesh(g.stReactorCoil, mat.titanium, 0, y, 0));
  }
  group.add(makeMesh(g.stReactorCap, mat.gunmetal, 0, -2.56, 0));
  group.add(makeMesh(g.stReactorSpire, mat.titanium, 0, -2.84, 0)); // reaches -2.97

  for (let i = 0; i < 4; i += 1) {
    const fin = makeMesh(g.stReactorFin, i % 2 === 0 ? mat.gunmetal : mat.ceramicShade, 0, 0, 0);
    fin.rotation.y = (i / 4) * Math.PI * 2 + Math.PI / 4;
    group.add(fin);
  }

  // ---- Outer Rotating Habitation Gravity Ring (radius ~3.80, y = 0) ----
  const ringGroup = new THREE.Group();
  ringGroup.name = 'station_habitation_ring';
  group.add(ringGroup);

  ringGroup.add(makeMesh(g.stHabRing, mat.ceramic));

  // 12 Segmented bulkhead collars + illuminated cabin & lab window ports
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * Math.PI * 2;
    const isMajor = i % 3 === 0;
    const collar = makeMesh(
      isMajor ? g.stHabAccentCollar : g.stHabCollar,
      isMajor ? accent.paint : mat.gunmetal,
      Math.sin(a) * 3.80,
      0,
      Math.cos(a) * 3.80
    );
    collar.rotation.y = a;
    ringGroup.add(collar);

    // Mid-segment viewport ports (both outer and inner rim facing core!)
    const wa = a + Math.PI / 12;
    for (const rOff of [3.47, 4.13]) {
      const win = makeMesh(
        g.stHabWindow,
        i % 2 === 0 ? mat.stationWindowWarm : mat.stationWindowCyan,
        Math.sin(wa) * rOff,
        0.04,
        Math.cos(wa) * rOff
      );
      win.rotation.y = wa;
      ringGroup.add(win);
    }
    const winTop = makeMesh(
      g.stHabWindow,
      i % 2 === 0 ? mat.stationWindowCyan : mat.stationWindowWarm,
      Math.sin(wa) * 3.80,
      0.32,
      Math.cos(wa) * 3.80
    );
    winTop.rotation.set(-Math.PI / 2, wa, 0, 'YXZ');
    ringGroup.add(winTop);
  }

  // 4 Radial armored docking spokes + external airlocks
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2;
    const spoke = new THREE.Group();
    spoke.rotation.y = a;

    spoke.add(makeMesh(g.stSpokeTube, mat.ceramicShade, 0, 0, 2.22));
    spoke.add(makeMesh(g.stSpokeCollar, mat.titanium, 0, 0, 1.38));
    spoke.add(makeMesh(g.stSpokeCollar, accent.paint, 0, 0, 2.22));
    spoke.add(makeMesh(g.stSpokeCollar, mat.titanium, 0, 0, 3.06));
    spoke.add(makeMesh(g.stSpokeRail, mat.gunmetal, 0.21, 0.14, 2.22));
    spoke.add(makeMesh(g.stSpokeRail, mat.gunmetal, -0.21, 0.14, 2.22));

    // External docking airlock collar outside the gravity ring (reaches ~4.40)
    spoke.add(makeMesh(g.stAirlockDrum, mat.gunmetal, 0, 0, 4.18));
    spoke.add(makeMesh(g.stAirlockRing, mat.titanium, 0, 0, 4.32));
    spoke.add(makeMesh(g.stAirlockLight, mat.stationDockGreen, 0.20, 0.16, 4.30));
    spoke.add(makeMesh(g.stAirlockLight, mat.stationDockGreen, -0.20, -0.16, 4.30));

    ringGroup.add(spoke);
  }

  // ---- Twin Extended Solar / Radiator Wing Arrays (y = +1.18, x ∈ [-5.18, +5.18]) ----
  for (const side of [1, -1]) {
    const array = new THREE.Group();
    array.position.set(0, 1.18, 0);

    array.add(makeMesh(g.stAlphaGimbal, mat.gunmetal, side * 0.88, 0, 0));

    // Metallic gold-titanium truss boom spanning from x = ±0.98 to x = ±5.10
    const xStart = side * 0.98;
    const xEnd = side * 5.10;
    for (const [dy, dz] of [[0.09, 0.09], [0.09, -0.09], [-0.09, 0.09], [-0.09, -0.09]]) {
      array.add(createStrutMesh([xStart, dy, dz], [xEnd, dy, dz], g.unitStrut, mat.goldTruss));
    }
    const bays = 6;
    for (let b = 0; b < bays; b += 1) {
      const xa = xStart + (xEnd - xStart) * (b / bays);
      const xb = xStart + (xEnd - xStart) * ((b + 1) / bays);
      array.add(createStrutMesh([xb, 0.09, 0.09], [xb, -0.09, 0.09], g.unitThinStrut, mat.goldTruss));
      array.add(createStrutMesh([xb, 0.09, -0.09], [xb, -0.09, -0.09], g.unitThinStrut, mat.goldTruss));
      array.add(createStrutMesh([xb, 0.09, 0.09], [xb, 0.09, -0.09], g.unitThinStrut, mat.goldTruss));
      array.add(createStrutMesh([xa, 0.09, 0.09], [xb, -0.09, 0.09], g.unitThinStrut, mat.goldTruss));
      array.add(createStrutMesh([xa, -0.09, -0.09], [xb, 0.09, -0.09], g.unitThinStrut, mat.goldTruss));
    }

    // Two paired deep-sapphire solar blankets on each side (fore +Z, aft -Z)
    for (const cx of [side * 2.26, side * 4.18]) {
      for (const zDir of [1, -1]) {
        const wing = new THREE.Group();
        wing.position.set(cx, 0, zDir * 0.62);
        wing.rotation.x = zDir * 0.28; // tilted slightly to catch light

        wing.add(makeMesh(g.stSolarFrame, mat.goldTruss));
        wing.add(makeMesh(g.stSolarCell, mat.solarPanel));

        // Subtle metallic silver-blue busbar cell grid
        for (const bz of [-0.22, 0, 0.22]) {
          wing.add(makeMesh(g.stSolarBusLong, mat.solarBusbar, 0, 0, bz));
        }
        for (const bx of [-0.42, 0, 0.42]) {
          wing.add(makeMesh(g.stSolarBusCross, mat.solarBusbar, bx, 0, 0));
        }

        array.add(wing);
      }
    }

    // Outboard thermal wingtip cap (outer edge at x = ±5.18) + nav strobe
    array.add(makeMesh(g.stWingtipCap, mat.ceramic, side * 5.14, 0, 0));
    array.add(makeMesh(g.stAirlockLight, side === 1 ? mat.navRed : mat.navGreen, side * 5.18, 0.08, 0));

    group.add(array);
  }

  // Compact lower thermal radiator vanes along ±Z (well inside Hab Ring radius)
  for (const zDir of [1, -1]) {
    const vane = new THREE.Group();
    vane.position.set(0, -1.16, zDir * 1.48);
    vane.rotation.z = 0.35;
    vane.add(makeMesh(g.stLowerVane, mat.ceramic));
    for (const rz of [-0.36, 0, 0.36]) {
      vane.add(makeMesh(g.stLowerVaneRib, mat.titanium, 0, 0, rz));
    }
    group.add(vane);
  }

  return { group, ringGroup };
}
