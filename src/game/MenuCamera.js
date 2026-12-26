import { THREE } from '@enable3d/phaser-extension';
import { GALAXY_LAYOUT } from './galaxy';
import { PLANET_DEFS, planetGround, planetLocalToWorldDir } from './planets';
import { WORLD_CENTER } from './world';

const UP = new THREE.Vector3(0, 1, 0);
const SHOT_DURATION = 9.5; // seconds per live scenic view

function easeInOut(t) {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

/**
 * Zero-allocation live attract-mode camera director for the main menu.
 * Smoothly cycles through real-time views of the galaxy: deep space & Cypher Core,
 * ringed planet orbits, a spectral star system, a low-altitude planet surface flyover,
 * and a rogue black hole on the outer rim.
 */
export class MenuCamera {
  constructor() {
    this.elapsed = 0;
    this.sceneIndex = 0;
    this._vA = new THREE.Vector3();
    this._vB = new THREE.Vector3();
    this._vC = new THREE.Vector3();
    this._vD = new THREE.Vector3();

    this.ringedPlanet =
      PLANET_DEFS.find((p) => p.systemId === 'sys-solis' && p.ring) ||
      PLANET_DEFS.find((p) => p.ring) ||
      PLANET_DEFS[3] ||
      PLANET_DEFS[0];

    this.surfacePlanet =
      PLANET_DEFS.find((p) => p.id === 'orunia') ||
      PLANET_DEFS.find((p) => p.palette?.name === 'Meadow') ||
      PLANET_DEFS[0];

    this.solisSystem = GALAXY_LAYOUT.systems[0];
    this.coreBh = GALAXY_LAYOUT.blackHoles[0];
    this.rogueBh = GALAXY_LAYOUT.blackHoles[1] || GALAXY_LAYOUT.blackHoles[0];

    this.scenes = [
      { id: 'core', label: 'Cypher Core', sublabel: 'Galactic Center Singularity' },
      {
        id: 'ringed',
        label: this.ringedPlanet?.name || 'Ringed World',
        sublabel: 'Planetary Ring Orbit',
      },
      {
        id: 'surface',
        label: this.surfacePlanet?.name || 'Orunia',
        sublabel: 'Atmospheric Surface Flyover',
      },
      {
        id: 'system',
        label: this.solisSystem?.name || 'Solis Prime',
        sublabel: 'Live Star System Orbits',
      },
      {
        id: 'rogue',
        label: this.rogueBh?.name || 'Outer Rim',
        sublabel: 'Deep Space Black Hole',
      },
    ];
  }

  get currentScene() {
    return this.scenes[this.sceneIndex] || this.scenes[0];
  }

  nextScene() {
    this.sceneIndex = (this.sceneIndex + 1) % this.scenes.length;
    this.elapsed = 0;
  }

  update(dt, camera) {
    if (!camera) return;
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.05);
    this.elapsed += safeDt;
    if (this.elapsed >= SHOT_DURATION) {
      this.elapsed -= SHOT_DURATION;
      this.sceneIndex = (this.sceneIndex + 1) % this.scenes.length;
    }

    const p = this.elapsed / SHOT_DURATION;
    const e = easeInOut(p);
    const scene = this.scenes[this.sceneIndex];

    if (scene.id === 'core') {
      const c = this.coreBh?.position || WORLD_CENTER;
      const angle = -0.65 + e * 0.95;
      const radius = THREE.MathUtils.lerp(245, 165, e);
      const height = THREE.MathUtils.lerp(82, 28, e);
      camera.position.set(
        c.x + Math.cos(angle) * radius,
        c.y + height,
        c.z + Math.sin(angle) * radius
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(c.x, c.y + 4, c.z);
    } else if (scene.id === 'ringed' && this.ringedPlanet) {
      const pl = this.ringedPlanet;
      const sun = pl.sunPosition || this.solisSystem?.position || WORLD_CENTER;
      const toSun = this._vA
        .set(sun.x - pl.position.x, sun.y - pl.position.y, sun.z - pl.position.z)
        .normalize();
      const side = this._vB.crossVectors(UP, toSun).normalize();
      const angle = THREE.MathUtils.lerp(-0.95, 0.72, e);
      const dist = pl.atmoRadius + THREE.MathUtils.lerp(34, 24, e);
      camera.position
        .set(pl.position.x, pl.position.y, pl.position.z)
        .addScaledVector(toSun, Math.cos(angle) * dist)
        .addScaledVector(side, Math.sin(angle) * dist)
        .addScaledVector(UP, THREE.MathUtils.lerp(18, 9, e));
      camera.up.set(0, 1, 0);
      camera.lookAt(pl.position.x, pl.position.y, pl.position.z);
    } else if (scene.id === 'surface' && this.surfacePlanet) {
      const pl = this.surfacePlanet;
      const sun = pl.sunPosition || this.solisSystem?.position || WORLD_CENTER;
      const toSun = this._vA
        .set(sun.x - pl.position.x, sun.y - pl.position.y, sun.z - pl.position.z)
        .normalize();
      // Convert sunlit direction to planet-local frame and skim smoothly along the sunlit ridge
      const a = -(pl.spinAngle || 0);
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const localSun = this._vB
        .set(toSun.x * cosA + toSun.z * sinA, toSun.y, -toSun.x * sinA + toSun.z * cosA)
        .normalize();
      const tan = this._vC.crossVectors(UP, localSun);
      if (tan.lengthSq() < 1e-4) tan.set(1, 0, 0);
      tan.normalize();

      const sweep = THREE.MathUtils.lerp(-0.42, 0.42, e);
      const localDir = this._vD
        .copy(localSun)
        .multiplyScalar(Math.cos(sweep))
        .addScaledVector(tan, Math.sin(sweep))
        .normalize();

      const lookSweep = sweep + 0.24;
      const lookLocal = new THREE.Vector3()
        .copy(localSun)
        .multiplyScalar(Math.cos(lookSweep))
        .addScaledVector(tan, Math.sin(lookSweep))
        .normalize();

      const wUpObj = planetLocalToWorldDir(pl, localDir);
      const wLookObj = planetLocalToWorldDir(pl, lookLocal);
      const surfR = pl.radius + Math.max(pl.water || 0, planetGround(pl, localDir));
      const alt = 3.2;

      camera.position.set(
        pl.position.x + wUpObj.x * (surfR + alt),
        pl.position.y + wUpObj.y * (surfR + alt),
        pl.position.z + wUpObj.z * (surfR + alt)
      );
      camera.up.set(wUpObj.x, wUpObj.y, wUpObj.z).normalize();
      const lookR = pl.radius + Math.max(pl.water || 0, planetGround(pl, lookLocal)) + 2.8;
      camera.lookAt(
        pl.position.x + wLookObj.x * lookR,
        pl.position.y + wLookObj.y * lookR,
        pl.position.z + wLookObj.z * lookR
      );
    } else if (scene.id === 'system' && this.solisSystem) {
      const s = this.solisSystem.position;
      const angle = THREE.MathUtils.lerp(0.35, 1.35, e);
      const radius = THREE.MathUtils.lerp(360, 290, e);
      const height = THREE.MathUtils.lerp(155, 105, e);
      camera.position.set(
        s.x + Math.cos(angle) * radius,
        s.y + height,
        s.z + Math.sin(angle) * radius
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(s.x, s.y - 6, s.z);
    } else {
      const c = this.rogueBh?.position || WORLD_CENTER;
      const angle = THREE.MathUtils.lerp(-1.2, -0.25, e);
      const radius = THREE.MathUtils.lerp(175, 125, e);
      const height = THREE.MathUtils.lerp(42, 18, e);
      camera.position.set(
        c.x + Math.cos(angle) * radius,
        c.y + height,
        c.z + Math.sin(angle) * radius
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(c.x, c.y, c.z);
    }

    if (camera.isPerspectiveCamera && Math.abs(camera.fov - 56) > 0.1) {
      camera.fov = 56;
      camera.updateProjectionMatrix();
    }
  }
}
