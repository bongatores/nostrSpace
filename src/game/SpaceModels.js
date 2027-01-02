import * as THREE from 'three';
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
    carbonFiber: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x181e2a,
        metalness: 0.30,
        roughness: hullPBR.roughnessMap ? 0.92 : 0.56,
        envMapIntensity: 1.05,
        ...hullReliefPBR,
      }),
      { color: 0x64748b, intensity: 0.32, power: 3.2 }
    ),
    brushedSteel: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0xbcc7d6,
        metalness: 0.88,
        roughness: hullPBR.roughnessMap ? 0.56 : 0.24,
        envMapIntensity: 1.35,
        ...hullReliefPBR,
      }),
      { color: 0xe0f2fe, intensity: 0.42, power: 2.8 }
    ),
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
      new THREE.MeshPhysicalMaterial({
        color: 0x103248,
        metalness: 0.20,
        roughness: 0.08,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        iridescence: 0.88,
        iridescenceIOR: 1.38,
        iridescenceThicknessMinimum: 240,
        iridescenceThicknessMaximum: 480,
        reflectivity: 0.95,
        envMapIntensity: 1.65,
        transparent: true,
        opacity: 0.72,
        emissive: 0x0c3d59,
        emissiveIntensity: 0.22,
      }),
      { color: 0xfde68a, intensity: 0.48, power: 2.6 }
    ),
    holoGlass: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.65,
      metalness: 0.1,
      roughness: 0.15,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
    }),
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
    // Enemy stealth palette (Wraith-class obsidian-titanium & matte carbon-fiber)
    obsidian: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x1a2030,
        metalness: 0.82,
        roughness: hullPBR.roughnessMap ? 0.76 : 0.28,
        envMapIntensity: 1.30,
        flatShading: true,
        ...hullFullPBR,
      }),
      { color: 0xf43f5e, intensity: 0.54, power: 2.8 }
    ),
    enemyCarbon: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x131720,
        metalness: 0.26,
        roughness: hullPBR.roughnessMap ? 0.96 : 0.66,
        envMapIntensity: 0.95,
        flatShading: true,
        ...hullReliefPBR,
      }),
      { color: 0xfb7185, intensity: 0.36, power: 3.0 }
    ),
    enemySlate: applyFresnelRim(
      new THREE.MeshStandardMaterial({
        color: 0x313d52,
        metalness: 0.76,
        roughness: hullPBR.roughnessMap ? 0.80 : 0.32,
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

  // ---- PLAYER STARSHIP GEOMETRIES: Valkyrie-class Deep-Space Interceptor (+Z nose, +Y top) ----
  const playerFuselage = createLoftedHull([
    { z: -0.96, points: hullRing(0.32, 0.16, -0.32, 0.72, 0.65, -0.06) },
    { z: -0.58, points: hullRing(0.42, 0.21, -0.35, 0.76, 0.64, -0.07) },
    { z: -0.08, points: hullRing(0.44, 0.22, -0.35, 0.78, 0.62, -0.07) },
    { z: 0.38,  points: hullRing(0.38, 0.20, -0.34, 0.76, 0.60, -0.07) },
    { z: 0.74,  points: hullRing(0.28, 0.14, -0.29, 0.74, 0.56, -0.08) },
    { z: 0.98,  points: hullRing(0.19, 0.055, -0.225, 0.72, 0.56, -0.088) },
  ]);

  // Sculpted LatheGeometry tapered nose cone radome (extends z = 0.96 .. 1.38)
  const noseProfile = [];
  for (let i = 0; i <= 10; i += 1) {
    const t = i / 10; // 0 = base (z=0), 1 = tip (z=0.42)
    const r = Math.max(0.010, 0.192 * Math.pow(1 - t, 0.76));
    noseProfile.push(new THREE.Vector2(r, t * 0.42));
  }
  const playerNoseCone = new THREE.LatheGeometry(noseProfile, 20);
  playerNoseCone.rotateX(Math.PI / 2); // +Y lathe axis -> +Z forward
  playerNoseCone.scale(1.0, 0.74, 1.0); // Sleek aerodynamic elliptical cross-section
  playerNoseCone.computeVertexNormals();

  const playerNoseCollar = new THREE.TorusGeometry(0.184, 0.012, 8, 22);
  playerNoseCollar.scale(1.0, 0.74, 1.0);
  playerNoseCollar.computeVertexNormals();

  const playerPitotBase = new THREE.CylinderGeometry(0.010, 0.018, 0.045, 8).rotateX(Math.PI / 2);
  const playerPitot = new THREE.CylinderGeometry(0.003, 0.009, 0.10, 8).rotateX(Math.PI / 2);

  // Recessed RCS micro-thruster quad-block & nozzle bore
  const playerRcsBlock = new THREE.BoxGeometry(0.042, 0.048, 0.088);
  const playerRcsPort = new THREE.CylinderGeometry(0.009, 0.011, 0.016, 8).rotateZ(Math.PI / 2);

  // Multi-layered ceramic dorsal spine fairing + raised avionics ridge + louver slats
  const playerDorsalPlate = createHorizontalPlate([
    [-0.14, -0.94],
    [0.14, -0.94],
    [0.19, -0.52],
    [0.18, -0.02],
    [0.11, 0.14],
    [-0.11, 0.14],
    [-0.18, -0.02],
    [-0.19, -0.52],
  ], 0.048, 0.014, 0.020, 2);

  const playerDorsalRidge = createHorizontalPlate([
    [-0.085, -0.88],
    [0.085, -0.88],
    [0.105, -0.10],
    [0.068, 0.06],
    [-0.068, 0.06],
    [-0.105, -0.10],
  ], 0.026, 0.008, 0.010, 2);

  const playerDorsalVent = new THREE.BoxGeometry(0.17, 0.024, 0.30);
  const playerDorsalLouver = new THREE.BoxGeometry(0.155, 0.012, 0.024);

  const playerBellyKeel = createHorizontalPlate([
    [-0.15, -0.84],
    [0.15, -0.84],
    [0.24, -0.35],
    [0.22, 0.35],
    [0.14, 0.78],
    [0.08, 0.98],
    [-0.08, 0.98],
    [-0.14, 0.78],
    [-0.22, 0.35],
    [-0.24, -0.35],
  ], 0.042, 0.010, 0.014, 1);

  const playerAccentSpineStripe = createHorizontalPlate([
    [-0.048, -0.84],
    [0.048, -0.84],
    [0.062, -0.04],
    [-0.062, -0.04],
  ], 0.016, 0.004, 0.005, 1);

  const playerNoseStripe = createHorizontalPlate([
    [-0.054, -0.22],
    [0.054, -0.22],
    [0.024, 0.20],
    [-0.024, 0.20],
  ], 0.012, 0.004, 0.004, 1);

  // Sculpted teardrop iridescent canopy glass + recessed cockpit interior (seat, headrest, holo dash)
  const playerCanopy = createLoftedHull([
    { z: 0.00, yOffset: 0.145, points: hullRing(0.156, 0.146, 0.0, 0.76, 0.72, 0.04) },
    { z: 0.22, yOffset: 0.145, points: hullRing(0.170, 0.160, -0.01, 0.78, 0.74, 0.04) },
    { z: 0.44, yOffset: 0.125, points: hullRing(0.146, 0.130, -0.02, 0.76, 0.72, 0.03) },
    { z: 0.64, yOffset: 0.085, points: hullRing(0.106, 0.078, -0.03, 0.74, 0.70, 0.01) },
    { z: 0.79, yOffset: 0.042, points: hullRing(0.044, 0.020, -0.02, 0.74, 0.70, 0.0) },
  ]);
  const playerCockpitTub = new THREE.BoxGeometry(0.23, 0.095, 0.58);
  const playerSeatBack = new THREE.BoxGeometry(0.115, 0.125, 0.045);
  const playerSeatHeadrest = new THREE.BoxGeometry(0.076, 0.055, 0.048);
  const playerSeatBolster = new THREE.BoxGeometry(0.024, 0.10, 0.068);
  const playerDashCowling = new THREE.BoxGeometry(0.16, 0.048, 0.10);
  const playerHudStrip = new THREE.BoxGeometry(0.136, 0.028, 0.026);
  const playerHoloPane = new THREE.PlaneGeometry(0.115, 0.052);
  const playerSideConsole = new THREE.BoxGeometry(0.034, 0.022, 0.28);
  const playerCanopyBowAft = new THREE.TorusGeometry(0.158, 0.012, 6, 16, Math.PI);
  const playerCanopyBow = new THREE.TorusGeometry(0.164, 0.013, 6, 18, Math.PI);
  const playerCanopyFrameFront = new THREE.TorusGeometry(0.132, 0.011, 6, 14, Math.PI);

  // Swept-back dihedral delta wing panels (origin at x=0 root, mounted at x=±0.24 with dihedral cant)
  const playerWingR = createHorizontalPlate([
    [0.00, 0.54],
    [0.30, 0.24],
    [0.88, -0.40],
    [0.90, -0.66],
    [0.34, -0.78],
    [0.00, -0.76],
  ], 0.046, 0.016, 0.024, 2);
  const playerWingL = mirrorGeometryX(playerWingR);

  // Beveled dark carbon-fiber leading-edge thermal strakes
  const playerStrakeR = createHorizontalPlate([
    [0.04, 0.56],
    [0.32, 0.26],
    [0.90, -0.38],
    [0.84, -0.46],
    [0.26, 0.18],
    [0.00, 0.45],
  ], 0.064, 0.012, 0.014, 2);
  const playerStrakeL = mirrorGeometryX(playerStrakeR);

  // Wing dorsal accent chevron stripe
  const playerWingStripeR = createHorizontalPlate([
    [0.22, -0.02],
    [0.74, -0.48],
    [0.74, -0.58],
    [0.22, -0.16],
  ], 0.014, 0.003, 0.004, 1);
  const playerWingStripeL = mirrorGeometryX(playerWingStripeR);

  // Wing rear articulated elevon trim
  const playerElevonR = createHorizontalPlate([
    [0.26, -0.66],
    [0.78, -0.56],
    [0.78, -0.68],
    [0.26, -0.78],
  ], 0.028, 0.006, 0.007, 1);
  const playerElevonL = mirrorGeometryX(playerElevonR);

  // Wingtip twin laser cannon housings with perforated heat-sink shrouds + nav lights
  const playerWingtipPod = createHorizontalPlate([
    [-0.042, -0.26],
    [0.042, -0.26],
    [0.048, 0.16],
    [0.024, 0.28],
    [-0.024, 0.28],
    [-0.048, 0.16],
  ], 0.066, 0.012, 0.012, 2);
  const playerLaserBarrel = new THREE.CylinderGeometry(0.011, 0.015, 0.44, 10).rotateX(Math.PI / 2);
  const playerHeatSinkRing = new THREE.TorusGeometry(0.023, 0.0055, 6, 12);
  const playerHeatSinkRail = new THREE.BoxGeometry(0.008, 0.048, 0.26);
  const playerCannonMuzzle = new THREE.TorusGeometry(0.015, 0.005, 6, 10);
  const playerNavLens = new THREE.SphereGeometry(0.028, 10, 8);
  const playerStrobeLens = new THREE.SphereGeometry(0.018, 8, 6);

  // Sleek underwing auxiliary hardpoint micro-pylon
  const playerAuxPylon = new THREE.BoxGeometry(0.040, 0.068, 0.26);
  const playerAuxSensor = new THREE.CylinderGeometry(0.018, 0.024, 0.30, 8).rotateX(Math.PI / 2);

  // Canted twin vertical stabilizers with beveled leading edges
  const playerTailFin = createVerticalFin([
    [-0.95, 0.0],
    [-0.38, 0.0],
    [-0.76, 0.36],
    [-0.99, 0.33],
  ], 0.028, 0.009, 0.011, 2);
  const playerTailEdge = createVerticalFin([
    [-0.44, 0.0],
    [-0.37, 0.0],
    [-0.75, 0.36],
    [-0.82, 0.35],
  ], 0.034, 0.004, 0.005, 1);
  const playerTailCap = new THREE.BoxGeometry(0.036, 0.034, 0.23);

  // Twin gimbaled vectoring ion engine nacelles (centered at x=±0.28, y=-0.26, z=-0.95)
  const nacelleProfile = [
    new THREE.Vector2(0.132, -0.44), // rear nozzle lip
    new THREE.Vector2(0.156, -0.36), // vector ring seat
    new THREE.Vector2(0.168, -0.18), // aft cowl swell
    new THREE.Vector2(0.164, 0.24),  // main cowl barrel
    new THREE.Vector2(0.148, 0.44),  // forward intake taper
    new THREE.Vector2(0.122, 0.44),  // intake lip thickness
  ];
  const playerNacelleCowl = new THREE.LatheGeometry(nacelleProfile, 18);
  playerNacelleCowl.rotateX(Math.PI / 2);
  playerNacelleCowl.computeVertexNormals();

  const playerIntakeLip = new THREE.BoxGeometry(0.24, 0.16, 0.22);
  const playerIntakeDark = new THREE.BoxGeometry(0.18, 0.11, 0.09);
  const playerIntakeSplitter = new THREE.BoxGeometry(0.018, 0.11, 0.14);
  const playerGimbalRing = new THREE.TorusGeometry(0.156, 0.015, 8, 20);
  const playerNozzleRing = new THREE.CylinderGeometry(0.128, 0.156, 0.14, 16, 1, true).rotateX(Math.PI / 2);
  const playerNozzlePetal = new THREE.BoxGeometry(0.056, 0.016, 0.22);
  const playerExhaustLiner = new THREE.CylinderGeometry(0.098, 0.116, 0.18, 16, 1, true).rotateX(Math.PI / 2);
  playerExhaustLiner.computeVertexNormals();
  const playerExhaustBellDisk = new THREE.CircleGeometry(0.104, 16);
  const playerExhaustCoreRing = new THREE.TorusGeometry(0.078, 0.014, 6, 16);
  const playerShoulderFairing = new THREE.CylinderGeometry(0.072, 0.112, 0.58, 10).rotateX(Math.PI / 2);

  // Landing gear components (brushed steel pistons, scissor links, hydraulic pads)
  const gearDoorHalf = new THREE.BoxGeometry(0.075, 0.014, 0.26);
  const gearNoseUpper = new THREE.CylinderGeometry(0.028, 0.024, 0.22, 8);
  const gearNosePiston = new THREE.CylinderGeometry(0.016, 0.016, 0.22, 8);
  const gearNosePad = new THREE.BoxGeometry(0.14, 0.032, 0.19);
  const gearNoseSole = new THREE.BoxGeometry(0.148, 0.012, 0.198);
  const gearMainUpper = new THREE.CylinderGeometry(0.034, 0.028, 0.30, 8);
  const gearMainPiston = new THREE.CylinderGeometry(0.020, 0.020, 0.29, 8);
  const gearMainPad = new THREE.BoxGeometry(0.17, 0.036, 0.23);
  const gearMainSole = new THREE.BoxGeometry(0.178, 0.014, 0.238);
  const gearAnkleJoint = new THREE.BoxGeometry(0.072, 0.045, 0.072);
  const gearBayDarkNose = new THREE.BoxGeometry(0.14, 0.018, 0.26);
  const gearBayDarkMain = new THREE.BoxGeometry(0.16, 0.018, 0.26);

  // ---- ENEMY INTERCEPTOR GEOMETRIES: Wraith-class Twin-Boom Obsidian Raider (+Z nose, +Y top) ----
  // Sleek faceted central command pod
  const enemyFuselage = createLoftedHull([
    { z: -0.96, points: stealthRing(0.24, 0.15, -0.15, -0.01, 0.26) },
    { z: -0.45, points: stealthRing(0.32, 0.22, -0.18, -0.01, 0.20) },
    { z: 0.18,  points: stealthRing(0.30, 0.21, -0.16, 0.00, 0.18) },
    { z: 0.72,  points: stealthRing(0.22, 0.14, -0.11, 0.01, 0.22) },
    { z: 1.12,  points: stealthRing(0.11, 0.055, -0.065, 0.00, 0.26) },
    { z: 1.40,  points: stealthRing(0.022, -0.008, -0.032, -0.01, 0.35) },
  ], { flat: true });

  // Twin angular stealth outrigger booms (mounted at x = ±0.48, spanning z = -1.16 .. +0.98)
  const enemyBoomHull = createLoftedHull([
    { z: -1.16, points: stealthRing(0.165, 0.125, -0.125, 0.00, 0.36) },
    { z: -0.64, points: stealthRing(0.190, 0.145, -0.140, 0.00, 0.32) },
    { z: 0.04,  points: stealthRing(0.180, 0.135, -0.130, 0.00, 0.30) },
    { z: 0.56,  points: stealthRing(0.128, 0.092, -0.090, 0.00, 0.28) },
    { z: 0.98,  points: stealthRing(0.024, 0.016, -0.022, 0.00, 0.34) },
  ], { flat: true });

  // Armored wing-root bridge joining central pod to each twin boom
  const enemyBoomBridgeR = createHorizontalPlate([
    [0.18, -0.80],
    [0.48, -0.84],
    [0.48, 0.32],
    [0.20, 0.42],
  ], 0.095, 0.014, 0.016, 1);
  const enemyBoomBridgeL = mirrorGeometryX(enemyBoomBridgeR);

  // Hooded armored brow cowl overhanging the glowing red cyclops nose visor
  const enemyBrowCowl = createHorizontalPlate([
    [-0.17, -0.26],
    [0.17, -0.26],
    [0.24, -0.02],
    [0.13, 0.26],
    [0.0, 0.33],
    [-0.13, 0.26],
    [-0.24, -0.02],
  ], 0.042, 0.010, 0.014, 1);

  // Matte carbon-fiber dorsal spine shroud + recessed spine vent
  const enemyDorsalCap = createHorizontalPlate([
    [-0.12, -0.86],
    [0.12, -0.86],
    [0.16, -0.20],
    [0.11, 0.32],
    [-0.11, 0.32],
    [-0.16, -0.20],
  ], 0.036, 0.010, 0.012, 1);

  const enemySpineVent = new THREE.BoxGeometry(0.11, 0.026, 0.42);

  // Glowing red cyclops optical sensor visor at the nose
  const enemyVisorHousing = new THREE.BoxGeometry(0.32, 0.058, 0.14);
  const enemyVisorBand = createHorizontalPlate([
    [-0.17, -0.07],
    [0.17, -0.07],
    [0.13, 0.06],
    [0.0, 0.11],
    [-0.13, 0.06],
  ], 0.036, 0.006, 0.006, 1);
  const enemyCyclopsEye = new THREE.SphereGeometry(0.042, 12, 10);

  // Recessed crimson plasma reactor vents along boom flanks + angled louver ribs
  const enemyFlankVentBox = new THREE.BoxGeometry(0.055, 0.078, 0.72);
  const enemyFlankVentCore = new THREE.BoxGeometry(0.042, 0.052, 0.64);
  const enemyFlankVentLouver = new THREE.BoxGeometry(0.062, 0.076, 0.026);

  // Beveled forward-swept razor attack wings (~2.64 wingspan!) mounted outboard of twin booms
  const enemyUpperBladeR = createHorizontalPlate([
    [0.44, -0.84],
    [0.64, -0.80],
    [1.30, 0.44],
    [1.14, 0.24],
    [0.86, -0.08],
    [0.46, -0.20],
  ], 0.048, 0.015, 0.020, 2);
  const enemyUpperBladeL = mirrorGeometryX(enemyUpperBladeR);

  const enemyBladeTrimR = createHorizontalPlate([
    [0.62, -0.74],
    [1.31, 0.45],
    [1.20, 0.36],
    [0.56, -0.62],
  ], 0.024, 0.004, 0.005, 1);
  const enemyBladeTrimL = mirrorGeometryX(enemyBladeTrimR);

  const enemyLowerBladeR = createHorizontalPlate([
    [0.44, -0.76],
    [0.58, -0.68],
    [1.04, 0.22],
    [0.88, 0.02],
    [0.46, -0.30],
  ], 0.036, 0.010, 0.012, 1);
  const enemyLowerBladeL = mirrorGeometryX(enemyLowerBladeR);

  // Twin canted boom tail fins + central dorsal stealth crest
  const enemyBoomFin = createVerticalFin([
    [-1.12, 0.0],
    [-0.50, 0.0],
    [-0.84, 0.36],
    [-1.14, 0.30],
  ], 0.032, 0.008, 0.010, 1);
  const enemyBoomFinEdge = createVerticalFin([
    [-0.56, 0.0],
    [-0.49, 0.0],
    [-0.83, 0.36],
    [-0.90, 0.35],
  ], 0.038, 0.004, 0.005, 1);

  const enemyDorsalFin = createVerticalFin([
    [-0.94, 0.0],
    [-0.24, 0.0],
    [-0.58, 0.24],
    [-0.98, 0.20],
  ], 0.030, 0.008, 0.008, 1);

  // Twin under-slung plasma autocannon pods
  const enemyCannonPod = new THREE.BoxGeometry(0.13, 0.11, 0.66);
  const enemyCannonRail = new THREE.BoxGeometry(0.028, 0.024, 0.56);
  const enemyCannonCore = new THREE.CylinderGeometry(0.020, 0.020, 0.52, 8).rotateX(Math.PI / 2);
  const enemyCannonCollar = new THREE.TorusGeometry(0.028, 0.006, 6, 10);
  const enemyCannonRing = new THREE.TorusGeometry(0.032, 0.008, 6, 10);

  // Twin rear crimson-orange ion thrusters (angular stealth shroud + lathe nozzle)
  const enemyThrusterProfile = [
    new THREE.Vector2(0.115, -0.14),
    new THREE.Vector2(0.148, -0.06),
    new THREE.Vector2(0.158, 0.10),
    new THREE.Vector2(0.138, 0.14),
  ];
  const enemyThrusterShroud = new THREE.LatheGeometry(enemyThrusterProfile, 6); // Hexagonal stealth shroud
  enemyThrusterShroud.rotateX(Math.PI / 2);
  enemyThrusterShroud.computeVertexNormals();
  const enemyThrusterOuter = new THREE.TorusGeometry(0.102, 0.018, 6, 14);
  const enemyThrusterCore = new THREE.CircleGeometry(0.095, 14);
  const enemyDeckVent = new THREE.BoxGeometry(0.056, 0.022, 0.36);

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
    playerNoseCollar,
    playerPitotBase,
    playerPitot,
    playerRcsBlock,
    playerRcsPort,
    playerDorsalPlate,
    playerDorsalRidge,
    playerDorsalVent,
    playerDorsalLouver,
    playerBellyKeel,
    playerAccentSpineStripe,
    playerNoseStripe,
    playerCanopy,
    playerCockpitTub,
    playerSeatBack,
    playerSeatHeadrest,
    playerSeatBolster,
    playerDashCowling,
    playerHudStrip,
    playerHoloPane,
    playerSideConsole,
    playerCanopyBowAft,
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
    playerWingtipPod,
    playerLaserBarrel,
    playerHeatSinkRing,
    playerHeatSinkRail,
    playerCannonMuzzle,
    playerNavLens,
    playerStrobeLens,
    playerAuxPylon,
    playerAuxSensor,
    playerTailFin,
    playerTailEdge,
    playerTailCap,
    playerNacelleCowl,
    playerIntakeLip,
    playerIntakeDark,
    playerIntakeSplitter,
    playerGimbalRing,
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
    enemyBoomHull,
    enemyBoomBridgeR,
    enemyBoomBridgeL,
    enemyBrowCowl,
    enemyDorsalCap,
    enemySpineVent,
    enemyVisorHousing,
    enemyVisorBand,
    enemyCyclopsEye,
    enemyFlankVentBox,
    enemyFlankVentCore,
    enemyFlankVentLouver,
    enemyUpperBladeR,
    enemyUpperBladeL,
    enemyBladeTrimR,
    enemyBladeTrimL,
    enemyLowerBladeR,
    enemyLowerBladeL,
    enemyBoomFin,
    enemyBoomFinEdge,
    enemyDorsalFin,
    enemyCannonPod,
    enemyCannonRail,
    enemyCannonCore,
    enemyCannonCollar,
    enemyCannonRing,
    enemyThrusterShroud,
    enemyThrusterOuter,
    enemyThrusterCore,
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
// 1. Player Starship: Valkyrie-class Deep-Space Interceptor (+Z nose, +Y top)
// ---------------------------------------------------------------------------

export function buildPlayerShipModel({ accentHex = 0x38bdf8, withLandingGear = true } = {}) {
  const mat = getSharedMaterials();
  const accent = getAccentMaterials(accentHex);
  const g = getSharedGeometries();

  const group = new THREE.Group();
  group.name = 'player_starship';

  const weaponMuzzles = [];
  const thrusterNozzles = [];
  const strobes = [];

  // Core sculpted fuselage + LatheGeometry tapered nose cone radome + pitot probe (tip at z ≈ +1.45)
  group.add(makeMesh(g.playerFuselage, mat.ceramic));
  group.add(makeMesh(g.playerNoseCone, mat.carbonFiber, 0, -0.088, 0.96));
  group.add(makeMesh(g.playerNoseCollar, mat.titanium, 0, -0.088, 0.97));
  group.add(makeMesh(g.playerPitotBase, mat.gunmetal, 0, -0.088, 1.37));
  group.add(makeMesh(g.playerPitot, mat.brushedSteel, 0, -0.088, 1.41));

  // Forward nose-cheek & aft flank RCS thruster port quad-blocks
  for (const side of [1, -1]) {
    const rcsFore = new THREE.Group();
    rcsFore.position.set(side * 0.215, -0.055, 0.82);
    rcsFore.rotation.y = side * 0.28;
    rcsFore.add(makeMesh(g.playerRcsBlock, mat.gunmetal));
    rcsFore.add(makeMesh(g.playerRcsPort, mat.darkInterior, side * 0.020, 0.010, 0.018));
    rcsFore.add(makeMesh(g.playerRcsPort, mat.darkInterior, side * 0.020, -0.010, -0.018));
    group.add(rcsFore);

    const rcsAft = new THREE.Group();
    rcsAft.position.set(side * 0.395, 0.02, -0.66);
    rcsAft.add(makeMesh(g.playerRcsBlock, mat.gunmetal));
    rcsAft.add(makeMesh(g.playerRcsPort, mat.darkInterior, side * 0.020, 0.010, 0.016));
    rcsAft.add(makeMesh(g.playerRcsPort, mat.darkInterior, side * 0.020, -0.010, -0.016));
    group.add(rcsAft);
  }

  // Multi-layered ceramic dorsal spine fairing + avionics ridge + recessed thermal louver slats
  group.add(makeMesh(g.playerDorsalPlate, mat.ceramic, 0, 0.212, 0));
  group.add(makeMesh(g.playerDorsalRidge, mat.ceramicShade, 0, 0.242, 0));
  group.add(makeMesh(g.playerDorsalVent, mat.darkInterior, 0, 0.250, -0.68));
  for (let i = 0; i < 5; i += 1) {
    group.add(makeMesh(g.playerDorsalLouver, mat.brushedSteel, 0, 0.258, -0.56 - i * 0.058, 0.26, 0, 0));
  }
  group.add(makeMesh(g.playerAccentSpineStripe, accent.paint, 0, 0.262, 0.06));
  group.add(makeMesh(g.playerNoseStripe, accent.paint, 0, 0.072, 0.90, 0.32, 0, 0));
  const dorsalStrobe = makeMesh(g.playerStrobeLens, mat.navWhite, 0, 0.268, -0.90);
  group.add(dorsalStrobe);
  strobes.push(dorsalStrobe);

  // Dark gunmetal-titanium belly armor keel (bottom near y = -0.35)
  group.add(makeMesh(g.playerBellyKeel, mat.gunmetal, 0, -0.335, 0));

  // Recessed cockpit interior (pilot seat + headrest + glowing cyan holographic dash) + iridescent canopy
  const cockpit = new THREE.Group();
  cockpit.name = 'cockpit';
  cockpit.add(makeMesh(g.playerCockpitTub, mat.darkInterior, 0, 0.145, 0.36));
  cockpit.add(makeMesh(g.playerSeatBack, mat.carbonFiber, 0, 0.190, 0.19, -0.24, 0, 0));
  cockpit.add(makeMesh(g.playerSeatHeadrest, mat.titanium, 0, 0.262, 0.165, -0.18, 0, 0));
  cockpit.add(makeMesh(g.playerSeatBolster, mat.gunmetal, 0.064, 0.192, 0.20, -0.24, 0, 0));
  cockpit.add(makeMesh(g.playerSeatBolster, mat.gunmetal, -0.064, 0.192, 0.20, -0.24, 0, 0));
  cockpit.add(makeMesh(g.playerDashCowling, mat.carbonFiber, 0, 0.162, 0.50, -0.25, 0, 0));
  cockpit.add(makeMesh(g.playerHudStrip, mat.hudGlow, 0, 0.178, 0.47, -0.48, 0, 0));
  cockpit.add(makeMesh(g.playerHoloPane, mat.holoGlass, 0, 0.218, 0.51, -0.24, 0, 0));
  cockpit.add(makeMesh(g.playerSideConsole, mat.hudGlow, 0.086, 0.176, 0.36));
  cockpit.add(makeMesh(g.playerSideConsole, mat.hudGlow, -0.086, 0.176, 0.36));

  const canopyMesh = makeMesh(g.playerCanopy, mat.canopyGlass);
  canopyMesh.name = 'canopy_glass';
  cockpit.add(canopyMesh);
  cockpit.add(makeMesh(g.playerCanopyBowAft, mat.titanium, 0, 0.155, 0.04));
  cockpit.add(makeMesh(g.playerCanopyBow, mat.titanium, 0, 0.162, 0.26));
  cockpit.add(makeMesh(g.playerCanopyFrameFront, mat.titanium, 0, 0.138, 0.54));
  group.add(cockpit);

  // Swept-back dihedral delta wings + beveled carbon-fiber leading edges + wingtip twin laser cannons
  let navPortLight = null;
  let navStarboardLight = null;

  for (const side of [1, -1]) {
    const wingGroup = new THREE.Group();
    wingGroup.name = side === 1 ? 'wing_port' : 'wing_starboard';
    wingGroup.position.set(side * 0.24, -0.14, 0);
    wingGroup.rotation.z = side * 0.065; // Sleek upward dihedral cant

    wingGroup.add(makeMesh(side === 1 ? g.playerWingR : g.playerWingL, mat.ceramic));
    wingGroup.add(makeMesh(side === 1 ? g.playerStrakeR : g.playerStrakeL, mat.carbonFiber));
    wingGroup.add(makeMesh(side === 1 ? g.playerWingStripeR : g.playerWingStripeL, accent.paint, 0, 0.036, 0));
    wingGroup.add(makeMesh(side === 1 ? g.playerElevonR : g.playerElevonL, mat.ceramicShade, 0, -0.005, 0));

    // Underwing low-profile auxiliary sensor/hardpoint pylon
    const auxPod = new THREE.Group();
    auxPod.position.set(side * 0.26, -0.068, 0.02);
    auxPod.add(makeMesh(g.playerAuxPylon, mat.gunmetal, 0, 0.025, 0));
    auxPod.add(makeMesh(g.playerAuxSensor, mat.titanium, 0, -0.015, 0.06));
    wingGroup.add(auxPod);

    // Wingtip twin laser cannon assembly with perforated heat-sink shrouds + navigation lights
    const tipAssembly = new THREE.Group();
    tipAssembly.position.set(side * 0.90, 0.0, -0.46);
    tipAssembly.rotation.z = -side * 0.065; // Keep cannon barrels level with fuselage horizon
    tipAssembly.add(makeMesh(g.playerWingtipPod, mat.gunmetal));

    // Twin stacked laser cannon barrels with radial heat-sink cooling shroud rings
    for (const yOff of [0.024, -0.024]) {
      tipAssembly.add(makeMesh(g.playerLaserBarrel, mat.brushedSteel, side * 0.018, yOff, 0.36));
      for (const rz of [0.22, 0.29, 0.36, 0.43]) {
        tipAssembly.add(makeMesh(g.playerHeatSinkRing, mat.titanium, side * 0.018, yOff, rz));
      }
      const muzzle = makeMesh(g.playerCannonMuzzle, accent.glow, side * 0.018, yOff, 0.58);
      tipAssembly.add(muzzle);
      weaponMuzzles.push(muzzle);
    }
    tipAssembly.add(makeMesh(g.playerHeatSinkRail, mat.carbonFiber, side * 0.044, 0, 0.33));

    // Subtle wingtip navigation lights: port red (+X), starboard green (-X), aft white strobe
    const navLight = makeMesh(
      g.playerNavLens,
      side === 1 ? mat.navRed : mat.navGreen,
      side * 0.056,
      0,
      0.06
    );
    tipAssembly.add(navLight);
    if (side === 1) navPortLight = navLight;
    else navStarboardLight = navLight;

    const tipStrobe = makeMesh(g.playerStrobeLens, mat.navWhite, 0, 0, -0.27);
    tipAssembly.add(tipStrobe);
    strobes.push(tipStrobe);

    wingGroup.add(tipAssembly);
    group.add(wingGroup);
  }

  // Dual canted vertical tail stabilizers with carbon-fiber leading edges
  for (const side of [1, -1]) {
    const finGroup = new THREE.Group();
    finGroup.position.set(side * 0.36, 0.08, 0);
    finGroup.rotation.z = -side * 0.44;
    finGroup.add(makeMesh(g.playerTailFin, mat.ceramicShade));
    finGroup.add(makeMesh(g.playerTailEdge, mat.carbonFiber));
    finGroup.add(makeMesh(g.playerTailCap, accent.paint, 0, 0.345, -0.88, 0.06, 0, 0));
    const tailStrobe = makeMesh(g.playerStrobeLens, mat.navWhite, 0, 0.35, -1.00);
    finGroup.add(tailStrobe);
    strobes.push(tailStrobe);
    group.add(finGroup);
  }

  // Twin gimbaled vectoring ion engine nacelles centered at x = ±0.28, y = -0.26, z = -0.95
  for (const side of [1, -1]) {
    const nacelle = new THREE.Group();
    nacelle.name = side === 1 ? 'engine_nacelle_port' : 'engine_nacelle_starboard';
    nacelle.position.set(side * 0.28, -0.26, -0.52);

    nacelle.add(makeMesh(g.playerNacelleCowl, mat.gunmetal, 0, 0, 0));
    nacelle.add(makeMesh(g.playerShoulderFairing, mat.ceramic, side * 0.03, 0.13, 0.04));

    // Carbon-fiber forward intake cowl + splitter vane
    nacelle.add(makeMesh(g.playerIntakeLip, mat.carbonFiber, 0, 0.02, 0.50));
    nacelle.add(makeMesh(g.playerIntakeDark, mat.darkInterior, 0, 0.02, 0.58));
    nacelle.add(makeMesh(g.playerIntakeSplitter, mat.titanium, 0, 0.02, 0.56));

    // Multi-ring gimbaled vectoring nozzle centered at z = -0.95 in ship space
    const nozzleZ = -0.43; // world local z = -0.52 - 0.43 = -0.95
    nacelle.add(makeMesh(g.playerGimbalRing, mat.brushedSteel, 0, 0, nozzleZ + 0.06));
    nacelle.add(makeMesh(g.playerNozzleRing, mat.titanium, 0, 0, nozzleZ - 0.03));

    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * Math.PI * 2;
      const petal = makeMesh(
        g.playerNozzlePetal,
        i % 2 === 0 ? mat.gunmetal : mat.titanium,
        Math.cos(a) * 0.132,
        Math.sin(a) * 0.132,
        nozzleZ - 0.10
      );
      petal.rotation.z = a + Math.PI / 2;
      petal.rotation.x = 0.09 * Math.sin(a);
      nacelle.add(petal);
    }

    // Glowing cyan inner plasma core + magnetic containment ring right at z = -0.95
    const liner = makeMesh(g.playerExhaustLiner, mat.exhaustCyan, 0, 0, nozzleZ - 0.05);
    nacelle.add(liner);
    const coreDisk = makeMesh(g.playerExhaustBellDisk, mat.exhaustCore, 0, 0, nozzleZ + 0.02, 0, Math.PI, 0);
    nacelle.add(coreDisk);
    nacelle.add(makeMesh(g.playerExhaustCoreRing, mat.exhaustCyan, 0, 0, nozzleZ - 0.02));
    thrusterNozzles.push(coreDisk);

    group.add(nacelle);
  }

  // ---- Articulated 3-Point Retractable Landing Gear ----
  let setLandingGear = () => {};
  let gearGroup = null;
  const result = { group, setLandingGear, gearValue: 0 };

  if (withLandingGear) {
    gearGroup = new THREE.Group();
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
    const noseBrace = createStrutMesh([0, -0.16, 0], [0, 0.0, -0.14], g.unitThinStrut, mat.brushedSteel);
    nosePivot.add(noseBrace);

    const nosePistonGroup = new THREE.Group();
    nosePistonGroup.add(makeMesh(g.gearNosePiston, mat.brushedSteel, 0, -0.11, 0));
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
      const sideBrace = createStrutMesh([0, -0.20, 0], [-side * 0.14, 0.0, 0.0], g.unitThinStrut, mat.brushedSteel);
      pivot.add(sideBrace);

      const pistonGroup = new THREE.Group();
      pistonGroup.add(makeMesh(g.gearMainPiston, mat.brushedSteel, 0, -0.145, 0));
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
      // Piston slides from retracted (-0.01) to extended (-0.116) -> pad sole bottom = -0.680
      nosePistonGroup.position.y = -0.01 - extend * 0.106;
      nosePadGroup.rotation.x = -noseAngle;

      for (const u of mainUnits) {
        u.door.rotation.z = u.side * doorOpen * 1.48;
        // Main legs fold forward cleanly under wings when retracted
        const mainAngle = (1 - deploy) * 1.50;
        u.pivot.rotation.x = mainAngle;
        // Piston slides from retracted (-0.02) to extended (-0.183) -> pad sole bottom = -0.680
        u.pistonGroup.position.y = -0.02 - extend * 0.163;
        u.padGroup.rotation.x = -mainAngle;
      }
    };

    result.setLandingGear = setLandingGear;
    setLandingGear(0);
  }

  group.userData = {
    shipClass: 'valkyrie',
    forwardAxis: new THREE.Vector3(0, 0, 1),
    canopyMesh,
    weaponMuzzles,
    thrusterNozzles,
    navLights: { port: navPortLight, starboard: navStarboardLight, strobes },
    landingGearGroup: gearGroup,
  };

  return result;
}

// ---------------------------------------------------------------------------
// 2. Hostile Enemy Interceptor: Wraith-class Twin-Boom Obsidian Raider (+Z nose, +Y top)
// ---------------------------------------------------------------------------

export function buildEnemyShipModel() {
  const mat = getSharedMaterials();
  const g = getSharedGeometries();

  const group = new THREE.Group();
  group.name = 'enemy_interceptor';

  const weaponMuzzles = [];
  const thrusterNozzles = [];

  // Central stealth command pod + matte carbon-fiber dorsal shroud + spine vent
  group.add(makeMesh(g.enemyFuselage, mat.obsidian));
  group.add(makeMesh(g.enemyDorsalCap, mat.enemyCarbon, 0, 0.205, 0));
  group.add(makeMesh(g.enemySpineVent, mat.darkInterior, 0, 0.228, -0.46));

  // Hooded armored brow cowl overhanging the glowing red cyclops optical sensor visor
  group.add(makeMesh(g.enemyBrowCowl, mat.enemyCarbon, 0, 0.168, 0.72, 0.22, 0, 0));
  group.add(makeMesh(g.enemyVisorHousing, mat.darkInterior, 0, 0.118, 0.78, 0.18, 0, 0));
  const visorBand = makeMesh(g.enemyVisorBand, mat.enemyVisor, 0, 0.112, 0.86, 0.20, 0, 0);
  visorBand.name = 'cyclops_visor';
  group.add(visorBand);
  const cyclopsEye = makeMesh(g.enemyCyclopsEye, mat.enemyExhaustCore, 0, 0.100, 0.94);
  cyclopsEye.scale.set(1.25, 0.72, 0.85);
  group.add(cyclopsEye);

  // Armored bridges linking central pod to twin angular outrigger booms
  group.add(makeMesh(g.enemyBoomBridgeR, mat.obsidian, 0, -0.01, 0));
  group.add(makeMesh(g.enemyBoomBridgeL, mat.obsidian, 0, -0.01, 0));

  // Twin angular stealth booms with recessed crimson plasma reactor vents, canted tail fins & ion thrusters
  for (const side of [1, -1]) {
    const boom = new THREE.Group();
    boom.name = side === 1 ? 'stealth_boom_port' : 'stealth_boom_starboard';
    boom.position.set(side * 0.48, -0.01, 0);

    boom.add(makeMesh(g.enemyBoomHull, mat.obsidian));

    // Recessed crimson plasma reactor vent along outer boom flank with angled armor louvers
    const ventGroup = new THREE.Group();
    ventGroup.position.set(side * 0.155, 0.01, -0.26);
    ventGroup.add(makeMesh(g.enemyFlankVentBox, mat.darkInterior));
    ventGroup.add(makeMesh(g.enemyFlankVentCore, mat.enemyExhaustOuter, side * 0.010, 0, 0));
    for (let i = 0; i < 5; i += 1) {
      ventGroup.add(
        makeMesh(g.enemyFlankVentLouver, mat.enemyCarbon, side * 0.016, 0, -0.24 + i * 0.12, 0, side * 0.24, 0)
      );
    }
    boom.add(ventGroup);

    // Dorsal plasma exhaust heat-vent slot on boom deck
    boom.add(makeMesh(g.enemyDeckVent, mat.enemyExhaustOuter, 0, 0.145, -0.70));

    // Canted outward stealth tail fin mounted on each boom
    const boomFin = new THREE.Group();
    boomFin.position.set(side * 0.04, 0.11, 0);
    boomFin.rotation.z = -side * 0.42;
    boomFin.add(makeMesh(g.enemyBoomFin, mat.enemyCarbon));
    boomFin.add(makeMesh(g.enemyBoomFinEdge, mat.enemyCrimson));
    boom.add(boomFin);

    // Twin under-slung plasma autocannon pods beneath each boom
    const pod = new THREE.Group();
    pod.position.set(0, -0.175, 0.08);
    pod.add(makeMesh(g.enemyCannonPod, mat.enemySlate, 0, 0, 0));
    pod.add(makeMesh(g.enemyCannonRail, mat.enemyCarbon, 0, 0.030, 0.50));
    pod.add(makeMesh(g.enemyCannonRail, mat.enemyCarbon, 0, -0.030, 0.50));
    pod.add(makeMesh(g.enemyCannonCore, mat.enemyVisor, 0, 0, 0.46));
    pod.add(makeMesh(g.enemyCannonCollar, mat.obsidian, 0, 0, 0.36));
    pod.add(makeMesh(g.enemyCannonCollar, mat.obsidian, 0, 0, 0.56));
    const muzzle = makeMesh(g.enemyCannonRing, mat.enemyExhaustCore, 0, 0, 0.76);
    pod.add(muzzle);
    weaponMuzzles.push(muzzle);
    boom.add(pod);

    // Rear crimson-orange ion thruster with angular hexagonal stealth shroud
    const thruster = new THREE.Group();
    thruster.position.set(0, 0, -1.14);
    thruster.add(makeMesh(g.enemyThrusterShroud, mat.enemySlate));
    thruster.add(makeMesh(g.enemyThrusterOuter, mat.enemyExhaustOuter, 0, 0, -0.08));
    const core = makeMesh(g.enemyThrusterCore, mat.enemyExhaustCore, 0, 0, -0.07, 0, Math.PI, 0);
    thruster.add(core);
    thrusterNozzles.push(core);
    boom.add(thruster);

    group.add(boom);
  }

  // Beveled forward-swept razor attack wings (~2.64 wingspan) + crimson leading edge trim
  const upperR = makeMesh(g.enemyUpperBladeR, mat.obsidian, 0, 0.05, 0);
  upperR.rotation.z = 0.08;
  group.add(upperR);
  const upperL = makeMesh(g.enemyUpperBladeL, mat.obsidian, 0, 0.05, 0);
  upperL.rotation.z = -0.08;
  group.add(upperL);

  const trimR = makeMesh(g.enemyBladeTrimR, mat.enemyCrimson, 0, 0.082, 0);
  trimR.rotation.z = 0.08;
  group.add(trimR);
  const trimL = makeMesh(g.enemyBladeTrimL, mat.enemyCrimson, 0, 0.082, 0);
  trimL.rotation.z = -0.08;
  group.add(trimL);

  const lowerR = makeMesh(g.enemyLowerBladeR, mat.enemySlate, 0, -0.11, 0);
  lowerR.rotation.z = -0.18;
  group.add(lowerR);
  const lowerL = makeMesh(g.enemyLowerBladeL, mat.enemySlate, 0, -0.11, 0);
  lowerL.rotation.z = 0.18;
  group.add(lowerL);

  // Low-profile central dorsal stealth crest
  group.add(makeMesh(g.enemyDorsalFin, mat.enemyCarbon, 0, 0.19, 0));

  group.userData = {
    shipClass: 'wraith',
    forwardAxis: new THREE.Vector3(0, 0, 1),
    visorMesh: visorBand,
    weaponMuzzles,
    thrusterNozzles,
  };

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
