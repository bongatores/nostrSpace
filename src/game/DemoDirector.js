import { THREE } from '@enable3d/phaser-extension';
import { BASE_EXTERIOR_SCALE } from './BaseView';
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
      default:
        break;
    }

    // Update universe, planets, particles, and projectiles
    scene.galaxy?.update(safeDt, this.elapsed + 12, cam);
    // Keep planetary orbital clock gentle during surface/reentry shots so framing stays rock-solid
    const planetDt =
      this.shot === 'reentry' || this.shot === 'planet' || this.shot === 'turret'
        ? safeDt * 0.15
        : safeDt;
    scene.planets?.update(planetDt, cam.position);

    if (this.demoOutpost && this.shot === 'turret') {
      this.demoOutpost.syncToPlanet();
      scene.planetTurret.update(0, cam);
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
}
