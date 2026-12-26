import { THREE } from '@enable3d/phaser-extension';
import { bayAngle } from './base';
import {
  computeBaseOrbitPosition,
  createBaseOrbitState,
  findGoverningBody,
  stepBaseOrbit,
} from './baseOrbit';
import {
  BASE_EXTERIOR_SCALE,
  BaseView,
  CONSOLE_RADIUS,
  buildAstronaut,
} from './BaseView';
import { GALAXY_LAYOUT } from './galaxy';
import {
  PLANET_DEFS,
  anyTangent,
  glideOnSphere,
  planetGround,
  planetLocalToWorldDir,
  syncPlanetOrbitsToTime,
} from './planets';
import { buildSpaceStationModel } from './SpaceModels';

const UP = new THREE.Vector3(0, 1, 0);

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function easeInOutCubic(t) {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutCubic(t) {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function findPlanet(id, fallbackIndex = 0) {
  return PLANET_DEFS.find((p) => p.id === id) || PLANET_DEFS[fallbackIndex] || PLANET_DEFS[0];
}

function findRingedPlanet() {
  return (
    PLANET_DEFS.find((p) => p.systemId === 'sys-solis' && p.ring) ||
    PLANET_DEFS.find((p) => p.ring) ||
    PLANET_DEFS[3] ||
    PLANET_DEFS[0]
  );
}

/**
 * Picks a deterministic sunlit dry high-ground local direction on `planetDef`.
 */
function pickSunlitRidgeLocalDir(planetDef, preferHigh = true) {
  const sun = planetDef.sunPosition || { x: 0, y: 0, z: 0 };
  const toSun = new THREE.Vector3(
    sun.x - planetDef.position.x,
    sun.y - planetDef.position.y,
    sun.z - planetDef.position.z
  );
  if (toSun.lengthSq() < 1e-4) toSun.set(0.6, 0.5, 0.6);
  toSun.normalize();

  // Convert approximate sun direction to planet-local frame
  const a = -(planetDef.spinAngle || 0);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const localSun = new THREE.Vector3(
    toSun.x * cos + toSun.z * sin,
    toSun.y,
    -toSun.x * sin + toSun.z * cos
  ).normalize();

  const tanA = anyTangent(localSun);
  const t1 = new THREE.Vector3(tanA.x, tanA.y, tanA.z).normalize();
  const t2 = new THREE.Vector3().crossVectors(localSun, t1).normalize();

  let bestDir = localSun.clone();
  let bestScore = -Infinity;

  for (let i = 0; i < 40; i += 1) {
    const phi = (i / 40) * Math.PI * 2;
    const tilt = 0.14 + (i % 5) * 0.13;
    const cand = localSun
      .clone()
      .multiplyScalar(Math.cos(tilt))
      .addScaledVector(t1, Math.sin(tilt) * Math.cos(phi))
      .addScaledVector(t2, Math.sin(tilt) * Math.sin(phi))
      .normalize();
    const h = planetGround(planetDef, cand);
    const dryMargin = h - planetDef.water;
    if (dryMargin < 0.45) continue;
    const sunDot = cand.dot(localSun);
    const score = sunDot * 1.4 + (preferHigh ? dryMargin * 1.3 : -Math.abs(dryMargin - 1.1));
    if (score > bestScore) {
      bestScore = score;
      bestDir = cand;
    }
  }
  return bestDir;
}

function pickNightRidgeLocalDir(planetDef, preferHigh = true, targetSunDot = -0.45) {
  const sun = planetDef.sunPosition || { x: 0, y: 0, z: 0 };
  const toSun = new THREE.Vector3(
    sun.x - planetDef.position.x,
    sun.y - planetDef.position.y,
    sun.z - planetDef.position.z
  );
  if (toSun.lengthSq() < 1e-4) toSun.set(0.6, 0.5, 0.6);
  toSun.normalize();

  const a = -(planetDef.spinAngle || 0);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const localSun = new THREE.Vector3(
    toSun.x * cos + toSun.z * sin,
    toSun.y,
    -toSun.x * sin + toSun.z * cos
  ).normalize();

  const antiSun = localSun.clone().negate();
  const tanA = anyTangent(antiSun);
  const t1 = new THREE.Vector3(tanA.x, tanA.y, tanA.z).normalize();
  const t2 = new THREE.Vector3().crossVectors(antiSun, t1).normalize();

  let bestDir = antiSun.clone();
  let bestScore = -Infinity;

  for (let i = 0; i < 48; i += 1) {
    const phi = (i / 48) * Math.PI * 2;
    const tilt = 0.25 + (i % 6) * 0.24;
    const cand = antiSun
      .clone()
      .multiplyScalar(Math.cos(tilt))
      .addScaledVector(t1, Math.sin(tilt) * Math.cos(phi))
      .addScaledVector(t2, Math.sin(tilt) * Math.sin(phi))
      .normalize();
    const h = planetGround(planetDef, cand);
    const dryMargin = h - planetDef.water;
    if (dryMargin < 0.45) continue;
    const sunDot = cand.dot(localSun);
    const sunScore = -Math.abs(sunDot - targetSunDot) * 2.4;
    const score = sunScore + (preferHigh ? dryMargin * 1.15 : -Math.abs(dryMargin - 1.0));
    if (score > bestScore) {
      bestScore = score;
      bestDir = cand;
    }
  }
  return bestDir;
}

function buildProceduralRockGeo(seed) {
  let s = seed >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.attributes.position;
  const bumps = Array.from({ length: 8 }, () => [
    new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
    rand() * 0.9 - 0.45,
  ]);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 1) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 0.9 + Math.sin(v.x * 31 + v.y * 53 + v.z * 19) * 0.1;
    for (const [dir, h] of bumps) r += h * Math.max(0, v.dot(dir)) ** 3;
    p.setXYZ(i, v.x * r, v.y * r, v.z * r);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Default-off deterministic cinematic director for capturing the NostrSpace showcase demo.
 */
export class DemoDirector {
  constructor(scene) {
    this.scene = scene;
    this.active = false;
    this.shot = null;
    this.elapsed = 0;
    this.clockMs = 10000;
    this.baseOrbitTime = 12;

    this.showcaseStation = null;
    this.stationRing = null;
    this.demoEnemies = [];
    this.demoOutpost = null;
    this._apocRocks = [];

    // Shot-specific state
    this._state = {};
    this._vA = new THREE.Vector3();
    this._vB = new THREE.Vector3();
    this._vC = new THREE.Vector3();
    this._vD = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._fwd = new THREE.Vector3(0, 0, 1);
    this._right = new THREE.Vector3(1, 0, 0);
    this._mat = new THREE.Matrix4();
    this._quat = new THREE.Quaternion();
  }

  start() {
    const { scene } = this;
    this.active = true;
    scene.inLobby = true;
    scene.docked = false;
    scene.uiBlocked = true;

    // Hide player UI sprites and guide line for clean cinematic framing
    if (scene.playerNameSprite) scene.playerNameSprite.visible = false;
    if (scene.playerAvatarCircle) scene.playerAvatarCircle.visible = false;
    if (scene.headingLine) scene.headingLine.visible = false;
    if (scene.reentryMesh) scene.reentryMesh.visible = false;

    // Sync planetary orbits to a clean deterministic epoch
    syncPlanetOrbitsToTime(this.baseOrbitTime);

    // Spawn 1 showcase orbital space station near Orunia if none exist yet
    this._ensureShowcaseStation();

    // Ensure deterministic showcase enemies exist for combat & turret shots
    this._ensureShowcaseEnemies();

    // Default to opening galaxy shot
    this.setupShot('galaxy');
  }

  _ensureShowcaseStation() {
    const { scene } = this;
    if (this.showcaseStation) return this.showcaseStation;

    const existingBases = Object.values(scene.profiles || {});
    if (existingBases.length > 0) {
      this.showcaseStation = existingBases[0];
      this.stationRing = existingBases[0].userData?.stationRing || null;
      return this.showcaseStation;
    }

    const orunia = findPlanet('orunia', 0);
    const sun = orunia.sunPosition || GALAXY_LAYOUT.systems[0].position;
    const toSun = new THREE.Vector3(
      sun.x - orunia.position.x,
      sun.y - orunia.position.y,
      sun.z - orunia.position.z
    ).normalize();
    const side = new THREE.Vector3().crossVectors(UP, toSun).normalize();

    const stationRoot = new THREE.Group();
    stationRoot.name = 'demo_orbital_station';

    const exterior = new THREE.Group();
    exterior.scale.setScalar(BASE_EXTERIOR_SCALE * 1.25);
    stationRoot.add(exterior);

    const built = buildSpaceStationModel({ accentHex: 0xa78bfa });
    exterior.add(built.group);

    // Orbital defense ring
    const defenseRingGeo = new THREE.TorusGeometry(6.2, 0.14, 8, 40);
    const defenseRingMat = new THREE.MeshBasicMaterial({
      color: 0xa78bfa,
      transparent: true,
      opacity: 0.45,
    });
    const defenseRing = new THREE.Mesh(defenseRingGeo, defenseRingMat);
    defenseRing.rotation.x = Math.PI / 2;
    exterior.add(defenseRing);

    const orbitDist = orunia.atmoRadius + 24;
    stationRoot.position.set(
      orunia.position.x + toSun.x * orbitDist * 0.72 + side.x * orbitDist * 0.68,
      orunia.position.y + 8,
      orunia.position.z + toSun.z * orbitDist * 0.72 + side.z * orbitDist * 0.68
    );

    stationRoot.userData = {
      pubkey: 'demo_station',
      name: 'Nostr Citadel',
      stationRing: built.ringGroup,
      defenseRingMat,
    };

    scene.third.scene.add(stationRoot);
    this.showcaseStation = stationRoot;
    this.stationRing = built.ringGroup;
    return stationRoot;
  }

  _ensureShowcaseEnemies() {
    const { scene } = this;
    const desired = 4;
    for (let i = this.demoEnemies.length; i < desired; i += 1) {
      const id = `demo_enemy_${i}`;
      let enemy = scene.enemies.get(id);
      if (!enemy) {
        enemy = scene.createEnemy({
          id,
          author: `Interceptor-${i + 1}`,
          note: 'Hostile wing on intercept vector.',
          position: { x: 9000 + i * 20, y: 9000, z: 9000 },
          hp: 999,
        });
        // Hide floating nameplate & ring clutter for cinematic shots
        enemy.mesh.traverse((child) => {
          if (child.isSprite) child.visible = false;
        });
        if (enemy.beaconRing) enemy.beaconRing.visible = false;
      }
      this.demoEnemies.push(enemy);
    }
    return this.demoEnemies;
  }

  _hideEnemies() {
    for (let i = 0; i < this.demoEnemies.length; i += 1) {
      const e = this.demoEnemies[i];
      if (!e) continue;
      e.mesh.visible = false;
      e.mesh.position.set(9000 + i * 20, 9000, 9000);
    }
  }

  _clearTransients() {
    const { scene } = this;
    for (const p of scene.projectiles) {
      scene.third.scene.remove(p.mesh);
    }
    scene.projectiles.length = 0;

    for (const pt of scene.particles) {
      scene.third.scene.remove(pt.mesh);
    }
    scene.particles.length = 0;

    if (scene.planetTurret?.active) {
      scene.planetTurret.leave(scene.third.scene);
    }
    if (scene.planetWalk?.active) {
      scene.planetWalk.leave(scene.third.scene);
    }
    scene.wildlife?.clear();

    if (this._apocRocks && this._apocRocks.length > 0) {
      for (const rock of this._apocRocks) {
        scene.third.scene.remove(rock.mesh);
        rock.mesh.geometry?.dispose?.();
        rock.mesh.material?.dispose?.();
      }
      this._apocRocks.length = 0;
    }

    if (this._demoBaseView) {
      this._demoBaseView.closeRoom();
      if (this._demoBaseAstronaut?.root) {
        this._demoBaseView.base.remove(this._demoBaseAstronaut.root);
      }
      if (this._demoBaseLight) {
        this._demoBaseView.base.remove(this._demoBaseLight);
        this._demoBaseLight = null;
      }
      scene.third.scene.remove(this._demoBaseView.base);
      this._demoBaseView = null;
      this._demoBaseAstronaut = null;
    }

    if (this.showcaseStation) {
      this.showcaseStation.rotation.set(0, 0, 0);
      if (this.showcaseStation.userData?.defenseRingMat) {
        this.showcaseStation.userData.defenseRingMat.color.setHex(0xa78bfa);
        this.showcaseStation.userData.defenseRingMat.opacity = 0.45;
      }
    }

    if (scene.reentryMesh) {
      scene.reentryMesh.visible = false;
    }
    if (scene.playerShipModel?.setLandingGear) {
      scene.playerShipModel.setLandingGear(0);
    }
    if (scene.playerNameSprite) scene.playerNameSprite.visible = false;
    if (scene.playerAvatarCircle) scene.playerAvatarCircle.visible = false;
    if (scene.headingLine) scene.headingLine.visible = false;
  }

  _setThrusters(intensity, boost = false) {
    const plumes = this.scene.thrusterPlumes || [];
    const pulse = 0.92 + 0.14 * Math.sin(this.elapsed * 32);
    for (const p of plumes) {
      p.mesh.visible = intensity > 0.02;
      if (!p.mesh.visible) continue;
      const len = (0.7 + intensity * 1.9) * pulse;
      const rad = (0.85 + intensity * 0.45) * (0.95 + 0.08 * Math.cos(this.elapsed * 26));
      p.mesh.scale.set(rad, rad, len);
      p.mat.opacity = Math.min(0.95, 0.25 + intensity * 0.7);
      p.mat.color.setHex(boost ? 0x7df9ff : 0x38f9d7);
    }
  }

  _orientShipAlong(pos, forward, upVec, bankRad = 0) {
    const { scene } = this;
    const f = this._fwd.copy(forward).normalize();
    const u = this._up.copy(upVec).normalize();
    const r = this._right.crossVectors(u, f);
    if (r.lengthSq() < 1e-6) {
      r.set(1, 0, 0);
    } else {
      r.normalize();
    }
    const trueUp = this._vD.crossVectors(f, r).normalize();
    this._mat.makeBasis(r, trueUp, f);
    this._quat.setFromRotationMatrix(this._mat);

    scene.syncParkedShipTransform(pos, this._quat);
    if (scene.shipPivot) {
      scene.shipPivot.visible = true;
      scene.shipPivot.rotation.set(0, 0, bankRad);
    }
  }

  _orientMeshAlong(mesh, pos, forward, upVec, bankRad = 0) {
    mesh.position.copy(pos);
    const f = this._fwd.copy(forward).normalize();
    const u = this._up.copy(upVec).normalize();
    const r = this._right.crossVectors(u, f);
    if (r.lengthSq() < 1e-6) r.set(1, 0, 0);
    else r.normalize();
    const trueUp = this._vD.crossVectors(f, r).normalize();
    this._mat.makeBasis(r, trueUp, f);
    mesh.quaternion.setFromRotationMatrix(this._mat);
    if (bankRad) {
      mesh.rotateZ(bankRad);
    }
  }

  _spawnDemoProjectile({ owner, origin, direction, speed, lifetimeMs = 2400, noGravity = true }) {
    const { scene } = this;
    scene.spawnProjectile({
      owner,
      origin,
      direction,
      speed,
      damage: 0,
      lifetimeMs,
      noGravity,
    });
    const proj = scene.projectiles[scene.projectiles.length - 1];
    if (proj) {
      proj.expiresAt = this.clockMs + lifetimeMs;
    }
  }

  _spawnReentrySpark(pos, backDir, rightDir, heat) {
    const { scene } = this;
    const sparkMat = new THREE.MeshBasicMaterial({
      color: heat > 0.6 ? 0xfef08a : 0xff8c38,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparkMesh = new THREE.Mesh(scene._particleGeo, sparkMat);
    const jitterA = Math.sin(this.elapsed * 97 + scene.particles.length * 1.7) * 0.22;
    const jitterB = Math.cos(this.elapsed * 83 + scene.particles.length * 2.3) * 0.18;
    sparkMesh.position
      .copy(pos)
      .addScaledVector(rightDir, jitterA)
      .addScaledVector(UP, jitterB * 0.6);
    sparkMesh.scale.setScalar(0.085);
    scene.third.scene.add(sparkMesh);
    scene.particles.push({
      mesh: sparkMesh,
      mat: sparkMat,
      velocity: backDir
        .clone()
        .multiplyScalar(5.5 + heat * 9.5)
        .addScaledVector(rightDir, jitterA * 6),
      life: 0.34,
      maxLife: 0.34,
      baseScale: 0.085,
    });
  }

  setupShot(name) {
    const { scene } = this;
    const cam = scene.third.camera;
    this.elapsed = 0;
    this.shot = name;
    this._state = {};
    this._clearTransients();
    this._hideEnemies();
    syncPlanetOrbitsToTime(this.baseOrbitTime);

    cam.up.set(0, 1, 0);
    if (cam.isPerspectiveCamera) {
      cam.fov = 56;
      cam.near = 0.08;
      cam.far = Math.max(cam.far || 1000, 9600);
      cam.updateProjectionMatrix();
    }

    if (name === 'galaxy') {
      if (scene.shipPivot) scene.shipPivot.visible = false;
      this._setThrusters(0);
      this._state.core = GALAXY_LAYOUT.blackHoles[0].position;
    } else if (name === 'starship') {
      const solis = GALAXY_LAYOUT.systems[0];
      const ringed = findRingedPlanet();
      const sunPos = new THREE.Vector3(solis.position.x, solis.position.y, solis.position.z);
      const planetPos = new THREE.Vector3(ringed.position.x, ringed.position.y, ringed.position.z);
      const fromSun = new THREE.Vector3().subVectors(planetPos, sunPos).normalize();
      const tangent = new THREE.Vector3().crossVectors(UP, fromSun).normalize();

      // Anchor flight corridor near the ringed planet with Solis Prime blazing behind it
      const anchor = planetPos
        .clone()
        .addScaledVector(fromSun, ringed.radius * 2.45)
        .addScaledVector(tangent, -ringed.radius * 1.15)
        .add(new THREE.Vector3(0, ringed.radius * 0.42, 0));

      this._state = {
        sunPos,
        planetPos,
        fromSun,
        tangent,
        anchor,
        lastSpark: 0,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 52;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'combat') {
      const station = this._ensureShowcaseStation();
      const orunia = findPlanet('orunia', 0);
      const sun = orunia.sunPosition || GALAXY_LAYOUT.systems[0].position;
      const toSun = new THREE.Vector3(
        sun.x - orunia.position.x,
        sun.y - orunia.position.y,
        sun.z - orunia.position.z
      ).normalize();
      const side = new THREE.Vector3().crossVectors(UP, toSun).normalize();

      const orbitDist = orunia.atmoRadius + 24;
      station.position.set(
        orunia.position.x + toSun.x * orbitDist * 0.72 + side.x * orbitDist * 0.68,
        orunia.position.y + 8,
        orunia.position.z + toSun.z * orbitDist * 0.72 + side.z * orbitDist * 0.68
      );
      station.visible = true;

      const enemies = this._ensureShowcaseEnemies();
      for (let i = 0; i < 3; i += 1) {
        enemies[i].mesh.visible = true;
      }

      this._state = {
        center: station.position.clone(),
        toSun,
        side,
        nextPlayerFire: 0.25,
        nextStationFire: 0.45,
        nextEnemyFire: 0.65,
        didBoom: false,
      };
    } else if (name === 'reentry') {
      const orunia = findPlanet('orunia', 0);
      const ridgeDir = pickSunlitRidgeLocalDir(orunia, true);
      const tangentObj = anyTangent(ridgeDir);
      const ridgeFwd = new THREE.Vector3(tangentObj.x, tangentObj.y, tangentObj.z).normalize();

      this._state = {
        planet: orunia,
        localDir: ridgeDir,
        localFwd: ridgeFwd,
        lastSpark: 0,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 54;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'planet') {
      const veldor = findPlanet('veldor', 1);
      const astDir = pickSunlitRidgeLocalDir(veldor, false);
      const tObj = anyTangent(astDir);
      const tan = new THREE.Vector3(tObj.x, tObj.y, tObj.z).normalize();
      const shipDir = astDir.clone();
      glideOnSphere(shipDir, tan, -3.6, veldor.radius);

      scene.planetWalk.enterAtSpot(veldor, astDir, shipDir, 0.54, scene.third.scene);
      scene.planetWalk.forward.copy(tan);
      scene.planetWalk.pitch = 0.08;
      scene.planetWalk.syncTransform();

      // Park player starship nearby with landing gear deployed
      if (scene.playerShipModel?.setLandingGear) {
        scene.playerShipModel.setLandingGear(1);
      }
      this._setThrusters(0);
      const parked = scene.planetWalk.getParkedShipTransform(this._vA, this._quat);
      scene.syncParkedShipTransform(parked.position, parked.quaternion);
      if (scene.shipPivot) scene.shipPivot.visible = true;

      // Seed biome wildlife across Veldor
      const syntheticEvents = [
        { id: 'demo_w1', kind: 30023, pubkey: 'demo_pub_1' },
        { id: 'demo_w2', kind: 9735, pubkey: 'demo_pub_2' },
        { id: 'demo_w3', kind: 1984, pubkey: 'demo_pub_3' },
        { id: 'demo_w4', kind: 30023, pubkey: 'demo_pub_4' },
        { id: 'demo_w5', kind: 1984, pubkey: 'demo_pub_5' },
      ];
      scene.wildlife?.setActivePlanet(veldor, syntheticEvents, scene.planetWalk.up);

      this._state = {
        planet: veldor,
        nextFire: 1.15,
      };
    } else if (name === 'turret') {
      const orunia = findPlanet('orunia', 0);
      const outpostDir = pickSunlitRidgeLocalDir(orunia, true);

      const outpost = scene.placePlanetBase(
        'demo_outpost',
        { content: JSON.stringify({ name: 'Nostr Outpost' }) },
        orunia,
        outpostDir,
        [3, 2, 3, 2]
      );
      if (outpost.label) outpost.label.visible = false;
      this.demoOutpost = outpost;

      if (scene.shipPivot) scene.shipPivot.visible = false;
      this._setThrusters(0);

      scene.planetTurret.enter(outpost, cam, scene.third.scene);
      scene.planetTurret.yaw = -0.32;
      scene.planetTurret.pitch = 0.28;
      scene.planetTurret.update(0, cam);

      const enemies = this._ensureShowcaseEnemies();
      for (let i = 0; i < 3; i += 1) {
        enemies[i].mesh.visible = true;
      }

      this._state = {
        planet: orunia,
        outpost,
        nextFire: 0.42,
        didSkyBoom: false,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 60;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'outro') {
      if (scene.shipPivot) scene.shipPivot.visible = false;
      this._setThrusters(0);
      const solis = GALAXY_LAYOUT.systems[0];
      const ringed = findRingedPlanet();
      this._state = {
        core: new THREE.Vector3(
          GALAXY_LAYOUT.blackHoles[0].position.x,
          GALAXY_LAYOUT.blackHoles[0].position.y,
          GALAXY_LAYOUT.blackHoles[0].position.z
        ),
        sunPos: new THREE.Vector3(solis.position.x, solis.position.y, solis.position.z),
        ringedPos: new THREE.Vector3(ringed.position.x, ringed.position.y, ringed.position.z),
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 58;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'blackhole_doom') {
      const coreBh = GALAXY_LAYOUT.blackHoles[0];
      const corePos = new THREE.Vector3(coreBh.position.x, coreBh.position.y, coreBh.position.z);
      this._state = {
        corePos,
        horizonR: coreBh.horizonRadius || 32,
        destroyed: false,
        nextSpark: 0.2,
        boomPos: null,
        camAtBoom: null,
      };
      scene.playerShipModel?.setLandingGear(0);
      this._setThrusters(1, true);
      if (scene.shipPivot) scene.shipPivot.visible = true;
      if (cam.isPerspectiveCamera) {
        cam.fov = 60;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'apoc_void') {
      if (scene.shipPivot) scene.shipPivot.visible = false;
      this._setThrusters(0);
      const rogueBh = GALAXY_LAYOUT.blackHoles[1] || GALAXY_LAYOUT.blackHoles[0];
      const bhPos = new THREE.Vector3(
        rogueBh.position.x,
        rogueBh.position.y,
        rogueBh.position.z
      );
      const blueStars = GALAXY_LAYOUT.systems.filter(
        (s) => s.starClass === 'O' || s.starClass === 'B'
      );
      let nearStar = blueStars[0] || GALAXY_LAYOUT.systems[0];
      let bestDistSq = Infinity;
      for (const s of blueStars) {
        const d2 =
          (s.position.x - bhPos.x) ** 2 +
          (s.position.y - bhPos.y) ** 2 +
          (s.position.z - bhPos.z) ** 2;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          nearStar = s;
        }
      }
      const starPos = new THREE.Vector3(
        nearStar.position.x,
        nearStar.position.y,
        nearStar.position.z
      );
      const toStar = new THREE.Vector3().subVectors(starPos, bhPos).normalize();
      const side = new THREE.Vector3().crossVectors(UP, toStar).normalize();
      this._state = {
        bhPos,
        horizonR: rogueBh.horizonRadius || 21.5,
        starPos,
        toStar,
        side,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 58;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'apoc_volcanic') {
      const planet =
        PLANET_DEFS.find((p) => p.palette?.name === 'Volcanic') ||
        PLANET_DEFS.find((p) => p.palette?.name === 'Rust') ||
        PLANET_DEFS[1] ||
        PLANET_DEFS[0];
      // Pick dramatic terminator ridge so the star rises over the volcanic horizon
      const startLocalDir = pickNightRidgeLocalDir(planet, true, 0.22);
      const sun = planet.sunPosition || { x: 0, y: 0, z: 0 };
      const toSunWorld = new THREE.Vector3(
        sun.x - planet.position.x,
        sun.y - planet.position.y,
        sun.z - planet.position.z
      ).normalize();
      const a = -(planet.spinAngle || 0);
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const localSun = new THREE.Vector3(
        toSunWorld.x * cos + toSunWorld.z * sin,
        toSunWorld.y,
        -toSunWorld.x * sin + toSunWorld.z * cos
      ).normalize();

      // Fly away from the star along the planet tangent so a front-3/4 look-back camera frames the rising star
      const awaySun = localSun.clone().negate();
      awaySun.addScaledVector(startLocalDir, -awaySun.dot(startLocalDir));
      if (awaySun.lengthSq() < 1e-4) {
        const tObj = anyTangent(startLocalDir);
        awaySun.set(tObj.x, tObj.y, tObj.z);
      }
      awaySun.normalize();

      scene.playerShipModel?.setLandingGear(0);
      this._setThrusters(1.0, true);
      if (scene.shipPivot) scene.shipPivot.visible = true;

      this._state = {
        planet,
        localDir: startLocalDir.clone(),
        localFwd: awaySun,
        curDir: startLocalDir.clone(),
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 56;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'apoc_ambush') {
      const warmStar =
        GALAXY_LAYOUT.systems.find((s) => s.starClass === 'K' || s.starClass === 'M') ||
        GALAXY_LAYOUT.systems[0];
      const starPos = new THREE.Vector3(
        warmStar.position.x,
        warmStar.position.y,
        warmStar.position.z
      );
      const corePos = new THREE.Vector3(
        GALAXY_LAYOUT.blackHoles[0].position.x,
        GALAXY_LAYOUT.blackHoles[0].position.y,
        GALAXY_LAYOUT.blackHoles[0].position.z
      );
      const dirFromStar = new THREE.Vector3().subVectors(corePos, starPos).normalize();
      const corridorFwd = new THREE.Vector3().crossVectors(UP, dirFromStar).normalize();
      const corridorRight = new THREE.Vector3().crossVectors(corridorFwd, UP).normalize();
      const origin = starPos
        .clone()
        .addScaledVector(dirFromStar, (warmStar.sunRadius || 42) * 3.8 + 70)
        .add(new THREE.Vector3(0, 14, 0));

      // Spawn 10 temporary dark procedural rock meshes lining a tight canyon corridor
      const rockSpecs = [
        { along: 8, lat: -3.2, y: 0.9, r: 1.85, shatterAt: null },
        { along: 15, lat: 3.0, y: -0.7, r: 2.15, shatterAt: 1.35 },
        { along: 22, lat: -2.8, y: 1.6, r: 1.65, shatterAt: null },
        { along: 28, lat: 3.6, y: 1.1, r: 2.45, shatterAt: null },
        { along: 34, lat: -3.4, y: -1.1, r: 2.25, shatterAt: 2.55 },
        { along: 41, lat: 2.7, y: 0.4, r: 1.9, shatterAt: null },
        { along: 47, lat: -3.1, y: 1.8, r: 2.55, shatterAt: null },
        { along: 53, lat: 2.9, y: -0.8, r: 2.05, shatterAt: 3.65 },
        { along: 60, lat: -3.5, y: 0.5, r: 2.35, shatterAt: null },
        { along: 67, lat: 3.2, y: 1.3, r: 2.1, shatterAt: null },
      ];

      for (let i = 0; i < rockSpecs.length; i += 1) {
        const spec = rockSpecs[i];
        const geo = buildProceduralRockGeo(9101 + i * 317);
        const mat = new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? 0x2a2730 : 0x3a2e2c,
          roughness: 0.88,
          metalness: 0.16,
          flatShading: true,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.scale.setScalar(spec.r);
        mesh.position
          .copy(origin)
          .addScaledVector(corridorFwd, spec.along)
          .addScaledVector(corridorRight, spec.lat)
          .addScaledVector(UP, spec.y);
        mesh.rotation.set(i * 0.7, i * 1.1, i * 0.4);
        scene.third.scene.add(mesh);
        this._apocRocks.push({
          mesh,
          spinX: (i % 2 === 0 ? 1 : -1) * (0.28 + (i % 3) * 0.14),
          spinY: (i % 3 === 0 ? -1 : 1) * (0.22 + (i % 4) * 0.11),
          shatterAt: spec.shatterAt,
          shattered: false,
        });
      }

      const enemies = this._ensureShowcaseEnemies();
      for (let i = 0; i < 4; i += 1) {
        enemies[i].mesh.visible = true;
      }

      scene.playerShipModel?.setLandingGear(0);
      this._setThrusters(1.0, true);
      if (scene.shipPivot) scene.shipPivot.visible = true;

      this._state = {
        origin,
        corridorFwd,
        corridorRight,
        nextEnemyFire: 0.35,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 60;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'apoc_glacier_night') {
      const planet =
        PLANET_DEFS.find((p) => p.id === 'lumwen') ||
        PLANET_DEFS.find((p) => p.palette?.name === 'Glacier' || p.palette?.name === 'Amethyst') ||
        PLANET_DEFS[2] ||
        PLANET_DEFS[0];
      const astDir = pickNightRidgeLocalDir(planet, true, -0.48);
      const tObj = anyTangent(astDir);
      const tan = new THREE.Vector3(tObj.x, tObj.y, tObj.z).normalize();
      const sideTan = new THREE.Vector3().crossVectors(astDir, tan).normalize();

      // Park ship slightly behind & to the side so both astronaut and glowing ship + cyan beacon stay in frame
      const shipDir = astDir.clone();
      glideOnSphere(shipDir, tan, -2.4, planet.radius);
      glideOnSphere(shipDir, sideTan, 2.8, planet.radius);

      scene.planetWalk.enterAtSpot(planet, astDir, shipDir, 0.56, scene.third.scene);
      scene.planetWalk.forward.copy(tan);
      scene.planetWalk.pitch = 0.06;
      scene.planetWalk.syncTransform();

      if (scene.playerShipModel?.setLandingGear) {
        scene.playerShipModel.setLandingGear(1);
      }
      this._setThrusters(0);
      const parked = scene.planetWalk.getParkedShipTransform(this._vA, this._quat);
      scene.syncParkedShipTransform(parked.position, parked.quaternion);
      if (scene.shipPivot) scene.shipPivot.visible = true;

      this._state = {
        planet,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 56;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'apoc_predators') {
      const planet =
        PLANET_DEFS.find(
          (p) =>
            (p.palette?.name === 'Amethyst' || p.palette?.name === 'Rust') && p.id !== 'veldor'
        ) ||
        PLANET_DEFS.find((p) => p.palette?.name === 'Rust') ||
        PLANET_DEFS[1] ||
        PLANET_DEFS[0];
      const outpostDir = pickNightRidgeLocalDir(planet, true, -0.42);
      const tObj = anyTangent(outpostDir);
      const slopeFwd = new THREE.Vector3(tObj.x, tObj.y, tObj.z).normalize();
      const slopeRight = new THREE.Vector3().crossVectors(outpostDir, slopeFwd).normalize();

      const outpost = scene.placePlanetBase(
        'demo_apoc_outpost',
        { content: JSON.stringify({ name: 'Blackwatch Outpost' }) },
        planet,
        outpostDir,
        [2, 2, 2, 2, 0, 0]
      );
      if (outpost.label) outpost.label.visible = false;
      this.demoOutpost = outpost;

      // Position astronaut ~6 u down-ridge from the outpost, facing outward down the slope
      const astDir = outpostDir.clone();
      glideOnSphere(astDir, slopeFwd, 6.0, planet.radius);
      const shipDir = outpostDir.clone();
      glideOnSphere(shipDir, slopeRight, -4.4, planet.radius);

      scene.planetWalk.enterAtSpot(planet, astDir, shipDir, 0.52, scene.third.scene);
      scene.planetWalk.forward.copy(slopeFwd);
      scene.planetWalk.pitch = -0.04;
      scene.planetWalk.syncTransform();

      if (scene.playerShipModel?.setLandingGear) {
        scene.playerShipModel.setLandingGear(1);
      }
      this._setThrusters(0);
      const parked = scene.planetWalk.getParkedShipTransform(this._vA, this._quat);
      scene.syncParkedShipTransform(parked.position, parked.quaternion);
      if (scene.shipPivot) scene.shipPivot.visible = true;

      // Seed 5 hostile predators (kind: 1984) arranged down-slope charging up toward the astronaut
      if (scene.wildlife) {
        scene.wildlife.clear();
        scene.wildlife.planet = planet;
        const predSpread = [
          { ahead: 7.4, lat: -2.4 },
          { ahead: 8.6, lat: 2.1 },
          { ahead: 9.8, lat: -0.4 },
          { ahead: 11.2, lat: -3.2 },
          { ahead: 11.8, lat: 2.9 },
        ];
        for (let i = 0; i < predSpread.length; i += 1) {
          const ev = { id: `apoc_pred_${i}`, kind: 1984, pubkey: `apoc_pred_pk_${i}` };
          const c = scene.wildlife.spawnFromNostrEvent(ev, astDir, true);
          if (c) {
            const pDir = astDir.clone();
            glideOnSphere(pDir, slopeFwd, predSpread[i].ahead, planet.radius);
            glideOnSphere(pDir, slopeRight, predSpread[i].lat, planet.radius);
            c.up.x = pDir.x;
            c.up.y = pDir.y;
            c.up.z = pDir.z;
            // Point predator straight back up the slope toward the astronaut
            const back = new THREE.Vector3()
              .subVectors(astDir, pDir)
              .addScaledVector(pDir, -(astDir.dot(pDir) - 1));
            if (back.lengthSq() > 1e-6) {
              back.normalize();
              c.forward.x = back.x;
              c.forward.y = back.y;
              c.forward.z = back.z;
            }
          }
        }
        scene.wildlife.update(0, this.clockMs, {
          playerPos: scene.planetWalk.worldPos,
          playerAlive: true,
        });
      }

      this._state = {
        planet,
        outpost,
        nextPlayerFire: 0.38,
        nextTurretFire: 0.55,
        nextBoom: 1.55,
        boomCount: 0,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 58;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'apoc_station_siege') {
      const station = this._ensureShowcaseStation();
      const giantStar =
        GALAXY_LAYOUT.systems.find((s) => s.starClass === 'O' || s.starClass === 'B') ||
        GALAXY_LAYOUT.systems[0];
      const starPos = new THREE.Vector3(
        giantStar.position.x,
        giantStar.position.y,
        giantStar.position.z
      );
      const corePos = new THREE.Vector3(
        GALAXY_LAYOUT.blackHoles[0].position.x,
        GALAXY_LAYOUT.blackHoles[0].position.y,
        GALAXY_LAYOUT.blackHoles[0].position.z
      );
      const toStar = new THREE.Vector3().subVectors(starPos, corePos).normalize();
      const side = new THREE.Vector3().crossVectors(UP, toStar).normalize();

      // Stage station in deep space with the giant star & distant galaxy blazing behind it
      station.position
        .copy(starPos)
        .addScaledVector(toStar, -((giantStar.sunRadius || 55) * 2.8 + 40))
        .addScaledVector(side, 48)
        .add(new THREE.Vector3(0, 16, 0));
      station.visible = true;

      const enemies = this._ensureShowcaseEnemies();
      for (let i = 0; i < 4; i += 1) {
        enemies[i].mesh.visible = true;
      }

      scene.playerShipModel?.setLandingGear(0);
      this._setThrusters(1.0, true);
      if (scene.shipPivot) scene.shipPivot.visible = true;

      this._state = {
        center: station.position.clone(),
        starPos,
        corePos,
        toStar,
        side,
        nextStationFire: 0.18,
        nextEnemyFire: 0.34,
        didBoomA: false,
        didBoomB: false,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 58;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'orbit_planet_crash') {
      // Act 1: Player drops a space base way too close to Orunia's atmosphere -> falls & crashes at t=6.15s
      const planet = findPlanet('orunia', 0);
      const sun = planet.sunPosition || GALAXY_LAYOUT.systems[0].position;
      const toSun = new THREE.Vector3(
        sun.x - planet.position.x,
        sun.y - planet.position.y,
        sun.z - planet.position.z
      ).normalize();
      const side = new THREE.Vector3().crossVectors(UP, toSun).normalize();
      const deployDir = toSun.clone().multiplyScalar(0.74).addScaledVector(side, 0.56).addScaledVector(UP, 0.36).normalize();

      const station = this._ensureShowcaseStation();
      station.visible = false;
      station.rotation.set(0, 0, 0);

      // Start inside unsafe margin (atmoRadius + 3.2 < minSafeOrbit = atmoRadius + 6)
      const deployRadius = planet.atmoRadius + 2.4;
      const deployPos = new THREE.Vector3(
        planet.position.x + deployDir.x * deployRadius,
        planet.position.y + deployDir.y * deployRadius,
        planet.position.z + deployDir.z * deployRadius
      );

      scene.playerShipModel?.setLandingGear(0);
      if (scene.shipPivot) scene.shipPivot.visible = true;

      this._state = {
        planet,
        deployDir,
        side,
        toSun,
        deployPos,
        station,
        deployed: false,
        crashed: false,
        orbit: null,
        lastSpark: 0,
        crashPos: deployPos.clone(),
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 54;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'orbit_planet_stable') {
      // Act 2: Player places a base at safe altitude around a ringed planet -> locks into smooth 3D orbit
      const planet = findRingedPlanet();
      const sun = planet.sunPosition || GALAXY_LAYOUT.systems[0].position;
      const toSun = new THREE.Vector3(
        sun.x - planet.position.x,
        sun.y - planet.position.y,
        sun.z - planet.position.z
      ).normalize();
      const side = new THREE.Vector3().crossVectors(UP, toSun).normalize();
      const deployDir = toSun.clone().multiplyScalar(0.68).addScaledVector(side, 0.65).addScaledVector(UP, 0.34).normalize();

      const station = this._ensureShowcaseStation();
      station.visible = false;
      station.rotation.set(0, 0, 0);

      const safeRadius = planet.atmoRadius + 15.5;
      const deployPos = new THREE.Vector3(
        planet.position.x + deployDir.x * safeRadius,
        planet.position.y + deployDir.y * safeRadius,
        planet.position.z + deployDir.z * safeRadius
      );

      scene.playerShipModel?.setLandingGear(0);
      if (scene.shipPivot) scene.shipPivot.visible = true;

      this._state = {
        planet,
        deployDir,
        side,
        toSun,
        deployPos,
        station,
        deployed: false,
        orbit: null,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 52;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'orbit_base_upgrade') {
      // Act 3: Astronaut walks inside the orbiting space base upgrading turret bays, then exterior barrage!
      if (this.showcaseStation) this.showcaseStation.visible = false;
      if (scene.shipPivot) scene.shipPivot.visible = false;
      this._setThrusters(0);

      const planet = findRingedPlanet();
      const sun = planet.sunPosition || GALAXY_LAYOUT.systems[0].position;
      const toSun = new THREE.Vector3(
        sun.x - planet.position.x,
        sun.y - planet.position.y,
        sun.z - planet.position.z
      ).normalize();
      const side = new THREE.Vector3().crossVectors(UP, toSun).normalize();

      const baseGroup = new THREE.Group();
      baseGroup.name = 'demo_upgrade_base';
      const exterior = new THREE.Group();
      exterior.scale.setScalar(BASE_EXTERIOR_SCALE * 1.2);
      const built = buildSpaceStationModel({ accentHex: 0xa78bfa });
      exterior.add(built.group);
      const defenseRing = new THREE.Mesh(
        new THREE.TorusGeometry(6.2, 0.14, 8, 40),
        new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.45 })
      );
      defenseRing.rotation.x = Math.PI / 2;
      exterior.add(defenseRing);
      baseGroup.add(exterior);

      const orbitDist = planet.atmoRadius + 19;
      baseGroup.position.set(
        planet.position.x + toSun.x * orbitDist * 0.62 + side.x * orbitDist * 0.72,
        planet.position.y + 8,
        planet.position.z + toSun.z * orbitDist * 0.62 + side.z * orbitDist * 0.72
      );
      // Orient bay 0 (+Z) toward the ringed planet so the planet fills the panoramic window!
      const toPlanet = new THREE.Vector3().subVectors(planet.position, baseGroup.position);
      const faceYaw = Math.atan2(toPlanet.x, toPlanet.z);
      baseGroup.rotation.set(0, faceYaw, 0);

      const view = new BaseView(baseGroup, exterior);
      view.setBays([0, 0, 0, 0, 0, 0]);
      view.openRoom();

      const astro = buildAstronaut(0.56);
      baseGroup.add(astro.root);

      const deckLight = new THREE.PointLight(0x93c5fd, 2.2, 18);
      deckLight.position.set(0, 3.1, 0);
      baseGroup.add(deckLight);

      scene.third.scene.add(baseGroup);
      this._demoBaseView = view;
      this._demoBaseAstronaut = astro;
      this._demoBaseLight = deckLight;

      const enemies = this._ensureShowcaseEnemies();
      for (let i = 0; i < 3; i += 1) {
        enemies[i].mesh.visible = false;
      }

      this._state = {
        planet,
        baseGroup,
        view,
        astro,
        ringGroup: built.ringGroup,
        upgradeStep: 0,
        switchedExterior: false,
        nextFire: 4.85,
        didKillBoom: false,
        toSun,
        side,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 60;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'orbit_star_plunge') {
      // Act 4: Astronaut INSIDE a space base plunging straight into a blazing star -> detonation at t=8.15s (30.65s global)
      if (this.showcaseStation) this.showcaseStation.visible = false;
      if (scene.shipPivot) scene.shipPivot.visible = false;
      this._setThrusters(0);

      // Pick a massive warm golden-orange/red blazing star so "Solar Inferno" reads immediately
      const warmStars = GALAXY_LAYOUT.systems.filter((s) => {
        const c = s.color || s.coronaColor || 0;
        const r = (c >> 16) & 255;
        const b = c & 255;
        return r > b + 40;
      });
      const starPool = warmStars.length > 0 ? warmStars : GALAXY_LAYOUT.systems;
      const giantStar =
        starPool.reduce(
          (best, s) => ((s.sunRadius || 0) > (best?.sunRadius || 0) ? s : best),
          starPool[0]
        ) || GALAXY_LAYOUT.systems[0];
      const starPos = new THREE.Vector3(giantStar.position.x, giantStar.position.y, giantStar.position.z);
      const sunRadius = giantStar.sunRadius || 56;

      const baseGroup = new THREE.Group();
      baseGroup.name = 'demo_star_plunge_base';
      const exterior = new THREE.Group();
      exterior.scale.setScalar(BASE_EXTERIOR_SCALE * 1.2);
      const built = buildSpaceStationModel({ accentHex: 0xf97316 });
      exterior.add(built.group);
      baseGroup.add(exterior);

      const approachDir = new THREE.Vector3(0.84, 0.22, 0.49).normalize();
      const startDist = sunRadius * 2.25;
      baseGroup.position.copy(starPos).addScaledVector(approachDir, startDist);

      // Orient bay 0 (+Z) directly toward the blazing star so it fills the main panoramic window!
      const toStar = new THREE.Vector3().subVectors(starPos, baseGroup.position).normalize();
      const baseYaw = Math.atan2(toStar.x, toStar.z);
      baseGroup.rotation.set(0, baseYaw, 0);

      const view = new BaseView(baseGroup, exterior);
      view.setBays([3, 2, 2, 2, 2, 3]);
      view.openRoom();

      const astro = buildAstronaut(0.06);
      astro.root.position.set(0.35, 0, 3.85);
      astro.root.rotation.y = 0.08;
      baseGroup.add(astro.root);

      const alertLight = new THREE.PointLight(0xff4500, 3.2, 22);
      alertLight.position.set(0, 3.0, 2.5);
      baseGroup.add(alertLight);

      scene.third.scene.add(baseGroup);
      this._demoBaseView = view;
      this._demoBaseAstronaut = astro;
      this._demoBaseLight = alertLight;

      this._state = {
        star: giantStar,
        starPos,
        sunRadius,
        approachDir,
        baseGroup,
        view,
        astro,
        alertLight,
        baseYaw,
        detonated: false,
        lastSpark: 0,
        boomPos: starPos.clone().addScaledVector(approachDir, sunRadius + 3.0),
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 62;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'echoes_docked_launch') {
      // Act 1: Ship physically docked at space base airlock collar -> undocks into orbit -> fires [X] Position Beacon!
      const planet = findRingedPlanet();
      const sun = planet.sunPosition || GALAXY_LAYOUT.systems[0].position;
      const toSun = new THREE.Vector3(
        sun.x - planet.position.x,
        sun.y - planet.position.y,
        sun.z - planet.position.z
      ).normalize();
      const side = new THREE.Vector3().crossVectors(UP, toSun).normalize();

      const station = this._ensureShowcaseStation();
      station.visible = true;
      station.rotation.set(0, 0, 0);
      const orbitDist = planet.atmoRadius + 16;
      station.position.set(
        planet.position.x + toSun.x * orbitDist * 0.65 + side.x * orbitDist * 0.72,
        planet.position.y + 6.5,
        planet.position.z + toSun.z * orbitDist * 0.65 + side.z * orbitDist * 0.72
      );
      const gov = findGoverningBody(station.position, { planets: [planet], stars: [], blackHoles: [] });
      const orbit = createBaseOrbitState(station.position, gov);
      orbit.orbitSpeed *= 2.1;

      if (scene.shipPivot) scene.shipPivot.visible = true;
      scene.playerShipModel?.setLandingGear?.(1);
      this._setThrusters(0, false);

      this._state = {
        planet,
        station,
        orbit,
        undocked: false,
        beaconFired: false,
        beaconRings: [],
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 52;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'echoes_star_heat') {
      // Act 2: Ship slingshotting around a blazing star corona (heat sparks!) + Newtonian orbiting asteroids
      if (this.showcaseStation) this.showcaseStation.visible = false;
      const warmStars = GALAXY_LAYOUT.systems.filter((s) => {
        const c = s.color || s.coronaColor || 0;
        return ((c >> 16) & 255) > (c & 255) + 40;
      });
      const star = (warmStars[0] || GALAXY_LAYOUT.systems[0]);
      const starPos = new THREE.Vector3(star.position.x, star.position.y, star.position.z);
      const sunRadius = star.sunRadius || 48;

      if (scene.shipPivot) scene.shipPivot.visible = true;
      scene.playerShipModel?.setLandingGear?.(0);

      // Spawn 3 dramatic asteroid boulders curving through the star's gravity well
      this._apocRocks = this._apocRocks || [];
      const rockGeo = new THREE.DodecahedronGeometry(1, 1);
      const rockMat = new THREE.MeshStandardMaterial({
        color: 0x6b5b4f,
        roughness: 0.92,
        metalness: 0.12,
        flatShading: true,
      });
      const rocks = [];
      for (let i = 0; i < 3; i += 1) {
        const m = new THREE.Mesh(rockGeo, rockMat);
        const s = 1.6 + i * 0.7;
        m.scale.setScalar(s);
        scene.third.scene.add(m);
        const entry = { mesh: m, radius: s, angleOffset: -0.35 + i * 0.32, radOffset: 8 + i * 7, yOff: (i - 1) * 5 };
        this._apocRocks.push(entry);
        rocks.push(entry);
      }

      this._state = {
        star,
        starPos,
        sunRadius,
        rocks,
        lastSpark: 0,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 56;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'echoes_dark_raiders') {
      // Act 3: Kind 6 enemy raiders emerging from the DARK SIDE of a planet & shooting an armed space base's turrets!
      const planet = findPlanet('orunia', 0);
      const sun = planet.sunPosition || GALAXY_LAYOUT.systems[0].position;
      const awayFromSun = new THREE.Vector3(
        planet.position.x - sun.x,
        planet.position.y - sun.y,
        planet.position.z - sun.z
      ).normalize();
      const side = new THREE.Vector3().crossVectors(UP, awayFromSun).normalize();

      const station = this._ensureShowcaseStation();
      station.visible = true;
      station.rotation.set(0, 0, 0);
      const stDist = planet.atmoRadius + 20;
      station.position.set(
        planet.position.x + awayFromSun.x * stDist + side.x * 12,
        planet.position.y + 7,
        planet.position.z + awayFromSun.z * stDist + side.z * 12
      );

      const enemies = this._ensureShowcaseEnemies();
      for (let i = 0; i < 4; i += 1) enemies[i].mesh.visible = true;

      if (scene.shipPivot) scene.shipPivot.visible = true;
      scene.playerShipModel?.setLandingGear?.(0);

      this._state = {
        planet,
        awayFromSun,
        side,
        station,
        center: station.position.clone(),
        nextEnemyFire: 0.35,
        nextBaseFire: 0.65,
        didTurretSpark: false,
        didPlayerShot: false,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 56;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'echoes_space_turret') {
      // Act 4: First-person SPACE BASE DORSAL MACHINE GUN shredding incoming dark-side raiders!
      if (scene.shipPivot) scene.shipPivot.visible = false;
      this._setThrusters(0);

      const planet = findRingedPlanet();
      const sun = planet.sunPosition || GALAXY_LAYOUT.systems[0].position;
      const toSun = new THREE.Vector3(
        sun.x - planet.position.x,
        sun.y - planet.position.y,
        sun.z - planet.position.z
      ).normalize();
      const side = new THREE.Vector3().crossVectors(UP, toSun).normalize();

      const station = this._ensureShowcaseStation();
      station.visible = true;
      station.rotation.set(0, 0, 0);
      const stDist = planet.atmoRadius + 24;
      station.position.set(
        planet.position.x + toSun.x * stDist * 0.5 + side.x * stDist * 0.82,
        planet.position.y + 9,
        planet.position.z + toSun.z * stDist * 0.5 + side.z * stDist * 0.82
      );

      scene.planetTurret.enter(
        {
          isSpaceBase: true,
          baseObj: station,
          ownerName: 'Nostr Citadel',
          isOwn: true,
          pubkey: 'demo_station',
        },
        cam,
        scene.third.scene
      );
      // Aim generally toward the ringed planet & incoming raiders
      const toPlanet = new THREE.Vector3().subVectors(planet.position, station.position).normalize();
      scene.planetTurret.yaw = Math.atan2(-toPlanet.x, toPlanet.z);
      scene.planetTurret.pitch = 0.08;

      const enemies = this._ensureShowcaseEnemies();
      for (let i = 0; i < 3; i += 1) enemies[i].mesh.visible = true;

      this._state = {
        planet,
        station,
        toPlanet,
        side: new THREE.Vector3().crossVectors(UP, toPlanet).normalize(),
        nextGunFire: 0.25,
        nextEnemyFire: 0.8,
        killedLead: false,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 62;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'echoes_atmo_planet') {
      // Act 5: Atmospheric entry plasma rush -> astronaut battling Kind 7 predators on an alien world!
      if (this.showcaseStation) this.showcaseStation.visible = false;
      const planet = findPlanet('orunia', 0);
      const ridgeDir = pickSunlitRidgeLocalDir(planet, true);

      if (scene.shipPivot) scene.shipPivot.visible = true;
      scene.playerShipModel?.setLandingGear?.(1);

      this._state = {
        planet,
        ridgeDir,
        switchedToFoot: false,
        nextShot: 3.15,
        killedAlpha: false,
        lastSpark: 0,
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 58;
        cam.updateProjectionMatrix();
      }
    } else if (name === 'echoes_bh_plunge') {
      // Act 6: Astronaut INSIDE a space base falling straight into Cypher Core (Black Hole!) -> implosion at t=3.70s (33.20s global)
      if (this.showcaseStation) this.showcaseStation.visible = false;
      if (scene.shipPivot) scene.shipPivot.visible = false;
      this._setThrusters(0);

      const coreBh = GALAXY_LAYOUT.blackHoles[0];
      const bhPos = new THREE.Vector3(coreBh.position.x, coreBh.position.y, coreBh.position.z);
      const horizonR = coreBh.horizonRadius || 32;

      const baseGroup = new THREE.Group();
      baseGroup.name = 'demo_bh_plunge_base';
      const exterior = new THREE.Group();
      exterior.scale.setScalar(BASE_EXTERIOR_SCALE * 1.2);
      const built = buildSpaceStationModel({ accentHex: 0xc084fc });
      exterior.add(built.group);
      baseGroup.add(exterior);

      const approachDir = new THREE.Vector3(0.86, 0.24, 0.45).normalize();
      const startDist = horizonR * 3.1;
      baseGroup.position.copy(bhPos).addScaledVector(approachDir, startDist);

      const toBh = new THREE.Vector3().subVectors(bhPos, baseGroup.position).normalize();
      const baseYaw = Math.atan2(toBh.x, toBh.z);
      baseGroup.rotation.set(0, baseYaw, 0);

      const view = new BaseView(baseGroup, exterior);
      view.setBays([3, 3, 2, 2, 2, 3]);
      view.openRoom();

      const astro = buildAstronaut(0.76);
      astro.root.position.set(0.32, 0, 3.85);
      astro.root.rotation.y = 0.05;
      baseGroup.add(astro.root);

      const alertLight = new THREE.PointLight(0xd946ef, 5.0, 24);
      alertLight.position.set(0, 3.0, 2.4);
      baseGroup.add(alertLight);

      scene.third.scene.add(baseGroup);
      this._demoBaseView = view;
      this._demoBaseAstronaut = astro;
      this._demoBaseLight = alertLight;

      this._state = {
        bhPos,
        horizonR,
        approachDir,
        baseGroup,
        view,
        astro,
        alertLight,
        baseYaw,
        detonated: false,
        lastSpark: 0,
        boomPos: bhPos.clone().addScaledVector(approachDir, horizonR + 3.0),
      };
      if (cam.isPerspectiveCamera) {
        cam.fov = 62;
        cam.updateProjectionMatrix();
      }
    }

    // Immediately stage frame 0 so hi-res planets & sky dome initialize cleanly
    this.step(0);
  }

  step(dt = 1 / 60) {
    const safeDt = Number.isFinite(dt) && dt >= 0 ? dt : 1 / 60;
    this.elapsed += safeDt;
    this.clockMs += safeDt * 1000;

    const { scene } = this;
    const cam = scene.third.camera;

    // Keep orbital station habitation ring spinning smoothly
    if (this.stationRing) {
      this.stationRing.rotation.y += safeDt * 0.48;
    }

    // Run shot choreography before updating galaxy/planets so camera position is exact
    switch (this.shot) {
      case 'galaxy':
        this._stepGalaxy(safeDt, cam);
        break;
      case 'starship':
        this._stepStarship(safeDt, cam);
        break;
      case 'combat':
        this._stepCombat(safeDt, cam);
        break;
      case 'reentry':
        this._stepReentry(safeDt, cam);
        break;
      case 'planet':
        this._stepPlanet(safeDt, cam);
        break;
      case 'turret':
        this._stepTurret(safeDt, cam);
        break;
      case 'outro':
        this._stepOutro(safeDt, cam);
        break;
      case 'blackhole_doom':
        this._stepBlackHoleDoom(safeDt, cam);
        break;
      case 'apoc_void':
        this._stepApocVoid(safeDt, cam);
        break;
      case 'apoc_volcanic':
        this._stepApocVolcanic(safeDt, cam);
        break;
      case 'apoc_ambush':
        this._stepApocAmbush(safeDt, cam);
        break;
      case 'apoc_glacier_night':
        this._stepApocGlacierNight(safeDt, cam);
        break;
      case 'apoc_predators':
        this._stepApocPredators(safeDt, cam);
        break;
      case 'apoc_station_siege':
        this._stepApocStationSiege(safeDt, cam);
        break;
      case 'orbit_planet_crash':
        this._stepOrbitPlanetCrash(safeDt, cam);
        break;
      case 'orbit_planet_stable':
        this._stepOrbitPlanetStable(safeDt, cam);
        break;
      case 'orbit_base_upgrade':
        this._stepOrbitBaseUpgrade(safeDt, cam);
        break;
      case 'orbit_star_plunge':
        this._stepOrbitStarPlunge(safeDt, cam);
        break;
      case 'echoes_docked_launch':
        this._stepEchoesDockedLaunch(safeDt, cam);
        break;
      case 'echoes_star_heat':
        this._stepEchoesStarHeat(safeDt, cam);
        break;
      case 'echoes_dark_raiders':
        this._stepEchoesDarkRaiders(safeDt, cam);
        break;
      case 'echoes_space_turret':
        this._stepEchoesSpaceTurret(safeDt, cam);
        break;
      case 'echoes_atmo_planet':
        this._stepEchoesAtmoPlanet(safeDt, cam);
        break;
      case 'echoes_bh_plunge':
        this._stepEchoesBhPlunge(safeDt, cam);
        break;
      default:
        break;
    }

    // Update universe, planets, particles, and projectiles
    scene.galaxy?.update(safeDt, this.elapsed + 12, cam);
    // Keep planetary orbital clock gentle during surface/reentry/orbit-demo shots so framing stays rock-solid
    const planetDt =
      this.shot === 'reentry' ||
      this.shot === 'planet' ||
      this.shot === 'turret' ||
      this.shot === 'apoc_volcanic' ||
      this.shot === 'apoc_glacier_night' ||
      this.shot === 'apoc_predators' ||
      this.shot === 'orbit_planet_crash' ||
      this.shot === 'orbit_planet_stable' ||
      this.shot === 'orbit_base_upgrade' ||
      this.shot === 'echoes_docked_launch' ||
      this.shot === 'echoes_dark_raiders' ||
      this.shot === 'echoes_space_turret' ||
      this.shot === 'echoes_atmo_planet'
        ? safeDt * 0.15
        : safeDt;
    scene.planets?.update(planetDt, cam.position);

    if (this.demoOutpost && (this.shot === 'turret' || this.shot === 'apoc_predators')) {
      this.demoOutpost.syncToPlanet();
      if (this.shot === 'turret') {
        scene.planetTurret.update(0, cam);
      }
    }

    scene.updateParticles(safeDt);
    scene.updateProjectiles(safeDt, this.clockMs);

    // Render directly to the WebGL canvas for deterministic frame capture
    scene.third.renderer.render(scene.third.scene, cam);
  }

  _stepGalaxy(dt, cam) {
    const t = easeInOutCubic(this.elapsed / 4.6);
    const core = this._state.core || GALAXY_LAYOUT.blackHoles[0].position;

    const angle = -0.82 + t * 1.18;
    const radius = THREE.MathUtils.lerp(360, 195, t);
    const height = THREE.MathUtils.lerp(158, 44, t);

    cam.position.set(
      core.x + Math.cos(angle) * radius,
      core.y + height,
      core.z + Math.sin(angle) * radius
    );
    cam.up.set(0, 1, 0);
    cam.lookAt(
      core.x + Math.sin(t * Math.PI) * 16,
      core.y - 6 + t * 8,
      core.z
    );
  }

  _stepStarship(dt, cam) {
    const t = clamp01(this.elapsed / 4.6);
    const e = easeInOutCubic(t);
    const { anchor, tangent, fromSun, sunPos, planetPos } = this._state;

    // Graceful sweeping flight arc past the ringed planet & Solis Prime
    const along = THREE.MathUtils.lerp(-18, 22, e);
    const lateral = Math.sin(e * Math.PI) * 5.2;
    const vertical = Math.sin(e * Math.PI * 1.25) * 2.4;

    const shipPos = this._vA
      .copy(anchor)
      .addScaledVector(tangent, along)
      .addScaledVector(fromSun, lateral)
      .addScaledVector(UP, vertical);

    // Compute smooth forward tangent vector
    const eNext = easeInOutCubic(clamp01((this.elapsed + 0.04) / 4.6));
    const along2 = THREE.MathUtils.lerp(-18, 22, eNext);
    const lat2 = Math.sin(eNext * Math.PI) * 5.2;
    const vert2 = Math.sin(eNext * Math.PI * 1.25) * 2.4;
    const nextPos = this._vB
      .copy(anchor)
      .addScaledVector(tangent, along2)
      .addScaledVector(fromSun, lat2)
      .addScaledVector(UP, vert2);

    const forward = nextPos.sub(shipPos);
    if (forward.lengthSq() < 1e-6) forward.copy(tangent);
    forward.normalize();

    const bank = Math.sin(t * Math.PI * 1.65) * 0.48 - 0.16;
    this._orientShipAlong(shipPos, forward, UP, bank);
    this._setThrusters(1.0, true);

    // Dynamic hero camera orbiting from front-3/4 low angle to sleek rear-3/4 chase
    // framing both the starship foreground and the ringed planet + Solis Prime behind!
    const shipRight = new THREE.Vector3().crossVectors(forward, UP).normalize();
    const orbitAngle = THREE.MathUtils.lerp(0.68, 2.35, e);
    const camDist = THREE.MathUtils.lerp(1.38, 1.52, e);
    const camElev = THREE.MathUtils.lerp(-0.18, 0.34, e);

    cam.position
      .copy(shipPos)
      .addScaledVector(forward, Math.cos(orbitAngle) * camDist)
      .addScaledVector(shipRight, Math.sin(orbitAngle) * camDist)
      .addScaledVector(UP, camElev);

    // Bias lookAt slightly toward the backdrop planet/sun while keeping hero ship centered-right
    const midBackdrop = this._vC
      .copy(planetPos)
      .lerp(sunPos, 0.25)
      .sub(shipPos)
      .normalize();
    const lookTarget = shipPos.clone().addScaledVector(midBackdrop, 0.18);
    cam.up.set(0, 1, 0);
    cam.lookAt(lookTarget);
  }

  _stepCombat(dt, cam) {
    const t = clamp01(this.elapsed / 4.6);
    const e = easeInOutCubic(t);
    const { center, toSun, side } = this._state;
    const enemies = this.demoEnemies;

    // Player starship sweeps an aggressive banking arc around the orbital station
    const pAngle = -0.9 + t * 1.45;
    const pRad = 7.4;
    const playerPos = this._vA
      .copy(center)
      .addScaledVector(side, Math.cos(pAngle) * pRad)
      .addScaledVector(toSun, Math.sin(pAngle) * pRad)
      .addScaledVector(UP, 1.1 + Math.sin(t * Math.PI * 2) * 1.3);

    const pAngleNext = pAngle + 0.05;
    const playerNext = this._vB
      .copy(center)
      .addScaledVector(side, Math.cos(pAngleNext) * pRad)
      .addScaledVector(toSun, Math.sin(pAngleNext) * pRad)
      .addScaledVector(UP, 1.1 + Math.sin((t + 0.02) * Math.PI * 2) * 1.3);
    const pFwd = playerNext.sub(playerPos).normalize();

    this._orientShipAlong(playerPos, pFwd, UP, 0.42);
    this._setThrusters(0.95, true);

    // 3 Enemy Interceptors swooping past the station & player
    const enemyConfigs = [
      { r: 9.2, speed: -1.65, phase: 0.4, yOff: 2.2, yAmp: 2.1 },
      { r: 11.4, speed: -1.35, phase: 2.2, yOff: -1.6, yAmp: 2.5 },
      { r: 8.6, speed: 1.55, phase: 3.9, yOff: 3.1, yAmp: 1.8 },
    ];

    for (let i = 0; i < 3; i += 1) {
      const enemy = enemies[i];
      if (!enemy) continue;
      const cfg = enemyConfigs[i];
      const ang = cfg.phase + this.elapsed * cfg.speed * 0.55;
      const ang2 = ang + cfg.speed * 0.04;

      const ePos = new THREE.Vector3()
        .copy(center)
        .addScaledVector(side, Math.cos(ang) * cfg.r)
        .addScaledVector(toSun, Math.sin(ang) * cfg.r)
        .addScaledVector(UP, cfg.yOff + Math.sin(ang * 1.4) * cfg.yAmp);

      const eNext = new THREE.Vector3()
        .copy(center)
        .addScaledVector(side, Math.cos(ang2) * cfg.r)
        .addScaledVector(toSun, Math.sin(ang2) * cfg.r)
        .addScaledVector(UP, cfg.yOff + Math.sin(ang2 * 1.4) * cfg.yAmp);

      const eFwd = eNext.sub(ePos).normalize();
      this._orientMeshAlong(enemy.mesh, ePos, eFwd, UP, cfg.speed > 0 ? -0.45 : 0.45);
    }

    // Deterministic laser salvos (player cyan, station purple, enemy crimson)
    if (this.elapsed >= this._state.nextPlayerFire) {
      this._state.nextPlayerFire += 0.28;
      const target = enemies[0]?.mesh?.position || center;
      const dir = new THREE.Vector3().subVectors(target, playerPos).normalize();
      const right = new THREE.Vector3().crossVectors(pFwd, UP).normalize();
      for (const s of [-0.12, 0.12]) {
        this._spawnDemoProjectile({
          owner: 'player',
          origin: playerPos.clone().addScaledVector(right, s).addScaledVector(pFwd, 0.35),
          direction: dir,
          speed: 58,
          lifetimeMs: 1600,
        });
      }
    }

    if (this.elapsed >= this._state.nextStationFire) {
      this._state.nextStationFire += 0.42;
      const target = enemies[1]?.mesh?.position || enemies[0]?.mesh?.position;
      if (target) {
        const origin = center.clone().add(new THREE.Vector3(0, 1.5, 0));
        const dir = new THREE.Vector3().subVectors(target, origin).normalize();
        this._spawnDemoProjectile({
          owner: 'base',
          origin,
          direction: dir,
          speed: 52,
          lifetimeMs: 1800,
        });
      }
    }

    if (this.elapsed >= this._state.nextEnemyFire) {
      this._state.nextEnemyFire += 0.52;
      const shooter = enemies[Math.floor(this.elapsed * 2) % 3];
      if (shooter) {
        const origin = shooter.mesh.position.clone();
        const dir = new THREE.Vector3().subVectors(center, origin).normalize();
        this._spawnDemoProjectile({
          owner: 'enemy',
          origin,
          direction: dir,
          speed: 44,
          lifetimeMs: 1800,
        });
      }
    }

    // Mid-shot fiery impact explosion near interceptor #0
    if (!this._state.didBoom && this.elapsed >= 2.55) {
      this._state.didBoom = true;
      const boomPos = enemies[0]?.mesh?.position?.clone() || center;
      this.scene.spawnExplosion(boomPos, 0xff9f1c, 22);
      this.scene.spawnExplosion(boomPos, 0x38f9d7, 12);
    }

    // Sweeping combat director camera framing the station, interceptors & player ship
    const camAng = THREE.MathUtils.lerp(-1.15, 0.45, e);
    const camDist = THREE.MathUtils.lerp(13.5, 10.2, e);
    cam.position
      .copy(center)
      .addScaledVector(side, Math.cos(camAng) * camDist)
      .addScaledVector(toSun, Math.sin(camAng) * camDist)
      .addScaledVector(UP, THREE.MathUtils.lerp(4.4, 2.2, e));

    cam.up.set(0, 1, 0);
    cam.lookAt(center.x, center.y + 0.4, center.z);
  }

  _stepReentry(dt, cam) {
    const { scene } = this;
    const { planet, localDir, localFwd } = this._state;
    const dur = 4.8;
    const t = clamp01(this.elapsed / dur);

    // Convert planet-local ridge frame to world space
    const wUpObj = planetLocalToWorldDir(planet, localDir);
    const wFwdObj = planetLocalToWorldDir(planet, localFwd);
    const wUp = new THREE.Vector3(wUpObj.x, wUpObj.y, wUpObj.z).normalize();
    const wFwd = new THREE.Vector3(wFwdObj.x, wFwdObj.y, wFwdObj.z).normalize();
    const wRight = new THREE.Vector3().crossVectors(wFwd, wUp).normalize();

    const groundR = planet.radius + planetGround(planet, localDir);
    const touchPos = new THREE.Vector3(
      planet.position.x + wUp.x * (groundR + 0.14),
      planet.position.y + wUp.y * (groundR + 0.14),
      planet.position.z + wUp.z * (groundR + 0.14)
    );

    // Smooth descent: fast atmospheric dive (0..2.3s), flare & hover (2.3..3.5s), gentle touchdown (3.5..4.8s)
    const descentT = easeOutCubic(clamp01(t / 0.88));
    const altitude = THREE.MathUtils.lerp(11.5, 0.0, descentT);
    const horizOffset = THREE.MathUtils.lerp(-13.5, 0.0, easeOutCubic(clamp01(t / 0.78)));

    const shipPos = touchPos
      .clone()
      .addScaledVector(wUp, altitude)
      .addScaledVector(wFwd, horizOffset);

    // Nose pitches down during fiery re-entry dive, then levels smoothly for touchdown
    const divePitch = THREE.MathUtils.lerp(-0.56, 0.0, smoothstep(0.32, 0.68, t));
    const shipFwd = wFwd
      .clone()
      .multiplyScalar(Math.cos(divePitch))
      .addScaledVector(wUp, Math.sin(divePitch))
      .normalize();

    this._orientShipAlong(shipPos, shipFwd, wUp, (1 - smoothstep(0.2, 0.65, t)) * 0.14);

    // Fiery plasma bow-shock shield & ember sparks during atmospheric entry (0..2.4s)
    const heat = (1 - smoothstep(0.28, 0.54, t)) * smoothstep(0.0, 0.08, t);
    if (scene.reentryMesh) {
      if (heat > 0.02) {
        scene.reentryMesh.visible = true;
        scene.reentryMesh.material.opacity = 0.28 + heat * 0.56;
        const pulse = 1 + Math.sin(this.elapsed * 28) * 0.05;
        scene.reentryMesh.scale.set(pulse, pulse, pulse);
        scene.reentryMesh.material.color.lerpColors(
          scene._reentryColorA,
          scene._reentryColorB,
          heat
        );
      } else {
        scene.reentryMesh.visible = false;
      }
    }

    if (heat > 0.12 && this.elapsed - this._state.lastSpark >= 0.032) {
      this._state.lastSpark = this.elapsed;
      const backDir = shipFwd.clone().negate();
      this._spawnReentrySpark(shipPos, backDir, wRight, heat);
      this._spawnReentrySpark(shipPos, backDir, wRight, heat * 0.85);
    }

    // Smooth 3-point hydraulic landing gear deployment (2.0s .. 3.5s)
    const gearT = smoothstep(0.42, 0.73, t);
    if (scene.playerShipModel?.setLandingGear) {
      scene.playerShipModel.setLandingGear(gearT);
    }

    // Thrusters throttle down softly upon touchdown
    const thrust = 1.0 - smoothstep(0.76, 0.96, t) * 0.88;
    this._setThrusters(thrust, heat > 0.3);

    // Dramatic close tracking camera showcasing plasma bow-shock -> gear deployment -> ridge touchdown
    const camSide = THREE.MathUtils.lerp(1.45, 1.18, easeInOutCubic(t));
    const camAhead = THREE.MathUtils.lerp(0.85, -0.55, easeInOutCubic(t));
    const camUp = THREE.MathUtils.lerp(0.22, 0.38, easeInOutCubic(t));

    cam.position
      .copy(shipPos)
      .addScaledVector(wRight, camSide)
      .addScaledVector(wFwd, camAhead)
      .addScaledVector(wUp, camUp);
    cam.up.copy(wUp);
    cam.lookAt(shipPos.clone().addScaledVector(wUp, -0.04));
  }

  _stepPlanet(dt, cam) {
    const { scene } = this;
    const t = clamp01(this.elapsed / 4.8);

    // Stride forward across Veldor's rusty hills, turning smoothly to sweep the horizon
    const walking = this.elapsed < 3.85;
    if (dt > 0) {
      scene.planetWalk.look(Math.sin(this.elapsed * 1.15) * 28 * dt, 0);
      scene.planetWalk.update(dt, {
        x: 0,
        z: walking ? 0.78 : 0,
        run: this.elapsed > 0.4 && this.elapsed < 2.2,
        jump: false,
      });
    }

    // Keep parked ship anchored on the ground with landing gear down
    const parked = scene.planetWalk.getParkedShipTransform(this._vA, this._quat);
    scene.syncParkedShipTransform(parked.position, parked.quaternion);

    // Animate biome wildlife on Veldor
    scene.wildlife?.update(dt, this.clockMs, {
      playerPos: scene.planetWalk.worldPos,
      playerAlive: false,
    });

    // Cinematic low over-the-shoulder angle that tilts gently skyward to reveal
    // the rusty-amber atmospheric sky dome, black hole, sibling planets & stars overhead
    const wUp = scene.planetWalk._worldUp;
    const wFwd = scene.planetWalk._worldForward;
    const wRight = this._right.crossVectors(wFwd, wUp).normalize();

    const orbitOffset = THREE.MathUtils.lerp(-0.45, 0.55, easeInOutCubic(t));
    cam.position
      .copy(scene.planetWalk.worldPos)
      .addScaledVector(wUp, THREE.MathUtils.lerp(0.62, 0.52, t))
      .addScaledVector(wRight, 0.42 + orbitOffset * 0.45)
      .addScaledVector(wFwd, -1.55);

    const skyLift = THREE.MathUtils.lerp(0.35, 3.6, smoothstep(0.25, 0.92, t));
    const lookTarget = scene.planetWalk.worldPos
      .clone()
      .addScaledVector(wFwd, 12)
      .addScaledVector(wUp, skyLift);

    cam.up.copy(wUp);
    cam.lookAt(lookTarget);
    cam.updateMatrixWorld();

    // Fire glowing cyan blaster bolts across the alien landscape
    if (this.elapsed >= this._state.nextFire && this.elapsed < 4.2) {
      this._state.nextFire += 0.42;
      const shot = scene.planetWalk.getShootData(cam);
      scene.planetWalk.triggerRecoil();
      this._spawnDemoProjectile({
        owner: 'player',
        origin: shot.origin,
        direction: shot.direction,
        speed: 48,
        lifetimeMs: 1600,
        noGravity: true,
      });
    }
  }

  _stepTurret(dt, cam) {
    const { scene } = this;
    const { outpost } = this._state;
    const t = clamp01(this.elapsed / 4.8);
    const e = easeInOutCubic(t);

    outpost.syncToPlanet();

    // Sweep the dual-barrel rotary machine gun upward and across the starry sky
    scene.planetTurret.yaw = THREE.MathUtils.lerp(-0.48, 0.56, e);
    scene.planetTurret.pitch = THREE.MathUtils.lerp(0.24, 0.78, smoothstep(0.05, 0.85, t));
    scene.planetTurret.update(dt, cam);

    // Position 3 overhead enemy interceptors swooping right across the turret's sky sightline
    const wUp = scene.planetTurret._worldUp;
    const baseFwd = scene.planetTurret._baseFwd;
    const baseRight = scene.planetTurret._baseRight;
    const eye = scene.planetTurret._eye;

    const enemies = this.demoEnemies;
    for (let i = 0; i < 3; i += 1) {
      const enemy = enemies[i];
      if (!enemy) continue;
      const sweep = THREE.MathUtils.lerp(-18, 20, clamp01((this.elapsed + i * 0.45) / 5.4));
      const dist = 22 + i * 5.5;
      const alt = 12 + i * 3.8 + Math.sin(this.elapsed * 1.4 + i) * 2.2;

      const ePos = eye
        .clone()
        .addScaledVector(baseFwd, dist)
        .addScaledVector(baseRight, sweep * (i % 2 === 0 ? 1 : -0.85))
        .addScaledVector(wUp, alt);

      const eFwd = baseRight
        .clone()
        .multiplyScalar(i % 2 === 0 ? 1 : -1)
        .addScaledVector(baseFwd, -0.15)
        .normalize();

      this._orientMeshAlong(enemy.mesh, ePos, eFwd, wUp, i % 2 === 0 ? -0.35 : 0.35);
    }

    // Rapid-fire glowing tracers from the alternating dual rotary barrels into the sky!
    if (this.elapsed >= this._state.nextFire) {
      this._state.nextFire += 0.11;
      const shot = scene.planetTurret.fire(cam);
      this._spawnDemoProjectile({
        owner: 'player',
        origin: shot.origin,
        direction: shot.direction,
        speed: 92,
        lifetimeMs: 1600,
        noGravity: true,
      });
    }

    // Dramatic mid-air tracer impact explosion overhead
    if (!this._state.didSkyBoom && this.elapsed >= 2.75) {
      this._state.didSkyBoom = true;
      const boomPos = enemies[0]?.mesh?.position?.clone();
      if (boomPos) {
        scene.spawnExplosion(boomPos, 0xff9f1c, 20);
        scene.spawnExplosion(boomPos, 0x38f9d7, 10);
      }
    }
  }

  _stepOutro(dt, cam) {
    const t = easeInOutCubic(this.elapsed / 4.6);
    const { core, sunPos, ringedPos } = this._state;

    // Pull back from the glowing star system & ringed planet out across the 3-arm spiral galaxy
    const startDir = new THREE.Vector3().subVectors(ringedPos, core).normalize();
    const startPos = ringedPos
      .clone()
      .addScaledVector(startDir, 58)
      .add(new THREE.Vector3(0, 26, 0));

    const endPos = core
      .clone()
      .addScaledVector(startDir, 540)
      .add(new THREE.Vector3(210, 270, 140));

    cam.position.lerpVectors(startPos, endPos, t);

    const startLook = ringedPos.clone().lerp(sunPos, 0.38);
    const endLook = core.clone().add(new THREE.Vector3(0, -10, 0));
    const lookTarget = this._vC.lerpVectors(startLook, endLook, smoothstep(0.12, 0.92, t));

    cam.up.set(0, 1, 0);
    cam.lookAt(lookTarget);
  }

  _stepBlackHoleDoom(dt, cam) {
    const { scene } = this;
    const { corePos, horizonR } = this._state;
    const boomTime = 4.25;

    if (this.elapsed < boomTime) {
      const p = clamp01(this.elapsed / boomTime);
      // Accelerating inward spiral toward Cypher Core's event horizon
      const r = THREE.MathUtils.lerp(132, horizonR + 1.2, Math.pow(p, 1.38));
      const ang = 0.25 + p * 1.45;
      const y = THREE.MathUtils.lerp(22, 2.5, p) + Math.sin(this.elapsed * 3.1) * 1.2;

      const shipPos = this._vA.set(
        corePos.x + Math.cos(ang) * r,
        corePos.y + y,
        corePos.z + Math.sin(ang) * r
      );

      // Compute spiral tangent pointing into the black hole
      const pNext = clamp01((this.elapsed + 0.04) / boomTime);
      const rNext = THREE.MathUtils.lerp(132, horizonR + 1.2, Math.pow(pNext, 1.38));
      const angNext = 0.25 + pNext * 1.45;
      const yNext = THREE.MathUtils.lerp(22, 2.5, pNext);
      const nextPos = this._vB.set(
        corePos.x + Math.cos(angNext) * rNext,
        corePos.y + yNext,
        corePos.z + Math.sin(angNext) * rNext
      );
      const shipFwd = nextPos.clone().sub(shipPos).normalize();
      const toCore = corePos.clone().sub(shipPos).normalize();
      // Mix forward toward core as gravity overwhelms the ship
      shipFwd.lerp(toCore, smoothstep(0.45, 0.98, p)).normalize();

      // Violent gravitational turbulence near the event horizon
      const turb = smoothstep(0.35, 1.0, p);
      const bank = 0.32 + Math.sin(this.elapsed * 18.0) * 0.42 * turb;
      this._orientShipAlong(shipPos, shipFwd, UP, bank);
      this._setThrusters(1.0, true);

      // Accretion plasma heat glow around hull + sparks
      if (scene.reentryMesh) {
        scene.reentryMesh.visible = p > 0.35;
        if (scene.reentryMesh.visible) {
          const heat = smoothstep(0.35, 1.0, p);
          scene.reentryMesh.material.opacity = 0.14 + heat * 0.42;
          scene.reentryMesh.material.color.setHex(heat > 0.65 ? 0xfb4d6d : 0xc084fc);
          const s = 0.85 + Math.sin(this.elapsed * 32) * 0.08;
          scene.reentryMesh.scale.set(s, s, s);
        }
      }
      if (p > 0.3 && this.elapsed >= this._state.nextSpark) {
        this._state.nextSpark = this.elapsed + 0.05;
        const backDir = shipFwd.clone().negate();
        const rightDir = new THREE.Vector3().crossVectors(UP, shipFwd).normalize();
        this._spawnReentrySpark(shipPos, backDir, rightDir, p);
      }

      // Pull camera out slightly as we near the horizon so the blazing Einstein ring frames the explosion!
      const rightDir = new THREE.Vector3().crossVectors(UP, shipFwd).normalize();
      const shake = turb * 0.14;
      const backPull = THREE.MathUtils.lerp(3.0, 15.5, smoothstep(0.45, 1.0, p));
      const sidePull = THREE.MathUtils.lerp(1.3, 6.2, smoothstep(0.45, 1.0, p));
      const upPull = THREE.MathUtils.lerp(0.9, 4.2, smoothstep(0.45, 1.0, p));
      const camPos = shipPos
        .clone()
        .addScaledVector(shipFwd, -backPull)
        .addScaledVector(rightDir, sidePull)
        .add(new THREE.Vector3(
          Math.sin(this.elapsed * 39) * shake,
          upPull + Math.cos(this.elapsed * 43) * shake,
          0
        ));
      cam.position.copy(camPos);
      cam.up.set(0, 1, 0);
      const look = shipPos.clone().lerp(corePos, 0.35 + p * 0.3);
      cam.lookAt(look);

      this._state.boomPos = shipPos.clone();
      this._state.camAtBoom = camPos.clone();
    } else {
      // Detonate ship in a massive violet/crimson singularity explosion!
      if (!this._state.destroyed) {
        this._state.destroyed = true;
        if (scene.shipPivot) scene.shipPivot.visible = false;
        if (scene.reentryMesh) scene.reentryMesh.visible = false;
        this._setThrusters(0);
        const bp = this._state.boomPos || corePos.clone().add(new THREE.Vector3(horizonR + 2, 2, 0));
        scene.spawnShipDestructionEffect(bp, true);
        scene.spawnExplosion(bp, 0xc084fc, 28);
        scene.spawnExplosion(bp, 0xfb4d6d, 20);
      }

      // Chilling slow pullback from the swirling singularity & fading shockwave
      const afterT = easeInOutCubic(clamp01((this.elapsed - boomTime) / 3.15));
      const startCam = this._state.camAtBoom || corePos.clone().add(new THREE.Vector3(60, 18, 40));
      const outDir = startCam.clone().sub(corePos).normalize();
      const endCam = corePos
        .clone()
        .addScaledVector(outDir, 145)
        .add(new THREE.Vector3(0, 34, 0));
      cam.position.lerpVectors(startCam, endCam, afterT);
      cam.up.set(0, 1, 0);
      cam.lookAt(corePos);
    }
  }

  _stepApocVoid(dt, cam) {
    const t = easeInOutCubic(this.elapsed / 4.2);
    const { bhPos, horizonR, toStar, side } = this._state;

    // Slow ominous crane dolly past the rogue violet black hole's accretion disk & Keplerian stars
    const angle = THREE.MathUtils.lerp(-1.12, 0.78, t);
    const radius = THREE.MathUtils.lerp(horizonR * 4.6, horizonR * 2.45, t);
    const height = THREE.MathUtils.lerp(30, -8, t) + Math.sin(t * Math.PI) * 9;

    cam.position
      .copy(bhPos)
      .addScaledVector(side, Math.cos(angle) * radius)
      .addScaledVector(toStar, -Math.sin(angle) * radius)
      .addScaledVector(UP, height);

    const roll = THREE.MathUtils.lerp(-0.12, 0.15, t);
    cam.up.set(Math.sin(roll), Math.cos(roll), 0).normalize();

    const lookTarget = this._vC
      .copy(bhPos)
      .addScaledVector(toStar, 6 + t * 16)
      .addScaledVector(side, -5 + t * 10);
    cam.lookAt(lookTarget);
  }

  _stepApocVolcanic(dt, cam) {
    const { planet, localFwd, curDir } = this._state;
    const t = clamp01(this.elapsed / 4.2);
    const e = easeInOutCubic(t);

    if (dt > 0) {
      glideOnSphere(curDir, localFwd, dt * 8.6, planet.radius);
      localFwd.addScaledVector(curDir, -localFwd.dot(curDir)).normalize();
    }

    const wUpObj = planetLocalToWorldDir(planet, curDir);
    const wFwdObj = planetLocalToWorldDir(planet, localFwd);
    const wUp = new THREE.Vector3(wUpObj.x, wUpObj.y, wUpObj.z).normalize();
    const wFwd = new THREE.Vector3(wFwdObj.x, wFwdObj.y, wFwdObj.z).normalize();
    const wRight = new THREE.Vector3().crossVectors(wFwd, wUp).normalize();

    const groundH = Math.max(planet.water, planetGround(planet, curDir));
    const alt = 5.6 + Math.sin(this.elapsed * 1.9) * 0.72;
    const sway = Math.sin(this.elapsed * 1.35) * 1.05;

    const shipPos = this._vA
      .set(planet.position.x, planet.position.y, planet.position.z)
      .addScaledVector(wUp, planet.radius + groundH + alt)
      .addScaledVector(wRight, sway);

    const bank = Math.cos(this.elapsed * 1.35) * 0.28;
    this._orientShipAlong(shipPos, wFwd, wUp, bank);
    this._setThrusters(1.0, true);

    // Low dramatic front-3/4 tracking camera looking back past the ship over volcanic magma seas & rising star
    const ahead = THREE.MathUtils.lerp(2.65, 3.35, e);
    const sideOff = THREE.MathUtils.lerp(1.6, 1.12, e);
    const upOff = THREE.MathUtils.lerp(0.38, 0.82, e);

    cam.position
      .copy(shipPos)
      .addScaledVector(wFwd, ahead)
      .addScaledVector(wRight, sideOff)
      .addScaledVector(wUp, upOff);
    cam.up.copy(wUp);

    const lookTarget = this._vC
      .copy(shipPos)
      .addScaledVector(wFwd, -3.6)
      .addScaledVector(wUp, -0.32);
    cam.lookAt(lookTarget);
  }

  _stepApocAmbush(dt, cam) {
    const { scene } = this;
    const { origin, corridorFwd, corridorRight } = this._state;
    const dur = 4.6;
    const t = clamp01(this.elapsed / dur);

    // Player starship weaves sharply through the dark asteroid canyon corridor
    const along = THREE.MathUtils.lerp(2.0, 62.0, t);
    const lat = Math.sin(this.elapsed * 2.15) * 1.75;
    const vert = Math.cos(this.elapsed * 1.65) * 0.72;
    const shipPos = this._vA
      .copy(origin)
      .addScaledVector(corridorFwd, along)
      .addScaledVector(corridorRight, lat)
      .addScaledVector(UP, vert);

    const tNext = clamp01((this.elapsed + 0.03) / dur);
    const along2 = THREE.MathUtils.lerp(2.0, 62.0, tNext);
    const lat2 = Math.sin((this.elapsed + 0.03) * 2.15) * 1.75;
    const vert2 = Math.cos((this.elapsed + 0.03) * 1.65) * 0.72;
    const nextPos = this._vB
      .copy(origin)
      .addScaledVector(corridorFwd, along2)
      .addScaledVector(corridorRight, lat2)
      .addScaledVector(UP, vert2);

    const shipFwd = nextPos.sub(shipPos);
    if (shipFwd.lengthSq() < 1e-6) shipFwd.copy(corridorFwd);
    shipFwd.normalize();

    const bank = -Math.cos(this.elapsed * 2.15) * 0.58;
    this._orientShipAlong(shipPos, shipFwd, UP, bank);
    this._setThrusters(1.0, true);

    // Tumble canyon asteroids and enforce physical clearance (never pass through player or enemy hulls!)
    for (let i = 0; i < this._apocRocks.length; i += 1) {
      const rock = this._apocRocks[i];
      rock.mesh.rotation.x += dt * rock.spinX;
      rock.mesh.rotation.y += dt * rock.spinY;
      if (rock.shattered) continue;

      const rRad = rock.mesh.scale.x * 1.05;
      // Keep non-shattering rocks physically clear of the player's hull so the ship weaves cleanly past them
      const toRock = rock.mesh.position.clone().sub(shipPos);
      const minShipDist = rRad + 1.05;
      const shipDist = toRock.length();
      if (shipDist < minShipDist) {
        if (shipDist > 1e-4) {
          toRock.divideScalar(shipDist);
        } else {
          toRock.copy(corridorRight);
        }
        rock.mesh.position.copy(shipPos).addScaledVector(toRock, minShipDist);
      }

      if (rock.shatterAt != null && this.elapsed >= rock.shatterAt) {
        rock.shattered = true;
        rock.mesh.visible = false;
        const rp = rock.mesh.position.clone();
        scene.spawnExplosion(rp, 0xff7a18, 28);
        scene.spawnExplosion(rp, 0xfef08a, 14);
      }
    }

    // 4 stealth Enemy Interceptors diving from above and behind through the corridor
    const enemies = this.demoEnemies;
    const diveCfgs = [
      { lag: 4.8, latOff: -3.2, yStart: 8.5, yEnd: 1.4, phase: 0.0 },
      { lag: 6.2, latOff: 3.4, yStart: 9.8, yEnd: 1.9, phase: 0.7 },
      { lag: 3.5, latOff: -2.1, yStart: 11.2, yEnd: 2.6, phase: 1.4 },
      { lag: 7.4, latOff: 2.6, yStart: 10.4, yEnd: 0.8, phase: 2.1 },
    ];
    for (let i = 0; i < 4; i += 1) {
      const enemy = enemies[i];
      if (!enemy) continue;
      const cfg = diveCfgs[i];
      const diveT = easeOutCubic(clamp01((this.elapsed + cfg.phase * 0.22) / 3.8));
      const eAlong = along - cfg.lag + Math.sin(this.elapsed * 1.4 + cfg.phase) * 2.4;
      const eLat = cfg.latOff + Math.sin(this.elapsed * 1.9 + cfg.phase) * 1.3;
      const eY = THREE.MathUtils.lerp(cfg.yStart, cfg.yEnd, diveT);

      const ePos = new THREE.Vector3()
        .copy(origin)
        .addScaledVector(corridorFwd, eAlong)
        .addScaledVector(corridorRight, eLat)
        .addScaledVector(UP, eY);

      // Physical clearance between diving enemy interceptors and canyon boulders
      for (let rIdx = 0; rIdx < this._apocRocks.length; rIdx += 1) {
        const rock = this._apocRocks[rIdx];
        if (rock.shattered) continue;
        const minR = rock.mesh.scale.x * 1.05 + 1.65;
        const diff = ePos.clone().sub(rock.mesh.position);
        const d = diff.length();
        if (d < minR) {
          if (d > 1e-4) diff.divideScalar(d);
          else diff.copy(UP);
          ePos.copy(rock.mesh.position).addScaledVector(diff, minR);
        }
      }

      const eFwd = shipPos
        .clone()
        .addScaledVector(corridorFwd, 8)
        .sub(ePos)
        .normalize();
      this._orientMeshAlong(enemy.mesh, ePos, eFwd, UP, i % 2 === 0 ? 0.38 : -0.38);
    }

    // Enemy crimson laser fire streaking past the ship and shattering boulders
    if (this.elapsed >= this._state.nextEnemyFire) {
      this._state.nextEnemyFire += 0.24;
      const shooter = enemies[Math.floor(this.elapsed * 4.5) % 4];
      if (shooter) {
        const sPos = shooter.mesh.position.clone();
        const targetRock = this._apocRocks.find(
          (r) => !r.shattered && r.shatterAt != null && r.shatterAt - this.elapsed < 0.65
        );
        const targetPos = targetRock
          ? targetRock.mesh.position.clone()
          : shipPos
              .clone()
              .addScaledVector(corridorFwd, 4.5)
              .addScaledVector(corridorRight, Math.sin(this.elapsed * 7) * 1.6);
        const dir = targetPos.sub(sPos).normalize();
        this._spawnDemoProjectile({
          owner: 'enemy',
          origin: sPos,
          direction: dir,
          speed: 56,
          lifetimeMs: 1400,
        });
      }
    }

    // Tight over-the-tail chase camera (~3.4 u behind & slightly offset)
    cam.position
      .copy(shipPos)
      .addScaledVector(shipFwd, -3.4)
      .addScaledVector(corridorRight, -lat * 0.24 + 0.42)
      .addScaledVector(UP, 0.72);
    cam.up.set(0, 1, 0);
    cam.lookAt(shipPos.clone().addScaledVector(shipFwd, 6.5));
  }

  _stepApocGlacierNight(dt, cam) {
    const { scene } = this;
    const t = clamp01(this.elapsed / 4.6);
    const e = easeInOutCubic(t);

    if (dt > 0) {
      scene.planetWalk.update(dt, {
        x: 0,
        z: this.elapsed < 4.15 ? 0.64 : 0,
        run: false,
        jump: false,
      });
    }

    const parked = scene.planetWalk.getParkedShipTransform(this._vA, this._quat);
    scene.syncParkedShipTransform(parked.position, parked.quaternion);

    const wUp = scene.planetWalk._worldUp;
    const wFwd = scene.planetWalk._worldForward;
    const wRight = this._right.crossVectors(wFwd, wUp).normalize();

    // Slow cinematic orbit keeping BOTH the walking astronaut AND the glowing parked starship + beacon visible
    const mid = this._vB.copy(scene.planetWalk.worldPos).lerp(parked.position, 0.42);
    const orbitAng = THREE.MathUtils.lerp(-0.92, 0.32, e);
    const camDist = THREE.MathUtils.lerp(4.35, 5.05, e);
    const camElev = THREE.MathUtils.lerp(0.84, 0.64, e);

    cam.position
      .copy(mid)
      .addScaledVector(wFwd, -Math.cos(orbitAng) * camDist)
      .addScaledVector(wRight, Math.sin(orbitAng) * camDist)
      .addScaledVector(wUp, camElev);
    cam.up.copy(wUp);

    const lookTarget = this._vC
      .copy(mid)
      .addScaledVector(wFwd, 2.2)
      .addScaledVector(wUp, THREE.MathUtils.lerp(0.52, 1.38, e));
    cam.lookAt(lookTarget);
  }

  _stepApocPredators(dt, cam) {
    const { scene } = this;
    const { outpost } = this._state;
    const t = clamp01(this.elapsed / 4.4);
    const e = easeInOutCubic(t);

    outpost.syncToPlanet();

    if (dt > 0) {
      scene.planetWalk.update(dt, {
        x: Math.sin(this.elapsed * 1.5) * 0.24,
        z: -0.15,
        run: false,
        jump: false,
      });
    }

    const parked = scene.planetWalk.getParkedShipTransform(this._vA, this._quat);
    scene.syncParkedShipTransform(parked.position, parked.quaternion);

    // Predators charge up the slope toward the astronaut with pulsing threat rings
    scene.wildlife?.update(dt, this.clockMs, {
      playerPos: scene.planetWalk.worldPos,
      playerAlive: true,
      onPlayerBite: null,
    });

    const wUp = scene.planetWalk._worldUp;
    const wFwd = scene.planetWalk._worldForward;
    const wRight = this._right.crossVectors(wFwd, wUp).normalize();
    const astPos = scene.planetWalk.worldPos;

    // Low dramatic third-person side-angle framing astronaut, charging predators & glowing outpost on the ridge
    cam.position
      .copy(astPos)
      .addScaledVector(wRight, THREE.MathUtils.lerp(4.3, 3.25, e))
      .addScaledVector(wFwd, THREE.MathUtils.lerp(1.5, -0.75, e))
      .addScaledVector(wUp, THREE.MathUtils.lerp(0.92, 1.35, e));
    cam.up.copy(wUp);

    const lookTarget = this._vC
      .copy(astPos)
      .addScaledVector(wFwd, 2.4)
      .addScaledVector(wUp, 0.55);
    cam.lookAt(lookTarget);
    cam.updateMatrixWorld();

    const creatures = scene.wildlife?.creatures || [];

    // Astronaut fires cyan blaster bolts at the charging predators
    if (this.elapsed >= this._state.nextPlayerFire && creatures.length > 0) {
      this._state.nextPlayerFire += 0.34;
      const targetC = creatures[Math.floor(this.elapsed * 3) % creatures.length];
      const origin = astPos
        .clone()
        .addScaledVector(wUp, 0.52)
        .addScaledVector(wFwd, 0.35);
      const dir = targetC.worldPos
        .clone()
        .addScaledVector(wUp, 0.35)
        .sub(origin)
        .normalize();
      scene.planetWalk.triggerRecoil();
      this._spawnDemoProjectile({
        owner: 'player',
        origin,
        direction: dir,
        speed: 44,
        lifetimeMs: 1400,
        noGravity: true,
      });
    }

    // Planetary outpost turrets fire violet defense bolts down into the predator pack
    if (this.elapsed >= this._state.nextTurretFire && creatures.length > 0) {
      this._state.nextTurretFire += 0.3;
      const targetC = creatures[(Math.floor(this.elapsed * 3.5) + 1) % creatures.length];
      const turretOrigin = outpost.group.position
        .clone()
        .addScaledVector(wUp, 1.45)
        .addScaledVector(wRight, Math.sin(this.elapsed * 9) * 1.4);
      const dir = targetC.worldPos
        .clone()
        .addScaledVector(wUp, 0.3)
        .sub(turretOrigin)
        .normalize();
      this._spawnDemoProjectile({
        owner: 'base',
        origin: turretOrigin,
        direction: dir,
        speed: 48,
        lifetimeMs: 1500,
        noGravity: true,
      });
    }

    // Dramatic defense turret impact explosions among the charging predators
    if (this.elapsed >= this._state.nextBoom && this._state.boomCount < 2 && creatures.length > 0) {
      this._state.nextBoom += 1.45;
      this._state.boomCount += 1;
      const targetC = creatures[this._state.boomCount % creatures.length];
      if (targetC) {
        const bp = targetC.worldPos.clone().addScaledVector(wUp, 0.35);
        scene.spawnExplosion(bp, 0xa78bfa, 20);
        scene.spawnExplosion(bp, 0xff9f1c, 16);
      }
    }
  }

  _stepApocStationSiege(dt, cam) {
    const { scene } = this;
    const { center, corePos, toStar, side } = this._state;
    const t = clamp01(this.elapsed / 4.6);
    const e = easeInOutCubic(t);
    const enemies = this.demoEnemies;

    // 4 stealth Enemy Interceptors strafing past the station's sapphire solar wings
    const strafeCfgs = [
      { r: 8.4, speed: -1.75, phase: 0.25, yOff: 2.1, yAmp: 2.2 },
      { r: 10.6, speed: 1.55, phase: 1.85, yOff: -1.8, yAmp: 2.4 },
      { r: 9.1, speed: -1.45, phase: 3.5, yOff: 3.0, yAmp: 1.9 },
      { r: 11.4, speed: 1.68, phase: 5.0, yOff: -0.9, yAmp: 2.6 },
    ];
    for (let i = 0; i < 4; i += 1) {
      const enemy = enemies[i];
      if (!enemy) continue;
      const cfg = strafeCfgs[i];
      const ang = cfg.phase + this.elapsed * cfg.speed * 0.62;
      const ang2 = ang + cfg.speed * 0.04;

      const ePos = new THREE.Vector3()
        .copy(center)
        .addScaledVector(side, Math.cos(ang) * cfg.r)
        .addScaledVector(toStar, Math.sin(ang) * cfg.r)
        .addScaledVector(UP, cfg.yOff + Math.sin(ang * 1.4) * cfg.yAmp);

      const eNext = new THREE.Vector3()
        .copy(center)
        .addScaledVector(side, Math.cos(ang2) * cfg.r)
        .addScaledVector(toStar, Math.sin(ang2) * cfg.r)
        .addScaledVector(UP, cfg.yOff + Math.sin(ang2 * 1.4) * cfg.yAmp);

      const eFwd = eNext.sub(ePos).normalize();
      this._orientMeshAlong(enemy.mesh, ePos, eFwd, UP, cfg.speed > 0 ? -0.48 : 0.48);
    }

    // Purple defense bolts erupting in all directions from the station's turret ring
    if (this.elapsed >= this._state.nextStationFire) {
      this._state.nextStationFire += 0.16;
      const idx = Math.floor(this.elapsed * 6.5) % 4;
      const target = enemies[idx]?.mesh?.position;
      if (target) {
        const ringAng = this.elapsed * 3.8 + idx * 1.57;
        const origin = center
          .clone()
          .addScaledVector(side, Math.cos(ringAng) * 2.2)
          .addScaledVector(toStar, Math.sin(ringAng) * 2.2)
          .add(new THREE.Vector3(0, 0.8, 0));
        const dir = target.clone().sub(origin).normalize();
        this._spawnDemoProjectile({
          owner: 'base',
          origin,
          direction: dir,
          speed: 56,
          lifetimeMs: 1600,
        });
      }
    }

    // Enemy crimson bolts raking the station under siege
    if (this.elapsed >= this._state.nextEnemyFire) {
      this._state.nextEnemyFire += 0.28;
      const shooter = enemies[Math.floor(this.elapsed * 3.5) % 4];
      if (shooter) {
        const origin = shooter.mesh.position.clone();
        const dir = center
          .clone()
          .add(new THREE.Vector3(Math.sin(this.elapsed * 5) * 1.8, Math.cos(this.elapsed * 4) * 1.4, 0))
          .sub(origin)
          .normalize();
        this._spawnDemoProjectile({
          owner: 'enemy',
          origin,
          direction: dir,
          speed: 48,
          lifetimeMs: 1600,
        });
      }
    }

    // Two dramatic mid-air fireballs detonating right beside the station
    if (!this._state.didBoomA && this.elapsed >= 1.65) {
      this._state.didBoomA = true;
      const bp = center
        .clone()
        .addScaledVector(side, 4.4)
        .addScaledVector(UP, 1.8);
      scene.spawnExplosion(bp, 0xff7a18, 28);
      scene.spawnExplosion(bp, 0xa78bfa, 16);
    }
    if (!this._state.didBoomB && this.elapsed >= 3.15) {
      this._state.didBoomB = true;
      const bp = center
        .clone()
        .addScaledVector(side, -4.8)
        .addScaledVector(toStar, 2.2)
        .addScaledVector(UP, -1.2);
      scene.spawnExplosion(bp, 0xfb4d6d, 26);
      scene.spawnExplosion(bp, 0xfef08a, 14);
    }

    // Dramatic upward Dutch-angle tracking camera sweeping around the station
    const camAng = THREE.MathUtils.lerp(-1.42, 0.36, e);
    const camDist = THREE.MathUtils.lerp(12.2, 9.6, e);
    const camY = THREE.MathUtils.lerp(-3.8, 3.1, e);
    cam.position
      .copy(center)
      .addScaledVector(side, Math.cos(camAng) * camDist)
      .addScaledVector(toStar, -Math.sin(camAng) * camDist)
      .addScaledVector(UP, camY);

    const dutch = THREE.MathUtils.lerp(-0.24, 0.22, e);
    cam.up.set(Math.sin(dutch), Math.cos(dutch), 0).normalize();
    cam.lookAt(center.x, center.y + 0.55, center.z);

    // Player starship streaks past the camera away toward Cypher Core!
    const toCore = this._vD.copy(corePos).sub(center).normalize();
    const shipP = clamp01((this.elapsed - 0.5) / 3.9);
    const shipDist = THREE.MathUtils.lerp(-9.5, 36.0, shipP * shipP * 0.55 + shipP * 0.45);
    const shipPos = this._vA
      .copy(center)
      .addScaledVector(side, -2.6 + shipP * 4.5)
      .addScaledVector(UP, -1.2 + shipP * 5.2)
      .addScaledVector(toCore, shipDist);

    this._orientShipAlong(shipPos, toCore, UP, -0.52 + shipP * 0.35);
    this._setThrusters(1.0, true);
  }

  // --- Starfall Trailer (4-Act Orbital Mechanics & Star Plunge) ---

  _stepOrbitPlanetCrash(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { planet, deployDir, side, deployPos, station } = st;
    const planetCenter = this._vC.set(planet.position.x, planet.position.y, planet.position.z);

    // 1) Ship swoops down to atmosphere edge, deploys base at t=1.25s, then banks away to watch
    const deployT = 1.25;
    if (!st.deployed && this.elapsed >= deployT) {
      st.deployed = true;
      station.position.copy(deployPos);
      station.visible = true;
      const gov = findGoverningBody(station.position, {
        planets: [planet],
        stars: [],
        blackHoles: [],
      });
      st.orbit = createBaseOrbitState(station.position, gov);
      // Tune fall speed slightly so exact surface impact lands right on the 6.15s music sub-boom
      st.orbit.gravityAccel = 1.65;
      st.orbit.fallSpeed = 0.85;
      scene.spawnExplosion(station.position, 0xf97316, 22);
    }

    if (this.elapsed < deployT) {
      const p = easeOutCubic(this.elapsed / deployT);
      const shipPos = this._vA
        .copy(deployPos)
        .addScaledVector(deployDir, THREE.MathUtils.lerp(18, 4.5, p))
        .addScaledVector(side, THREE.MathUtils.lerp(-14, -4.0, p));
      const fwd = this._vB.copy(deployPos).sub(shipPos).normalize();
      this._orientShipAlong(shipPos, fwd, UP, (1 - p) * -0.4);
      this._setThrusters(0.7 - p * 0.4, false);
    } else {
      const p = clamp01((this.elapsed - deployT) / 6.2);
      const shipPos = this._vA
        .copy(deployPos)
        .addScaledVector(deployDir, 4.5 + p * 16.5)
        .addScaledVector(side, -4.0 - p * 11.0)
        .addScaledVector(UP, p * 5.5);
      const fwd = this._vB.copy(side).multiplyScalar(-0.7).addScaledVector(deployDir, 0.7).normalize();
      this._orientShipAlong(shipPos, fwd, UP, 0.35);
      this._setThrusters(0.55, false);
    }

    // 2) Step decaying spiral orbit cleanly synced to surface impact at t=6.15s
    if (st.deployed && !st.crashed) {
      const fallProg = clamp01((this.elapsed - deployT) / (6.15 - deployT));
      const startR = planet.atmoRadius + 4.5;
      st.orbit.orbitAngle += st.orbit.orbitSpeed * (1.8 + fallProg * 2.4) * dt;
      st.orbit.orbitRadius = THREE.MathUtils.lerp(
        startR,
        st.orbit.crashRadius,
        fallProg * fallProg * 0.68 + fallProg * 0.32
      );
      computeBaseOrbitPosition(st.orbit, station.position);

      station.rotation.x += dt * (0.9 + fallProg * 1.9);
      station.rotation.z += dt * (0.65 + fallProg * 1.4);

      const ringMat = station.userData?.defenseRingMat;
      if (ringMat) {
        ringMat.color.setHex(0xef4444);
        ringMat.opacity = 0.55 + 0.45 * Math.abs(Math.sin(this.elapsed * 16));
      }

      if (this.elapsed - st.lastSpark >= 0.085) {
        st.lastSpark = this.elapsed;
        scene.spawnExplosion(station.position, fallProg > 0.55 ? 0xfef08a : 0xf97316, 4);
      }

      if (this.elapsed >= 6.15) {
        st.crashed = true;
        st.crashPos.copy(station.position);
        station.visible = false;
        scene.spawnExplosion(st.crashPos, 0xff5500, 42);
        scene.spawnExplosion(st.crashPos, 0xfef08a, 24);
        scene.spawnExplosion(st.crashPos, 0xffffff, 14);
      }
    }

    // 3) Tight hero tracking camera keeping the tumbling station dead-center with the planet looming behind it
    const focus = st.deployed ? (st.crashed ? st.crashPos : station.position) : deployPos;
    const camP = easeInOutCubic(this.elapsed / 8.0);
    const shake =
      st.crashed && this.elapsed < 7.0
        ? (1 - (this.elapsed - 6.15) / 0.85) * 0.65
        : 0;

    const focusOut = this._vD.copy(focus).sub(planetCenter).normalize();
    const camSide = this._vB.crossVectors(UP, focusOut).normalize();

    cam.position
      .copy(focus)
      .addScaledVector(focusOut, THREE.MathUtils.lerp(9.5, 13.5, camP))
      .addScaledVector(camSide, THREE.MathUtils.lerp(9.5, -7.5, camP))
      .addScaledVector(UP, THREE.MathUtils.lerp(3.5, 5.5, camP));
    if (shake > 0) {
      cam.position.x += Math.sin(this.elapsed * 73) * shake;
      cam.position.y += Math.cos(this.elapsed * 61) * shake;
    }
    cam.up.set(0, 1, 0);
    cam.lookAt(focus.x, focus.y, focus.z);
  }

  _stepOrbitPlanetStable(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { planet, deployDir, side, deployPos, station } = st;
    const planetCenter = this._vC.set(planet.position.x, planet.position.y, planet.position.z);

    const deployT = 1.15;
    if (!st.deployed && this.elapsed >= deployT) {
      st.deployed = true;
      station.position.copy(deployPos);
      station.rotation.set(0, 0, 0);
      station.visible = true;
      const gov = findGoverningBody(station.position, {
        planets: [planet],
        stars: [],
        blackHoles: [],
      });
      st.orbit = createBaseOrbitState(station.position, gov);
      // Slight cinematic boost so the 3D orbital glide around the ringed planet reads unmistakably in 6s
      st.orbit.orbitSpeed *= 2.4;
      const ringMat = station.userData?.defenseRingMat;
      if (ringMat) {
        ringMat.color.setHex(0x38f9d7);
        ringMat.opacity = 0.75;
      }
      scene.spawnExplosion(station.position, 0x38f9d7, 22);
      scene.spawnExplosion(station.position, 0xa78bfa, 14);
    }

    if (st.deployed && st.orbit) {
      stepBaseOrbit(st.orbit, dt);
      computeBaseOrbitPosition(st.orbit, station.position);
      const ringMat = station.userData?.defenseRingMat;
      if (ringMat) {
        ringMat.color.setHex(0x67e8f9);
        ringMat.opacity = 0.55 + 0.15 * Math.sin(this.elapsed * 4);
      }
    }

    // Starship flies escort alongside the newly orbiting station
    const targetPos = st.deployed ? station.position : deployPos;
    const radialOut = this._vD.copy(targetPos).sub(planetCenter).normalize();
    const orbitTangent = this._vB.crossVectors(UP, radialOut).normalize();

    if (this.elapsed < deployT) {
      const p = easeOutCubic(this.elapsed / deployT);
      const shipPos = this._vA
        .copy(deployPos)
        .addScaledVector(orbitTangent, THREE.MathUtils.lerp(-14, -5.2, p))
        .addScaledVector(radialOut, THREE.MathUtils.lerp(6, 1.5, p));
      this._orientShipAlong(shipPos, orbitTangent, UP, -0.2 * (1 - p));
      this._setThrusters(0.65, false);
    } else {
      const shipPos = this._vA
        .copy(station.position)
        .addScaledVector(orbitTangent, -6.2)
        .addScaledVector(radialOut, 2.4)
        .addScaledVector(UP, 1.4);
      this._orientShipAlong(shipPos, orbitTangent, UP, -0.14);
      this._setThrusters(0.45, false);
    }

    // Heroic sweeping camera showing the station gliding smoothly above the ringed planet
    const camP = easeInOutCubic(this.elapsed / 7.0);
    cam.position
      .copy(targetPos)
      .addScaledVector(radialOut, THREE.MathUtils.lerp(12.5, 19.5, camP))
      .addScaledVector(orbitTangent, THREE.MathUtils.lerp(10.5, -13.0, camP))
      .addScaledVector(UP, THREE.MathUtils.lerp(4.0, 9.5, camP));
    cam.up.set(0, 1, 0);
    cam.lookAt(
      THREE.MathUtils.lerp(targetPos.x, planetCenter.x, 0.14),
      THREE.MathUtils.lerp(targetPos.y, planetCenter.y, 0.14),
      THREE.MathUtils.lerp(targetPos.z, planetCenter.z, 0.14)
    );
  }

  _stepOrbitBaseUpgrade(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { baseGroup, view, astro, ringGroup, planet } = st;
    if (ringGroup) ringGroup.rotation.y += dt * 0.45;

    // Trigger 3 rhythmic turret upgrades inside the deck (synced to chimes at 1.6s, 3.0s, 4.4s)
    if (st.upgradeStep < 1 && this.elapsed >= 1.55) {
      st.upgradeStep = 1;
      view.setBays([1, 0, 0, 0, 0, 1]);
      const pWorld = new THREE.Vector3(0, 0.85, CONSOLE_RADIUS).applyMatrix4(baseGroup.matrixWorld);
      scene.spawnExplosion(pWorld, 0x6ee7a8, 12);
    }
    if (st.upgradeStep < 2 && this.elapsed >= 2.95) {
      st.upgradeStep = 2;
      view.setBays([2, 2, 0, 0, 0, 2]);
      const a1 = bayAngle(1);
      const pWorld = new THREE.Vector3(
        Math.sin(a1) * CONSOLE_RADIUS,
        0.85,
        Math.cos(a1) * CONSOLE_RADIUS
      ).applyMatrix4(baseGroup.matrixWorld);
      scene.spawnExplosion(pWorld, 0x67e8f9, 14);
    }
    if (st.upgradeStep < 3 && this.elapsed >= 4.25) {
      st.upgradeStep = 3;
      view.setBays([3, 3, 3, 2, 2, 3]);
      const a1 = bayAngle(1);
      const pWorld = new THREE.Vector3(
        Math.sin(a1) * CONSOLE_RADIUS,
        0.85,
        Math.cos(a1) * CONSOLE_RADIUS
      ).applyMatrix4(baseGroup.matrixWorld);
      scene.spawnExplosion(pWorld, 0xa78bfa, 16);
    }

    if (this.elapsed < 4.75) {
      // Phase A: Inside the base deck — astronaut walks from Bay 0 console to Bay 1 console
      const walkP = smoothstep(0.35, 3.2, this.elapsed);
      const ang = THREE.MathUtils.lerp(bayAngle(0) - 0.14, bayAngle(1) - 0.08, walkP);
      const rWalk = CONSOLE_RADIUS - 1.25;
      astro.root.position.set(Math.sin(ang) * rWalk, 0, Math.cos(ang) * rWalk);
      astro.root.rotation.y = ang + 0.18;
      const speed = walkP > 0.02 && walkP < 0.98 ? 3.2 : 0;
      astro.animate(dt, speed, false);

      baseGroup.updateMatrixWorld(true);
      // Camera glides behind/beside the astronaut looking toward the console pips & panoramic window
      const camAng = ang - 0.52;
      const camLocal = new THREE.Vector3(
        Math.sin(camAng) * (rWalk - 1.55),
        1.72,
        Math.cos(camAng) * (rWalk - 1.55)
      );
      const lookLocal = new THREE.Vector3(
        Math.sin(ang + 0.06) * (CONSOLE_RADIUS + 2.4),
        1.25,
        Math.cos(ang + 0.06) * (CONSOLE_RADIUS + 2.4)
      );
      cam.position.copy(camLocal.applyMatrix4(baseGroup.matrixWorld));
      cam.up.set(0, 1, 0);
      cam.lookAt(lookLocal.applyMatrix4(baseGroup.matrixWorld));
      return;
    }

    // Phase B (4.75 -> 7.5s): Cut outside to see the freshly upgraded multi-barrel turrets firing!
    if (!st.switchedExterior) {
      st.switchedExterior = true;
      view.closeRoom();
      astro.root.visible = false;
      view.setBays([3, 3, 3, 3, 3, 3]);
      for (let i = 0; i < 3; i += 1) {
        this.demoEnemies[i].mesh.visible = true;
      }
    }

    const extP = clamp01((this.elapsed - 4.75) / 2.75);
    const center = baseGroup.position;
    const { side, toSun } = st;

    for (let i = 0; i < 3; i += 1) {
      const e = this.demoEnemies[i];
      if (i === 0 && st.didKillBoom) {
        e.mesh.visible = false;
        continue;
      }
      const a = 0.6 + i * 1.9 + extP * 0.9;
      const rad = 18 - extP * 4 + i * 2.5;
      const pos = this._vA
        .copy(center)
        .addScaledVector(side, Math.cos(a) * rad)
        .addScaledVector(toSun, Math.sin(a) * rad)
        .addScaledVector(UP, 3.5 + i * 1.8);
      const fwd = this._vB.copy(center).sub(pos).normalize();
      this._orientMeshAlong(e.mesh, pos, fwd, UP, 0.35);
    }

    // Rapid turret barrage from the upgraded station
    if (this.elapsed >= st.nextFire) {
      st.nextFire += 0.22;
      const targetIdx = st.didKillBoom ? 1 : 0;
      const target = this.demoEnemies[targetIdx];
      if (target) {
        view.aimAt(target.mesh.position);
        const dir = this._vD.copy(target.mesh.position).sub(center).normalize();
        const origin = center.clone().addScaledVector(dir, 3.2).add(new THREE.Vector3(0, 0.8, 0));
        this._spawnDemoProjectile({
          owner: 'base',
          origin,
          direction: dir,
          speed: 78,
          lifetimeMs: 1200,
        });
      }
    }

    if (!st.didKillBoom && this.elapsed >= 6.35) {
      st.didKillBoom = true;
      scene.spawnExplosion(this.demoEnemies[0].mesh.position, 0xff7a18, 30);
      scene.spawnExplosion(this.demoEnemies[0].mesh.position, 0xa78bfa, 18);
      this.demoEnemies[0].mesh.visible = false;
    }

    const camAng = THREE.MathUtils.lerp(-0.9, 0.45, extP);
    cam.position
      .copy(center)
      .addScaledVector(side, Math.cos(camAng) * 14.5)
      .addScaledVector(toSun, Math.sin(camAng) * 14.5)
      .addScaledVector(UP, 4.8 - extP * 1.4);
    cam.up.set(0, 1, 0);
    cam.lookAt(
      THREE.MathUtils.lerp(center.x, planet.position.x, 0.14),
      center.y + 0.4,
      THREE.MathUtils.lerp(center.z, planet.position.z, 0.14)
    );
  }

  _stepOrbitStarPlunge(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { starPos, sunRadius, approachDir, baseGroup, view, astro, alertLight, baseYaw } = st;
    const boomT = 8.15; // Exact 30.65s global sync (22.50 + 8.15)

    if (this.elapsed < boomT) {
      const p = clamp01(this.elapsed / boomT);
      const accelP = p * p * 0.65 + p * 0.35;

      // Plunge straight toward the blazing star's surface!
      const dist = THREE.MathUtils.lerp(sunRadius * 2.25, sunRadius + 2.8, accelP);
      baseGroup.position.copy(starPos).addScaledVector(approachDir, dist);

      // Station shudders and tilts increasingly as solar gravity tears it apart
      const tiltX = Math.sin(this.elapsed * 2.2) * (0.04 + p * 0.24) + p * 0.14;
      const tiltZ = Math.cos(this.elapsed * 2.8) * (0.05 + p * 0.32);
      baseGroup.rotation.set(tiltX, baseYaw + Math.sin(this.elapsed * 1.4) * p * 0.16, tiltZ);
      baseGroup.updateMatrixWorld(true);

      // Strobe fiery red-orange warning light inside the deck (brightening dramatically as we approach the corona)
      const strobe = 0.55 + 0.45 * Math.sin(this.elapsed * (8 + p * 26));
      alertLight.intensity = 4.5 + p * 18.0 * strobe;
      alertLight.color.setHex(p > 0.78 ? 0xfef08a : 0xff3b00);

      // Astronaut staggers near the panoramic window facing the roaring star
      astro.root.position.set(
        0.35 + Math.sin(this.elapsed * 5.2) * p * 0.22,
        0,
        3.85 + Math.cos(this.elapsed * 4.1) * p * 0.12
      );
      astro.animate(dt, 0.8 + p * 2.2, false);

      // Solar corona sparks erupting right outside & inside the deck
      if (this.elapsed - st.lastSpark >= Math.max(0.045, 0.16 - p * 0.11)) {
        st.lastSpark = this.elapsed;
        const sparkLocal = new THREE.Vector3(
          (Math.sin(this.elapsed * 41) * 0.5) * 6.5,
          1.2 + Math.cos(this.elapsed * 33) * 1.1,
          5.2 + Math.sin(this.elapsed * 27) * 2.5
        );
        const sparkWorld = sparkLocal.applyMatrix4(baseGroup.matrixWorld);
        scene.spawnExplosion(sparkWorld, p > 0.65 ? 0xfef08a : 0xff6b1a, 3);
      }

      // Camera INSIDE the panoramic room behind the astronaut looking straight out at the oncoming star!
      const shake = (0.02 + p * p * 0.36);
      const camLocal = new THREE.Vector3(
        -0.55 + Math.sin(this.elapsed * 47) * shake,
        1.52 + Math.cos(this.elapsed * 53) * shake * 0.7,
        1.15 - p * 0.45
      );
      const lookLocal = new THREE.Vector3(
        0.18 + Math.sin(this.elapsed * 37) * shake * 0.4,
        1.35,
        14.0
      );
      cam.position.copy(camLocal.applyMatrix4(baseGroup.matrixWorld));
      const worldUp = new THREE.Vector3(0, 1, 0)
        .applyQuaternion(baseGroup.quaternion)
        .normalize();
      cam.up.copy(worldUp);
      cam.lookAt(lookLocal.applyMatrix4(baseGroup.matrixWorld));

      if (cam.isPerspectiveCamera) {
        cam.fov = THREE.MathUtils.lerp(62, 78, p * p);
        cam.updateProjectionMatrix();
      }
      return;
    }

    // Cataclysmic solar detonation at t = 8.15s (30.65s global)!
    if (!st.detonated) {
      st.detonated = true;
      st.boomPos.copy(baseGroup.position);
      view.closeRoom();
      baseGroup.visible = false;
      scene.spawnExplosion(st.boomPos, 0xffffff, 52);
      scene.spawnExplosion(st.boomPos, 0xfef08a, 46);
      scene.spawnExplosion(st.boomPos, 0xff5500, 38);
    }

    const postP = clamp01((this.elapsed - boomT) / 3.35);
    const pullDist = THREE.MathUtils.lerp(10, 42, easeOutCubic(postP));
    const side = this._vB.crossVectors(UP, approachDir).normalize();
    cam.position
      .copy(st.boomPos)
      .addScaledVector(approachDir, pullDist)
      .addScaledVector(side, postP * 14)
      .addScaledVector(UP, postP * 6);
    cam.up.set(0, 1, 0);
    cam.lookAt(
      THREE.MathUtils.lerp(st.boomPos.x, starPos.x, 0.35),
      THREE.MathUtils.lerp(st.boomPos.y, starPos.y, 0.35),
      THREE.MathUtils.lerp(st.boomPos.z, starPos.z, 0.35)
    );
    if (cam.isPerspectiveCamera) {
      cam.fov = 60;
      cam.updateProjectionMatrix();
    }
  }

  // --- Echoes from Space (6-Act Update Showcase) ---

  _stepEchoesDockedLaunch(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { planet, station, orbit } = st;
    const pCenter = this._vC.set(planet.position.x, planet.position.y, planet.position.z);

    stepBaseOrbit(orbit, dt);
    computeBaseOrbitPosition(orbit, station.position);

    const radialOut = this._vD.copy(station.position).sub(pCenter).normalize();
    const orbitTan = this._vB.crossVectors(UP, radialOut).normalize();

    const undockT = 1.65;
    if (this.elapsed < undockT) {
      // Ship physically clamped right onto the space base's airlock collar (2.38u from center)
      const dockPos = this._vA.copy(station.position).addScaledVector(radialOut, 2.38).addScaledVector(UP, 0.08);
      this._orientShipAlong(dockPos, orbitTan, UP, 0);
      this._setThrusters(0.08, false);
    } else {
      if (!st.undocked) {
        st.undocked = true;
        scene.playerShipModel?.setLandingGear?.(0);
      }
      const p = clamp01((this.elapsed - undockT) / 3.85);
      const slideFwd = easeInOutCubic(p) * 18.5;
      const slideOut = 2.38 + smoothstep(0, 0.5, p) * 2.8;
      const shipPos = this._vA
        .copy(station.position)
        .addScaledVector(radialOut, slideOut)
        .addScaledVector(orbitTan, slideFwd)
        .addScaledVector(UP, 0.08 + p * 1.4);
      this._orientShipAlong(shipPos, orbitTan, UP, -0.18 * Math.sin(p * Math.PI));
      this._setThrusters(p < 0.35 ? 0.85 : 0.2, p < 0.25);

      // Fire glowing [X] Position Beacon expanding shockwave at t = 2.65s
      if (!st.beaconFired && this.elapsed >= 2.65) {
        st.beaconFired = true;
        scene.spawnBeaconPulse?.(shipPos, 0x38bdf8);
      }
    }

    const focus = this._vA.clone();
    const camP = easeInOutCubic(this.elapsed / 5.5);
    cam.position
      .copy(station.position)
      .addScaledVector(radialOut, THREE.MathUtils.lerp(7.2, 13.5, camP))
      .addScaledVector(orbitTan, THREE.MathUtils.lerp(-5.5, 11.5, camP))
      .addScaledVector(UP, THREE.MathUtils.lerp(2.6, 5.2, camP));
    cam.up.set(0, 1, 0);
    cam.lookAt(
      THREE.MathUtils.lerp(station.position.x, focus.x, 0.55),
      THREE.MathUtils.lerp(station.position.y, focus.y, 0.55),
      THREE.MathUtils.lerp(station.position.z, focus.z, 0.55)
    );
  }

  _stepEchoesStarHeat(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { starPos, sunRadius, rocks } = st;
    const p = clamp01(this.elapsed / 6.0);

    // Slingshot curve deep inside the star's corona heat zone -> Boost escape!
    const angle = THREE.MathUtils.lerp(-0.52, 0.42, p);
    const boostBreak = smoothstep(0.55, 1.0, p);
    const rad = sunRadius * THREE.MathUtils.lerp(1.92, 1.52, Math.sin(p * Math.PI)) + boostBreak * 26;
    const shipPos = this._vA.set(
      starPos.x + Math.cos(angle) * rad,
      starPos.y + Math.sin(p * Math.PI) * 7.5,
      starPos.z + Math.sin(angle) * rad
    );
    const tangent = this._vB.set(-Math.sin(angle), 0.08 * boostBreak, Math.cos(angle)).normalize();
    this._orientShipAlong(shipPos, tangent, UP, -0.45 + boostBreak * 0.25);
    this._setThrusters(boostBreak > 0.05 ? 1.0 : 0.45, boostBreak > 0.05);

    // Overheat sparks erupting off the hull while inside the corona heat zone
    if (p < 0.72 && this.elapsed - st.lastSpark >= 0.06) {
      st.lastSpark = this.elapsed;
      scene.spawnExplosion(shipPos, 0xfbbf24, 3);
    }

    // Newtonian asteroids curving around the star's gravity well
    for (const rk of rocks) {
      const ra = angle + rk.angleOffset + this.elapsed * 0.14;
      const rr = sunRadius * 1.65 + rk.radOffset;
      rk.mesh.position.set(
        starPos.x + Math.cos(ra) * rr,
        starPos.y + rk.yOff,
        starPos.z + Math.sin(ra) * rr
      );
      rk.mesh.rotation.x += dt * 0.7;
      rk.mesh.rotation.y += dt * 0.5;
    }

    const outDir = this._vD.copy(shipPos).sub(starPos).normalize();
    cam.position
      .copy(shipPos)
      .addScaledVector(outDir, 7.8 + boostBreak * 4.5)
      .addScaledVector(tangent, -6.5)
      .addScaledVector(UP, 2.8);
    cam.up.set(0, 1, 0);
    cam.lookAt(
      THREE.MathUtils.lerp(shipPos.x, starPos.x, 0.28),
      THREE.MathUtils.lerp(shipPos.y, starPos.y, 0.28),
      THREE.MathUtils.lerp(shipPos.z, starPos.z, 0.28)
    );
  }

  _stepEchoesDarkRaiders(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { awayFromSun, side, station, center } = st;
    const p = clamp01(this.elapsed / 6.0);

    // 4 Dark-side interceptors swooping around the armed space base and firing at its turrets
    for (let i = 0; i < 4; i += 1) {
      const e = this.demoEnemies[i];
      const ang = -0.8 + i * 1.45 + p * 1.35;
      const rad = 16.5 - p * 2.5 + (i % 2) * 3.5;
      const ePos = this._vA
        .copy(center)
        .addScaledVector(side, Math.cos(ang) * rad)
        .addScaledVector(awayFromSun, Math.sin(ang) * rad * 0.8)
        .addScaledVector(UP, 2.5 + Math.sin(ang * 2) * 3.0);
      const fwd = this._vB.copy(center).sub(ePos).normalize();
      this._orientMeshAlong(e.mesh, ePos, fwd, UP, 0.4);
    }

    // Enemy bolts slamming into the base turret ring!
    if (this.elapsed >= st.nextEnemyFire) {
      st.nextEnemyFire += 0.38;
      const shooter = this.demoEnemies[Math.floor(this.elapsed * 2) % 4];
      const dir = this._vD.copy(center).sub(shooter.mesh.position).normalize();
      this._spawnDemoProjectile({
        owner: 'enemy',
        origin: shooter.mesh.position.clone().addScaledVector(dir, 2.0),
        direction: dir,
        speed: 54,
        lifetimeMs: 1200,
      });
      scene.spawnExplosion(
        center.clone().addScaledVector(dir, -2.2),
        0xf97316,
        7
      );
      const ringMat = station.userData?.defenseRingMat;
      if (ringMat) {
        ringMat.color.setHex(0xfb4d6d);
        ringMat.opacity = 0.92;
      }
    }

    // Base turret return fire
    if (this.elapsed >= st.nextBaseFire) {
      st.nextBaseFire += 0.52;
      const tgt = this.demoEnemies[0];
      const dir = this._vD.copy(tgt.mesh.position).sub(center).normalize();
      this._spawnDemoProjectile({
        owner: 'base',
        origin: center.clone().addScaledVector(dir, 3.0),
        direction: dir,
        speed: 75,
        lifetimeMs: 1100,
      });
    }

    // Player ship swooping in from far out firing a warning burst
    const shipPos = this._vA
      .copy(center)
      .addScaledVector(awayFromSun, THREE.MathUtils.lerp(28, 12, p))
      .addScaledVector(side, THREE.MathUtils.lerp(-18, -6, p))
      .addScaledVector(UP, 5.5 - p * 2.0);
    const shipFwd = this._vB.copy(center).sub(shipPos).normalize();
    this._orientShipAlong(shipPos, shipFwd, UP, -0.25);
    this._setThrusters(0.9, true);

    const camAng = THREE.MathUtils.lerp(-1.1, 0.35, easeInOutCubic(p));
    cam.position
      .copy(center)
      .addScaledVector(side, Math.cos(camAng) * 16.5)
      .addScaledVector(awayFromSun, Math.sin(camAng) * 16.5)
      .addScaledVector(UP, 4.5);
    cam.up.set(0, 1, 0);
    cam.lookAt(center.x, center.y + 0.5, center.z);
  }

  _stepEchoesSpaceTurret(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { station, toPlanet, side } = st;
    const p = clamp01(this.elapsed / 6.0);
    const center = station.position;

    // 3 hostile interceptors swooping across the dorsal machine gun's sightline!
    for (let i = 0; i < 3; i += 1) {
      const e = this.demoEnemies[i];
      if (i === 0 && st.killedLead) {
        e.mesh.visible = false;
        continue;
      }
      const lateral = (i === 0 ? Math.sin(p * Math.PI * 1.4) * 7.5 : (i === 1 ? -14 + p * 12 : 16 - p * 11));
      const distFwd = i === 0 ? THREE.MathUtils.lerp(36, 17, p) : 28 + i * 6;
      const ePos = this._vA
        .copy(center)
        .addScaledVector(toPlanet, distFwd)
        .addScaledVector(side, lateral)
        .addScaledVector(UP, 4.0 + Math.cos(p * 4 + i) * 2.5);
      const fwd = this._vB.copy(center).sub(ePos).normalize();
      this._orientMeshAlong(e.mesh, ePos, fwd, UP, 0.35);
    }

    // Track the lead interceptor smoothly with the first-person dorsal rotary machine gun!
    const activeTarget = st.killedLead ? this.demoEnemies[1] : this.demoEnemies[0];
    const toTgt = this._vD.copy(activeTarget.mesh.position).sub(scene.planetTurret._eye).normalize();
    scene.planetTurret.yaw = Math.atan2(-toTgt.x, toTgt.z);
    scene.planetTurret.pitch = Math.asin(THREE.MathUtils.clamp(toTgt.y, -0.8, 0.8));
    scene.planetTurret.update(dt, cam);

    // Rapid rotary tracer fire!
    if (this.elapsed >= st.nextGunFire) {
      st.nextGunFire += 0.11;
      const shot = scene.planetTurret.fire(cam);
      this._spawnDemoProjectile({
        owner: 'player',
        origin: shot.origin,
        direction: shot.direction,
        speed: 140,
        lifetimeMs: 1100,
      });
    }

    // Enemy return fire streaking past the cupola
    if (this.elapsed >= st.nextEnemyFire && !st.killedLead) {
      st.nextEnemyFire += 0.72;
      const ePos = this.demoEnemies[0].mesh.position;
      const dir = this._vD.copy(scene.planetTurret._eye).sub(ePos).normalize();
      this._spawnDemoProjectile({
        owner: 'enemy',
        origin: ePos.clone().addScaledVector(dir, 2.2),
        direction: dir,
        speed: 52,
        lifetimeMs: 1200,
      });
    }

    if (!st.killedLead && this.elapsed >= 4.15) {
      st.killedLead = true;
      const boomPos = this.demoEnemies[0].mesh.position.clone();
      scene.spawnExplosion(boomPos, 0xff6b1a, 34);
      scene.spawnExplosion(boomPos, 0xfef08a, 20);
      this.demoEnemies[0].mesh.visible = false;
    }
  }

  _stepEchoesAtmoPlanet(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { planet, ridgeDir } = st;
    const cutT = 2.65;

    if (this.elapsed < cutT) {
      // Phase A: Atmospheric breach with fiery bow-shock & embers!
      const p = clamp01(this.elapsed / cutT);
      const wUpObj = planetLocalToWorldDir(planet, ridgeDir);
      const wUp = this._vC.set(wUpObj.x, wUpObj.y, wUpObj.z).normalize();
      const surfR = planet.radius + planetGround(planet, ridgeDir);
      const alt = THREE.MathUtils.lerp(planet.atmoRadius - surfR + 3.5, 4.2, easeOutCubic(p));
      const side = this._vB.crossVectors(UP, wUp).normalize();
      const shipPos = this._vA
        .set(planet.position.x, planet.position.y, planet.position.z)
        .addScaledVector(wUp, surfR + alt)
        .addScaledVector(side, (1 - p) * 6.5);
      const diveDir = this._vD.copy(wUp).multiplyScalar(-0.78).addScaledVector(side, -0.62).normalize();
      this._orientShipAlong(shipPos, diveDir, wUp, 0.15);
      this._setThrusters(0.65, false);

      if (scene.reentryMesh) {
        scene.reentryMesh.visible = true;
        scene.reentryMesh.material.opacity = 0.45 + Math.sin(p * Math.PI) * 0.45;
      }
      if (this.elapsed - st.lastSpark >= 0.045) {
        st.lastSpark = this.elapsed;
        this._spawnReentrySpark(shipPos, diveDir.clone().negate(), side, 0.85);
      }

      cam.position
        .copy(shipPos)
        .addScaledVector(side, 6.2)
        .addScaledVector(wUp, 2.8)
        .addScaledVector(diveDir, -3.5);
      cam.up.copy(wUp);
      cam.lookAt(shipPos.x, shipPos.y, shipPos.z);
      return;
    }

    // Phase B: Cut to astronaut on foot fighting charging Kind 7 wildlife pack!
    if (!st.switchedToFoot) {
      st.switchedToFoot = true;
      if (scene.reentryMesh) scene.reentryMesh.visible = false;
      if (scene.shipPivot) scene.shipPivot.visible = false;
      this._setThrusters(0);

      const wUpObj = planetLocalToWorldDir(planet, ridgeDir);
      const spawnW = new THREE.Vector3(
        planet.position.x + wUpObj.x * (planet.radius + 1),
        planet.position.y + wUpObj.y * (planet.radius + 1),
        planet.position.z + wUpObj.z * (planet.radius + 1)
      );
      scene.planetWalk.enter(planet, spawnW, 0.56, scene.third.scene, ridgeDir);
      scene.wildlife.setActivePlanet(
        planet,
        [
          { kind: 1984, id: 'echoes-pred-1' },
          { kind: 7, id: 'echoes-pred-2', content: '🔥' },
          { kind: 7, id: 'echoes-pred-3', content: '💀' },
          { kind: 9735, id: 'echoes-gold-1' },
        ],
        ridgeDir
      );
    }

    const footDt = Math.min(dt, 0.05);
    scene.planetWalk.update(footDt, { x: 0.2, z: -0.25, run: false, jump: false });
    scene.wildlife.update(footDt, this.clockMs, scene.planetWalk.up, {
      playerWorldPos: scene.planetWalk.worldPos,
      playerAlive: false,
    });

    const hostile = scene.wildlife.creatures.find((c) => c.hostile);
    if (hostile) {
      const toH = this._vD.copy(hostile.worldPos).sub(scene.planetWalk.worldPos).normalize();
      const wUpObj = planetLocalToWorldDir(planet, scene.planetWalk.up);
      const wUp = this._vC.set(wUpObj.x, wUpObj.y, wUpObj.z).normalize();
      if (this.elapsed >= st.nextShot) {
        st.nextShot += 0.32;
        this._spawnDemoProjectile({
          owner: 'player',
          origin: scene.planetWalk.worldPos.clone().addScaledVector(wUp, 0.8),
          direction: toH,
          speed: 72,
          lifetimeMs: 900,
        });
      }
      if (!st.killedAlpha && this.elapsed >= 5.15) {
        st.killedAlpha = true;
        scene.spawnExplosion(hostile.worldPos, 0xfb4d6d, 22);
      }
    }

    scene.planetWalk.updateCamera(cam);
  }

  _stepEchoesBhPlunge(dt, cam) {
    const { scene } = this;
    const st = this._state;
    const { bhPos, horizonR, approachDir, baseGroup, view, astro, alertLight, baseYaw } = st;
    const boomT = 3.70; // Exact 33.20s global sync (29.50 + 3.70)

    if (this.elapsed < boomT) {
      const p = clamp01(this.elapsed / boomT);
      const accelP = p * p * 0.65 + p * 0.35;
      const dist = THREE.MathUtils.lerp(horizonR * 3.1, horizonR + 3.0, accelP);
      baseGroup.position.copy(bhPos).addScaledVector(approachDir, dist);

      const tiltX = Math.sin(this.elapsed * 2.8) * (0.05 + p * 0.28) + p * 0.16;
      const tiltZ = Math.cos(this.elapsed * 3.4) * (0.06 + p * 0.34);
      baseGroup.rotation.set(tiltX, baseYaw + Math.sin(this.elapsed * 1.8) * p * 0.18, tiltZ);
      baseGroup.updateMatrixWorld(true);

      const strobe = 0.55 + 0.45 * Math.sin(this.elapsed * (10 + p * 28));
      alertLight.intensity = 5.0 + p * 18.0 * strobe;
      alertLight.color.setHex(p > 0.72 ? 0xf43f5e : 0xc084fc);

      astro.root.position.set(
        0.32 + Math.sin(this.elapsed * 5.8) * p * 0.24,
        0,
        3.85 + Math.cos(this.elapsed * 4.4) * p * 0.14
      );
      astro.animate(dt, 1.0 + p * 2.4, false);

      if (this.elapsed - st.lastSpark >= Math.max(0.045, 0.14 - p * 0.09)) {
        st.lastSpark = this.elapsed;
        const sparkWorld = new THREE.Vector3(
          Math.sin(this.elapsed * 41) * 3.2,
          1.2 + Math.cos(this.elapsed * 33) * 1.0,
          5.2
        ).applyMatrix4(baseGroup.matrixWorld);
        scene.spawnExplosion(sparkWorld, p > 0.65 ? 0xf43f5e : 0xc084fc, 3);
      }

      const shake = 0.02 + p * p * 0.38;
      const camLocal = new THREE.Vector3(
        -0.55 + Math.sin(this.elapsed * 47) * shake,
        1.52 + Math.cos(this.elapsed * 53) * shake * 0.7,
        1.15 - p * 0.45
      );
      const lookLocal = new THREE.Vector3(0.15, 1.35, 14.0);
      cam.position.copy(camLocal.applyMatrix4(baseGroup.matrixWorld));
      cam.up.copy(new THREE.Vector3(0, 1, 0).applyQuaternion(baseGroup.quaternion).normalize());
      cam.lookAt(lookLocal.applyMatrix4(baseGroup.matrixWorld));
      if (cam.isPerspectiveCamera) {
        cam.fov = THREE.MathUtils.lerp(62, 80, p * p);
        cam.updateProjectionMatrix();
      }
      return;
    }

    if (!st.detonated) {
      st.detonated = true;
      st.boomPos.copy(baseGroup.position);
      view.closeRoom();
      baseGroup.visible = false;
      scene.spawnExplosion(st.boomPos, 0xffffff, 48);
      scene.spawnExplosion(st.boomPos, 0xc084fc, 44);
      scene.spawnExplosion(st.boomPos, 0xf43f5e, 34);
    }

    const postP = clamp01((this.elapsed - boomT) / 2.8);
    const pullDist = THREE.MathUtils.lerp(12, 54, easeOutCubic(postP));
    const side = this._vB.crossVectors(UP, approachDir).normalize();
    cam.position
      .copy(st.boomPos)
      .addScaledVector(approachDir, pullDist)
      .addScaledVector(side, postP * 16)
      .addScaledVector(UP, postP * 7);
    cam.up.set(0, 1, 0);
    cam.lookAt(
      THREE.MathUtils.lerp(st.boomPos.x, bhPos.x, 0.45),
      THREE.MathUtils.lerp(st.boomPos.y, bhPos.y, 0.45),
      THREE.MathUtils.lerp(st.boomPos.z, bhPos.z, 0.45)
    );
    if (cam.isPerspectiveCamera) {
      cam.fov = 60;
      cam.updateProjectionMatrix();
    }
  }
}
