import LNC from '@lightninglabs/lnc-web';
import { Buffer } from 'buffer';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import makeBlockie from 'ethereum-blockies-base64';
import { SimplePool, nip19 } from 'nostr-tools';
import { finalizeEvent } from 'nostr-tools/pure';
import { stringToBytes } from 'convert-string';

import { KeyboardState } from '../game/Keyboard';
import { TextSprite, TextTexture } from '../game/TextSprite';
import { CombatVFX } from '../game/CombatVFX';
import { PlanetSnowWeather } from '../game/PlanetSnow';

import {
  connectNostrWallet as connectWallet,
  generateEphemeralKeys as generateKeys,
} from '../utils';
import { getNostrSafeHostName, getTelegramProfile } from '../utils/telegram';
import { GAME_CONSTANTS, NOSTR_CONSTANTS, TEXTURE_PATHS } from '../game/constants';
import {
  ENEMY_STATES,
  createBrain,
  getEnemyHomePlanet,
  notifyHit,
  notifyShotNearby,
  pickDarkSidePlanetSpawn,
  pickSpawnPoint,
  stepEnemy,
} from '../game/enemyAI';
import { Asteroids } from '../game/Asteroids';
import {
  PLANET_BASE_COST,
  PLANET_GARRISON_COST,
  PLANET_GARRISON_MAX,
  SPACE_BASE_COST,
  bayAngle,
  clampGarrison,
  fireInterval,
  parseTurrets,
  serializeTurrets,
} from '../game/base';
import {
  bodyOrbitRadii,
  computeBaseOrbitPosition,
  createBaseOrbitState,
  findGoverningBody,
  stepBaseOrbit,
} from '../game/baseOrbit';
import {
  PLAYER_BOOST_ACCEL,
  PLAYER_CRUISE_ACCEL,
  applyThrusterAcceleration,
  blackHoleGravityAt,
  evaluateDominantGravityWell,
  evaluateOrbitState,
  stabilizePlayerOrbit,
  starGravityAt,
} from '../game/celestialGravity';
import { BASE_EXTERIOR_SCALE, BaseView, TURRET_RING, buildAstronaut } from '../game/BaseView';
import { BaseWalk } from '../game/BaseWalk';
import { DemoDirector } from '../game/DemoDirector';
import { FlightRig } from '../game/FlightRig';
import { GalaxyView } from '../game/GalaxyView';
import { GALAXY_LAYOUT, PLAYER_SPAWN } from '../game/galaxy';
import { HomeBase } from '../game/HomeBase';
import { MenuCamera } from '../game/MenuCamera';
import { PlanetAudio } from '../game/PlanetAudio';
import { PlanetBaseView } from '../game/PlanetBaseView';
import { PlanetTurret } from '../game/PlanetTurret';
import { PlanetSystem } from '../game/PlanetView';
import { PlanetWalk } from '../game/PlanetWalk';
import { PlanetWildlifeManager } from '../game/PlanetWildlife';
import { EnemyCityView } from '../game/EnemyCityView';
import { initSpaceEnvironment } from '../game/ProceduralMaterials';
import { getPlanetMiningProfile, hitMiningNode } from '../game/planetMining';
import {
  ShipUpgrades,
  SHIP_UPGRADE_BASE_RANGE,
  canUpgradeShipAtBase,
} from '../game/shipUpgrades';
import {
  applyBaseDamage,
  createBaseCombatState,
  getShipRepairCost,
  regenBaseShield,
  setBaseShieldLevel,
} from '../game/baseCombat';
import {
  buildEnemyShipModel,
  buildPlayerShipModel,
  buildSpaceStationModel,
} from '../game/SpaceModels';
import { SpacetimeWarp } from '../game/SpacetimeWarp';
import { hitSphere, resolveSpherePair, resolveSphereStatic } from '../game/physics';
import {
  PLANET_DEFS,
  PLANET_LAND_ALTITUDE,
  anyTangent,
  applyPlanetGravity,
  getPlanetOrbitTime,
  glideOnSphere,
  gravityAt,
  planetGround,
  planetLocalToWorldDir,
  planetSurfaceRadius,
  resolvePlanetCollision,
  syncPlanetOrbitsToTime,
  tangentOnSphere,
  worldDirToPlanetLocal,
} from '../game/planets';
import {
  WORLD_CENTER,
  clampToWorld,
  dilationFactor,
  distanceFromCenter,
  edgeAmount,
  limitOutwardVelocity,
} from '../game/world';

const relays = NOSTR_CONSTANTS.RELAYS;
const isTouchDevice =
  typeof window !== 'undefined' &&
  Boolean(
    window.matchMedia?.('(pointer: coarse)')?.matches &&
      !window.matchMedia?.('(pointer: fine)')?.matches
  );

/**
 * Rio-inspired single-pass selective emissive bloom + ACES Filmic tone mapping + Cosmic Film color grade.
 * Desktop only (mobile runs direct ACESFilmicToneMapping + PMREM IBL for peak frame rate).
 */
const COSMIC_BLOOM_ACES_GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uBloomStrength: { value: 0.32 },
    uBloomThreshold: { value: 0.95 },
    uExposure: { value: 1.05 },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.11 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uBloomStrength;
    uniform float uBloomThreshold;
    uniform float uExposure;
    uniform float uContrast;
    uniform float uSaturation;
    varying vec2 vUv;

    vec3 extractBright(vec3 col) {
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float soft = smoothstep(uBloomThreshold - 0.14, uBloomThreshold + 0.34, lum);
      return min(col * soft, vec3(4.2));
    }

    vec3 acesFilm(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    void main() {
      vec4 baseSample = texture2D(tDiffuse, vUv);
      vec3 baseCol = baseSample.rgb;
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));

      vec3 bloom = extractBright(baseCol) * 0.22;
      vec2 r1 = texel * 2.2;
      vec2 r2 = texel * 5.2;

      bloom += extractBright(texture2D(tDiffuse, vUv + vec2( r1.x,  0.0)).rgb) * 0.095;
      bloom += extractBright(texture2D(tDiffuse, vUv + vec2(-r1.x,  0.0)).rgb) * 0.095;
      bloom += extractBright(texture2D(tDiffuse, vUv + vec2( 0.0,  r1.y)).rgb) * 0.095;
      bloom += extractBright(texture2D(tDiffuse, vUv + vec2( 0.0, -r1.y)).rgb) * 0.095;

      bloom += extractBright(texture2D(tDiffuse, vUv + vec2( r2.x,  r2.y)).rgb) * 0.065;
      bloom += extractBright(texture2D(tDiffuse, vUv + vec2(-r2.x,  r2.y)).rgb) * 0.065;
      bloom += extractBright(texture2D(tDiffuse, vUv + vec2( r2.x, -r2.y)).rgb) * 0.065;
      bloom += extractBright(texture2D(tDiffuse, vUv + vec2(-r2.x, -r2.y)).rgb) * 0.065;

      bloom += extractBright(texture2D(tDiffuse, vUv + vec2( r2.x * 1.5, 0.0)).rgb) * 0.035;
      bloom += extractBright(texture2D(tDiffuse, vUv + vec2(-r2.x * 1.5, 0.0)).rgb) * 0.035;
      bloom += extractBright(texture2D(tDiffuse, vUv + vec2( 0.0,  r2.y * 1.5)).rgb) * 0.035;
      bloom += extractBright(texture2D(tDiffuse, vUv + vec2( 0.0, -r2.y * 1.5)).rgb) * 0.035;

      // Tone map ONCE (ACES Filmic)
      vec3 hdr = (baseCol + bloom * uBloomStrength) * uExposure;
      vec3 mapped = acesFilm(hdr);

      // Display-space sRGB + subtle Cosmic Film color grade (cool shadows, warm highlights)
      vec3 col = pow(mapped, vec3(1.0 / 2.2));
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      col = (col - 0.5) * uContrast + 0.5;
      // Gentle cool deep-space lift + warm sunlit highlight tilt
      col += vec3(0.008, 0.014, 0.028) * (1.0 - smoothstep(0.0, 0.45, luma));
      col *= mix(vec3(1.0), vec3(1.035, 1.005, 0.965), smoothstep(0.45, 0.95, luma));

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), baseSample.a);
    }
  `,
};
const delay = (ms) => new Promise((res) => setTimeout(res, ms));
const pool = new SimplePool({ enablePing: true, enableReconnect: true });
const NOSTR_ASSETS_PUBKEY = NOSTR_CONSTANTS.NOSTR_ASSETS_PUBKEY;

function shortNpub(pubkey) {
  try {
    const npub = nip19.npubEncode(pubkey);
    return `${npub.slice(0, 9)}...${npub.slice(-4)}`;
  } catch {
    return pubkey ? `${pubkey.slice(0, 8)}...` : 'Pilot';
  }
}

function truncateText(text, max = 56) {
  if (!text) return '';
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

const round2 = (n) => Math.round(n * 100) / 100;

/** Reads a vector sent by another player. Returns null unless every part is a real number. */
function readVector(v) {
  return Number.isFinite(v?.x) && Number.isFinite(v?.y) && Number.isFinite(v?.z)
    ? new THREE.Vector3(v.x, v.y, v.z)
    : null;
}

/** Same idea for an orientation, sent as [x, y, z, w]. */
function readQuaternion(q) {
  if (!Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite)) return null;
  const out = new THREE.Quaternion(...q);
  return out.lengthSq() > 0.01 ? out.normalize() : null;
}

const packQuaternion = (q) => [q.x, q.y, q.z, q.w].map((n) => Math.round(n * 1000) / 1000);

/** A stable suit colour per pilot. */
function hueOf(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h / 360;
}

const UPRIGHT = new THREE.Vector3(0, 1, 0);

const ENEMY_COLORS = {
  patrol: 0xfbbf24, // roaming, has not noticed anyone
  search: 0xfb923c, // lost its pilot
  other: 0xe879f9, // locked on another pilot
  me: 0xff3b5c, // locked on you
};

export class MainScene {
  constructor(data = {}) {
    this.peerInstance = data.peerJsInstance || null;
    this.peerId = data.peerId || null;
    this.serverId = data.serverId || data.peerId || null;
    this.onHudUpdate = typeof data.onHudUpdate === 'function' ? data.onHudUpdate : null;
    this.onInspectBase = typeof data.onInspectBase === 'function' ? data.onInspectBase : null;
    // Pilots wait safely in the dock until they launch from the first menu
    this.docked = true;
    this.uiBlocked = true;
    this.isDemoMode =
      typeof window !== 'undefined' &&
      (new URLSearchParams(window.location.search).get('demo') === '1' ||
        window.location.hash.includes('demo=1'));
    this.third = null;
    this.canvas = null;
    this.game = null;
    this.keyboard = null;
    this._rafId = 0;
    this._disposed = false;
    this._lastFrameTime = 0;
    this._bloomComposer = null;
  }

  async mount(container) {
    if (!container || this._disposed) return;

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isTouchDevice,
      alpha: true,
      powerPreference: 'high-performance',
    });
    const dpr = window.devicePixelRatio || 1;
    const pixelRatio = this.isDemoMode
      ? 1
      : isTouchDevice
      ? Math.min(dpr, 1.0)
      : Math.min(dpr, 1.5);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.position = 'absolute';
    renderer.domElement.style.inset = '0';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      55,
      width / height,
      0.1,
      isTouchDevice ? 5200 : 9600
    );

    const hemisphereLight = new THREE.HemisphereLight(0xffffff, 0x334155, 0.35);
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.22);
    const directionalLight = new THREE.DirectionalLight(0xffffff, 2.0);
    directionalLight.position.set(120, 200, 100);
    scene.add(hemisphereLight, ambientLight, directionalLight);

    this.canvas = renderer.domElement;
    this.game = { canvas: renderer.domElement };
    this.third = { scene, camera, renderer, composer: null };
    this._container = container;

    this._onWindowResize = () => {
      if (this._disposed || !this.third?.renderer || !this.third?.camera) return;
      const rw = Math.max(1, container.clientWidth || window.innerWidth);
      const rh = Math.max(1, container.clientHeight || window.innerHeight);
      this.third.camera.aspect = rw / rh;
      this.third.camera.updateProjectionMatrix();
      this.third.renderer.setSize(rw, rh, false);
      if (this._bloomComposer) {
        const sz = new THREE.Vector2();
        this.third.renderer.getDrawingBufferSize(sz);
        const bw = Math.max(1, Math.floor(sz.x));
        const bh = Math.max(1, Math.floor(sz.y));
        this._bloomComposer.setSize(bw, bh);
        this._bloomGradePass?.uniforms?.uResolution?.value?.set(bw, bh);
      }
    };
    window.addEventListener('resize', this._onWindowResize);

    this.init();
    await this.create({ hemisphereLight, ambientLight, directionalLight });
    if (this._disposed) return;

    this._lastFrameTime = performance.now();
    const tick = (now) => {
      if (this._disposed) return;
      this._rafId = window.requestAnimationFrame(tick);
      const delta = Math.min(Math.max(now - this._lastFrameTime, 0), 100);
      this._lastFrameTime = now;
      this.update(now, delta);
      if (
        this.player &&
        this.controls &&
        !this.walk?.active &&
        !this.planetWalk?.active &&
        !this.planetTurret?.active &&
        !this.docked &&
        !this.demoDirector?.active &&
        !this.isRespawning
      ) {
        this.controls.syncCamera(this.player.position);
      }
      this.renderFrame();
    };
    this._rafId = window.requestAnimationFrame(tick);
  }

  renderFrame() {
    if (!this.third?.renderer || !this.third?.scene || !this.third?.camera) return;
    if (this.warp) {
      this.warp.render(this._bloomComposer);
    } else if (this._bloomComposer) {
      this._bloomComposer.render();
    } else {
      this.third.renderer.render(this.third.scene, this.third.camera);
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    if (this._rafId) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    this.cleanup();
    if (this._onWindowResize) {
      window.removeEventListener('resize', this._onWindowResize);
      this._onWindowResize = null;
    }
    this._bloomComposer?.dispose?.();
    this._bloomComposer = null;
    this._spaceEnvRT?.dispose?.();
    this._spaceEnvRT = null;
    if (this.third?.renderer) {
      this.third.renderer.dispose();
      this.third.renderer.domElement?.remove?.();
    }
    this.third = null;
    this.canvas = null;
    this.game = null;
  }

  /** Called by the UI when a menu opens or closes: menus take the controls, the match goes on. */
  setUiBlocked(blocked) {
    this.uiBlocked = blocked;
    if (!blocked && this.docked && this.inLobby) {
      this.docked = false;
      this.invulnUntil = Date.now() + GAME_CONSTANTS.PLAYER_RESPAWN_INVULN_MS;
    }
  }

  init() {
    if (this.third?.renderer) {
      this.third.renderer.outputColorSpace = THREE.SRGBColorSpace;
    }

    this.move = false;
    this.moveTop = 0;
    this.moveRight = 0;
    this.nostrPubKey = null;
    this.playerProfile = null;
    this.playerName = 'Guest Pilot';
    this.isEphemeral = false;
    this.connected = false;
    this.connecting = false;

    this.profiles = Object.create(null);
    this.remotePilots = new Map();
    this.publickeys = new Set();
    this.profileData = Object.create(null);
    this.images = Object.create(null);

    // Combat & world collections
    this.enemies = new Map();
    this.seenKind1Ids = new Set();
    this.projectiles = [];
    this.particles = [];
    this.hazards = []; // blackholes
    this.spinningObjects = [];
    this.subscriptions = [];
    this.shipPivot = null;
    this.thrusterPlumes = [];
    this.lastTrailTime = 0;
    this.currentPitch = 0;
    this.currentBank = 0;
    this.currentFov = 55;
    this.isBoosting = false;
    this.isRespawning = false;
    this.respawnTimer = 0;
    this.respawnDuration = 10;
    this.respawnCause = '';
    this.shockwaves = [];

    // Player stats & persistent ship upgrades
    this.shipUpgrades = new ShipUpgrades();
    const initialUpgradeStats = this.shipUpgrades.getStats();
    this.maxHp = initialUpgradeStats.maxHp;
    this.hp = this.maxHp;
    this.boostEnergy = 100;
    this.score = 0;
    this.kills = 0;
    this.invulnUntil = 0;
    this.lastFireTime = 0;
    this.lastBaseBumpAt = 0;
    this.lastPlanetBumpAt = 0;
    this.lastMoveSyncTime = 0;
    this.lastHudPush = 0;
    this.pointerLocked = false;
    this.isDragging = false;
    this.lastPointer = { x: 0, y: 0 };
    this.ignoreMouseUntil = 0;
    this.ready = false;

    // UI feedback
    this.recentNotes = [];
    this.toast = null;
    this.toastCounter = 0;
    this.damageFlashAt = 0;
    this.lastHeatToastAt = 0;
    this.lastHeatFlashAt = 0;
    this.hitMarkerAt = 0;
    this.beaconActiveUntil = 0;
    this.nearestEnemyDist = null;
    this.home = new HomeBase();
    this.walk = new BaseWalk(this.home);
    this.planetWalk = new PlanetWalk();
    this.planetTurret = new PlanetTurret();
    this.planetAudio = new PlanetAudio();
    this.menuCamera = new MenuCamera();
    this.mouseFireHeld = false;
    this.planetBases = new Map();
    this.planetBaseStamps = Object.create(null);
    this.recentNostrActions = [];
    this.diedOnPlanetId = null;
    this.wasInAtmo = false;
    this.lastAtmoToastAt = 0;
    this.lastReentrySparkAt = 0;
    this.reentryMesh = null;
    this._reentryColorA = new THREE.Color(0xff6b2b);
    this._reentryColorB = new THREE.Color(0xfef08a);
    this.nearPlanet = null;
    this.gravityWell = null;
    this.didInitialBaseSpawn = false;
    this.landedPlanet = null;
    this.dockedAtBase = null;
    this.landingGear = 0;
    this.takeoffGraceUntil = 0;
    this.claimStamps = Object.create(null); // newest claim seen per pilot
    this.touchRoll = 0;
    this.touchStickX = 0;
    this.touchStickY = 0;
    this.touchLookX = 0;
    this.touchLookY = 0;
    this.touchFireHeld = false;
    this.touchBrakeHeld = false;
    this.touchUpHeld = false;
    this.touchJumpHeld = false;
    this.publishLayoutAt = 0;
    this.edge = 0;
    this.playerVelocity = new THREE.Vector3();
    this.boostHeld = false;
    this.nearestBase = null;
    this.playerSpeedDisplay = 0;
    this.speedMultiplier = initialUpgradeStats.speedMult;

    // PeerJS & Lobbies
    this.connections = [];
    this.conn = null;
    this.peerEventsBound = false;
    this.hubBound = false;
    this.peerErrorBound = false;
    this.netId = this.peerId || `solo_${Date.now()}`;
    this.hostHeardAt = 0;
    this.lastEnemySyncTime = 0;
    this.inLobby = false;
    this.lobby = null;
    this.lobbyHeartbeatAt = 0;
    this.lastWorldSyncAt = 0;
    this.hasSyncedToHost = false;
    this.menuOrbitAngle = 0;

    // Reusable vectors to avoid GC pressure in update loop
    this._tmpVecA = new THREE.Vector3();
    this._tmpVecB = new THREE.Vector3();
    this._tmpVecC = new THREE.Vector3();
    this._tmpForward = new THREE.Vector3();
    this._tmpRight = new THREE.Vector3();
    this._tmpUp = new THREE.Vector3(0, 1, 0);
    this._tmpDesired = new THREE.Vector3();
    this._tmpCritterAim = new THREE.Vector3();
    this._tmpVel = new THREE.Vector3();
    this._tmpMatrix = new THREE.Matrix4();
    this._tmpQuat = new THREE.Quaternion();
    this._bankQuat = new THREE.Quaternion();
    this._parentQuat = new THREE.Quaternion();
    this._zAxis = new THREE.Vector3(0, 0, 1);

    // Shared projectile & particle geometries
    this._playerBoltGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.95, 6);
    this._playerBoltGeo.rotateX(Math.PI / 2);
    this._playerBoltMat = new THREE.MeshBasicMaterial({ color: 0x38f9d7 });

    this._enemyBoltGeo = new THREE.SphereGeometry(0.14, 8, 8);
    this._enemyBoltMat = new THREE.MeshBasicMaterial({ color: 0xff3b5c });

    this._baseBoltGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.35, 6);
    this._baseBoltGeo.rotateX(Math.PI / 2);
    this._baseBoltMat = new THREE.MeshBasicMaterial({ color: 0xc084fc });

    this._enemyRingGeo = new THREE.RingGeometry(1.28, 1.5, 24);
    this._aimHelper = new THREE.Object3D();
    this._particleGeo = new THREE.SphereGeometry(0.14, 5, 5);
  }

  emitToast(message, type = 'info') {
    this.toastCounter += 1;
    this.toast = {
      id: this.toastCounter,
      message,
      type,
      at: Date.now(),
    };
    this.pushHudState(true);
  }

  pushHudState(force = false) {
    if (!this.onHudUpdate) return;
    const now = performance.now();
    const hudInterval = isTouchDevice ? 150 : 80;
    if (!force && now - this.lastHudPush < hudInterval) return;
    this.lastHudPush = now;

    const pos = this.player
      ? {
          x: Math.round(this.player.position.x),
          y: Math.round(this.player.position.y),
          z: Math.round(this.player.position.z),
        }
      : { x: 0, y: 0, z: 0 };


    let npub = null;
    if (this.nostrPubKey) {
      try {
        npub = nip19.npubEncode(this.nostrPubKey);
      } catch {
        npub = null;
      }
    }

    let onFoot = null;
    if (this.planetTurret.active) {
      const ownTurret = Boolean(this.planetTurret.base?.isOwn);
      const nextUpg = ownTurret ? this.home.nextPlanetUpgrade() : null;
      onFoot = {
        ...this.planetTurret.hudState(),
        wildlife: this.wildlife ? this.wildlife.getCounts() : { total: 0, hostile: 0, passive: 0 },
        planetBaseNextCost: nextUpg ? nextUpg.cost : null,
        planetBaseGarrison:
          ownTurret && !this.planetTurret.isSpaceBase && this.planetTurret.base
            ? this.planetTurret.base.garrisonCount || 0
            : 0,
        planetBaseGarrisonMax: PLANET_GARRISON_MAX,
      };
    } else if (this.planetWalk.active) {
      const baseHud = this.planetWalk.hudState();
      const shipDist = Math.round(this.planetWalk.distanceToParkedShip());
      const ownPb = this.ownPlanetBase(this.planetWalk.planet?.id);
      const nearOwnPlanetBase = Boolean(
        ownPb &&
          ownPb.getWorldPosition(this._tmpVecA).distanceTo(this.planetWalk.worldPos) < 10
      );
      const nextUpg = ownPb ? this.home.nextPlanetUpgrade() : null;
      onFoot = {
        ...baseHud,
        shipDist,
        canBoardShip: shipDist <= 8.5,
        hasPlanetBase: Boolean(ownPb),
        nearOwnPlanetBase,
        nearPlanetBase: Boolean(this.nearestPlanetBase(9.5)),
        planetBaseTurrets: ownPb ? ownPb.activeTurretCount() : 0,
        planetBaseNextCost: nextUpg ? nextUpg.cost : null,
        planetBaseGarrison: ownPb ? ownPb.garrisonCount || 0 : 0,
        planetBaseGarrisonMax: PLANET_GARRISON_MAX,
        planetBaseCombat: nearOwnPlanetBase && ownPb?.combat ? { ...ownPb.combat } : null,
        wildlife: this.wildlife
          ? this.wildlife.getCounts()
          : { total: 0, hostile: 0, passive: 0 },
        mining: this.planetWalk.planet ? getPlanetMiningProfile(this.planetWalk.planet) : null,
      };
    } else if (this.walk.active) {
      onFoot = this.walk.hudState();
    }

    const refPos = this.planetTurret.active
      ? this.third.camera.position
      : this.planetWalk.active
      ? this.planetWalk.worldPos
      : this.player?.position || WORLD_CENTER;

    const pilots = [];
    for (const pilot of this.remotePilots.values()) {
      const planetName = pilot.planetId
        ? PLANET_DEFS.find((pl) => pl.id === pilot.planetId)?.name || null
        : null;
      pilots.push({
        id: pilot.id,
        name: pilot.name || 'Pilot',
        dist: Math.round(refPos.distanceTo(pilot.mesh.position)),
        mode: pilot.mode || 'space',
        planetName,
      });
    }
    pilots.sort((a, b) => a.dist - b.dist);

    let citadelHud = null;
    if (this.enemyCity && this.player) {
      const refPos = this.planetWalk.active ? this.planetWalk.worldPos : this.player.position;
      const brimstone = this.enemyCity.planetDef;
      if (brimstone) {
        const dSq =
          (refPos.x - brimstone.position.x) ** 2 +
          (refPos.y - brimstone.position.y) ** 2 +
          (refPos.z - brimstone.position.z) ** 2;
        if (dSq <= 260 * 260) {
          citadelHud = this.enemyCity.getHudSummary();
        }
      }
    }

    this.onHudUpdate({
      ready: this.ready,
      connected: this.connected,
      connecting: this.connecting,
      playerName: this.playerName,
      telegramProfile: getTelegramProfile(),
      pubkey: this.nostrPubKey,
      npub,
      isEphemeral: this.isEphemeral,
      hp: Math.max(0, Math.round(this.hp)),
      maxHp: this.maxHp,
      boostEnergy: Math.round(this.boostEnergy),
      isBoosting: this.isBoosting,
      score: this.score,
      kills: this.kills,
      enemyCount: this.enemies.size,
      citadel: citadelHud,
      speed: Math.round(this.playerSpeedDisplay),
      position: pos,
      nearestEnemyDist:
        this.nearestEnemyDist !== null ? Math.round(this.nearestEnemyDist) : null,
      nearestBase: this.nearestBase && {
        name: this.nearestBase.name,
        own: this.nearestBase.pubkey === this.nostrPubKey,
      },
      dockedAtBase: this.dockedAtBase
        ? { name: this.dockedAtBase.name, pubkey: this.dockedAtBase.pubkey }
        : null,
      muted: this.planetAudio.muted,
      hasBase: Boolean(this.ownBase()?.userData.claimed),
      occupying: this.occupying,
      alloy: this.home.alloy,
      shipUpgrades: this.shipUpgrades.serialize(),
      upgradeProximity: this.getShipUpgradeProximity(),
      shipRepair: getShipRepairCost(this.hp, this.maxHp),
      spaceShieldNextCost: this.home.nextSpaceShieldCost(),
      planetShieldNextCost: this.home.nextPlanetShieldCost(),
      spaceBaseCombat:
        this.walk.active && this.walk.view?.base?.userData?.combat
          ? { ...this.walk.view.base.userData.combat }
          : null,
      spaceBaseCost: SPACE_BASE_COST,
      planetBaseCost: PLANET_BASE_COST,
      planetGarrisonCost: PLANET_GARRISON_COST,
      beaconActive: now < (this.beaconActiveUntil || 0),
      onFoot,
      nearPlanet: this.nearPlanet,
      gravityWell: this.gravityWell,
      pilotCount: this.remotePilots.size + 1,
      lobby: this.lobby ? { ...this.lobby, playerCount: this.remotePilots.size + 1 } : null,
      pilots,
      edge: this.edge,
      dilation: dilationFactor(this.edge),
      rimDistance: this.player
        ? Math.max(0, Math.round(GAME_CONSTANTS.WORLD_RADIUS - distanceFromCenter(this.player.position)))
        : null,
      touch: isTouchDevice,
      ...this.buildTactical(),
      isServer: this.serverId === this.peerId,
      pointerLocked: this.pointerLocked,
      recentNotes: this.recentNotes.slice(0, 4),
      toast: this.toast,
      damageFlashAt: this.damageFlashAt,
      hitMarkerAt: this.hitMarkerAt,
      invulnerable: Date.now() < this.invulnUntil,
      isRespawning: this.isRespawning,
      respawnTimer: Math.max(0, Number(this.respawnTimer.toFixed(1))),
      respawnDuration: this.respawnDuration,
      respawnCause: this.respawnCause,
    });
  }

  /** Radar contacts (x right, y forward, in world units) and off-screen attackers. */
  buildTactical() {
    const contacts = [];
    const threats = [];
    let lockedBy = 0;
    if (!this.player || !this.controls) return { contacts, threats, lockedBy, rim: null };

    const range = GAME_CONSTANTS.RADAR_RANGE;
    const cam = this.third.camera;
    // Orient radar to the active view: turret cupola, planet horizon, or ship plane
    let p;
    let forward;
    let right;
    let up;
    if (this.planetTurret.active) {
      p = cam.position;
      forward = cam.getWorldDirection(this._tmpVecA).normalize();
      up = this.planetTurret._worldUp;
      right = this._tmpVecB.crossVectors(forward, up);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      else right.normalize();
    } else if (this.planetWalk.active) {
      p = this.planetWalk.worldPos;
      forward = this.planetWalk._worldForward;
      up = this.planetWalk._worldUp;
      right = this._tmpVecB.crossVectors(forward, up);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      else right.normalize();
    } else {
      p = this.player.position;
      ({ forward, right, up } = this.controls);
    }
    const d = new THREE.Vector3();
    const toRadar = (pos) => {
      d.copy(pos).sub(p);
      return { x: Math.round(d.dot(right)), y: Math.round(d.dot(forward)), dy: Math.round(d.dot(up)) };
    };
    const add = (id, type, pos, reach = range) => {
      if (pos.distanceTo(p) > reach) return;
      contacts.push({ id, type, ...toRadar(pos) });
    };

    for (const [pubkey, base] of Object.entries(this.profiles)) {
      const home = pubkey === this.nostrPubKey && base.userData.claimed;
      add(pubkey, home ? 'home' : 'base', base.position, home ? Infinity : range);
    }
    let addedPlanet = false;
    let nearestPlanet = null;
    let nearestPlanetDist = Infinity;
    const enemyHomePlanet = getEnemyHomePlanet(PLANET_DEFS);
    let addedEnemyHome = false;
    for (const def of PLANET_DEFS) {
      d.set(def.position.x - p.x, def.position.y - p.y, def.position.z - p.z);
      const dist = d.length();
      if (dist < nearestPlanetDist) {
        nearestPlanetDist = dist;
        nearestPlanet = def;
      }
      const isHome = Boolean(enemyHomePlanet && def.id === enemyHomePlanet.id);
      if (dist > range && !isHome) continue;
      addedPlanet = true;
      if (isHome) addedEnemyHome = true;
      contacts.push({
        id: `planet_${def.id}`,
        type: 'planet',
        color: def.palette.radar,
        isEnemyHomeBase: isHome,
        x: Math.round(d.dot(right)),
        y: Math.round(d.dot(forward)),
        dy: Math.round(d.dot(up)),
      });
    }
    if (!addedEnemyHome && enemyHomePlanet) {
      d.set(
        enemyHomePlanet.position.x - p.x,
        enemyHomePlanet.position.y - p.y,
        enemyHomePlanet.position.z - p.z
      );
      contacts.push({
        id: `planet_${enemyHomePlanet.id}`,
        type: 'planet',
        color: enemyHomePlanet.palette.radar,
        isEnemyHomeBase: true,
        x: Math.round(d.dot(right)),
        y: Math.round(d.dot(forward)),
        dy: Math.round(d.dot(up)),
      });
    }
    if (!addedPlanet && nearestPlanet) {
      d.set(
        nearestPlanet.position.x - p.x,
        nearestPlanet.position.y - p.y,
        nearestPlanet.position.z - p.z
      );
      contacts.push({
        id: `planet_${nearestPlanet.id}`,
        type: 'planet',
        color: nearestPlanet.palette.radar,
        x: Math.round(d.dot(right)),
        y: Math.round(d.dot(forward)),
        dy: Math.round(d.dot(up)),
      });
    }
    for (const s of this.galaxy?.getStarContacts() || []) {
      if (s.position.distanceTo(p) > range) continue;
      contacts.push({
        id: s.id,
        type: 'star',
        color: s.color,
        ...toRadar(s.position),
      });
    }
    this.hazards.forEach((h, i) => {
      const grav = h.gravityRange || 0;
      if (h.mesh.position.distanceTo(p) > range + grav) return;
      contacts.push({
        id: h.id || `h${i}`,
        type: h.type,
        range: h.gravityRange,
        isCore: Boolean(h.isCore),
        ...toRadar(h.mesh.position),
      });
    });
    const now = performance.now();
    for (const pilot of this.remotePilots.values()) {
      const beacon = Boolean(pilot.beaconUntil && now < pilot.beaconUntil);
      if (pilot.alive && (pilot.mode !== 'base' || beacon)) {
        contacts.push({
          id: pilot.id,
          type: 'pilot',
          beacon,
          ...toRadar(pilot.mesh.position),
        });
      }
    }
    this.asteroids?.rocks.forEach((r, i) => {
      if (r.hp > 0) add(`r${i}`, 'rock', r.position);
    });
    const view = new THREE.Vector3();
    for (const enemy of this.enemies.values()) {
      const onMe = enemy.brain.targetId === this.netId;
      add(enemy.id, onMe ? 'enemy-locked' : 'enemy', enemy.mesh.position);
      if (!onMe) continue;
      lockedBy += 1;
      view.copy(enemy.mesh.position).applyMatrix4(cam.matrixWorldInverse);
      const offAxis = Math.atan2(Math.hypot(view.x, view.y), -view.z);
      if (offAxis > 0.45) {
        threats.push({ id: enemy.id, angle: Math.round((Math.atan2(view.x, view.y) * 180) / Math.PI) });
      }
    }

    // Where the rim of the universe cuts the radar plane
    const rim = toRadar(WORLD_CENTER);
    const rimRadius = Math.sqrt(Math.max(0, GAME_CONSTANTS.WORLD_RADIUS ** 2 - rim.dy * rim.dy));
    return { contacts, threats, lockedBy, rim: { ...rim, r: Math.round(rimRadius) } };
  }

  /** Gives the mouse to the ship. Browsers may refuse, so every later click tries again. */
  lockPointer() {
    const canvas = this.canvas || this.game?.canvas;
    if (!canvas?.requestPointerLock || document.pointerLockElement === canvas) return;
    try {
      // Older browsers return nothing here, newer ones a promise
      const req = canvas.requestPointerLock();
      if (req && typeof req.catch === 'function') req.catch(() => {});
    } catch {
      // Same as a refusal
    }
  }

  unlockPointer() {
    try {
      if (document.pointerLockElement && document.exitPointerLock) {
        document.exitPointerLock();
      }
    } catch {
      // Ignore
    }
  }

  async publishToPool(signedEvent) {
    const results = pool.publish(relays, signedEvent);
    if (Array.isArray(results)) {
      return Promise.any(results);
    }
    // Fallback if publish returned a single promise or emitter
    return results;
  }

  async sendEnteredGameMsg() {
    if (!this.nostrPubKey || this.lobby?.isPublic === false) return;
    try {
      const event = {
        kind: NOSTR_CONSTANTS.KIND_ENTERED_GAME,
        pubkey: this.nostrPubKey,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          [
            'e',
            NOSTR_CONSTANTS.NOSTR_SPACE_ROOT_EVENT_ID,
            relays[0],
            'root',
          ],
          ['t', NOSTR_CONSTANTS.NOSTR_SPACE_TAG],
          ['peerJsId', this.serverId || this.peerId || ''],
        ],
        content:
          this.serverId === this.peerId
            ? 'Just entered NostrSpace as the server!'
            : `Just entered NostrSpace at server ${this.serverId}!`,
      };
      const signed = await this.signEvent(event);
      await this.publishToPool(signed);
    } catch (err) {
      console.warn('Could not publish entered-game message:', err);
    }
  }

  async connect(opts = {}) {
    const cleanCallsign = typeof opts.callsign === 'string' ? opts.callsign.trim() : '';
    if (cleanCallsign) {
      try {
        localStorage.setItem('nostr-callsign', cleanCallsign);
      } catch {
        // Ignore storage access errors
      }
    }

    if (this.connected) {
      if (cleanCallsign && this.isEphemeral) {
        await this.refreshPlayerIdentity(cleanCallsign);
        this.pushHudState(true);
      }
      return true;
    }
    if (this.connecting) return false;
    this.connecting = true;
    this.pushHudState(true);

    try {
      let keys = null;
      this.isEphemeral = false;

      if (opts.useExtension && typeof window !== 'undefined' && window.nostr) {
        try {
          keys = await connectWallet();
        } catch (err) {
          console.warn('Nostr extension connect failed, falling back to local keypair:', err);
        }
      }

      if (!keys || !keys.pk) {
        keys = await generateKeys();
        this.sk = keys.sk;
        this.isEphemeral = true;
      }

      const newNostrPubKey = keys.pk;
      let newProfile = null;
      try {
        newProfile = await pool.get(relays, {
          authors: [newNostrPubKey],
          kinds: [0],
        });
      } catch (err) {
        console.warn('Profile fetch failed, using fallback:', err);
      }

      if (!newProfile) {
        newProfile = { pubkey: newNostrPubKey };
      }

      this.playerProfile = newProfile;
      this.nostrPubKey = newNostrPubKey;
      this.connected = true;
      this.connecting = false;
      this.openHome();

      // Update player visuals without destroying physics body or camera target
      await this.refreshPlayerIdentity(cleanCallsign);

      this.emitToast(
        this.isEphemeral
          ? `Connected with Nostr key (${this.playerName})`
          : `Connected as ${this.playerName}`,
        'success'
      );

      return true;
    } catch (err) {
      console.error('Nostr connect failed:', err);
      this.connecting = false;
      this.emitToast('Nostr connection failed. Try again.', 'error');
      return false;
    } finally {
      this.pushHudState(true);
    }
  }

  async connectLNC() {
    try {
      this.fetchingAssets = true;
      const pairingPhrase = window.prompt('Enter readonly testnet LNC Pairing Phrase');
      if (!pairingPhrase) {
        this.fetchingAssets = false;
        return;
      }
      const pwd = window.prompt('Define a password');
      if (!pwd) {
        this.fetchingAssets = false;
        return;
      }
      const lnc = new LNC({ pairingPhrase, password: pwd });
      await lnc.preload();
      await lnc.run();
      await lnc.connect();
      this.lnc = lnc;
      this.emitToast('LNC connected. Loading Taproot assets...', 'success');
      await delay(1500);
      this.fetchingAssets = false;
      await this.fetchAssetsLNC();
    } catch (err) {
      console.error('LNC error:', err);
      this.fetchingAssets = false;
      this.emitToast('LNC connection failed.', 'error');
    }
  }

  async fetchAssetsLNC() {
    try {
      this.fetchingAssets = true;
      const taprootAssets = this.lnc?.tapd?.taprootAssets;
      if (!taprootAssets) {
        this.fetchingAssets = false;
        return;
      }
      const data = await taprootAssets.listAssets();
      const assetsArr = [];
      for (const asset of data.assets || []) {
        if (asset.assetType === 'COLLECTIBLE') {
          const meta = await taprootAssets.fetchAssetMeta({
            asset_id: asset.assetGenesis.assetId.replace(/\+/g, '-').replace(/\//g, '_'),
          });
          assetsArr.push({
            ...asset,
            decodedMeta: Buffer.from(meta.data, 'base64').toString('utf8'),
          });
        } else {
          const name = asset.assetGenesis.name;
          const amount = asset.amount;
          const genesisPoint = asset.assetGenesis.genesisPoint;
          if (
            genesisPoint ===
              'd093a015ac32b4e29e9da1b2fab45acf27b21b8f34fe949a86a691802cd21765:1' &&
            !this.tapVelCheck
          ) {
            this.tapVelCheck = true;
            this.speedMultiplier = 1 + Math.min(Number(amount) / 100, 2);
            this.emitToast(`Speed boost unlocked from ${name} (${amount})!`, 'success');
          }
          assetsArr.push(asset);
        }
      }
      this.tapVelCheck = false;
      this.fetchingAssets = false;
      this.assetsArr = assetsArr;
    } catch (err) {
      console.error('Taproot asset fetch error:', err);
      this.fetchingAssets = false;
    }
  }

  async create(lights) {
    this.mainDirLight = lights?.directionalLight || null;
    this.hemiLight = lights?.hemisphereLight || null;
    this.ambientLight = lights?.ambientLight || null;
    // One-shot cosmic PMREM PBR environment map (works on BOTH mobile & desktop at zero per-frame cost!)
    if (this.third.renderer) {
      this._spaceEnvRT = initSpaceEnvironment(this.third.renderer, this.third.scene);
    }

    if (isTouchDevice) {
      // Mobile GPU tier: skip real-time shadow maps & post-processing passes, apply ACES Filmic directly
      if (this.third.renderer) {
        this.third.renderer.setPixelRatio(1);
        this.third.renderer.shadowMap.enabled = false;
        this.third.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.third.renderer.toneMappingExposure = 1.04;
      }
      if (lights?.directionalLight) {
        lights.directionalLight.castShadow = false;
      }
    } else if (this.third.renderer) {
      // Desktop GPU tier: soft PCF shadows + HalfFloat selective emissive bloom + ACES Filmic + Cosmic Film grade
      this.third.renderer.shadowMap.enabled = true;
      this.third.renderer.shadowMap.type = THREE.PCFShadowMap;
      if (lights?.directionalLight) {
        lights.directionalLight.castShadow = true;
        lights.directionalLight.shadow.mapSize.set(1024, 1024);
        lights.directionalLight.shadow.radius = 3;
        lights.directionalLight.shadow.bias = -0.0005;
        lights.directionalLight.shadow.normalBias = 0.04;
        const sc = lights.directionalLight.shadow.camera;
        sc.near = 20;
        sc.far = 520;
        sc.left = -95;
        sc.right = 95;
        sc.top = 95;
        sc.bottom = -95;
        sc.updateProjectionMatrix();
      }
      try {
        const size = new THREE.Vector2();
        this.third.renderer.getDrawingBufferSize(size);
        const w = Math.max(1, Math.floor(size.x));
        const h = Math.max(1, Math.floor(size.y));
        // Tone map ONCE inside the final composite shader
        this.third.renderer.toneMapping = THREE.NoToneMapping;
        const rt = new THREE.WebGLRenderTarget(w, h, {
          type: THREE.HalfFloatType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
        });
        const composer = new EffectComposer(this.third.renderer, rt);
        composer.addPass(new RenderPass(this.third.scene, this.third.camera));
        const bloomGradePass = new ShaderPass(COSMIC_BLOOM_ACES_GRADE_SHADER);
        bloomGradePass.uniforms.uResolution.value.set(w, h);
        composer.addPass(bloomGradePass);
        this._bloomComposer = composer;
        this.third.composer = composer;
        this._bloomGradePass = bloomGradePass;
      } catch (err) {
        console.warn('Falling back to direct ACES renderer without bloom composer:', err);
        this._bloomComposer = null;
        this.third.composer = null;
        this.third.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.third.renderer.toneMappingExposure = 1.04;
      }
    }
    this._atmoFog = new THREE.FogExp2(0x0b1730, 0);
    this._fogDayColor = new THREE.Color();
    this._fogNightColor = new THREE.Color(0x070d1f);
    if (lights) {
      lights.hemisphereLight.intensity = 0.35;
      lights.ambientLight.intensity = 0.22;
      lights.directionalLight.intensity = 2.0;
      lights.directionalLight.position.set(120, 200, 100);
    }

    // Subtle rim light so spaceships pop against dark space without washing out planet night sides
    const rimLight = new THREE.DirectionalLight(0x4cc9f0, 0.32);
    rimLight.position.set(-100, -40, -120);
    this.third.scene.add(rimLight);
    this.rimLight = rimLight;

    this.third.camera.far = Math.max(this.third.camera.far || 1000, isTouchDevice ? 5200 : 9600);
    this.third.camera.updateProjectionMatrix();

    this.docked = true;
    this.uiBlocked = true;
    await this.generatePlayer();
    this.setControls();
    this.galaxy = new GalaxyView(this.third.scene);
    this.hazards.push(...this.galaxy.getBlackHoleHazards());
    this.warp = new SpacetimeWarp(this.third);
    this.planets = new PlanetSystem(this.third.scene);
    const enemyHomePlanet = getEnemyHomePlanet(PLANET_DEFS);
    this.enemyCity = enemyHomePlanet
      ? new EnemyCityView(enemyHomePlanet, this.third.scene, { isMobile: isTouchDevice })
      : null;
    this.lastCitadelScrambleAt = 0;
    this.wildlife = new PlanetWildlifeManager(this.third.scene);
    this.asteroids = new Asteroids(this.third.scene);
    this.combatVfx = new CombatVFX(this.third.scene, { isMobile: isTouchDevice });
    this.snowWeather = new PlanetSnowWeather(this.third.scene, { isMobile: isTouchDevice });
    if (this.isDemoMode) {
      this.demoDirector = new DemoDirector(this);
      this.demoDirector.start();
      if (typeof window !== 'undefined') {
        window.__NOSTRSPACE_DEMO__ = {
          ready: true,
          setupShot: (name) => this.demoDirector.setupShot(name),
          step: (dt) => this.demoDirector.step(dt),
          // Benchmark hook (tools/bench.mjs): renderer.info and the composer's pixel size
          renderer: this.third.renderer,
        };
      }
    } else {
      this.subscribeNostrEvents();
    }

    this.ready = true;
    this.pushHudState(true);
  }

  cleanup() {
    this.planetAudio?.dispose();
    this.keyboard?.dispose();
    this.keyboard = null;
    for (const sub of this.subscriptions) {
      try {
        sub?.close?.();
      } catch {
        // ignore
      }
    }
    this.subscriptions = [];
    this.planetTurret?.leave(this.third?.scene);
    this.wildlife?.clear();
    if (this.planetBases) {
      for (const pb of this.planetBases.values()) {
        pb.dispose(this.third?.scene);
      }
      this.planetBases.clear();
    }
    this.galaxy?.dispose();
    this.galaxy = null;
    this.combatVfx?.dispose();
    this.combatVfx = null;
    this.snowWeather?.dispose(this.third?.scene);
    this.snowWeather = null;
    this.warp?.dispose();
    this.warp = null;
    if (this._onPointerLockChange) {
      document.removeEventListener('pointerlockchange', this._onPointerLockChange);
    }
    if (this._onMouseDown) {
      this.game?.canvas?.removeEventListener('mousedown', this._onMouseDown);
    }
    if (this._onCanvasClick) {
      this.game?.canvas?.removeEventListener('click', this._onCanvasClick);
    }
    if (this._onPointerDownAudio) {
      window.removeEventListener('pointerdown', this._onPointerDownAudio);
    }
    if (this._onMouseUp) {
      window.removeEventListener('mouseup', this._onMouseUp);
    }
    if (this._onMouseMove) {
      window.removeEventListener('mousemove', this._onMouseMove);
    }
  }

  setControls() {
    const canvas = this.canvas || this.game?.canvas;
    if (canvas) {
      this._onPointerLockChange = () => {
        const locked = document.pointerLockElement === canvas;
        this.pointerLocked = locked;
        this.isDragging = false;
        if (!locked) this.mouseFireHeld = false;
        canvas.style.cursor = locked ? 'none' : 'crosshair';
        // Browsers report the jump to the locked position as one huge movement
        this.ignoreMouseUntil = performance.now() + 120;
        this.pushHudState(true);
      };
      document.addEventListener('pointerlockchange', this._onPointerLockChange);

      // Drag fallback when pointer isn't locked & left-click shoot when locked
      this._onMouseDown = (e) => {
        this.planetAudio?.unlock();
        if (this.uiBlocked || e.button !== 0) return;
        if (document.pointerLockElement === canvas) {
          this.mouseFireHeld = true;
          this.shoot();
        } else {
          this.lockPointer();
          this.isDragging = true;
          this.lastPointer = { x: e.clientX, y: e.clientY };
        }
      };
      // Backup click lock for browsers that prefer click gestures or after Esc cooldown
      this._onCanvasClick = (e) => {
        if (this.uiBlocked || e.button !== 0) return;
        if (document.pointerLockElement !== canvas) {
          this.lockPointer();
        }
      };
      this._onMouseMove = (e) => {
        if (this.uiBlocked) return;
        if (document.pointerLockElement === canvas) {
          if (performance.now() < this.ignoreMouseUntil) return;
          // Several movements can arrive in one frame, and all of them count
          this.moveRight += e.movementX;
          this.moveTop -= e.movementY;
          return;
        }
        if (!this.isDragging) return;
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        this.lastPointer = { x: e.clientX, y: e.clientY };
        this.moveRight += dx * 0.65;
        this.moveTop += -dy * 0.65;
      };
      this._onMouseUp = () => {
        this.isDragging = false;
        this.mouseFireHeld = false;
      };

      canvas.style.cursor = 'crosshair';
      canvas.addEventListener('mousedown', this._onMouseDown);
      canvas.addEventListener('click', this._onCanvasClick);
      window.addEventListener('mousemove', this._onMouseMove);
      window.addEventListener('mouseup', this._onMouseUp);
    }

    this.keyboard = new KeyboardState();
    this.keys = {
      a: this.keyboard.addKey('a'),
      w: this.keyboard.addKey('w'),
      d: this.keyboard.addKey('d'),
      s: this.keyboard.addKey('s'),
      f: this.keyboard.addKey('f'),
      e: this.keyboard.addKey('e'),
      c: this.keyboard.addKey('c'),
      t: this.keyboard.addKey('t'),
      k: this.keyboard.addKey('k'),
      o: this.keyboard.addKey('o'),
      u: this.keyboard.addKey('u'),
      x: this.keyboard.addKey('x'),
      q: this.keyboard.addKey('q'),
      r: this.keyboard.addKey('r'),
      b: this.keyboard.addKey('b'),
      v: this.keyboard.addKey('v'),
      h: this.keyboard.addKey('h'),
      j: this.keyboard.addKey('j'),
      space: this.keyboard.addKey('space'),
      shift: this.keyboard.addKey('shift'),
      up: this.keyboard.addKey('up'),
      down: this.keyboard.addKey('down'),
      left: this.keyboard.addKey('left'),
      right: this.keyboard.addKey('right'),
    };

    // Unlock Web Audio on first pointer or keyboard gesture
    this._onPointerDownAudio = () => this.planetAudio?.unlock();
    window.addEventListener('pointerdown', this._onPointerDownAudio);
    this.keyboard.onAnyKeyDown(() => this.planetAudio?.unlock());
  }

  setTouchStick(x, y) {
    this.planetAudio?.unlock();
    this.touchStickX = Number.isFinite(x) ? THREE.MathUtils.clamp(x, -1, 1) : 0;
    this.touchStickY = Number.isFinite(y) ? THREE.MathUtils.clamp(y, -1, 1) : 0;
  }

  addTouchLookDelta(dx, dy) {
    this.planetAudio?.unlock();
    if (this.uiBlocked || this.isRespawning) return;
    if (Number.isFinite(dx)) this.touchLookX += dx;
    if (Number.isFinite(dy)) this.touchLookY += dy;
  }

  setTouchControl(control, value) {
    this.planetAudio?.unlock();
    const on = Boolean(value);
    if (control === 'fire') {
      this.touchFireHeld = on;
      if (on && !this.uiBlocked && !this.isRespawning) this.shoot();
    } else if (control === 'fly') {
      this.move = on;
    } else if (control === 'boost') {
      this.boostHeld = on;
    } else if (control === 'brake') {
      this.touchBrakeHeld = on;
    } else if (control === 'up') {
      this.touchUpHeld = on;
    } else if (control === 'jump') {
      this.touchJumpHeld = on;
    } else if (control === 'roll') {
      this.touchRoll = Number(value) || 0;
    }
  }

  /** Moves the ship immediately and zeroes its velocity. */
  teleportPlayer({ x, y, z }) {
    this.player.position.set(x, y, z);
    this.playerVelocity.set(0, 0, 0);
  }

  /** Moves the ship while preserving the given velocity. */
  syncPlayerBody(pos, vel) {
    this.player.position.set(pos.x, pos.y, pos.z);
    this.playerVelocity.set(vel.x, vel.y, vel.z);
  }

  /** Anchors the parked ship upright and flush on the planet surface or docking clamp. */
  syncParkedShipTransform(pos, quat) {
    if (!this.player) return;
    this.player.position.copy(pos);
    this.player.quaternion.copy(quat);
    this.playerVelocity.set(0, 0, 0);
    if (this.shipPivot) {
      this.shipPivot.rotation.set(0, 0, 0);
      this.shipPivot.scale.set(1, 1, 1);
    }
  }

  pilotHue() {
    return hueOf(this.netId);
  }

  aimAtWorldCenter(fromPos) {
    if (!this.controls || !fromPos) return;
    const dir = new THREE.Vector3(
      WORLD_CENTER.x - fromPos.x,
      WORLD_CENTER.y - fromPos.y,
      WORLD_CENTER.z - fromPos.z
    );
    if (dir.lengthSq() > 1) {
      dir.normalize();
      const mat = new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), dir.clone().negate(), UPRIGHT);
      this.controls.setOrientation(new THREE.Quaternion().setFromRotationMatrix(mat));
    }
  }

  respawn(resetHp = true) {
    if (!this.player) return;
    this.landedPlanet = null;

    // Smart planetary respawn: if the pilot died on a planet where they own an outpost, respawn there
    if (resetHp && this.diedOnPlanetId) {
      const pb = this.ownPlanetBase(this.diedOnPlanetId);
      this.diedOnPlanetId = null;
      if (pb) {
        const tan = anyTangent(pb.localDir);
        const spawnDir = glideOnSphere(
          { x: pb.localDir.x, y: pb.localDir.y, z: pb.localDir.z },
          tan,
          3.4,
          pb.planetDef.radius
        );
        this.planetWalk.enterAtSpot(
          pb.planetDef,
          spawnDir,
          pb.localDir,
          this.pilotHue(),
          this.third.scene
        );
        const parked = this.planetWalk.getParkedShipTransform(this._tmpVecA, this._tmpQuat);
        this.syncParkedShipTransform(parked.position, parked.quaternion);
        this.wildlife?.setActivePlanet(pb.planetDef, this.recentNostrActions, this.planetWalk.up);

        this.hp = this.maxHp;
        this.boostEnergy = 100;
        this.invulnUntil = Date.now() + GAME_CONSTANTS.PLAYER_RESPAWN_INVULN_MS;
        this.isRespawning = false;
        this.respawnTimer = 0;
        this.respawnCause = '';
        if (this.shipPivot) this.shipPivot.visible = true;
        if (this.playerNameSprite) this.playerNameSprite.visible = true;
        if (this.playerAvatarCircle) this.playerAvatarCircle.visible = true;
        if (this.reentryMesh) this.reentryMesh.visible = false;
        this.takeMouse();
        this.emitToast(`Respawned at your planetary base on ${pb.planetDef.name}!`, 'success');
        this.pushHudState(true);
        return;
      }
    }

    const jitter = () => Math.random() * 14 - 7;
    const spawn = new THREE.Vector3(
      PLAYER_SPAWN.x + jitter(),
      PLAYER_SPAWN.y + jitter(),
      PLAYER_SPAWN.z + jitter()
    );

    const base = this.ownBase();
    if (base?.userData.claimed) {
      spawn.copy(base.position).add(new THREE.Vector3(jitter(), 14, jitter()));
    }
    this.teleportPlayer(spawn);

    if (resetHp) {
      this.hp = this.maxHp;
      this.boostEnergy = 100;
      this.invulnUntil = Date.now() + GAME_CONSTANTS.PLAYER_RESPAWN_INVULN_MS;
      this.isRespawning = false;
      this.respawnTimer = 0;
      this.respawnCause = '';
      if (this.shipPivot) this.shipPivot.visible = true;
      if (this.playerNameSprite) this.playerNameSprite.visible = true;
      if (this.playerAvatarCircle) this.playerAvatarCircle.visible = true;
      if (this.reentryMesh) this.reentryMesh.visible = false;
      if (this.controls) {
        this.controls.targetRadius = 1.75;
        this.aimAtWorldCenter(spawn);
      }
      this.spawnExplosion(this.player.position, 0x38f9d7, 10);
    }
    this.pushHudState(true);
  }

  spawnShipDestructionEffect(position, isBlackHole = false) {
    if (this.combatVfx) {
      this.combatVfx.spawnShipDestruction(position, isBlackHole);
    } else {
      // Multi-layered fiery/plasma burst fallback
      this.spawnExplosion(position, isBlackHole ? 0xc084fc : 0xff5e78, 24);
      this.spawnExplosion(position, isBlackHole ? 0x7c3aed : 0xffb703, 18);
      this.spawnExplosion(position, 0xffffff, 10);
    }

    // Expanding shockwave ring
    const ringGeo = new THREE.TorusGeometry(0.9, 0.16, 10, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: isBlackHole ? 0xd8b4fe : 0xff9f1c,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(position);
    ring.lookAt(this.third.camera.position);
    this.third.scene.add(ring);
    this.shockwaves.push({
      mesh: ring,
      mat: ringMat,
      life: 0.95,
      maxLife: 0.95,
      maxScale: 14,
    });

    // Tumbling metallic hull debris shards
    const shardGeo = new THREE.TetrahedronGeometry(0.35, 0);
    const shardMat = new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 1,
    });
    for (let i = 0; i < 12; i += 1) {
      const shard = new THREE.Mesh(shardGeo, shardMat);
      shard.position.copy(position);
      const scale = 0.6 + Math.random() * 1.1;
      shard.scale.setScalar(scale);
      this.third.scene.add(shard);
      const dir = new THREE.Vector3(
        Math.random() - 0.5,
        Math.random() - 0.5,
        Math.random() - 0.5
      )
        .normalize()
        .multiplyScalar(7 + Math.random() * 18);
      this.particles.push({
        mesh: shard,
        mat: shardMat,
        velocity: dir,
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 8,
          (Math.random() - 0.5) * 8,
          (Math.random() - 0.5) * 8
        ),
        life: 1.4 + Math.random() * 0.9,
        maxLife: 2.3,
      });
    }
  }

  triggerPlayerDeath(sourceLabel = 'Enemy fire') {
    if (this.isRespawning || !this.player) return;
    this.landedPlanet = null;
    this.dockedAtBase = null;
    this.planetTurret?.leave(this.third.scene);
    this.isRespawning = true;
    this.respawnTimer = this.respawnDuration;
    this.respawnCause = sourceLabel;
    this.hp = 0;
    this.isBoosting = false;
    this.unlockPointer?.();

    const isBlackHole = sourceLabel.toLowerCase().includes('black hole');
    this.spawnShipDestructionEffect(this.player.position, isBlackHole);

    // Hide intact ship while debris drifts outward
    if (this.shipPivot) this.shipPivot.visible = false;
    if (this.playerNameSprite) this.playerNameSprite.visible = false;
    if (this.playerAvatarCircle) this.playerAvatarCircle.visible = false;

    this.playerVelocity.set(0, 0, 0);
    this.third.camera?.up?.set(0, 1, 0);

    this.pushHudState(true);
  }

  damagePlayer(amount, sourceLabel = 'Enemy fire', bypassInvuln = false) {
    if (
      this.isRespawning ||
      this.docked ||
      (this.walk.active && !this.planetTurret.active)
    ) return;
    if (!bypassInvuln && Date.now() < this.invulnUntil) return;
    this.hp = Math.max(0, this.hp - amount);
    this.damageFlashAt = Date.now();

    if (this.hp <= 0) {
      if (this.planetTurret.active) {
        this.planetTurret.leave(this.third.scene);
      }
      if (this.walk.active) {
        this.walk.leave();
        this.player.visible = true;
      }
      this.diedOnPlanetId = this.planetWalk.active ? this.planetWalk.planet?.id || null : null;
      if (this.planetWalk.active) this.planetWalk.leave(this.third.scene);
      this.wildlife?.clear();
      this.triggerPlayerDeath(sourceLabel);
    }
    this.pushHudState(true);
  }

  applyHeatDamage(amount, sourceLabel, now) {
    if (this.isRespawning || this.docked || this.planetWalk.active || amount <= 0) return;
    if (Date.now() < this.invulnUntil) return;
    this.hp = Math.max(0, this.hp - amount);
    if (now - this.lastHeatFlashAt > 420) {
      this.lastHeatFlashAt = now;
      this.damageFlashAt = now;
      this.pushHudState(true);
    }
    if (this.hp <= 0) {
      if (this.planetTurret.active && this.planetTurret.isSpaceBase) {
        this.leaveSpaceBaseTurret();
      }
      if (this.walk.active) {
        this.walk.leave();
        this.player.visible = true;
      }
      this.diedOnPlanetId = this.planetWalk.active ? this.planetWalk.planet?.id || null : null;
      if (this.planetWalk.active) this.planetWalk.leave(this.third.scene);
      this.wildlife?.clear();
      this.triggerPlayerDeath(sourceLabel);
      this.pushHudState(true);
    }
  }

  subscribeNostrEvents() {
    const nowSec = Math.floor(Date.now() / 1000);
    const filters = [
      {
        '#t': [NOSTR_CONSTANTS.NOSTR_SPACE_TAG],
        kinds: [NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA],
        limit: 100,
      },
      {
        kinds: [NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA],
        '#d': [NOSTR_CONSTANTS.NOSTR_SPACE_PLANET_BASE_D],
        limit: 60,
      },
      {
        kinds: [NOSTR_CONSTANTS.KIND_SHORT_TEXT_NOTE],
        since: nowSec - 20,
        limit: 8,
      },
      {
        kinds: [NOSTR_CONSTANTS.KIND_REPOST],
        since: nowSec - 60,
        limit: 10,
      },
      {
        kinds: [
          NOSTR_CONSTANTS.KIND_REACTION,
          NOSTR_CONSTANTS.KIND_LONG_FORM,
          NOSTR_CONSTANTS.KIND_REPORT,
          NOSTR_CONSTANTS.KIND_ZAP_RECEIPT,
        ],
        since: nowSec - 90,
        limit: 18,
      },
      {
        kinds: [NOSTR_CONSTANTS.KIND_METADATA_PROFILE],
        limit: 30,
      },
    ];

    for (const filter of filters) {
      const sub = pool.subscribe(relays, filter, {
        onevent: (event) => {
          this.handleEventsEmited(event);
        },
      });
      this.subscriptions.push(sub);
    }
  }

  async handleEventsEmited(data) {
    if (!data || !this.ready) return;

    // Live planetary wildlife Nostr events (Kind 7 reactions, Kind 30023 articles, Kind 1984 reports, Kind 9735 zaps)
    if (
      data.kind === NOSTR_CONSTANTS.KIND_REACTION ||
      data.kind === NOSTR_CONSTANTS.KIND_LONG_FORM ||
      data.kind === NOSTR_CONSTANTS.KIND_REPORT ||
      data.kind === NOSTR_CONSTANTS.KIND_ZAP_RECEIPT
    ) {
      this.recentNostrActions.push({
        kind: data.kind,
        id: data.id,
        pubkey: data.pubkey,
        content: data.content,
      });
      if (this.recentNostrActions.length > 24) {
        this.recentNostrActions.shift();
      }
      if (this.wildlife?.planet) {
        this.wildlife.spawnFromNostrEvent(data, this.planetWalk.active ? this.planetWalk.up : null);
      }
      return;
    }

    // Kind 6: Reposts -> Spawn planetary dark-side enemy raiders emerging from the planet's night shadow!
    if (data.kind === NOSTR_CONSTANTS.KIND_REPOST) {
      this.addPlanetDarkSideEnemy(data);
      return;
    }

    // Kind 1: Short Text Notes -> Spawn pursuing enemy spaceship (on the planet's dark side if on/near a planet)
    if (data.kind === NOSTR_CONSTANTS.KIND_SHORT_TEXT_NOTE) {
      const activePlanet = this.getActiveOrNearestPlanet(140);
      if (activePlanet) {
        this.addPlanetDarkSideEnemy(data, activePlanet);
      } else {
        this.addEnemy(data);
      }
      return;
    }

    let subProfileData = this.profileData[data.pubkey];
    if (data.kind === NOSTR_CONSTANTS.KIND_METADATA_PROFILE) {
      subProfileData = data;
      this.profileData[data.pubkey] = subProfileData;
    } else if (!subProfileData && data.kind === NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA) {
      try {
        subProfileData = await pool.get(relays, {
          authors: [data.pubkey],
          kinds: [0],
        });
      } catch {
        subProfileData = null;
      }
      if (!subProfileData) {
        subProfileData = { pubkey: data.pubkey };
      }
      this.profileData[data.pubkey] = subProfileData;
    } else if (!subProfileData) {
      subProfileData = { pubkey: data.pubkey };
      this.profileData[data.pubkey] = subProfileData;
    }

    if (data.kind === NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA) {
      this.handleBasePosition(data, subProfileData);
      return;
    }

    if (data.kind === NOSTR_CONSTANTS.KIND_METADATA_PROFILE && subProfileData.content) {
      if (this.publickeys.has(data.pubkey) || this.profiles[data.pubkey]) return;
      if (this.publickeys.size >= GAME_CONSTANTS.MAX_PROFILES) return;
      const bytes = stringToBytes(subProfileData.pubkey);
      const info = {
        x: GAME_CONSTANTS.INITIAL_SPAWN_X + (bytes[0] - 128) * 3.5,
        y: GAME_CONSTANTS.INITIAL_SPAWN_Y + (bytes[3] - 128) * 2.5,
        z: GAME_CONSTANTS.INITIAL_SPAWN_Z + (bytes[5] - 128) * 3.5,
        profile: subProfileData,
      };
      this.addProfile(info);
      return;
    }
  }

  handleBasePosition(data, profile) {
    const tag = (name) => (data.tags || []).find((t) => t[0] === name && t[1])?.[1];
    const dTag = tag('d');
    if (
      dTag === NOSTR_CONSTANTS.NOSTR_SPACE_PLANET_BASE_D ||
      tag(NOSTR_CONSTANTS.NOSTR_SPACE_PLANET_TAG)
    ) {
      this.handlePlanetBaseEvent(data, profile);
      return;
    }

    // Relays can disagree about which claim is the latest, so an older one never wins
    if (data.created_at < (this.claimStamps[data.pubkey] || 0)) return;

    let place;
    try {
      place = JSON.parse(tag(NOSTR_CONSTANTS.NOSTR_SPACE_POSITION_TAG));
    } catch {
      return;
    }
    const position = readVector(place);
    if (!position) return;
    this.claimStamps[data.pubkey] = data.created_at;

    const bays = parseTurrets(tag(NOSTR_CONSTANTS.NOSTR_SPACE_BASE_TAG));

    if (data.pubkey === this.nostrPubKey) {
      const { home } = this;
      if (data.created_at < home.createdAt) return;
      // Work not shared yet stays; otherwise the newest claim is the truth, from any device
      if (!home.unpublished) home.bays = bays;
      home.createdAt = data.created_at;
      home.place = { x: position.x, y: position.y, z: position.z };
      home.save();
      this.placeClaimedBase(data.pubkey, profile, position, home.bays);
      if (
        !this.didInitialBaseSpawn &&
        this.inLobby &&
        !this.walk.active &&
        !this.planetWalk.active &&
        this.player &&
        this.player.position.distanceTo(PLAYER_SPAWN) < 40
      ) {
        this.spawnAtOwnSpaceBase();
      }
      return;
    }
    this.placeClaimedBase(data.pubkey, profile, position, bays);
  }

  ownBase() {
    return this.nostrPubKey ? this.profiles[this.nostrPubKey] || null : null;
  }

  /** Puts a claimed base into the world, or moves and updates the one already there. */
  placeClaimedBase(pubkey, profile, position, bays, initialVelocity = null) {
    const base = this.profiles[pubkey] || this.addProfile({ ...position, profile });
    const data = base.userData;
    base.position.copy(clampToWorld({ x: position.x, y: position.y, z: position.z }));
    base.rotation.set(0, 0, 0);
    data.claimed = true;
    if (initialVelocity) {
      // Deployed live by player: inherit exact ship 3D velocity under real Newtonian gravity
      data.physicsMode = 'newtonian';
      data.freeVelocity = new THREE.Vector3(
        initialVelocity.x || 0,
        initialVelocity.y || 0,
        initialVelocity.z || 0
      );
      data.orbit = null;
    } else {
      // Loaded / respawned from Nostr or storage: ensure active orbital motion (never stationary)
      data.physicsMode = 'orbit';
      data.freeVelocity = null;
      this.attachBaseOrbit(base, { preservePosition: true });
    }
    this.setTurrets(base, bays);
    return base;
  }

  setTurrets(base, bays) {
    base.userData.view.setBays(bays);
    base.userData.guns = null; // rebuilt when the base next fires
  }

  /** After signing in: bring back the saved base, then ask the relays for a newer one. */
  openHome() {
    const { home } = this;
    home.open(this.nostrPubKey);
    const position = readVector(home.place);
    if (position) {
      this.claimStamps[this.nostrPubKey] = home.createdAt;
      this.placeClaimedBase(
        this.nostrPubKey,
        this.playerProfile,
        position,
        home.bays
      );
    }
    this.subscriptions.push(
      pool.subscribe(
        relays,
        { authors: [this.nostrPubKey], kinds: [NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA], '#d': ['NostrSpacePosition'] },
        { onevent: (event) => this.handleEventsEmited(event) }
      )
    );
    if (home.planetBase && home.planetBase.planetId && home.planetBase.dir) {
      const planetDef = PLANET_DEFS.find((p) => p.id === home.planetBase.planetId);
      const dir = readVector(home.planetBase.dir);
      if (planetDef && dir && dir.lengthSq() > 1e-6) {
        dir.normalize();
        this.planetBaseStamps[this.nostrPubKey] = home.planetBase.createdAt || 0;
        const view = this.placePlanetBase(
          this.nostrPubKey,
          this.playerProfile,
          planetDef,
          dir,
          home.planetBase.bays,
          home.planetBase.garrison
        );
        this.broadcastPlanetBaseSync(view);
      }
    }
    this.subscriptions.push(
      pool.subscribe(
        relays,
        {
          authors: [this.nostrPubKey],
          kinds: [NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA],
          '#d': [NOSTR_CONSTANTS.NOSTR_SPACE_PLANET_BASE_D],
        },
        { onevent: (event) => this.handleEventsEmited(event) }
      )
    );
  }

  handlePlanetBaseEvent(data, profile) {
    if (data.created_at < (this.planetBaseStamps[data.pubkey] || 0)) return;
    const tag = (name) => (data.tags || []).find((t) => t[0] === name && t[1])?.[1];
    const planetId = tag(NOSTR_CONSTANTS.NOSTR_SPACE_PLANET_TAG);
    let rawDir;
    try {
      rawDir = JSON.parse(tag(NOSTR_CONSTANTS.NOSTR_SPACE_PLANET_DIR_TAG));
    } catch {
      return;
    }
    const dir = readVector(rawDir);
    const planetDef = PLANET_DEFS.find((p) => p.id === planetId);
    if (!planetDef || !dir || dir.lengthSq() < 1e-6) return;
    dir.normalize();
    this.planetBaseStamps[data.pubkey] = data.created_at;

    const bays = parseTurrets(tag(NOSTR_CONSTANTS.NOSTR_SPACE_BASE_TAG));
    const garrison = clampGarrison(tag(NOSTR_CONSTANTS.NOSTR_SPACE_GARRISON_TAG));
    if (data.pubkey === this.nostrPubKey) {
      const { home } = this;
      const existing = home.planetBase;
      if (existing && data.created_at < (existing.createdAt || 0)) return;
      const resolvedBays = existing?.unpublished ? existing.bays : bays;
      const resolvedGarrison = existing?.unpublished
        ? clampGarrison(existing.garrison)
        : garrison;
      home.setPlanetBase(
        planetId,
        { x: dir.x, y: dir.y, z: dir.z },
        resolvedBays,
        data.created_at,
        Boolean(existing?.unpublished),
        resolvedGarrison
      );
      this.placePlanetBase(
        data.pubkey,
        profile,
        planetDef,
        dir,
        home.planetBase.bays,
        home.planetBase.garrison
      );
      return;
    }
    this.placePlanetBase(data.pubkey, profile, planetDef, dir, bays, garrison);
  }

  placePlanetBase(
    pubkey,
    profile,
    planetDef,
    localDir,
    bays,
    garrison = 0,
    ownerNameOverride = null
  ) {
    const resolvedGarrison = clampGarrison(garrison);
    const prev = this.planetBases.get(pubkey);
    if (prev && prev.planetDef?.id === planetDef.id) {
      const len = Math.hypot(localDir.x, localDir.y, localDir.z) || 1;
      const dot =
        (prev.localDir.x * localDir.x +
          prev.localDir.y * localDir.y +
          prev.localDir.z * localDir.z) /
        len;
      if (dot > 0.999) {
        prev.setBays(bays);
        prev.setGarrisonCount(resolvedGarrison);
        return prev;
      }
    }
    if (prev) {
      prev.dispose(this.third.scene);
      this.planetBases.delete(pubkey);
    }

    let content = {};
    if (profile?.content) {
      try {
        content = JSON.parse(profile.content);
      } catch {
        content = {};
      }
    }
    const ownerName =
      ownerNameOverride || content.display_name || content.name || shortNpub(pubkey);

    const isOwn = pubkey === this.nostrPubKey;
    const view = new PlanetBaseView({
      pubkey,
      ownerName,
      planetDef,
      localDir,
      bays,
      garrison: resolvedGarrison,
      isOwn,
      isMobile: isTouchDevice,
    });
    view.combat = createBaseCombatState('planet', isOwn ? this.home.planetShieldLevel : 0);
    this.third.scene.add(view.group);
    this.planetBases.set(pubkey, view);
    return view;
  }

  serializePlanetBase(pb) {
    if (!pb || !pb.planetDef || !pb.localDir) return null;
    return {
      pubkey: pb.pubkey,
      ownerName: pb.ownerName,
      planetId: pb.planetDef.id,
      dir: {
        x: round2(pb.localDir.x),
        y: round2(pb.localDir.y),
        z: round2(pb.localDir.z),
      },
      bays: [...pb.bays],
      garrison: clampGarrison(pb.garrisonCount),
      createdAt: this.planetBaseStamps[pb.pubkey] || Math.floor(Date.now() / 1000),
    };
  }

  broadcastPlanetBaseSync(pb) {
    const payload = this.serializePlanetBase(pb);
    if (!payload) return;
    this.broadcastPeerMessage({
      type: 'planetBaseSync',
      from: this.netId,
      data: payload,
    });
  }

  applyRemotePlanetBaseSync(info) {
    if (!info || typeof info !== 'object' || !info.pubkey || !info.planetId) return;
    if (info.pubkey === this.nostrPubKey) return;
    const planetDef = PLANET_DEFS.find((p) => p.id === info.planetId);
    const dir = readVector(info.dir);
    if (!planetDef || !dir || dir.lengthSq() < 1e-6) return;
    dir.normalize();
    const stamp = Number(info.createdAt) || 0;
    const prevStamp = this.planetBaseStamps[info.pubkey] || 0;
    if (stamp > 0 && prevStamp > 0 && stamp < prevStamp) return;
    if (stamp > prevStamp) {
      this.planetBaseStamps[info.pubkey] = stamp;
    }
    const bays = Array.isArray(info.bays)
      ? parseTurrets(serializeTurrets(info.bays))
      : [1, 0, 0, 0, 0, 0];
    const garrison = clampGarrison(info.garrison);
    const profile = this.profileData[info.pubkey] || null;
    const safeName =
      typeof info.ownerName === 'string' && info.ownerName.trim()
        ? info.ownerName.trim().slice(0, 32)
        : null;
    this.placePlanetBase(info.pubkey, profile, planetDef, dir, bays, garrison, safeName);
  }

  ownPlanetBase(planetId = null) {
    const pb = this.nostrPubKey ? this.planetBases.get(this.nostrPubKey) || null : null;
    if (!pb) return null;
    if (planetId && pb.planetDef?.id !== planetId) return null;
    return pb;
  }

  signPlanetClaim(planetId, dir, bays, garrison = 0) {
    return this.signEvent({
      kind: NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA,
      pubkey: this.nostrPubKey,
      created_at: Math.max(
        Math.floor(Date.now() / 1000),
        (this.home.planetBase?.createdAt || 0) + 1
      ),
      tags: [
        ['d', NOSTR_CONSTANTS.NOSTR_SPACE_PLANET_BASE_D],
        ['t', NOSTR_CONSTANTS.NOSTR_SPACE_TAG],
        [NOSTR_CONSTANTS.NOSTR_SPACE_PLANET_TAG, planetId],
        [
          NOSTR_CONSTANTS.NOSTR_SPACE_PLANET_DIR_TAG,
          JSON.stringify({ x: round2(dir.x), y: round2(dir.y), z: round2(dir.z) }),
        ],
        [NOSTR_CONSTANTS.NOSTR_SPACE_BASE_TAG, serializeTurrets(bays)],
        [NOSTR_CONSTANTS.NOSTR_SPACE_GARRISON_TAG, String(clampGarrison(garrison))],
      ],
      content: `Claimed planetary base on ${planetId}`,
    });
  }

  async occupyPlanetBase() {
    if (this.occupying || !this.planetWalk.active || !this.planetWalk.planet) return;
    this.occupying = true;
    this.pushHudState(true);
    try {
      if (!this.connected) {
        this.emitToast('Signing in to claim this planetary outpost', 'info');
        await this.connect();
        if (!this.connected) return;
      }
      if (this.home.alloy < PLANET_BASE_COST) {
        this.emitToast(
          `Need ${PLANET_BASE_COST - this.home.alloy} more alloy to build a planetary base (${PLANET_BASE_COST} alloy).`,
          'warning'
        );
        return;
      }
      const def = this.planetWalk.planet;
      const targetDir = this.planetWalk.up.clone();
      glideOnSphere(targetDir, this.planetWalk.forward, 4.2, def.radius);
      targetDir.normalize();

      const moving = Boolean(this.ownPlanetBase());
      const bays = this.home.planetBase?.bays ? [...this.home.planetBase.bays] : [1, 0, 0, 0, 0, 0];
      const garrison = clampGarrison(this.home.planetBase?.garrison ?? 0);
      const signed = await this.signPlanetClaim(def.id, targetDir, bays, garrison);
      this.home.spend(PLANET_BASE_COST);
      this.home.setPlanetBase(
        def.id,
        { x: targetDir.x, y: targetDir.y, z: targetDir.z },
        bays,
        signed.created_at,
        true,
        garrison
      );
      this.planetBaseStamps[this.nostrPubKey] = signed.created_at;
      const view = this.placePlanetBase(
        this.nostrPubKey,
        this.playerProfile,
        def,
        targetDir,
        this.home.planetBase.bays,
        this.home.planetBase.garrison
      );
      this.broadcastPlanetBaseSync(view);
      this.spawnExplosion(view.getWorldPosition(this._tmpVecA), 0x34d399, 20);
      this.emitToast(
        moving
          ? `Planetary base relocated to ${def.name}`
          : `Planetary base built on ${def.name}! Press [U] for turrets or [J] to deploy guards.`,
        'success'
      );
      try {
        await this.publishToPool(signed);
        if (this.home.planetBase) {
          this.home.planetBase.unpublished = false;
          this.home.save();
        }
      } catch (err) {
        console.warn('No relay accepted planetary base claim:', err);
        this.emitToast('No relay answered. Your planetary base is saved locally.', 'warning');
      }
    } catch (err) {
      console.error('Occupy planetary base failed:', err);
      this.emitToast('Planetary base claim was not signed, so nothing changed.', 'error');
    } finally {
      this.occupying = false;
      this.pushHudState(true);
    }
  }

  async upgradeOwnPlanetBase() {
    if (!this.planetWalk.active || !this.planetWalk.planet) return;
    const pb = this.ownPlanetBase(this.planetWalk.planet.id);
    if (!pb) {
      this.emitToast('Build a planetary base on this planet first [O].', 'warning');
      return;
    }
    const inOwnTurret = this.planetTurret.active && this.planetTurret.base?.isOwn;
    const dist = pb.getWorldPosition(this._tmpVecA).distanceTo(this.planetWalk.worldPos);
    if (!inOwnTurret && dist >= 10) {
      this.emitToast('Walk closer to your planetary base to upgrade turrets.', 'warning');
      return;
    }
    const res = this.home.upgradePlanetTurret();
    if (!res.ok) {
      this.emitToast(res.reason, 'warning');
      return;
    }
    pb.setBays(this.home.planetBase.bays);
    this.broadcastPlanetBaseSync(pb);
    this.emitToast(
      `Planetary turret upgraded to Lv.${res.level} (-${res.cost} alloy)`,
      'success'
    );
    this.pushHudState(true);

    if (this.connected && this.home.planetBase) {
      try {
        const { planetId, dir, bays, garrison } = this.home.planetBase;
        const signed = await this.signPlanetClaim(planetId, dir, bays, garrison);
        this.home.planetBase.createdAt = signed.created_at;
        this.planetBaseStamps[this.nostrPubKey] = signed.created_at;
        await this.publishToPool(signed);
        this.home.planetBase.unpublished = false;
        this.home.save();
      } catch (err) {
        console.warn('Planetary base upgrade publish failed:', err);
      }
    }
  }

  async recruitOwnPlanetGarrison() {
    if (!this.planetWalk.active || !this.planetWalk.planet) return;
    const pb = this.ownPlanetBase(this.planetWalk.planet.id);
    if (!pb) {
      this.emitToast('Build a planetary base on this planet first [O].', 'warning');
      return;
    }
    const inOwnTurret =
      this.planetTurret.active && !this.planetTurret.isSpaceBase && this.planetTurret.base?.isOwn;
    const dist = pb.getWorldPosition(this._tmpVecA).distanceTo(this.planetWalk.worldPos);
    if (!inOwnTurret && dist >= 12) {
      this.emitToast('Walk closer to your planetary base to deploy garrison guards.', 'warning');
      return;
    }
    const res = this.home.recruitPlanetGarrison();
    if (!res.ok) {
      this.emitToast(res.reason, 'warning');
      return;
    }
    pb.setGarrisonCount(res.count);
    this.spawnExplosion(pb.getWorldPosition(this._tmpVecA), 0x34d399, 10);
    this.broadcastPlanetBaseSync(pb);
    this.emitToast(
      `Garrison guard deployed (${res.count}/${res.max}) · -${res.cost} alloy`,
      'success'
    );
    this.pushHudState(true);

    if (this.connected && this.home.planetBase) {
      try {
        const { planetId, dir, bays, garrison } = this.home.planetBase;
        const signed = await this.signPlanetClaim(planetId, dir, bays, garrison);
        this.home.planetBase.createdAt = signed.created_at;
        this.planetBaseStamps[this.nostrPubKey] = signed.created_at;
        await this.publishToPool(signed);
        this.home.planetBase.unpublished = false;
        this.home.save();
      } catch (err) {
        console.warn('Planetary base garrison publish failed:', err);
      }
    }
  }

  updatePlanetBases(dt, now) {
    if (!this.planetBases || this.planetBases.size === 0) return;
    const enemyList = this.enemies.size > 0 ? [...this.enemies.values()] : null;
    const refPos = this.planetWalk.active
      ? this.planetWalk.worldPos
      : this.player?.position || this.third.camera.position;
    const garrisonDetailRangeSq = 340 * 340;

    for (const pb of this.planetBases.values()) {
      pb.syncToPlanet();
      if (pb.combat) {
        regenBaseShield(pb.combat, dt, now);
      }

      // Update patrolling garrison troopers when nearby or on the active planet
      if (pb.garrisonCount > 0) {
        const onActivePlanet =
          this.planetWalk.planet?.id === pb.planetDef.id ||
          this.wildlife?.planet?.id === pb.planetDef.id;
        const nearCamera =
          refPos && pb.group.position.distanceToSquared(refPos) < garrisonDetailRangeSq;
        if (onActivePlanet || nearCamera) {
          const wildlifeHostiles =
            this.wildlife?.planet?.id === pb.planetDef.id ? this.wildlife.getHostiles() : null;
          const citadelTroopers =
            this.enemyCity &&
            !this.enemyCity.state.cityDestroyed &&
            this.enemyCity.planetDef?.id === pb.planetDef.id
              ? this.enemyCity.troopers
              : null;
          pb.updateGarrison(dt, now, {
            enemies: enemyList,
            wildlifeHostiles,
            citadelTroopers,
            onFireBolt: (origin, direction, sourceBase) => {
              this.spawnProjectile({
                owner: 'base',
                sourceName: `${sourceBase.ownerName}'s Garrison`,
                sourceBase,
                origin,
                direction,
                speed: 112,
                damage: GAME_CONSTANTS.BASE_BULLET_DAMAGE,
                lifetimeMs: 2200,
                noGravity: true,
              });
            },
          });
        }
      }
      const turretCount = pb.activeTurretCount();
      if (turretCount <= 0) continue;
      if (now - (pb.lastShotAt || 0) < pb.fireCooldownMs()) continue;

      const origin = pb.getTurretOrigin(this._tmpVecA);

      // 1) Find nearest hostile planetary wildlife on this planet (< 52u)
      let nearestCritter = null;
      let critterDistSq = 52 * 52;
      if (this.wildlife?.planet?.id === pb.planetDef.id) {
        const hostiles = this.wildlife.getHostiles();
        for (let i = 0; i < hostiles.length; i += 1) {
          const dSq = origin.distanceToSquared(hostiles[i].worldPos);
          if (dSq < critterDistSq) {
            critterDistSq = dSq;
            nearestCritter = hostiles[i];
          }
        }
      }

      // 2) Find nearest enemy ship in the sky (< 180u)
      let nearestEnemy = null;
      let enemyDistSq = 180 * 180;
      if (this.enemies.size > 0) {
        for (const enemy of this.enemies.values()) {
          const dSq = origin.distanceToSquared(enemy.mesh.position);
          if (dSq < enemyDistSq) {
            enemyDistSq = dSq;
            nearestEnemy = enemy;
          }
        }
      }

      if (!nearestCritter && !nearestEnemy) continue;
      pb.lastShotAt = now;

      const fireAt = (targetPos) => {
        const shotDir = this._tmpVecB.copy(targetPos).sub(origin).normalize();
        this.spawnProjectile({
          owner: 'base',
          sourceName: `${pb.ownerName}'s Outpost`,
          sourceBase: pb,
          origin: origin.clone().addScaledVector(shotDir, 1.2),
          direction: shotDir,
          speed: 125,
          damage: GAME_CONSTANTS.BASE_BULLET_DAMAGE,
          lifetimeMs: 2600,
          noGravity: true,
        });
      };

      const critterAim = nearestCritter
        ? this._tmpCritterAim
            .copy(nearestCritter.worldPos)
            .addScaledVector(nearestCritter.worldUp, 0.45)
        : null;

      let enemyAim = null;
      if (nearestEnemy) {
        const dist = Math.sqrt(enemyDistSq);
        const leadT = Math.min(1.2, dist / 125) * 0.65;
        enemyAim = this._tmpDesired
          .copy(nearestEnemy.mesh.position)
          .addScaledVector(nearestEnemy.velocity, leadT);
      }

      if (turretCount >= 2 && critterAim && enemyAim) {
        fireAt(critterAim);
        fireAt(enemyAim);
      } else if (critterAim && (!enemyAim || critterDistSq <= enemyDistSq)) {
        fireAt(critterAim);
      } else if (enemyAim) {
        fireAt(enemyAim);
      }
    }
  }

  async fetchLobbies() {
    try {
      const events = await pool.querySync(relays, {
        kinds: [NOSTR_CONSTANTS.KIND_ENTERED_GAME],
        '#t': [NOSTR_CONSTANTS.NOSTR_SPACE_LOBBY_TAG],
        since: Math.floor(Date.now() / 1000) - 240,
        limit: 40,
      });
      const byPeer = new Map();
      for (const ev of events || []) {
        const tag = (name) => (ev.tags || []).find((t) => t[0] === name && t[1])?.[1];
        const hostPeerId = tag('peerJsId');
        if (!hostPeerId || hostPeerId === this.peerId) continue;
        const prev = byPeer.get(hostPeerId);
        if (prev && prev.updatedAt >= ev.created_at) continue;
        const players = Math.max(1, parseInt(tag('players') || '1', 10) || 1);
        const maxPlayers = Math.max(
          1,
          parseInt(tag('maxPlayers') || String(GAME_CONSTANTS.MAX_LOBBY_PLAYERS), 10) ||
            GAME_CONSTANTS.MAX_LOBBY_PLAYERS
        );
        byPeer.set(hostPeerId, {
          hostPeerId,
          name: tag('lobbyName') || 'Nostr Galaxy',
          hostName: tag('hostName') || shortNpub(ev.pubkey),
          players,
          maxPlayers,
          updatedAt: ev.created_at,
        });
      }
      return [...byPeer.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    } catch (err) {
      console.warn('Could not fetch public lobbies:', err);
      return [];
    }
  }

  async announceLobby() {
    if (!this.lobby?.isHost || this.lobby?.isPublic === false || !this.connected || !this.nostrPubKey || !this.peerId) return;
    try {
      const activePlayers = this.connections.filter((c) => c.open).length + 1;
      const event = {
        kind: NOSTR_CONSTANTS.KIND_ENTERED_GAME,
        pubkey: this.nostrPubKey,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['e', NOSTR_CONSTANTS.NOSTR_SPACE_ROOT_EVENT_ID, relays[0], 'root'],
          ['t', NOSTR_CONSTANTS.NOSTR_SPACE_TAG],
          ['t', NOSTR_CONSTANTS.NOSTR_SPACE_LOBBY_TAG],
          ['peerJsId', this.peerId],
          ['lobbyName', this.lobby.name],
          ['hostName', getNostrSafeHostName(this.playerName, this.nostrPubKey)],
          ['players', String(activePlayers)],
          ['maxPlayers', String(GAME_CONSTANTS.MAX_LOBBY_PLAYERS)],
        ],
        content: `Hosting NostrSpace lobby "${this.lobby.name}" (${activePlayers}/${GAME_CONSTANTS.MAX_LOBBY_PLAYERS})`,
      };
      const signed = await this.signEvent(event);
      await this.publishToPool(signed);
    } catch (err) {
      console.warn('Could not announce lobby:', err);
    }
  }

  _closeActivePeerLinks() {
    if (this.conn) {
      const oldConn = this.conn;
      this.conn = null;
      try {
        oldConn.close();
      } catch {
        // ignore
      }
    }
    if (this.connections.length > 0) {
      const oldConns = this.connections;
      this.connections = [];
      for (const c of oldConns) {
        try {
          c.close();
        } catch {
          // ignore
        }
      }
    }
    for (const id of [...this.remotePilots.keys()]) {
      this.removeRemotePilot(id);
    }
  }

  toggleMute() {
    const muted = this.planetAudio.toggleMute();
    this.pushHudState(true);
    return muted;
  }

  getShipUpgradeProximity() {
    if (!this.player) return canUpgradeShipAtBase({});

    // 1) On foot inside the player's own space base (ship is parked outside at the airlock)
    const inOwnSpaceBase = Boolean(
      this.walk.active &&
        !this.planetTurret.active &&
        (this.walk.own || (this.nostrPubKey && this.walk.pubkey === this.nostrPubKey))
    );

    // 2) On foot on a planet, near the player's own planetary base AND with parked ship nearby
    const onPlanetFoot = Boolean(this.planetWalk.active && !this.planetTurret.active);
    let nearOwnPlanetBase = false;
    let shipNearPlanetBase = false;
    let planetBaseLabel = null;

    if (onPlanetFoot && this.planetWalk.planet) {
      const ownPb = this.ownPlanetBase(this.planetWalk.planet.id);
      if (ownPb) {
        const pbPos =
          typeof ownPb.getWorldPosition === 'function'
            ? ownPb.getWorldPosition(this._tmpVecA)
            : ownPb.group?.position;
        if (pbPos) {
          nearOwnPlanetBase = pbPos.distanceTo(this.planetWalk.worldPos) <= 24;
          const parked = this.planetWalk.getParkedShipTransform(this._tmpVecB, this._tmpQuat);
          shipNearPlanetBase =
            parked.position.distanceTo(pbPos) <= 32 ||
            this.planetWalk.distanceToParkedShip() <= 28;
          planetBaseLabel = `${this.planetWalk.planet.name} Base`;
        }
      }
    }

    return canUpgradeShipAtBase({
      inOwnSpaceBase,
      onPlanetFoot,
      nearOwnPlanetBase,
      shipNearPlanetBase,
      planetBaseLabel,
    });
  }

  upgradeShip(trackId) {
    const proximity = this.getShipUpgradeProximity();
    const prevMaxHp = this.maxHp;
    const res = this.shipUpgrades.upgrade(trackId, this.home, proximity);
    if (!res.ok) {
      if (res.reason === 'not_near_base') {
        this.emitToast(
          proximity.reason ||
            'Exit your ship inside your space base, or stand near your planetary base with your ship parked nearby.',
          'warning'
        );
      } else if (res.reason === 'insufficient_alloy') {
        this.emitToast(`Need ${res.cost} alloy for this upgrade.`, 'warning');
      }
      return res;
    }
    const { stats } = res;
    this.maxHp = stats.maxHp;
    this.speedMultiplier = stats.speedMult;
    if (trackId === 'hull') {
      this.hp = Math.min(this.maxHp, this.hp + Math.max(0, this.maxHp - prevMaxHp) + 20);
    }
    this.emitToast(`Ship ${trackId} upgraded to level ${res.level}!`, 'success');
    this.pushHudState(true);
    return res;
  }

  repairShip() {
    const proximity = this.getShipUpgradeProximity();
    if (!proximity.allowed) {
      this.emitToast(
        proximity.reason ||
          'Enter your space base or stand near your planetary base with your ship parked nearby to repair.',
        'warning'
      );
      return { ok: false, reason: 'not_near_base' };
    }
    const repair = getShipRepairCost(this.hp, this.maxHp);
    if (!repair.needed) {
      this.emitToast('Ship hull is already at 100%.', 'info');
      return { ok: false, reason: 'already_full' };
    }
    if (!this.home.spend(repair.cost)) {
      this.emitToast(`Need ${repair.cost} alloy to repair your ship.`, 'warning');
      return { ok: false, reason: 'insufficient_alloy', cost: repair.cost };
    }
    this.hp = this.maxHp;
    this.emitToast(`Ship hull repaired to ${this.maxHp} HP (-${repair.cost} alloy)!`, 'success');
    this.pushHudState(true);
    return { ok: true, cost: repair.cost, hp: this.hp };
  }

  upgradeSpaceShield() {
    if (!this.walk.active || !this.walk.own) return { ok: false, reason: 'not_in_own_base' };
    const res = this.home.upgradeSpaceShield();
    if (!res.ok) {
      if (res.reason === 'insufficient_alloy') {
        this.emitToast(`Need ${res.cost} alloy to upgrade space base shields.`, 'warning');
      } else if (res.reason === 'max_level') {
        this.emitToast('Space base shields are already at max level.', 'info');
      }
      return res;
    }
    const baseObj = this.walk.view?.base || this.ownBase();
    if (baseObj?.userData?.combat) {
      setBaseShieldLevel(baseObj.userData.combat, res.level);
    }
    this.emitToast(`Space base shields upgraded to Level ${res.level}!`, 'success');
    this.pushHudState(true);
    return res;
  }

  upgradePlanetShield() {
    if (!this.planetWalk.active || !this.planetWalk.planet) {
      return { ok: false, reason: 'not_on_planet' };
    }
    const pb = this.ownPlanetBase(this.planetWalk.planet.id);
    if (!pb) return { ok: false, reason: 'no_planet_base' };
    const res = this.home.upgradePlanetShield();
    if (!res.ok) {
      if (res.reason === 'insufficient_alloy') {
        this.emitToast(`Need ${res.cost} alloy to upgrade planetary base shields.`, 'warning');
      } else if (res.reason === 'max_level') {
        this.emitToast('Planetary base shields are already at max level.', 'info');
      }
      return res;
    }
    if (pb.combat) {
      setBaseShieldLevel(pb.combat, res.level);
    }
    this.emitToast(`Planetary base shields upgraded to Level ${res.level}!`, 'success');
    this.pushHudState(true);
    return res;
  }

  damageSpaceBase(baseObj, amount, attackerLabel = 'enemy fire', now = performance.now()) {
    if (!baseObj || !baseObj.userData) return null;
    const pubkey = baseObj.userData.pubkey;
    const isOwn = pubkey === this.nostrPubKey;
    if (!baseObj.userData.combat) {
      baseObj.userData.combat = createBaseCombatState('space', isOwn ? this.home.spaceShieldLevel : 0);
    }
    const res = applyBaseDamage(baseObj.userData.combat, amount, now);
    const ringMat = baseObj.userData.defenseRingMat;
    if (ringMat) {
      ringMat.color.setHex(res.shieldAbsorbed > 0 ? 0x38bdf8 : 0xfb4d6d);
      ringMat.opacity = 0.95;
    }
    if (res.destroyed) {
      const pos = baseObj.position.clone();
      const baseName = baseObj.userData.name || 'Space Base';
      this.spawnExplosion(pos, 0xf97316, 36);
      this.spawnBeaconPulse(pos, 0xfb4d6d);

      const playerWasInside = Boolean(this.walk.active && this.walk.view?.base === baseObj);
      if (playerWasInside) {
        if (this.planetTurret.active && this.planetTurret.isSpaceBase) {
          this.planetTurret.leave(this.third.scene);
        }
        this.walk.leave();
        if (this.player) this.player.visible = true;
      }
      if (this.dockedAtBase?.base === baseObj) {
        this.dockedAtBase = null;
      }
      if (this.nearestBase?.pubkey === pubkey) {
        this.nearestBase = null;
      }
      this.third.scene.remove(baseObj);
      delete this.profiles[pubkey];
      if (isOwn) {
        this.home.place = null;
        this.home.save();
      }
      this.emitToast(`${baseName}'s space base was destroyed by ${attackerLabel}!`, 'error');
      if (playerWasInside && !this.isRespawning) {
        this.damagePlayer(this.maxHp, `${baseName} destroyed by ${attackerLabel}`, true);
      }
      this.pushHudState(true);
    } else if (isOwn && now - (baseObj.userData.lastAttackWarnAt || 0) > 4500) {
      baseObj.userData.lastAttackWarnAt = now;
      this.emitToast(
        `Your space base is under attack! Shield ${Math.round(res.shield)}/${res.maxShield} · Hull ${Math.round(res.hp)}/${res.maxHp}`,
        'warning'
      );
      this.pushHudState(true);
    }
    return res;
  }

  damagePlanetBase(pb, amount, attackerLabel = 'hostile attack', now = performance.now()) {
    if (!pb) return null;
    if (!pb.combat) {
      pb.combat = createBaseCombatState('planet', pb.isOwn ? this.home.planetShieldLevel : 0);
    }
    const res = applyBaseDamage(pb.combat, amount, now);
    if (res.destroyed) {
      const pos = pb.getWorldPosition(this._tmpVecA).clone();
      const label = pb.isOwn ? 'Your planetary base' : `${pb.ownerName}'s outpost`;
      this.spawnExplosion(pos, 0xf97316, 32);
      this.spawnBeaconPulse(pos, 0xfb4d6d);

      const playerInGun = Boolean(
        this.planetTurret.active && !this.planetTurret.isSpaceBase && this.planetTurret.base === pb
      );
      if (playerInGun) {
        this.planetTurret.leave(this.third.scene);
        if (this.planetWalk.body?.root) this.planetWalk.body.root.visible = true;
      }
      this.third.scene.remove(pb.group);
      pb.dispose?.();
      this.planetBases.delete(pb.pubkey);
      if (pb.isOwn) {
        this.home.planetBase = null;
        this.home.save();
        this.broadcastPeerMessage({
          type: 'planetBaseDestroyed',
          from: this.netId,
          data: { pubkey: pb.pubkey },
        });
      }
      this.emitToast(`${label} was destroyed by ${attackerLabel}!`, 'error');
      if (playerInGun && !this.isRespawning) {
        this.damagePlayer(this.maxHp, `${label} destroyed by ${attackerLabel}`, true);
      }
      this.pushHudState(true);
    } else if (pb.isOwn && now - (pb.lastAttackWarnAt || 0) > 4500) {
      pb.lastAttackWarnAt = now;
      this.emitToast(
        `Your planetary base is under attack! Shield ${Math.round(res.shield)}/${res.maxShield} · Hull ${Math.round(res.hp)}/${res.maxHp}`,
        'warning'
      );
      this.pushHudState(true);
    }
    return res;
  }

  grantRewardAlloy(amount = 150, label = 'Reward ad') {
    const qty = Math.max(0, Math.floor(Number(amount) || 0));
    if (!qty || !this.home) return 0;
    this.home.collect(qty);
    this.emitToast(`+${qty} alloy from ${label}!`, 'success');
    this.pushHudState(true);
    return qty;
  }

  setAudioPausedForAd(paused) {
    const audio = this.planetAudio;
    if (!audio) return;
    if (paused) {
      if (this._audioPausedForAd) return;
      this._audioPausedForAd = true;
      this._preAdMuted = Boolean(audio._muted);
      audio._muted = true;
      if (audio._ctx && audio._masterGain) {
        try {
          audio._masterGain.gain.cancelScheduledValues(audio._ctx.currentTime);
          audio._masterGain.gain.setValueAtTime(0, audio._ctx.currentTime);
        } catch {
          // ignore audio context scheduling errors
        }
      }
      if (audio._ctx?.state === 'running' && typeof audio._ctx.suspend === 'function') {
        audio._ctx.suspend().catch(() => {});
      }
    } else {
      if (!this._audioPausedForAd) return;
      const wasMuted = Boolean(this._preAdMuted);
      this._audioPausedForAd = false;
      audio._muted = wasMuted;
      if (audio._ctx) {
        if (!wasMuted && audio._ctx.state === 'suspended' && typeof audio._ctx.resume === 'function') {
          audio._ctx.resume().catch(() => {});
        }
        if (audio._masterGain) {
          try {
            audio._masterGain.gain.cancelScheduledValues(audio._ctx.currentTime);
            audio._masterGain.gain.setValueAtTime(wasMuted ? 0 : 0.85, audio._ctx.currentTime);
          } catch {
            // ignore audio context scheduling errors
          }
        }
      }
    }
  }

  async createLobby({ name, callsign, useExtension, isPublic = true } = {}) {
    this.planetAudio?.unlock();
    await this.connect({ callsign, useExtension });
    this._closeActivePeerLinks();
    this.serverId = this.peerId;
    this.lobby = {
      name: (name || '').trim() || `${this.playerName}'s Galaxy`,
      code: this.peerId,
      hostPeerId: this.peerId,
      isHost: true,
      isPublic: Boolean(isPublic),
      maxPlayers: GAME_CONSTANTS.MAX_LOBBY_PLAYERS,
    };
    if (this.peerInstance) {
      this.handleHubConn();
    }
    this.inLobby = true;
    this.docked = false;
    this.uiBlocked = false;
    this.hasSyncedToHost = true;
    this.invulnUntil = Date.now() + GAME_CONSTANTS.PLAYER_RESPAWN_INVULN_MS;
    this.lobbyHeartbeatAt = performance.now();
    this.lastWorldSyncAt = performance.now();
    if (this.lobby.isPublic) {
      this.announceLobby();
    }
    const spawnedInBase = this.spawnAtOwnSpaceBase();
    const visibilityNote = this.lobby.isPublic ? 'public' : 'private (invite only)';
    this.emitToast(
      spawnedInBase
        ? `Lobby "${this.lobby.name}" (${visibilityNote}) — spawned at your space base!`
        : `Lobby "${this.lobby.name}" (${visibilityNote}) live!`,
      'success'
    );
    this.pushHudState(true);
  }

  async joinLobby({ hostPeerId, callsign, useExtension } = {}) {
    this.planetAudio?.unlock();
    const cleanHostId = String(hostPeerId || '').trim();
    if (!cleanHostId || cleanHostId === this.peerId) {
      return this.createLobby({ name: null, callsign, useExtension });
    }
    await this.connect({ callsign, useExtension });
    this._closeActivePeerLinks();
    this.serverId = cleanHostId;
    this.hasSyncedToHost = false;
    this.lobby = {
      name: 'Joining Lobby…',
      code: cleanHostId,
      hostPeerId: cleanHostId,
      isHost: false,
      maxPlayers: GAME_CONSTANTS.MAX_LOBBY_PLAYERS,
    };
    if (this.peerInstance) {
      this.handlePeerConn();
    } else {
      this.becomeHub();
    }
    this.inLobby = true;
    this.docked = false;
    this.uiBlocked = false;
    this.invulnUntil = Date.now() + GAME_CONSTANTS.PLAYER_RESPAWN_INVULN_MS;
    this.spawnAtOwnSpaceBase();
    this.pushHudState(true);
  }

  buildWorldSync() {
    const hostMode = this.planetTurret.active
      ? 'planetTurret'
      : this.planetWalk.active
      ? 'planet'
      : this.walk.active
      ? 'base'
      : 'space';
    const refPos = this.planetWalk.active
      ? this.planetWalk.worldPos
      : this.player?.position || PLAYER_SPAWN;
    const hostPlanetId =
      this.planetWalk.active || this.planetTurret.active
        ? this.planetWalk.planet?.id || null
        : null;
    const planetBases = [];
    if (this.planetBases && this.planetBases.size > 0) {
      for (const pb of this.planetBases.values()) {
        const serialized = this.serializePlanetBase(pb);
        if (serialized) planetBases.push(serialized);
      }
    }
    return {
      worldTime: getPlanetOrbitTime(),
      lobbyName: this.lobby?.name || 'Nostr Galaxy',
      hostName: this.playerName,
      maxPlayers: GAME_CONSTANTS.MAX_LOBBY_PLAYERS,
      hostPos: { x: round2(refPos.x), y: round2(refPos.y), z: round2(refPos.z) },
      hostMode,
      hostPlanetId,
      planetBases,
    };
  }

  sendWorldSync(targetConn = null) {
    const payload = {
      type: 'worldSync',
      from: this.peerId || this.netId,
      data: this.buildWorldSync(),
    };
    if (targetConn) {
      if (targetConn.open) targetConn.send(payload);
      return;
    }
    this.connections.forEach((c) => {
      if (c && c.open) c.send(payload);
    });
  }

  applyWorldSync(data) {
    if (!data || typeof data !== 'object') return;
    if (Number.isFinite(data.worldTime)) {
      syncPlanetOrbitsToTime(data.worldTime);
    }
    if (this.lobby) {
      if (data.lobbyName) this.lobby.name = data.lobbyName;
      if (Number.isFinite(data.maxPlayers)) this.lobby.maxPlayers = data.maxPlayers;
    }
    if (Array.isArray(data.planetBases)) {
      for (let i = 0; i < data.planetBases.length; i += 1) {
        this.applyRemotePlanetBaseSync(data.planetBases[i]);
      }
    }

    if (!this.hasSyncedToHost && this.player) {
      this.hasSyncedToHost = true;
      let spawnPos = null;
      let aimTarget = null;

      if (data.hostPlanetId) {
        const planet = PLANET_DEFS.find((p) => p.id === data.hostPlanetId);
        if (planet) {
          const hostVec = readVector(data.hostPos);
          const up = hostVec
            ? hostVec.clone().sub(planet.position)
            : new THREE.Vector3(0, 1, 0);
          if (up.lengthSq() < 1e-4) up.set(0, 1, 0);
          else up.normalize();
          spawnPos = new THREE.Vector3(
            planet.position.x + up.x * (planet.atmoRadius + 18),
            planet.position.y + up.y * (planet.atmoRadius + 18),
            planet.position.z + up.z * (planet.atmoRadius + 18)
          );
          aimTarget = new THREE.Vector3(planet.position.x, planet.position.y, planet.position.z);
        }
      }

      if (!spawnPos) {
        const hostVec = readVector(data.hostPos);
        if (hostVec) {
          const angle = Math.random() * Math.PI * 2;
          spawnPos = new THREE.Vector3(
            hostVec.x + Math.cos(angle) * 24,
            hostVec.y + 4,
            hostVec.z + Math.sin(angle) * 24
          );
          spawnPos.copy(clampToWorld(spawnPos, 0.92));
          // Keep spawn clear of planets, stars, and black holes
          for (const pl of PLANET_DEFS) {
            const minD = pl.atmoRadius + 12;
            const dx = spawnPos.x - pl.position.x;
            const dy = spawnPos.y - pl.position.y;
            const dz = spawnPos.z - pl.position.z;
            const dist = Math.hypot(dx, dy, dz);
            if (dist < minD) {
              const scale = minD / Math.max(dist, 0.001);
              spawnPos.set(
                pl.position.x + dx * scale,
                pl.position.y + dy * scale,
                pl.position.z + dz * scale
              );
            }
          }
          for (const s of GALAXY_LAYOUT.systems) {
            const minD = s.sunRadius * 2.5 + 16;
            const dx = spawnPos.x - s.position.x;
            const dy = spawnPos.y - s.position.y;
            const dz = spawnPos.z - s.position.z;
            const dist = Math.hypot(dx, dy, dz);
            if (dist < minD) {
              const scale = minD / Math.max(dist, 0.001);
              spawnPos.set(
                s.position.x + dx * scale,
                s.position.y + dy * scale,
                s.position.z + dz * scale
              );
            }
          }
          for (const bh of GALAXY_LAYOUT.blackHoles) {
            const minD = (bh.dangerRadius || 84) + 18;
            const dx = spawnPos.x - bh.position.x;
            const dy = spawnPos.y - bh.position.y;
            const dz = spawnPos.z - bh.position.z;
            const dist = Math.hypot(dx, dy, dz);
            if (dist < minD) {
              const scale = minD / Math.max(dist, 0.001);
              spawnPos.set(
                bh.position.x + dx * scale,
                bh.position.y + dy * scale,
                bh.position.z + dz * scale
              );
            }
          }
          aimTarget = hostVec;
        }
      }

      if (spawnPos) {
        this.syncPlayerBody(spawnPos, { x: 0, y: 0, z: 0 });
        this.playerVelocity.set(0, 0, 0);
        if (aimTarget && this.controls) {
          const dir = this._tmpVecA.copy(aimTarget).sub(spawnPos);
          if (dir.lengthSq() > 0.001) {
            dir.normalize();
            this._aimHelper.up.copy(UPRIGHT);
            this._aimHelper.position.set(0, 0, 0);
            this._aimHelper.lookAt(dir);
            this.controls.setOrientation(this._aimHelper.quaternion);
          }
        }
      }

      this.emitToast(
        `Synced to ${data.lobbyName || 'Lobby'} (Host: ${data.hostName || 'Pilot'})!`,
        'success'
      );
    }

    this.pushHudState(true);
  }

  handlePeerEvents() {
    if (!this.peerInstance || this.peerEventsBound) return;
    this.peerEventsBound = true;

    if (!this.serverId || this.serverId === this.peerId) {
      this.handleHubConn();
    } else {
      this.handlePeerConn();
    }
  }

  handleHubConn() {
    if (!this.peerInstance || this.hubBound) return;
    this.hubBound = true;

    this.peerInstance.on('connection', (conn) => {
      if (this.connections.filter((c) => c.open).length >= GAME_CONSTANTS.MAX_LOBBY_PLAYERS - 1) {
        conn.on('open', () => {
          try {
            conn.send({ type: 'lobbyFull', data: { max: GAME_CONSTANTS.MAX_LOBBY_PLAYERS } });
          } catch {
            // ignore
          }
          setTimeout(() => {
            try {
              conn.close();
            } catch {
              // ignore
            }
          }, 150);
        });
        return;
      }

      this.connections.push(conn);
      conn.on('open', () => {
        this.sendWorldSync(conn);
        const snap = this.buildMovementPayload();
        if (snap && conn.open) conn.send(snap);
        this.announceLobby();
        this.pushHudState(true);
      });

      conn.on('data', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        // The connection says who is talking, never the message
        const trusted = { ...msg, from: conn.peer };
        this.reactToData(trusted);
        if (
          trusted.type === 'movement' ||
          trusted.type === 'shoot' ||
          trusted.type === 'positionBeacon' ||
          trusted.type === 'planetBaseSync' ||
          trusted.type === 'planetBaseDestroyed'
        ) {
          this.connections.forEach((c) => {
            if (c !== conn && c.open) c.send(trusted);
          });
        }
      });

      conn.on('close', () => {
        this.connections = this.connections.filter((c) => c !== conn);
        this.removeRemotePilot(conn.peer);
        this.broadcastPeerMessage({ type: 'playerLeft', from: conn.peer });
        this.announceLobby();
        this.pushHudState(true);
      });

      conn.on('error', (err) => {
        console.error('Peer connection error:', err);
      });
    });

    if (!this.peerErrorBound) {
      this.peerErrorBound = true;
      this.peerInstance.on('error', (err) => {
        console.error('PeerJS error:', err);
        if (!this.conn?.open && this.serverId !== this.peerId && this.inLobby) {
          this.becomeHub();
        }
      });
    }
  }

  becomeHub() {
    if (this.conn) {
      const oldConn = this.conn;
      this.conn = null;
      try {
        oldConn.close();
      } catch {
        // ignore
      }
    }
    this.serverId = this.peerId;
    this.hasSyncedToHost = true;
    this.lobby = {
      name: `${this.playerName}'s Galaxy`,
      code: this.peerId,
      hostPeerId: this.peerId,
      isHost: true,
      maxPlayers: GAME_CONSTANTS.MAX_LOBBY_PLAYERS,
    };
    for (const id of [...this.remotePilots.keys()]) this.removeRemotePilot(id);
    if (this.peerInstance) this.handleHubConn();
    this.lobbyHeartbeatAt = performance.now();
    this.announceLobby();
    this.pushHudState(true);
  }

  handlePeerConn() {
    if (!this.peerInstance) return;
    const conn = this.peerInstance.connect(this.serverId, { reliable: true });

    conn.on('open', () => {
      this.conn = conn;
      this.hostHeardAt = performance.now();
      // The host runs the enemies here, so ours make way for the shared ones
      for (const id of [...this.enemies.keys()]) this.removeEnemy(id);
      const ownPb = this.ownPlanetBase();
      if (ownPb) {
        const payload = this.serializePlanetBase(ownPb);
        if (payload && conn.open) {
          conn.send({ type: 'planetBaseSync', from: this.netId, data: payload });
        }
      }
      this.pushHudState(true);
    });

    conn.on('data', (msg) => {
      if (msg && typeof msg === 'object') this.reactToData(msg);
    });

    conn.on('close', () => {
      if (this.conn !== conn) return;
      this.emitToast('Host left. You are flying your own sector now.', 'warning');
      this.becomeHub();
    });

    conn.on('error', (err) => {
      console.error('Peer connection error:', err);
    });

    if (!this.peerErrorBound) {
      this.peerErrorBound = true;
      this.peerInstance.on('error', (err) => {
        console.error('PeerJS error:', err);
        // A lost signalling server does not matter while the host still answers
        if (!this.conn?.open && this.serverId !== this.peerId && this.inLobby) {
          this.becomeHub();
        }
      });
    }
  }

  broadcastPeerMessage(payload) {
    if (this.conn && this.conn.open) {
      this.conn.send(payload);
      return;
    }
    this.connections.forEach((c) => {
      if (c && c.open) {
        c.send(payload);
      }
    });
  }

  /**
   * One peer decides what enemies do: the host, or this pilot when flying solo.
   * If the host goes silent (a background tab, say), each client carries on by itself.
   */
  hasEnemyAuthority(now = performance.now()) {
    if (!this.conn || !this.conn.open) return true;
    return now - this.hostHeardAt > GAME_CONSTANTS.HOST_SILENCE_MS;
  }

  reactToData(msg) {
    const { type, data } = msg;
    // Messages relayed by hosts on an older version carry only a pubkey
    const from = msg.from || data?.pubkey;
    const isClient = Boolean(this.conn?.open);

    if (type === 'movement') {
      if (from && from !== this.netId) this.updateRemotePilot(from, data);
    } else if (type === 'shoot') {
      const origin = readVector(data?.origin);
      const direction = readVector(data?.direction);
      if (!origin || !direction || from === this.netId) return;
      this.spawnProjectile({
        owner: 'peer',
        origin,
        direction: direction.normalize(),
        speed: GAME_CONSTANTS.BULLET_SPEED,
        damage: GAME_CONSTANTS.ENEMY_BULLET_DAMAGE,
        lifetimeMs: GAME_CONSTANTS.BULLET_LIFETIME_MS,
      });
    } else if (type === 'lobbyFull') {
      this.emitToast(
        `Lobby is full (max ${data?.max || GAME_CONSTANTS.MAX_LOBBY_PLAYERS} players). Starting your own lobby!`,
        'warning'
      );
      this.becomeHub();
    } else if (type === 'worldSync') {
      this.applyWorldSync(data);
    } else if (type === 'planetBaseSync') {
      if (from !== this.netId) {
        this.applyRemotePlanetBaseSync(data);
      }
    } else if (type === 'planetBaseDestroyed') {
      if (data?.pubkey && data.pubkey !== this.nostrPubKey) {
        const pb = this.planetBases.get(data.pubkey);
        if (pb) {
          pb.dispose(this.third.scene);
          this.planetBases.delete(data.pubkey);
          this.pushHudState(true);
        }
      }
    } else if (type === 'positionBeacon') {
      if (from === this.netId) return;
      const pos = readVector(msg.position || data?.position);
      if (!pos) return;
      const pilot = this.remotePilots.get(from);
      if (pilot) {
        pilot.beaconUntil = performance.now() + 15000;
      }
      const senderName = msg.name || data?.name || pilot?.name || 'Pilot';
      const planetName = msg.planetName || data?.planetName || null;
      this.spawnBeaconPulse(pos, 0xfbbf24);
      this.emitToast(
        `${senderName} shared their position: (${Math.round(pos.x)}, ${Math.round(pos.y)}, ${Math.round(pos.z)})${planetName ? ` · ${planetName}` : ''}`,
        'info'
      );
    } else if (isClient) {
      // --- Sent by the host only ---
      if (type === 'playerLeft') {
        this.removeRemotePilot(from);
      } else if (type === 'enemies') {
        this.hostHeardAt = performance.now();
        this.applyEnemySnapshot(data);
      } else if (type === 'enemyShot') {
        const origin = readVector(data?.origin);
        const direction = readVector(data?.direction);
        if (origin && direction) this.spawnEnemyBolt(origin, direction.normalize());
      } else if (type === 'enemyKilled') {
        this.applyEnemyKill(data || {});
      }
    } else if (type === 'enemyHit') {
      this.judgeHitClaim(from, data);
    } else if (type === 'spawnWave') {
      const pilot = this.remotePilots.get(from);
      const now = performance.now();
      if (!pilot || now - (pilot.lastWaveAt || 0) < 1500) return;
      pilot.lastWaveAt = now;
      this.spawnWaveNear(pilot.mesh.position, 3);
    }
  }

  /** A client says it hit an enemy. Believe it only if it could have. */
  judgeHitClaim(from, data) {
    const enemy = this.enemies.get(data?.id);
    const pilot = this.remotePilots.get(from);
    const at = readVector(data?.at);
    if (!enemy || !pilot || !pilot.alive || !at) return;
    const now = performance.now();
    const reach =
      (GAME_CONSTANTS.BULLET_SPEED * GAME_CONSTANTS.BULLET_LIFETIME_MS) / 1000 + 40;
    const plausible =
      at.distanceTo(enemy.mesh.position) < enemy.radius + 12 &&
      pilot.mesh.position.distanceTo(enemy.mesh.position) < reach &&
      // Half the weapon cooldown: two bolts may land closer together than they were fired
      now - (pilot.lastHitAt || 0) > GAME_CONSTANTS.PLAYER_FIRE_COOLDOWN_MS / 2;
    if (!plausible) return;
    pilot.lastHitAt = now;
    this.damageEnemy(enemy, 1, from);
  }

  updateRemotePilot(id, data) {
    const position = readVector(data?.position);
    if (!position) return;
    let pilot = this.remotePilots.get(id);
    if (!pilot) {
      pilot = this.createRemotePilot(id, data, position);
    }
    if (data.name && data.name !== pilot.name) this.setRemotePilotName(pilot, data.name);
    pilot.netPosition.copy(position);
    pilot.velocity.copy(readVector(data.velocity) || this._tmpVecA.set(0, 0, 0));
    const facing = readVector(data.facing);
    if (facing) pilot.facing.copy(facing);
    pilot.quaternion = readQuaternion(data.q);
    pilot.alive = data.alive !== false;
    pilot.inside = typeof data.inside === 'string' ? data.inside : null;
    pilot.planetId = typeof data.planetId === 'string' ? data.planetId : null;
    pilot.shipPos = readVector(data.shipPos);
    pilot.shipQuat = readQuaternion(data.shipQuat);
    const mode =
      typeof data.mode === 'string'
        ? data.mode
        : pilot.inside !== null
        ? 'base'
        : 'space';
    this.setRemoteMode(pilot, mode);
    pilot.seenAt = performance.now();
  }

  createRemotePilot(id, data, position) {
    const mesh = new THREE.Group();
    const accent = new THREE.Color().setHSL(hueOf(id), 0.8, 0.58).getHex();
    const ship = buildPlayerShipModel({ accentHex: accent, withLandingGear: false }).group;
    ship.scale.setScalar(0.18);
    mesh.add(ship);
    mesh.position.copy(position);
    this.third.scene.add(mesh);

    const parkedModel = buildPlayerShipModel({ accentHex: accent, withLandingGear: true });
    parkedModel.setLandingGear(1);
    const parkedShip = parkedModel.group;
    parkedShip.scale.setScalar(0.18);
    parkedShip.visible = false;
    this.third.scene.add(parkedShip);

    const pilot = {
      id,
      name: null,
      label: null,
      mesh,
      ship,
      parkedShip,
      astronaut: null,
      mode: 'space',
      onFoot: false,
      inside: null,
      planetId: null,
      shipPos: null,
      shipQuat: null,
      quaternion: null,
      netPosition: position.clone(),
      velocity: new THREE.Vector3(),
      facing: new THREE.Vector3(0, 0, 1),
      alive: true,
      seenAt: performance.now(),
    };
    this.remotePilots.set(id, pilot);
    this.setRemotePilotName(
      pilot,
      data.name || (data.pubkey ? shortNpub(data.pubkey) : 'Pilot')
    );
    this.emitToast(`${pilot.name} joined the sector`, 'info');
    return pilot;
  }

  setRemoteMode(pilot, mode) {
    pilot.mode = mode;
    const onFoot = mode === 'planet' || mode === 'base';
    pilot.onFoot = onFoot;
    if (onFoot && !pilot.astronaut) {
      pilot.astronaut = buildAstronaut(hueOf(pilot.id));
      pilot.astronaut.root.scale.setScalar(0.55);
      pilot.mesh.add(pilot.astronaut.root);
    }
    pilot.ship.visible = mode === 'space';
    if (pilot.astronaut) pilot.astronaut.root.visible = onFoot;
  }

  setRemotePilotName(pilot, name) {
    pilot.name = truncateText(name, 28);
    if (pilot.label) pilot.mesh.remove(pilot.label);
    pilot.label = new TextSprite(new TextTexture(pilot.name, { color: '#7df9ff' }));
    pilot.label.setScale(0.0011);
    pilot.label.position.y = 0.42;
    pilot.mesh.add(pilot.label);
  }

  removeRemotePilot(id) {
    const pilot = this.remotePilots.get(id);
    if (!pilot) return;
    this.third.scene.remove(pilot.mesh);
    if (pilot.parkedShip) this.third.scene.remove(pilot.parkedShip);
    this.remotePilots.delete(id);
  }

  updateRemotePilots(dt, now) {
    for (const [id, pilot] of this.remotePilots) {
      const age = now - pilot.seenAt;
      if (age > GAME_CONSTANTS.PLAYER_STALE_MS) {
        this.removeRemotePilot(id);
        continue;
      }
      const goal = this._tmpVecA
        .copy(pilot.netPosition)
        .addScaledVector(pilot.velocity, Math.min(age / 1000, 0.3));
      if (goal.distanceTo(pilot.mesh.position) > 40) {
        pilot.mesh.position.copy(goal); // respawned somewhere else
      } else {
        pilot.mesh.position.lerp(goal, 1 - Math.exp(-dt * 12));
      }

      if (pilot.quaternion) pilot.mesh.quaternion.slerp(pilot.quaternion, Math.min(1, dt * 12));
      else this.turnToward(pilot.mesh, pilot.facing, dt * 10);

      const mode = pilot.mode || 'space';
      if (mode === 'space') {
        pilot.ship.visible = true;
        if (pilot.astronaut) pilot.astronaut.root.visible = false;
        if (pilot.parkedShip) pilot.parkedShip.visible = false;
        pilot.mesh.visible = pilot.alive;
      } else if (mode === 'planet') {
        pilot.ship.visible = false;
        if (pilot.astronaut) {
          pilot.astronaut.root.visible = true;
          pilot.astronaut.animate(dt, pilot.velocity.length(), false);
        }
        pilot.mesh.visible = pilot.alive;
        if (pilot.parkedShip) {
          if (pilot.shipPos && pilot.alive) {
            pilot.parkedShip.visible = true;
            pilot.parkedShip.position.copy(pilot.shipPos);
            if (pilot.shipQuat) pilot.parkedShip.quaternion.copy(pilot.shipQuat);
          } else {
            pilot.parkedShip.visible = false;
          }
        }
      } else if (mode === 'planetTurret') {
        pilot.mesh.visible = false;
        if (pilot.parkedShip) {
          if (pilot.shipPos && pilot.alive) {
            pilot.parkedShip.visible = true;
            pilot.parkedShip.position.copy(pilot.shipPos);
            if (pilot.shipQuat) pilot.parkedShip.quaternion.copy(pilot.shipQuat);
          } else {
            pilot.parkedShip.visible = false;
          }
        }
      } else if (mode === 'base') {
        pilot.ship.visible = false;
        if (pilot.astronaut) {
          pilot.astronaut.root.visible = true;
          pilot.astronaut.animate(dt, pilot.velocity.length(), false);
        }
        if (pilot.parkedShip) pilot.parkedShip.visible = false;
        pilot.mesh.visible =
          pilot.alive && this.walk.active && pilot.inside === this.walk.pubkey;
      }
    }
  }

  /** Eases an object's nose (+Z) toward a direction. */
  turnToward(mesh, direction, amount, up = UPRIGHT) {
    if (direction.lengthSq() < 0.0001) return;
    this._aimHelper.up.copy(up);
    this._aimHelper.position.set(0, 0, 0);
    this._aimHelper.lookAt(direction);
    mesh.quaternion.slerp(this._aimHelper.quaternion, Math.min(1, amount));
  }

  spawnProjectile({ owner, origin, direction, speed, damage, lifetimeMs, sourceName = null, sourceBase = null, noGravity = false }) {
    const isPlayer = owner === 'player';
    const isBase = owner === 'base';
    const geo = isPlayer
      ? this._playerBoltGeo
      : isBase
      ? this._baseBoltGeo
      : this._enemyBoltGeo;
    const mat = isPlayer
      ? this._playerBoltMat
      : isBase
      ? this._baseBoltMat
      : this._enemyBoltMat;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(origin);
    this._tmpVecC.copy(origin).add(direction);
    mesh.lookAt(this._tmpVecC);
    this.third.scene.add(mesh);

    const velocity = direction.clone().multiplyScalar(speed);
    this.projectiles.push({
      owner,
      sourceName,
      sourceBase,
      mesh,
      velocity,
      damage,
      noGravity,
      expiresAt: performance.now() + lifetimeMs,
    });
  }

  spawnExplosion(position, color = 0xff9f1c, count = 14) {
    if (this.combatVfx) {
      if (count <= 6) {
        this.combatVfx.spawnImpactSparks(position, color, count);
      } else {
        this.combatVfx.spawnExplosion(position, color, count);
      }
      return;
    }

    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 1,
    });

    for (let i = 0; i < count; i += 1) {
      const mesh = new THREE.Mesh(this._particleGeo, mat);
      mesh.position.copy(position);
      const scale = 0.5 + Math.random() * 1.4;
      mesh.scale.set(scale, scale, scale);
      this.third.scene.add(mesh);

      const dir = new THREE.Vector3(
        Math.random() - 0.5,
        Math.random() - 0.5,
        Math.random() - 0.5
      )
        .normalize()
        .multiplyScalar(12 + Math.random() * 28);

      this.particles.push({
        mesh,
        mat,
        velocity: dir,
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9,
      });
    }
  }

  spawnBeaconPulse(position, color = 0x38bdf8) {
    this.spawnExplosion(position, color, 18);
    if (!this.third?.scene || !this.third?.camera) return;
    const ringGeo = new THREE.TorusGeometry(1.1, 0.14, 10, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(position);
    ring.lookAt(this.third.camera.position);
    this.third.scene.add(ring);
    this.shockwaves.push({
      mesh: ring,
      mat: ringMat,
      life: 1.2,
      maxLife: 1.2,
      maxScale: 16,
    });
  }

  broadcastPosition() {
    if (!this.player || this.isRespawning) return;
    const pos = (this.planetWalk.active ? this.planetWalk.worldPos : this.player.position).clone();
    const planetName =
      this.planetWalk.planet?.name || this.landedPlanet?.def?.name || this.nearPlanet?.name || null;

    this.beaconActiveUntil = performance.now() + 15000;
    this.spawnBeaconPulse(pos, 0x38bdf8);

    this.broadcastPeerMessage({
      type: 'positionBeacon',
      from: this.netId,
      name: this.playerName,
      position: { x: round2(pos.x), y: round2(pos.y), z: round2(pos.z) },
      planetName,
    });

    this.emitToast(
      `Position broadcast to other pilots (${Math.round(pos.x)}, ${Math.round(pos.y)}, ${Math.round(pos.z)})${planetName ? ` · near ${planetName}` : ''}`,
      'success'
    );
  }

  shoot() {
    if (
      !this.player ||
      !this.third?.camera ||
      this.uiBlocked ||
      this.isRespawning ||
      (this.walk.active && !this.planetTurret.active)
    ) return;
    const now = performance.now();
    const upgStats = this.shipUpgrades.getStats();
    const cooldown = this.planetTurret.active
      ? 95
      : Math.round(GAME_CONSTANTS.PLAYER_FIRE_COOLDOWN_MS * upgStats.fireCooldownMult);
    if (now - this.lastFireTime < cooldown) return;
    this.lastFireTime = now;

    let origin;
    let dir;
    let speed = GAME_CONSTANTS.BULLET_SPEED;
    if (this.planetTurret.active) {
      const shot = this.planetTurret.fire(this.third.camera);
      origin = shot.origin;
      dir = shot.direction;
      speed = 175;
      if (!this.planetTurret.isSpaceBase) {
        this.planetAudio?.playMachineGun();
      }
    } else if (this.planetWalk.active) {
      const shot = this.planetWalk.getShootData(this.third.camera);
      origin = shot.origin;
      dir = shot.direction;
      this.planetWalk.triggerRecoil();
      this.planetAudio?.playBlaster();

      // Planetary crystal / ore vein mining via blaster
      const planetDef = this.planetWalk.planet;
      const nodes = planetDef ? this.planets?.getMiningNodes(planetDef.id) : null;
      if (nodes && nodes.length > 0) {
        const mineHit = hitMiningNode(nodes, origin, dir, planetDef, 28, 1);
        if (mineHit.hit) {
          this.planets.syncMiningNodeVisual(planetDef.id, mineHit.node);
          this.hitMarkerAt = now;
          this.spawnExplosion(
            new THREE.Vector3(mineHit.worldPos.x, mineHit.worldPos.y, mineHit.worldPos.z),
            planetDef.palette?.gem || 0x38bdf8,
            mineHit.broken ? 14 : 5
          );
          this.planetAudio?.playWildlifeHit?.();
          if (mineHit.broken) {
            this.home.collect(mineHit.alloyEarned);
            this.emitToast(`Mined ${mineHit.oreName}! +${mineHit.alloyEarned} alloy`, 'success');
            this.pushHudState(true);
          }
        }
      }
    } else {
      dir = new THREE.Vector3();
      this.third.camera.getWorldDirection(dir);
      dir.normalize();
      // Spawn slightly in front of the player ship so it never obscures the camera
      origin = this.player.position.clone().addScaledVector(dir, 2.2);
      if (this.nearPlanet?.inAtmosphere || this.landedPlanet) {
        this.planetAudio?.playBlaster();
      }
    }

    const boltDamage =
      this.planetTurret.active || this.planetWalk.active ? 1 : upgStats.weaponDamage;

    this.spawnProjectile({
      owner: 'player',
      origin,
      direction: dir,
      speed,
      damage: boltDamage,
      lifetimeMs: GAME_CONSTANTS.BULLET_LIFETIME_MS,
      sourceBase: this.planetTurret.active && this.planetTurret.isSpaceBase ? this.planetTurret.base?.baseObj || null : null,
      // Surface & space-base turret shots fly straight so they land exactly on the crosshair
      noGravity: this.planetWalk.active || (this.planetTurret.active && this.planetTurret.isSpaceBase),
    });

    // Alert far-away patrolling enemies if we fired in their direction so they search toward the source
    if (this.hasEnemyAuthority(now)) {
      for (const enemy of this.enemies.values()) {
        notifyShotNearby(enemy, origin, dir, now);
      }
    }

    this.broadcastPeerMessage({
      type: 'shoot',
      from: this.netId,
      data: {
        direction: { x: dir.x, y: dir.y, z: dir.z },
        origin: { x: origin.x, y: origin.y, z: origin.z },
      },
    });
  }

  async signEvent(event) {
    if (this.sk) {
      const skUint8 = Buffer.from(this.sk, 'hex');
      return finalizeEvent(event, skUint8);
    }
    if (window.nostr) {
      return window.nostr.signEvent(event);
    }
    if (this.nwc) {
      return this.nwc.signEvent(event);
    }
    throw new Error('No Nostr signing method available');
  }

  async generatePlayer() {
    this.playerName = 'Guest Pilot';
    let playerImg = null;
    try {
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin('anonymous');
      playerImg = await loader.loadAsync(TEXTURE_PATHS.DEFAULT_PROFILE_PIC);
    } catch {
      playerImg = null;
    }

    const player = new THREE.Group();
    player.name = 'local_player';

    // Pivot group for responsive 3D pitch & bank/roll independent of physics box
    const shipPivot = new THREE.Group();
    player.add(shipPivot);
    this.shipPivot = shipPivot;

    // Ship model cleanly aligned straight forward along +Z
    this.playerShipModel = buildPlayerShipModel({ accentHex: 0x38bdf8, withLandingGear: true });
    shipPivot.add(this.playerShipModel.group);

    // Dual dynamic engine thruster flames so thrust & boost are clearly visible
    this.thrusterPlumes = [];
    const plumeGeo = new THREE.ConeGeometry(0.055, 0.44, 10);
    plumeGeo.rotateX(-Math.PI / 2); // Point cone tip backward along -Z
    plumeGeo.translate(0, 0, -0.22); // Anchor base at thruster nozzle
    const plumeOffsets = [
      new THREE.Vector3(-0.28, -0.28, -0.95),
      new THREE.Vector3(0.28, -0.28, -0.95),
    ];
    for (const offset of plumeOffsets) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x38f9d7,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const cone = new THREE.Mesh(plumeGeo, mat);
      cone.position.copy(offset);
      shipPivot.add(cone);
      this.thrusterPlumes.push({ mesh: cone, mat });
    }

    this.headingLine = null;

    // Nameplate positioned cleanly above ship so it never obscures the view ahead
    const nameTexture = new TextTexture(this.playerName, { color: '#7df9ff' });
    const sprite3d = new TextSprite(nameTexture);
    sprite3d.setScale(0.0022);
    sprite3d.position.y = 0.85;
    shipPivot.add(sprite3d);
    this.playerNameSprite = sprite3d;

    // Profile badge circle tucked above the ship tail
    const circleMat = new THREE.MeshBasicMaterial({
      map: playerImg || undefined,
      color: playerImg ? 0xffffff : 0x38f9d7,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
    });
    const circle = new THREE.Mesh(new THREE.CircleGeometry(0.22, 24), circleMat);
    circle.position.y = 0.45;
    shipPivot.add(circle);
    this.playerAvatarCircle = circle;

    // Warm plasma bow-shock hemisphere visible during high-speed atmospheric re-entry
    const reentryGeo = new THREE.SphereGeometry(1.45, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
    reentryGeo.rotateX(Math.PI / 2);
    const reentryMat = new THREE.MeshBasicMaterial({
      color: 0xff7b29,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const reentryMesh = new THREE.Mesh(reentryGeo, reentryMat);
    reentryMesh.position.set(0, -0.1, 0.45);
    reentryMesh.visible = false;
    shipPivot.add(reentryMesh);
    this.reentryMesh = reentryMesh;

    player.scale.set(0.18, 0.18, 0.18);
    this.player = player;

    this.third.scene.add(this.player);
    this.respawn(true);

    // Slightly elevated trailing camera gives a clear silhouette & forward view
    this.controls = new FlightRig(this.third.camera);
    this.aimAtWorldCenter(this.player.position);
    if (this.third.camera.isPerspectiveCamera) {
      this.currentFov = this.third.camera.fov || 55;
    }
  }

  async refreshPlayerIdentity(callsignFallback = '') {
    if (!this.player || !this.playerProfile) return;

    let content = {};
    if (this.playerProfile.content) {
      try {
        content = JSON.parse(this.playerProfile.content);
      } catch {
        content = {};
      }
    }

    let savedCallsign = callsignFallback;
    if (!savedCallsign) {
      try {
        savedCallsign = localStorage.getItem('nostr-callsign') || '';
      } catch {
        savedCallsign = '';
      }
    }

    this.playerName =
      content.display_name ||
      content.name ||
      savedCallsign.trim() ||
      shortNpub(this.playerProfile.pubkey);

    this.player.name = `player_${this.playerProfile.pubkey}`;

    // Replace nameplate texture
    if (this.playerNameSprite) {
      this.shipPivot.remove(this.playerNameSprite);
    }
    const nameTexture = new TextTexture(this.playerName, { color: '#7df9ff' });
    const newSprite = new TextSprite(nameTexture);
    newSprite.setScale(0.0022);
    newSprite.position.y = 0.85;
    this.shipPivot.add(newSprite);
    this.playerNameSprite = newSprite;

    // Update avatar texture
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    let tex = null;
    try {
      const picUrl = content.picture
        ? content.picture.replace('nostr.build/i/', 'image.nostr.build/')
        : makeBlockie(nip19.npubEncode(this.playerProfile.pubkey));
      tex = await loader.loadAsync(picUrl);
    } catch {
      try {
        tex = await loader.loadAsync(makeBlockie(this.playerProfile.pubkey));
      } catch {
        tex = null;
      }
    }

    if (tex && this.playerAvatarCircle?.material) {
      this.playerAvatarCircle.material.map = tex;
      this.playerAvatarCircle.material.color.setHex(0xffffff);
      this.playerAvatarCircle.material.needsUpdate = true;
    }
  }

  addProfile(info) {
    const { pubkey } = info.profile;
    this.publickeys.add(pubkey);

    let content = {};
    if (info.profile.content) {
      try {
        content = JSON.parse(info.profile.content);
      } catch {
        content = {};
      }
    }

    const displayName = content.display_name || content.name || shortNpub(pubkey);
    const texture = new TextTexture(`${displayName}'s base`, { color: '#a78bfa' });
    const sprite3d = new TextSprite(texture);
    sprite3d.position.y = 4.2;
    sprite3d.setScale(0.0024);

    const body = new THREE.Group();
    body.userData = {
      pubkey,
      name: displayName,
      about: content.about || '',
      picture: content.picture
        ? content.picture.replace('nostr.build/i/', 'image.nostr.build/')
        : makeBlockie(nip19.npubEncode(pubkey)),
      website: content.website || '',
    };

    const exterior = new THREE.Group();
    exterior.scale.setScalar(BASE_EXTERIOR_SCALE);
    body.add(exterior);
    const stationBuilt = buildSpaceStationModel({ accentHex: 0xa78bfa });
    exterior.add(stationBuilt.group);
    body.userData.stationRing = stationBuilt.ringGroup;

    // Orbital defense ring showing active turret zone
    const defenseRingGeo = new THREE.TorusGeometry(6.2, 0.14, 8, 40);
    const defenseRingMat = new THREE.MeshBasicMaterial({
      color: 0xa78bfa,
      transparent: true,
      opacity: 0.42,
    });
    const defenseRing = new THREE.Mesh(defenseRingGeo, defenseRingMat);
    defenseRing.rotation.x = Math.PI / 2;
    exterior.add(defenseRing);

    body.userData.view = new BaseView(body, exterior);
    body.userData.defenseRingMat = defenseRingMat;
    body.userData.lastShotAt = 0;
    body.userData.combat = createBaseCombatState(
      'space',
      pubkey === this.nostrPubKey ? this.home.spaceShieldLevel : 0
    );

    exterior.add(sprite3d);
    body.position.copy(clampToWorld({ x: info.x, y: info.y, z: info.z }));
    this.attachBaseOrbit(body);
    this.third.scene.add(body);

    this.profiles[pubkey] = body;
    this.addBaseAvatar(body, pubkey); // pictures can take seconds, so the base does not wait
    return body;
  }

  /** Attaches an orbital station to a 3D orbit around the nearest planet, star, or black hole. */
  attachBaseOrbit(base, { preservePosition = false } = {}) {
    if (!base) return null;
    const pos = base.position;
    const bodies = {
      planets: PLANET_DEFS,
      stars: GALAXY_LAYOUT.systems,
      blackHoles: GALAXY_LAYOUT.blackHoles,
    };

    if (preservePosition) {
      const governing = findGoverningBody(pos, bodies);
      if (!governing) return null;
      base.rotation.set(0, 0, 0);
      const orbit = createBaseOrbitState(pos, governing);
      base.userData.orbit = orbit;
      return orbit;
    }

    const candidates = [];
    for (const body of PLANET_DEFS) {
      const dx = pos.x - body.position.x;
      const dy = pos.y - body.position.y;
      const dz = pos.z - body.position.z;
      candidates.push({ type: 'planet', ref: body, distSq: dx * dx + dy * dy + dz * dz });
    }
    for (const body of GALAXY_LAYOUT.systems) {
      const dx = pos.x - body.position.x;
      const dy = pos.y - body.position.y;
      const dz = pos.z - body.position.z;
      candidates.push({ type: 'star', ref: body, distSq: dx * dx + dy * dy + dz * dz });
    }
    for (const body of GALAXY_LAYOUT.blackHoles) {
      const dx = pos.x - body.position.x;
      const dy = pos.y - body.position.y;
      const dz = pos.z - body.position.z;
      candidates.push({ type: 'blackhole', ref: body, distSq: dx * dx + dy * dy + dz * dz });
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.distSq - b.distSq);

    // Count how many OTHER bases currently orbit each celestial body
    const orbitCounts = new Map();
    const otherBases = Object.values(this.profiles);
    for (const other of otherBases) {
      if (!other || other === base) continue;
      const ref = other.userData?.orbit?.bodyRef;
      if (ref) orbitCounts.set(ref, (orbitCounts.get(ref) || 0) + 1);
    }

    // Prefer the nearest candidate body with < 2 bases; otherwise fall back to fewest bases (nearest tie-break)
    let chosen = candidates.find((c) => (orbitCounts.get(c.ref) || 0) < 2);
    if (!chosen) {
      let minCount = Infinity;
      for (const c of candidates) {
        const count = orbitCounts.get(c.ref) || 0;
        if (count < minCount) {
          minCount = count;
          chosen = c;
        }
      }
    }

    const bestType = chosen.type;
    const bestRef = chosen.ref;
    const center = bestRef.position;
    const dx = pos.x - center.x;
    const dy = pos.y - center.y;
    const dz = pos.z - center.z;
    const horizDist = Math.hypot(dx, dz);

    let minR;
    let maxR;
    if (bestType === 'planet') {
      minR = bestRef.atmoRadius + 16;
      maxR = bestRef.atmoRadius + 64;
    } else if (bestType === 'star') {
      minR = bestRef.sunRadius * 2.55 + 22;
      maxR = bestRef.sunRadius * 2.55 + 95;
    } else {
      minR = Math.max(bestRef.dangerRadius || 84, bestRef.horizonRadius * 3.1) + 24;
      maxR = bestRef.gravityRange + 75;
    }

    // Guaranteed non-crossing orbital shells: maintain >= 22u radial separation from siblings on the same body
    const sameBodyOrbits = [];
    for (const other of otherBases) {
      if (!other || other === base) continue;
      const orb = other.userData?.orbit;
      if (orb && orb.bodyRef === bestRef) {
        sameBodyOrbits.push(orb);
      }
    }

    const isRadiusFree = (r) => sameBodyOrbits.every((o) => Math.abs(o.orbitRadius - r) >= 22);
    let orbitRadius = THREE.MathUtils.clamp(horizDist, minR, maxR);
    if (!isRadiusFree(orbitRadius)) {
      let candidateR = minR;
      while (!isRadiusFree(candidateR)) {
        candidateR += 24;
      }
      orbitRadius = candidateR;
    }

    // Space initial orbit angle by at least 1.2 rad from existing bases on the same body
    let orbitAngle = horizDist > 0.001 ? Math.atan2(dz, dx) : Math.random() * Math.PI * 2;
    const isAngleFree = (a) =>
      sameBodyOrbits.every((o) => Math.abs(Math.atan2(Math.sin(a - o.orbitAngle), Math.cos(a - o.orbitAngle))) >= 1.2);
    for (let step = 0; step < 8 && !isAngleFree(orbitAngle); step += 1) {
      orbitAngle = (orbitAngle + 1.35) % (Math.PI * 2);
    }

    const orbitY = THREE.MathUtils.clamp(dy, -12, 12);
    base.position.set(
      center.x + Math.cos(orbitAngle) * orbitRadius,
      center.y + orbitY,
      center.z + Math.sin(orbitAngle) * orbitRadius
    );
    base.rotation.set(0, 0, 0);

    const radii = bodyOrbitRadii(bestType, bestRef);
    const orbit = createBaseOrbitState(base.position, {
      type: bestType,
      ref: bestRef,
      decaying: false,
      ...radii,
    });
    base.userData.orbit = orbit;
    return orbit;
  }

  /** Destroys a space base after it falls into a planet, star, or black hole. */
  destroyBaseOnCrash(pubkey, base, orbit) {
    const playerWasInside = Boolean(this.walk.active && this.walk.view?.base === base);
    if (playerWasInside) {
      if (this.planetTurret.active && this.planetTurret.isSpaceBase) {
        this.leaveSpaceBaseTurret();
      }
      this.walk.leave();
      this.player.visible = true;
      this.player.position.copy(base.position);
    }

    const isOwn = pubkey === this.nostrPubKey;
    const who = isOwn ? 'Your space base' : `${base.userData?.name || shortNpub(pubkey)}'s space base`;
    const bodyName = orbit?.bodyName || 'a celestial body';

    const boomColor =
      orbit?.bodyType === 'blackhole'
        ? 0xc084fc
        : orbit?.bodyType === 'star'
        ? 0xfbbf24
        : 0xf97316;
    this.spawnExplosion(base.position, boomColor, 28);
    this.spawnExplosion(base.position, 0xffffff, 12);

    let msg;
    let causeLabel;
    if (orbit?.bodyType === 'blackhole') {
      msg = `${who} was swallowed by ${bodyName}'s Event Horizon!`;
      causeLabel = `base swallowed by ${bodyName}`;
    } else if (orbit?.bodyType === 'star') {
      msg = `${who} fell into ${bodyName} and was incinerated!`;
      causeLabel = `base incinerated by ${bodyName}`;
    } else {
      msg = `${who} fell into ${bodyName}'s atmosphere and crashed!`;
      causeLabel = `base crashing into ${bodyName}`;
    }
    this.emitToast(msg, 'warning');

    this.third.scene.remove(base);
    delete this.profiles[pubkey];
    if (this.dockedAtBase && (this.dockedAtBase.pubkey === pubkey || this.dockedAtBase.base === base)) {
      this.dockedAtBase = null;
    }
    if (this.nearestBase?.pubkey === pubkey) {
      this.nearestBase = null;
    }
    if (isOwn) {
      this.home.place = null;
      this.home.unpublished = false;
      this.home.save();
    }
    if (playerWasInside && !this.isRespawning) {
      this.damagePlayer(this.maxHp, causeLabel, true);
    }
    this.pushHudState(true);
  }

  async addBaseAvatar(body, pubkey) {
    let image = this.images[pubkey];
    if (!image) {
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin('anonymous');
      try {
        image = await loader.loadAsync(body.userData.picture);
      } catch {
        image = await loader.loadAsync(makeBlockie(pubkey)).catch(() => null);
      }
      if (!image) return;
      this.images[pubkey] = image;
    }
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: image }));
    sprite.position.y = 3.2;
    sprite.scale.setScalar(1.1);
    body.userData.view.exterior.add(sprite);
  }

  /** Everything the enemy brains may know about the world this frame. */
  aiWorld() {
    const onPlanet = this.planetWalk.active;
    const inTurret = this.planetTurret.active;
    const players = [
      {
        id: this.netId,
        position: inTurret
          ? this.planetTurret._eye
          : onPlanet
          ? this.planetWalk.worldPos
          : this.player.position,
        velocity:
          inTurret && this.planetTurret.isSpaceBase
            ? this.getBaseVelocity(this.planetTurret.base?.baseObj)
            : onPlanet
            ? this.planetWalk.worldVel
            : this.playerVelocity,
        alive: !this.isRespawning && !this.docked && (!this.walk.active || inTurret),
      },
    ];
    for (const p of this.remotePilots.values()) {
      players.push({
        id: p.id,
        position: p.mesh.position,
        velocity: p.velocity,
        alive: p.alive && p.mode !== 'base', // pilots inside a base are out of reach
      });
    }
    const bases = Object.values(this.profiles);
    const armedBases = [];
    const targetBases = [];
    for (const b of bases) {
      if (!b) continue;
      const entry = { position: b.position, velocity: this.getBaseVelocity(b) };
      targetBases.push(entry);
      if (b.userData?.view?.bays?.some((lvl) => lvl > 0)) {
        armedBases.push(entry);
      }
    }
    for (const pb of this.planetBases.values()) {
      if (!pb?.group) continue;
      const entry = { position: pb.group.position, velocity: { x: 0, y: 0, z: 0 } };
      targetBases.push(entry);
      if (pb.bays?.some((lvl) => lvl > 0)) {
        armedBases.push(entry);
      }
    }
    return {
      players,
      enemies: [...this.enemies.values()],
      blackHoles: this.hazards
        .filter((h) => h.type === 'blackhole')
        .map((h) => ({ position: h.mesh.position, range: h.gravityRange })),
      bases,
      armedBases,
      targetBases,
      planets: PLANET_DEFS,
      rocks: this.asteroids ? this.asteroids.rocks.filter((r) => r.hp > 0) : [],
      random: Math.random,
    };
  }

  /** Returns the planet the player is currently on, or the nearest planet within `maxDist`. */
  getActiveOrNearestPlanet(maxDist = Infinity) {
    if (this.planetWalk.active && this.planetWalk.planet) return this.planetWalk.planet;
    if (this.landedPlanet?.def) return this.landedPlanet.def;
    if (!this.player) return PLANET_DEFS[0] || null;
    let best = null;
    let bestDistSq = maxDist * maxDist;
    const p = this.player.position;
    for (const def of PLANET_DEFS) {
      const dx = def.position.x - p.x;
      const dy = def.position.y - p.y;
      const dz = def.position.z - p.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = def;
      }
    }
    return best;
  }

  /** Spawns an enemy ship on the dark (night) side of a planet from a Nostr Kind 6/1 event. */
  addPlanetDarkSideEnemy(event, planetDef = null) {
    if (!this.player) return;
    if (!this.hasEnemyAuthority()) return;

    const now = performance.now();
    if (now - (this.lastPlanetEnemySpawnAt || 0) < 3500) return;

    const id = event.id || `planet_enemy_${Date.now()}_${Math.random()}`;
    if (this.seenKind1Ids.has(id)) return;
    if (this.enemies.size >= GAME_CONSTANTS.ENEMY_MAX_COUNT) return;

    const targetPlanet =
      planetDef ||
      (this.planetWalk.active ? this.planetWalk.planet : null) ||
      getEnemyHomePlanet(PLANET_DEFS);
    if (!targetPlanet) return;

    this.seenKind1Ids.add(id);
    this.lastPlanetEnemySpawnAt = now;

    const spawnPos = pickDarkSidePlanetSpawn(targetPlanet, Math.random);
    const enemy = this.createEnemy({
      id,
      author: event.pubkey ? shortNpub(event.pubkey) : 'DARK-RAIDER',
      note: truncateText(event.content || `Kind ${event.kind || 6} dark-side raid`, 68),
      position: spawnPos,
      hp: GAME_CONSTANTS.ENEMY_HP,
    });
    // Swoop around the target planet so pilots on or near the planet engage them
    enemy.brain.waypoint = {
      x: targetPlanet.position.x,
      y: targetPlanet.position.y + targetPlanet.radius + 32,
      z: targetPlanet.position.z,
    };
    enemy.brain.waypointUntil = now + 45000;
  }

  addEnemy(event, near = null, { fromCitadel = false, maxCap = GAME_CONSTANTS.ENEMY_MAX_COUNT } = {}) {
    if (!this.player) return;
    // On a shared sector the host turns notes into enemies for everyone
    if (!this.hasEnemyAuthority()) return;
    // While Brimstone Citadel is destroyed, suppress normal Brimstone enemy launches
    if (!fromCitadel && !near && this.enemyCity?.state?.cityDestroyed) return;

    const id = event.id || `enemy_${Date.now()}_${Math.random()}`;
    if (this.seenKind1Ids.has(id)) return;
    if (this.enemies.size >= maxCap) return;
    this.seenKind1Ids.add(id);

    let spawnPos;
    if (this.enemyCity && !this.enemyCity.state.cityDestroyed) {
      const launch = this.enemyCity.getLaunchPosition(this._tmpVecA);
      spawnPos = {
        x: launch.x + (Math.random() - 0.5) * 8,
        y: launch.y + (Math.random() - 0.5) * 8,
        z: launch.z + (Math.random() - 0.5) * 8,
      };
    } else {
      spawnPos = pickSpawnPoint(this.aiWorld(), near);
    }

    const enemy = this.createEnemy({
      id,
      author: event.pubkey ? shortNpub(event.pubkey) : fromCitadel ? 'CITADEL-GUARD' : 'TEST-SHIP',
      note: truncateText(event.content || 'Kind 1 transmission', 68),
      position: spawnPos,
      hp: GAME_CONSTANTS.ENEMY_HP,
    });
    if (near) {
      // Waves pass through the sector they were called to, then roam like the rest
      enemy.brain.waypoint = { x: near.x, y: near.y, z: near.z };
      enemy.brain.waypointUntil = performance.now() + 45000;
    }
  }

  createEnemy({ id, author, note, position, hp }) {
    const ship = new THREE.Group();
    const model = buildEnemyShipModel().group;
    ship.add(model);

    // Beacon ring: its colour tells pilots what the ship is up to
    const ringMat = new THREE.MeshBasicMaterial({
      color: ENEMY_COLORS.patrol,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.5,
    });
    const beaconRing = new THREE.Mesh(this._enemyRingGeo, ringMat);
    ship.add(beaconRing);

    const labelSprite = new TextSprite(new TextTexture(author, { color: '#ff8fa3' }));
    labelSprite.setScale(0.002);
    labelSprite.position.y = 1.6;
    ship.add(labelSprite);

    ship.position.set(position.x, position.y, position.z);
    this.third.scene.add(ship);

    const enemy = {
      id,
      author,
      note,
      mesh: ship,
      position: ship.position,
      velocity: new THREE.Vector3(),
      netPosition: ship.position.clone(),
      netAt: performance.now(),
      brain: createBrain(),
      beaconRing,
      ringMat,
      hp,
      radius: GAME_CONSTANTS.ENEMY_RADIUS,
      hitFlashUntil: 0,
      ramReadyAt: 0,
      expiresAt: performance.now() + GAME_CONSTANTS.ENEMY_LIFETIME_MS,
    };
    this.enemies.set(id, enemy);

    this.recentNotes.unshift({ id, author, content: note });
    if (this.recentNotes.length > 6) this.recentNotes.length = 6;
    this.pushHudState(true);
    return enemy;
  }

  spawnTestWave(count = 3) {
    if (!this.ready || !this.player) return;
    if (this.hasEnemyAuthority()) {
      this.spawnWaveNear(this.player.position, count);
    } else {
      this.broadcastPeerMessage({ type: 'spawnWave', from: this.netId });
    }
    this.emitToast('Hostile scouts entering the sector', 'warning');
  }

  spawnWaveNear(position, count) {
    const samples = [
      'Sweeping the sector for pilots.',
      'Scout on patrol, sensors hot.',
      'Rogue note interceptor passing through.',
    ];
    for (let i = 0; i < count; i += 1) {
      this.addEnemy(
        {
          id: `test_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          pubkey: '',
          content: samples[i % samples.length],
        },
        position
      );
    }
  }

  removeEnemy(id) {
    const enemy = this.enemies.get(id);
    if (!enemy) return;
    this.third.scene.remove(enemy.mesh);
    enemy.ringMat.dispose();
    this.enemies.delete(id);
  }

  /** Authority only. `by` is the pilot who dealt the damage, null for bases and black holes. */
  damageEnemy(enemy, amount, by, cause = 'pilot', sourceName = null) {
    enemy.hp -= amount;
    if (enemy.hp <= 0) {
      const kill = { id: enemy.id, by, cause, sourceName };
      this.broadcastPeerMessage({ type: 'enemyKilled', data: kill });
      this.applyEnemyKill(kill);
      return;
    }
    if (by) {
      const shooter = this.aiWorld().players.find((p) => p.id === by);
      notifyHit(enemy, shooter, performance.now());
    }
  }

  /** Plays a kill and pays whoever earned it: the shooter, or the pilot who lured it. */
  applyEnemyKill({ id, by, cause, sourceName }) {
    const enemy = this.enemies.get(id);
    if (!enemy) return;
    const lured = enemy.brain.targetId === this.netId;
    this.spawnExplosion(enemy.mesh.position, cause === 'pilot' ? 0xff9f1c : 0xc084fc, 18);

    if (cause === 'pilot' && by === this.netId) {
      this.score += 100;
      this.kills += 1;
      this.home.collect(8);
      this.emitToast('Hostile destroyed. Salvaged 8 alloy', 'success');
    } else if (cause === 'base' && lured) {
      this.score += 50;
      this.emitToast(`Lured into ${sourceName}'s defenses +50`, 'success');
    } else if (cause === 'blackhole' && lured) {
      this.score += 75;
      this.emitToast('Lured past the event horizon +75', 'success');
    }
    this.removeEnemy(id);
    this.pushHudState(true);
  }

  spawnEnemyBolt(origin, direction, damage = GAME_CONSTANTS.ENEMY_BULLET_DAMAGE) {
    this.spawnProjectile({
      owner: 'enemy',
      origin,
      direction,
      speed: GAME_CONSTANTS.ENEMY_BULLET_SPEED,
      damage,
      lifetimeMs: 3200,
    });
  }

  syncEnemies(now) {
    if (this.connections.length === 0) return;
    if (now - this.lastEnemySyncTime < GAME_CONSTANTS.ENEMY_SYNC_MS) return;
    this.lastEnemySyncTime = now;
    this.broadcastPeerMessage({
      type: 'enemies',
      data: [...this.enemies.values()].map((e) => ({
        id: e.id,
        author: e.author,
        note: e.note,
        p: { x: round2(e.position.x), y: round2(e.position.y), z: round2(e.position.z) },
        v: { x: round2(e.velocity.x), y: round2(e.velocity.y), z: round2(e.velocity.z) },
        hp: e.hp,
        state: e.brain.state,
        target: e.brain.targetId,
      })),
    });
  }

  applyEnemySnapshot(list) {
    if (!Array.isArray(list)) return;
    const alive = new Set();
    for (const item of list.slice(0, GAME_CONSTANTS.ENEMY_MAX_COUNT)) {
      const position = readVector(item?.p);
      const velocity = readVector(item?.v);
      if (typeof item?.id !== 'string' || !position || !velocity) continue;
      alive.add(item.id);
      const enemy =
        this.enemies.get(item.id) ||
        this.createEnemy({
          id: item.id,
          author: truncateText(item.author, 24),
          note: truncateText(item.note, 68),
          position,
          hp: item.hp,
        });
      enemy.netPosition.copy(position);
      enemy.netAt = performance.now();
      enemy.velocity.copy(velocity);
      enemy.hp = item.hp;
      enemy.brain.state = ENEMY_STATES.includes(item.state) ? item.state : 'patrol';
      if (enemy.brain.targetId !== item.target) {
        enemy.brain.targetId = item.target ?? null;
        enemy.brain.lastKnown = { x: position.x, y: position.y, z: position.z };
      }
    }
    for (const id of [...this.enemies.keys()]) {
      if (!alive.has(id)) this.removeEnemy(id);
    }
  }

  updateEnemies(dt, now) {
    if (!this.player) return;
    const authority = this.hasEnemyAuthority(now);
    const world = authority ? this.aiWorld() : null;
    let nearest = null;

    for (const [id, enemy] of this.enemies.entries()) {
      const { mesh, brain } = enemy;

      if (authority) {
        const shot = stepEnemy(enemy, world, dt, now);
        if (shot) {
          const direction = new THREE.Vector3(shot.x, shot.y, shot.z);
          const origin = mesh.position.clone().addScaledVector(direction, 2.5);
          this.spawnEnemyBolt(origin, direction);
          this.broadcastPeerMessage({
            type: 'enemyShot',
            data: {
              origin: { x: origin.x, y: origin.y, z: origin.z },
              direction: { x: direction.x, y: direction.y, z: direction.z },
            },
          });
        }
        // Old patrols leave the map only while nobody is around to see it
        if (
          now > enemy.expiresAt &&
          brain.targetId === null &&
          world.players.every((p) => p.position.distanceTo(mesh.position) > 200)
        ) {
          this.removeEnemy(id);
          continue;
        }
        for (const def of PLANET_DEFS) {
          applyPlanetGravity(mesh.position, enemy.velocity, def, dt);
          resolvePlanetCollision(mesh.position, enemy.velocity, enemy.radius, def, 0.35);
        }
        // Apply the same 3D stellar & black-hole gravity pull (and fatal crashes) to space enemies
        let enemyDestroyed = false;
        for (const sys of GALAXY_LAYOUT.systems) {
          const sg = starGravityAt(sys, mesh.position);
          if (sg.dist <= sys.sunRadius + enemy.radius) {
            this.spawnExplosion(mesh.position, sys.coronaColor || 0xfbbf24, 18);
            this.damageEnemy(enemy, enemy.hp, null, 'star');
            enemyDestroyed = true;
            break;
          }
          if (sg.inGravity) {
            enemy.velocity.x -= sg.up.x * sg.strength * dt;
            enemy.velocity.y -= sg.up.y * sg.strength * dt;
            enemy.velocity.z -= sg.up.z * sg.strength * dt;
          }
        }
        if (enemyDestroyed) continue;
        for (const h of this.hazards) {
          if (h.type !== 'blackhole') continue;
          const bg = blackHoleGravityAt(h, mesh.position);
          if (bg.dist <= h.radius + enemy.radius) {
            this.damageEnemy(enemy, enemy.hp, null, 'blackhole');
            enemyDestroyed = true;
            break;
          }
          if (bg.inGravity) {
            enemy.velocity.x -= bg.up.x * bg.strength * dt;
            enemy.velocity.y -= bg.up.y * bg.strength * dt;
            enemy.velocity.z -= bg.up.z * bg.strength * dt;
          }
        }
        if (enemyDestroyed) continue;
        for (const p of world.players) {
          if (!p.alive) continue;
          const isLocal = p.id === this.netId;
          const targetVel = isLocal ? this._tmpVecB.copy(this.playerVelocity) : p.velocity;
          const pairHit = resolveSpherePair(
            mesh.position,
            enemy.velocity,
            enemy.radius,
            1.4,
            p.position,
            targetVel,
            GAME_CONSTANTS.PLAYER_RADIUS,
            1.0,
            0.55
          );
          if (pairHit && isLocal && !this.isRespawning) {
            this.syncPlayerBody(p.position, targetVel);
            this.playerVelocity.copy(targetVel);
          }
        }
      } else {
        const age = Math.min((now - enemy.netAt) / 1000, 0.4);
        const goal = this._tmpVecA.copy(enemy.netPosition).addScaledVector(enemy.velocity, age);
        mesh.position.lerp(goal, 1 - Math.exp(-dt * 12));
        // Keep extrapolated remote enemies outside solid bases on clients too
        for (const base of Object.values(this.profiles)) {
          if (base) {
            resolveSphereStatic(
              mesh.position,
              enemy.velocity,
              enemy.radius,
              base.position,
              GAME_CONSTANTS.BASE_RADIUS,
              0.35
            );
          }
        }
      }

      // Nose follows the flight path on patrol and the pilot in a fight
      const target =
        brain.state === 'chase' && brain.targetId !== null
          ? brain.targetId === this.netId
            ? this.player.position
            : this.remotePilots.get(brain.targetId)?.mesh.position
          : null;
      const facing = target
        ? this._tmpVecB.copy(target).sub(mesh.position)
        : this._tmpVecB.copy(enemy.velocity);
      // Each enemy has its own idea of up, like everything else out here
      this.turnToward(mesh, facing, dt * 5, brain.orbitAxis);
      enemy.beaconRing.lookAt(this.third.camera.position);

      const onMe = brain.targetId === this.netId;
      const flash = now < enemy.hitFlashUntil;
      enemy.ringMat.color.setHex(
        flash
          ? 0xffffff
          : onMe
          ? ENEMY_COLORS.me
          : brain.targetId !== null
          ? ENEMY_COLORS.other
          : ENEMY_COLORS[brain.state] || ENEMY_COLORS.patrol
      );
      enemy.ringMat.opacity = flash ? 1 : onMe ? 0.6 + Math.sin(now / 90) * 0.3 : 0.5;

      // Each pilot's own page decides whether that pilot was rammed
      const dist = mesh.position.distanceTo(this.player.position);
      if (nearest === null || dist < nearest) nearest = dist;
      if (dist < enemy.radius + GAME_CONSTANTS.PLAYER_RADIUS && !this.isRespawning) {
        if (!authority) {
          const pushVel = this._tmpVecB.copy(this.playerVelocity);
          const pairHit = resolveSpherePair(
            this.player.position,
            pushVel,
            GAME_CONSTANTS.PLAYER_RADIUS,
            1.0,
            mesh.position,
            enemy.velocity,
            enemy.radius,
            1.4,
            0.55
          );
          if (pairHit) {
            this.syncPlayerBody(this.player.position, pushVel);
            this.playerVelocity.copy(pushVel);
          }
        }
        if (now > enemy.ramReadyAt) {
          enemy.ramReadyAt = now + 1200;
          this.damagePlayer(GAME_CONSTANTS.ENEMY_COLLISION_DAMAGE, 'enemy collision');
          this.spawnExplosion(this.player.position, 0xff5e78, 8);
        }
      }
    }

    if (authority) {
      // Solid separation between enemy ships so they never stack into one blob
      const enemyList = [...this.enemies.values()];
      for (let i = 0; i < enemyList.length; i += 1) {
        const a = enemyList[i];
        for (let j = i + 1; j < enemyList.length; j += 1) {
          const b = enemyList[j];
          resolveSpherePair(
            a.position,
            a.velocity,
            a.radius,
            1.0,
            b.position,
            b.velocity,
            b.radius,
            1.0,
            0.35
          );
        }
        // Solid enemy-vs-asteroid collision: enemies deflect & shatter rocks instead of clipping through them
        const hitRock = this.asteroids?.at(a.position, a.radius);
        if (hitRock) {
          resolveSphereStatic(a.position, a.velocity, a.radius, hitRock.position, hitRock.radius, 0.45);
          this.spawnExplosion(hitRock.position, 0xf97316, 12);
          this.asteroids.destroy(hitRock, now);
          this.damageEnemy(a, 1, null, 'asteroid');
        }
      }
      this.syncEnemies(now);
    }
    this.nearestEnemyDist = nearest;
  }

  /** Applies enemy laser damage to an active turret bay on a space base. */
  damageSpaceBaseTurret(base, hitPos) {
    const view = base?.userData?.view;
    if (!view || !Array.isArray(view.bays)) return;
    const bays = view.bays;
    // Pick the active turret bay closest to the impact point
    let bestBay = -1;
    let bestDistSq = Infinity;
    for (let i = 0; i < bays.length; i += 1) {
      if (bays[i] <= 0) continue;
      const a = bayAngle(i);
      const bx = base.position.x + Math.sin(a) * TURRET_RING * BASE_EXTERIOR_SCALE;
      const bz = base.position.z + Math.cos(a) * TURRET_RING * BASE_EXTERIOR_SCALE;
      const dSq = (hitPos.x - bx) ** 2 + (hitPos.z - bz) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestBay = i;
      }
    }
    if (bestBay < 0) return;

    if (!Array.isArray(base.userData.turretHp)) {
      base.userData.turretHp = bays.map((lvl) => lvl * 3);
    }
    if (base.userData.turretHp[bestBay] <= 0) {
      base.userData.turretHp[bestBay] = bays[bestBay] * 3;
    }
    base.userData.turretHp[bestBay] -= 1;

    if (base.userData.turretHp[bestBay] <= 0) {
      const nextBays = [...bays];
      nextBays[bestBay] = Math.max(0, nextBays[bestBay] - 1);
      base.userData.turretHp[bestBay] = nextBays[bestBay] * 3;
      this.setTurrets(base, nextBays);
      this.spawnExplosion(hitPos, 0xf97316, 16);

      if (base.userData.pubkey === this.nostrPubKey) {
        this.home.bays = nextBays;
        this.home.unpublished = true;
        this.home.save();
        this.emitToast(
          nextBays[bestBay] === 0
            ? `Warning: Enemy fire destroyed Turret Bay ${bestBay + 1} on your space base!`
            : `Warning: Turret Bay ${bestBay + 1} damaged to Level ${nextBays[bestBay]}!`,
          'warning'
        );
        this.pushHudState(true);
      }
    }
  }

  /** Applies enemy laser damage to an active turret bay on a planetary outpost. */
  damagePlanetBaseTurret(pb, hitPos) {
    if (!pb || !Array.isArray(pb.bays)) return;
    const activeBay = pb.bays.findIndex((lvl) => lvl > 0);
    if (activeBay < 0) return;
    if (!Array.isArray(pb.turretHp)) {
      pb.turretHp = pb.bays.map((lvl) => lvl * 3);
    }
    if (pb.turretHp[activeBay] <= 0) {
      pb.turretHp[activeBay] = pb.bays[activeBay] * 3;
    }
    pb.turretHp[activeBay] -= 1;

    if (pb.turretHp[activeBay] <= 0) {
      const nextBays = [...pb.bays];
      nextBays[activeBay] = Math.max(0, nextBays[activeBay] - 1);
      pb.turretHp[activeBay] = nextBays[activeBay] * 3;
      pb.setBays(nextBays);
      this.spawnExplosion(hitPos, 0xf97316, 14);

      if (pb.isOwn && this.home.planetBase) {
        this.home.planetBase.bays = nextBays;
        this.home.planetBase.unpublished = true;
        this.home.save();
        this.emitToast(
          nextBays[activeBay] === 0
            ? `Warning: Enemy fire destroyed a turret on your ${pb.planetDef?.name || 'planetary'} base!`
            : `Warning: Planetary base turret damaged to Level ${nextBays[activeBay]}!`,
          'warning'
        );
        this.pushHudState(true);
      }
    }
  }

  updateBases(dt, now) {
    const bodies = {
      planets: PLANET_DEFS,
      stars: GALAXY_LAYOUT.systems,
      blackHoles: GALAXY_LAYOUT.blackHoles,
    };

    // Advance 3D orbital motion (and real Newtonian velocity / gravitational crashes) for every space base
    for (const pubkey of Object.keys(this.profiles)) {
      const base = this.profiles[pubkey];
      if (!base) continue;
      if (base.userData?.stationRing) {
        base.userData.stationRing.rotation.y += dt * 0.22;
      }

      // 1) Free Newtonian space base (inherits player ship velocity on deploy)
      if (base.userData?.physicsMode === 'newtonian' && base.userData.freeVelocity) {
        const vel = base.userData.freeVelocity;
        let crashedBody = null;
        let inDanger = false;
        let dangerType = 'planet';

        for (const def of PLANET_DEFS) {
          const g = gravityAt(def, base.position);
          if (g.dist <= def.radius + 2.2) {
            crashedBody = { bodyType: 'planet', bodyName: def.name };
            break;
          }
          if (g.inGravity) {
            vel.x -= g.up.x * g.strength * dt;
            vel.y -= g.up.y * g.strength * dt;
            vel.z -= g.up.z * g.strength * dt;
            if (g.inAtmosphere) {
              vel.multiplyScalar(Math.pow(0.92, dt));
              inDanger = true;
              dangerType = 'planet';
            }
          }
        }
        if (crashedBody) {
          this.destroyBaseOnCrash(pubkey, base, crashedBody);
          continue;
        }

        for (const sys of GALAXY_LAYOUT.systems) {
          const sg = starGravityAt(sys, base.position);
          if (sg.dist <= sys.sunRadius + 2.6) {
            crashedBody = { bodyType: 'star', bodyName: sys.name };
            break;
          }
          if (sg.inGravity) {
            vel.x -= sg.up.x * sg.strength * dt;
            vel.y -= sg.up.y * sg.strength * dt;
            vel.z -= sg.up.z * sg.strength * dt;
          }
          if (sg.overheating) {
            inDanger = true;
            dangerType = 'star';
          }
        }
        if (crashedBody) {
          this.destroyBaseOnCrash(pubkey, base, crashedBody);
          continue;
        }

        for (const bh of GALAXY_LAYOUT.blackHoles) {
          const bg = blackHoleGravityAt(bh, base.position);
          if (bg.dist <= (bh.horizonRadius || 24) + 3.0) {
            crashedBody = { bodyType: 'blackhole', bodyName: bh.name || 'Black Hole' };
            break;
          }
          if (bg.inGravity) {
            vel.x -= bg.up.x * bg.strength * dt;
            vel.y -= bg.up.y * bg.strength * dt;
            vel.z -= bg.up.z * bg.strength * dt;
          }
          if (bg.overheating) {
            inDanger = true;
            dangerType = 'blackhole';
          }
        }
        if (crashedBody) {
          this.destroyBaseOnCrash(pubkey, base, crashedBody);
          continue;
        }

        const domWell = evaluateDominantGravityWell(base.position, bodies);
        if (domWell) {
          stabilizePlayerOrbit(vel, domWell, dt);
        }

        base.position.addScaledVector(vel, dt);

        if (inDanger) {
          base.rotation.x += dt * 0.65;
          base.rotation.z += dt * 0.45;
          const ringMat = base.userData?.defenseRingMat;
          if (ringMat) {
            ringMat.color.setHex(dangerType === 'blackhole' ? 0xc084fc : 0xef4444);
            ringMat.opacity = 0.55 + 0.4 * Math.abs(Math.sin(now * 0.012));
          }
          if (now - (base.userData.lastDecaySparkAt || 0) > 150) {
            base.userData.lastDecaySparkAt = now;
            const sparkColor =
              dangerType === 'blackhole'
                ? 0xc084fc
                : dangerType === 'star'
                ? 0xfbbf24
                : 0xf97316;
            this.spawnExplosion(base.position, sparkColor, 3);
          }
        }
        continue;
      }

      // 2) Reloaded / background orbiting space bases
      let orbit = base.userData?.orbit;
      if (!orbit || !orbit.bodyRef) {
        orbit = this.attachBaseOrbit(base, { preservePosition: true });
        if (!orbit) continue;
      }

      const step = stepBaseOrbit(orbit, dt);
      computeBaseOrbitPosition(orbit, base.position);

      // If a stable base gets swept into a passing planet's atmosphere or another body's danger zone, capture it
      if (!orbit.decaying && !step.crashed) {
        const intruding = findGoverningBody(base.position, bodies);
        if (intruding?.decaying) {
          orbit = createBaseOrbitState(base.position, intruding);
          base.userData.orbit = orbit;
          if (pubkey === this.nostrPubKey) {
            this.emitToast(
              `Warning: ${orbit.bodyName}'s gravity captured your space base!`,
              'warning'
            );
          }
        }
      }

      if (orbit.decaying) {
        // Tumble and emit re-entry/tidal heat sparks as the base falls in
        base.rotation.x += dt * 0.85;
        base.rotation.z += dt * 0.6;
        const ringMat = base.userData?.defenseRingMat;
        if (ringMat) {
          ringMat.color.setHex(orbit.bodyType === 'blackhole' ? 0xc084fc : 0xef4444);
          ringMat.opacity = 0.55 + 0.4 * Math.abs(Math.sin(now * 0.012));
        }
        if (now - (base.userData.lastDecaySparkAt || 0) > 150) {
          base.userData.lastDecaySparkAt = now;
          const sparkColor =
            orbit.bodyType === 'blackhole'
              ? 0xc084fc
              : orbit.bodyType === 'star'
              ? 0xfbbf24
              : 0xf97316;
          this.spawnExplosion(base.position, sparkColor, 3);
        }
      }

      if (step.crashed) {
        this.destroyBaseOnCrash(pubkey, base, orbit);
        continue;
      }
    }

    for (const pubkey of Object.keys(this.profiles)) {
      const base = this.profiles[pubkey];
      if (base?.userData?.combat) {
        regenBaseShield(base.userData.combat, dt, now);
      }
    }

    if (this.enemies.size === 0) {
      // Gently return defense rings to idle state when no enemies are present
      for (const pubkey of Object.keys(this.profiles)) {
        const base = this.profiles[pubkey];
        if (base?.userData?.orbit?.decaying) continue;
        const ringMat = base?.userData?.defenseRingMat;
        if (ringMat) {
          ringMat.color.setHex(0xa78bfa);
          ringMat.opacity = 0.35;
        }
      }
      return;
    }

    for (const pubkey of Object.keys(this.profiles)) {
      const base = this.profiles[pubkey];
      if (!base) continue;

      const data = base.userData || {};
      const ringMat = data.defenseRingMat;

      // Find nearest enemy inside this base's defense perimeter
      const range = GAME_CONSTANTS.BASE_DEFENSE_RANGE;
      const rangeSq = range * range;
      let target = null;
      let nearestSq = rangeSq;
      for (const enemy of this.enemies.values()) {
        const dSq = base.position.distanceToSquared(enemy.mesh.position);
        if (dSq < nearestSq) {
          nearestSq = dSq;
          target = enemy;
        }
      }

      if (!target) {
        if (ringMat) {
          ringMat.color.setHex(0xa78bfa);
          ringMat.opacity = 0.35;
        }
        continue;
      }

      // Highlight defense ring while tracking an enemy
      if (ringMat) {
        const justFired = now - (data.lastShotAt || 0) < 220;
        ringMat.color.setHex(justFired ? 0xf0abfc : 0xc084fc);
        ringMat.opacity = justFired ? 0.98 : 0.72;
      }

      data.view.aimAt(target.mesh.position);

      // The station fires from its core, and every turret on the ring adds its own gun
      if (!data.guns) {
        data.guns = [
          { x: 0, y: 1.8, z: 0, every: GAME_CONSTANTS.BASE_FIRE_COOLDOWN_MS / 1000 },
          ...data.view.bays.flatMap((level, bay) =>
            level === 0
              ? []
              : {
                  x: Math.sin(bayAngle(bay)) * TURRET_RING,
                  y: 0.65,
                  z: Math.cos(bayAngle(bay)) * TURRET_RING,
                  every: fireInterval(level),
                }
          ),
        ].map((g) => ({ ...g, wait: 0.3 + Math.random() * g.every }));
      }
      for (const gun of data.guns) {
        gun.wait -= dt;
        if (gun.wait > 0) continue;
        gun.wait = gun.every;
        data.lastShotAt = now;
        const muzzle = base.localToWorld(new THREE.Vector3(gun.x, gun.y, gun.z));
        const shotDir = this._tmpVecA.copy(target.mesh.position).sub(muzzle).normalize();
        this.spawnProjectile({
          owner: 'base',
          sourceName: data.name || 'Base',
          sourceBase: base,
          origin: muzzle.addScaledVector(shotDir, 2.2),
          direction: shotDir,
          speed: GAME_CONSTANTS.BASE_BULLET_SPEED,
          damage: GAME_CONSTANTS.BASE_BULLET_DAMAGE,
          lifetimeMs: 2200,
        });
      }
    }
  }

  updateProjectiles(dt, now) {
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.projectiles[i];
      if (now > p.expiresAt) {
        this.third.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
        continue;
      }

      // Bolts crawl through stretched space just like ships do
      const prevPos = this._tmpVecC.copy(p.mesh.position);
      const stretch = edgeAmount(p.mesh.position);
      if (!p.noGravity) {
        for (const def of PLANET_DEFS) {
          applyPlanetGravity(p.mesh.position, p.velocity, def, dt * 0.65);
        }
      }
      p.mesh.position.addScaledVector(p.velocity, dt * (1 - 0.8 * stretch));
      p.mesh.scale.z = 1 + stretch * 2.5;

      // Swept segment check against planetary wildlife BEFORE terrain so creatures on slopes are hit cleanly
      if (p.owner === 'player' || p.owner === 'base') {
        const critter = this.wildlife?.hitTestSegment(prevPos, p.mesh.position, 0.75);
        if (critter && (p.owner === 'player' || (p.owner === 'base' && critter.hostile))) {
          const res = this.wildlife.damageCreature(critter, p.damage, now);
          this.third.scene.remove(p.mesh);
          this.projectiles.splice(i, 1);
          if (res) {
            this.spawnExplosion(
              res.position,
              res.killed ? (critter.hostile ? 0xfb4d6d : 0xfacc15) : 0x38f9d7,
              res.killed ? 14 : 5
            );
            if (p.owner === 'player') {
              this.hitMarkerAt = Date.now();
              this.planetAudio?.playHit(res.killed, critter.hostile);
              if (res.killed) {
                this.score += res.score;
                this.kills += 1;
                this.home.collect(res.alloy);
                this.emitToast(`Eliminated ${res.name} (+${res.alloy} alloy)`, 'success');
              }
              this.pushHudState(true);
            }
          }
          continue;
        }
      }

      // Bolts stop on planetary mountains and oceans
      let hitPlanet = false;
      for (const def of PLANET_DEFS) {
        const dx = p.mesh.position.x - def.position.x;
        const dy = p.mesh.position.y - def.position.y;
        const dz = p.mesh.position.z - def.position.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        const localDir = worldDirToPlanetLocal(def, { x: dx / dist, y: dy / dist, z: dz / dist });
        if (dist <= planetSurfaceRadius(def, localDir)) {
          hitPlanet = true;
          this.spawnExplosion(p.mesh.position, def.palette.sand, 4);
          this.third.scene.remove(p.mesh);
          this.projectiles.splice(i, 1);
          break;
        }
      }
      if (hitPlanet) continue;

      const rock = this.asteroids?.at(p.mesh.position, 0.3);
      if (rock) {
        if (p.owner === 'player') {
          this.home.collect(this.asteroids.mine(rock, now));
          this.hitMarkerAt = Date.now();
        }
        this.spawnExplosion(p.mesh.position, 0xb8a08c, 5);
        this.third.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
        continue;
      }

      // Enemy or remote peer bolt hitting an exposed gunner on a space/planetary base cupola
      if (
        p.owner !== 'player' &&
        p.owner !== 'base' &&
        this.planetTurret.active &&
        p.mesh.position.distanceToSquared(this.planetTurret._eye) <= 2.4 * 2.4
      ) {
        this.damagePlayer(p.damage, p.owner === 'enemy' ? 'enemy laser' : 'player fire');
        this.spawnExplosion(p.mesh.position, 0xff3b5c, 6);
        this.third.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
        continue;
      }

      // Projectiles cannot pass through solid orbital bases (except the base that fired them)
      const hitBase = hitSphere(
        p.mesh.position,
        Object.values(this.profiles),
        GAME_CONSTANTS.BASE_RADIUS,
        0.3,
        p.sourceBase
      );
      if (hitBase) {
        this.spawnExplosion(p.mesh.position, p.owner === 'enemy' ? 0xf97316 : 0xa78bfa, 5);
        if (p.owner === 'enemy') {
          this.damageSpaceBaseTurret(hitBase, p.mesh.position);
          this.damageSpaceBase(hitBase, 18, 'enemy fire', now);
        } else if (p.owner === 'player') {
          const dmg = Math.round(14 * (p.damage || 1));
          this.damageSpaceBase(hitBase, dmg, 'player fire', now);
        }
        this.third.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
        continue;
      }

      // Enemy and player bolts can strike and damage/destroy planetary bases
      if ((p.owner === 'enemy' || p.owner === 'player') && this.planetBases.size > 0) {
        let hitPb = null;
        for (const pb of this.planetBases.values()) {
          if (pb === p.sourceBase) continue;
          if (pb?.group && p.mesh.position.distanceToSquared(pb.group.position) <= 3.3 * 3.3) {
            hitPb = pb;
            break;
          }
        }
        if (hitPb) {
          this.spawnExplosion(p.mesh.position, p.owner === 'enemy' ? 0xf97316 : 0xa78bfa, 6);
          if (p.owner === 'enemy') {
            this.damagePlanetBaseTurret(hitPb, p.mesh.position);
            this.damagePlanetBase(hitPb, 16, 'enemy fire', now);
          } else {
            const dmg = Math.round(14 * (p.damage || 1));
            this.damagePlanetBase(hitPb, dmg, 'player fire', now);
          }
          this.third.scene.remove(p.mesh);
          this.projectiles.splice(i, 1);
          continue;
        }
      }

      // Player & friendly base bolts can bombard and destroy Brimstone's Citadel City & Garrison Troopers
      if ((p.owner === 'player' || p.owner === 'base') && this.enemyCity && !this.enemyCity.state.cityDestroyed) {
        const cityHit = this.enemyCity.hitTestSegment(prevPos, p.mesh.position, p.damage || 1, now);
        if (cityHit?.hit) {
          const hitPos = new THREE.Vector3(cityHit.worldPos.x, cityHit.worldPos.y, cityHit.worldPos.z);
          this.spawnExplosion(
            hitPos,
            cityHit.destroyed ? 0xf97316 : 0xfb4d6d,
            cityHit.destroyed ? (cityHit.kind === 'structure' ? 24 : 12) : 5
          );
          if (cityHit.destroyed && cityHit.kind === 'structure') {
            this.spawnBeaconPulse(hitPos, 0xf97316);
          }
          if (p.owner === 'player') {
            this.hitMarkerAt = Date.now();
            this.planetAudio?.playHit?.(cityHit.destroyed, true);
            if (cityHit.destroyed) {
              if (cityHit.alloyEarned) this.home.collect(cityHit.alloyEarned);
              if (cityHit.scoreEarned) this.score += cityHit.scoreEarned;
              if (cityHit.kind === 'trooper') {
                this.kills += 1;
                this.emitToast(`Citadel Trooper eliminated! +${cityHit.alloyEarned} alloy`, 'success');
              } else if (cityHit.cityCleared) {
                if (cityHit.victoryAlloy) this.home.collect(cityHit.victoryAlloy);
                if (cityHit.victoryScore) this.score += cityHit.victoryScore;
                this.spawnBeaconPulse(hitPos, 0xfacc15);
                this.emitToast(
                  `BRIMSTONE CITADEL DESTROYED! +${cityHit.victoryAlloy} alloy · Enemy army shattered!`,
                  'success'
                );
              } else {
                const summary = this.enemyCity.getHudSummary();
                this.emitToast(
                  `${cityHit.label} destroyed! +${cityHit.alloyEarned} alloy (${summary.aliveCount}/${summary.totalStructures} left)`,
                  'success'
                );
              }
              this.pushHudState(true);
            }
          }
          this.third.scene.remove(p.mesh);
          this.projectiles.splice(i, 1);
          continue;
        }
      }

      if (p.owner === 'player' || p.owner === 'base') {
        let hit = false;
        const fromBase = p.owner === 'base';
        for (const [id, enemy] of this.enemies.entries()) {
          if (p.mesh.position.distanceToSquared(enemy.mesh.position) > enemy.radius * enemy.radius) {
            continue;
          }
          hit = true;
          enemy.hitFlashUntil = now + 110;
          this.spawnExplosion(p.mesh.position, fromBase ? 0xc084fc : 0x38f9d7, 6);

          if (!fromBase) {
            this.hitMarkerAt = Date.now();
            if (enemy.hp > 1) this.score += 15;
            this.pushHudState(true);
          }
          if (this.hasEnemyAuthority(now)) {
            if (fromBase) this.damageEnemy(enemy, p.damage, null, 'base', p.sourceName);
            else this.damageEnemy(enemy, p.damage, this.netId);
          } else if (!fromBase) {
            const { x, y, z } = p.mesh.position;
            this.broadcastPeerMessage({
              type: 'enemyHit',
              from: this.netId,
              data: { id, at: { x, y, z } },
            });
          }
          break;
        }
        if (hit) {
          this.third.scene.remove(p.mesh);
          this.projectiles.splice(i, 1);
        }
      } else if (this.player) {
        // Enemy or remote peer bolt hitting player (ship, astronaut on a planet, or turret gunner)
        const targetPos = this.planetTurret.active
          ? this.planetTurret._eye
          : this.planetWalk.active
          ? this.planetWalk.worldPos
          : this.player.position;
        if (p.mesh.position.distanceToSquared(targetPos) <= 2.3 * 2.3) {
          this.damagePlayer(p.damage, p.owner === 'enemy' ? 'enemy laser' : 'player fire');
          this.spawnExplosion(p.mesh.position, 0xff3b5c, 6);
          this.third.scene.remove(p.mesh);
          this.projectiles.splice(i, 1);
        }
      }
    }
  }

  updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.third.scene.remove(pt.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      pt.mesh.position.addScaledVector(pt.velocity, dt);
      pt.velocity.multiplyScalar(0.96);
      if (pt.spin) {
        pt.mesh.rotation.x += pt.spin.x * dt;
        pt.mesh.rotation.y += pt.spin.y * dt;
        pt.mesh.rotation.z += pt.spin.z * dt;
      }
      const ratio = Math.max(0, pt.life / pt.maxLife);
      const base = pt.baseScale ?? 1.4;
      pt.mesh.scale.setScalar(pt.spin ? 0.5 + ratio * 0.9 : ratio * base);
      pt.mat.opacity = ratio;
    }

    // Expanding shockwave rings from ship destruction
    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        this.third.scene.remove(sw.mesh);
        this.shockwaves.splice(i, 1);
        continue;
      }
      const progress = 1 - sw.life / sw.maxLife;
      const eased = 1 - Math.pow(1 - progress, 3);
      const scale = 1 + eased * sw.maxScale;
      sw.mesh.scale.setScalar(scale);
      sw.mat.opacity = (1 - progress) * 0.95;
    }
  }

  updateHazards(dt, now) {
    if (!this.player) return;

    const blackHoles = [];
    for (let i = this.hazards.length - 1; i >= 0; i -= 1) {
      const h = this.hazards[i];
      if (now > h.expiresAt) {
        this.third.scene.remove(h.mesh);
        this.hazards.splice(i, 1);
        continue;
      }

      if (h.type === 'blackhole') {
        blackHoles.push(h);
      }
    }

    for (const bh of blackHoles) {
      const bhPos = bh.mesh.position;
      const horizon = bh.radius;
      const range = bh.gravityRange || GAME_CONSTANTS.BLACKHOLE_GRAVITY_RANGE;
      const rangeSq = range * range;
      const pullStrength = bh.pullStrength || GAME_CONSTANTS.BLACKHOLE_PULL_STRENGTH;
      const orbitSwirl = bh.orbitSwirl || GAME_CONSTANTS.BLACKHOLE_ORBIT_SWIRL;

      // Player & enemy black-hole/stellar gravity and crashes are applied uniformly in updatePlayer() and updateEnemies().
      // 3) Gravitational lensing on projectiles & destroy on touching the black sphere
      const projHitR = horizon + 0.4;
      for (let j = this.projectiles.length - 1; j >= 0; j -= 1) {
        const p = this.projectiles[j];
        const toBh = this._tmpVecA.copy(bhPos).sub(p.mesh.position);
        const distSq = toBh.lengthSq();
        if (distSq <= projHitR * projHitR) {
          this.spawnExplosion(p.mesh.position, 0xa855f7, 4);
          this.third.scene.remove(p.mesh);
          this.projectiles.splice(j, 1);
        } else if (distSq < rangeSq && distSq > 0.01) {
          const dist = Math.sqrt(distSq);
          const falloff = Math.pow(1 - dist / range, 1.4);
          toBh.divideScalar(dist);
          const tangent = this._tmpVecB.crossVectors(toBh, this._tmpUp);
          if (tangent.lengthSq() < 0.0001) tangent.set(1, 0, 0);
          tangent.normalize();
          p.velocity.addScaledVector(toBh, pullStrength * 1.8 * falloff * dt);
          p.velocity.addScaledVector(tangent, orbitSwirl * 0.9 * falloff * dt);
        }
      }

      // Base orbital capture & black-hole crashes are now handled uniformly in updateBases().
    }
  }

  updateNearestBase() {
    if (!this.player) return;
    let closest = null;
    let minDist = 18;
    for (const pubkey of Object.keys(this.profiles)) {
      const base = this.profiles[pubkey];
      if (!base) continue;
      const d = base.position.distanceTo(this.player.position);
      if (d < minDist) {
        minDist = d;
        closest = {
          pubkey,
          name: base.userData?.name || shortNpub(pubkey),
          dist: d,
        };
      }
    }
    this.nearestBase = closest;
  }

  /** Claims the space ahead of the ship for this pilot's base, or moves the base there. */
  async occupy() {
    if (this.occupying || !this.player) return;
    this.occupying = true;
    this.pushHudState(true);
    try {
      if (!this.connected) {
        this.emitToast('Signing in to claim this sector', 'info');
        await this.connect();
        if (!this.connected) return;
      }
      if (this.home.alloy < SPACE_BASE_COST) {
        this.emitToast(
          `Need ${SPACE_BASE_COST - this.home.alloy} more alloy to build a space base (${SPACE_BASE_COST} alloy).`,
          'warning'
        );
        return;
      }
      const position = this.player.position
        .clone()
        .addScaledVector(this.controls.forward, 16);
      position.copy(clampToWorld({ x: position.x, y: position.y, z: position.z }, 0.9));

      const neighbour = Object.entries(this.profiles).some(
        ([key, b]) => key !== this.nostrPubKey && b.position.distanceTo(position) < 18
      );
      if (neighbour) {
        this.emitToast('Too close to another base', 'warning');
        return;
      }

      const moving = Boolean(this.ownBase()?.userData.claimed);
      const deployVel = this.playerVelocity.clone();
      const place = { x: round2(position.x), y: round2(position.y), z: round2(position.z) };
      const signed = await this.signClaim(place);
      const { home } = this;
      home.spend(SPACE_BASE_COST);
      home.place = place;
      home.createdAt = signed.created_at;
      home.unpublished = true;
      home.save();
      this.claimStamps[this.nostrPubKey] = signed.created_at;
      const base = this.placeClaimedBase(
        this.nostrPubKey,
        this.playerProfile,
        position,
        home.bays,
        deployVel
      );
      const domWell = evaluateDominantGravityWell(base.position, {
        planets: PLANET_DEFS,
        stars: GALAXY_LAYOUT.systems,
        blackHoles: GALAXY_LAYOUT.blackHoles,
      });
      const orbCheck = evaluateOrbitState(deployVel, domWell);
      if (orbCheck.inOrbit && domWell) {
        this.spawnExplosion(base.position, 0x38f9d7, 24);
        this.emitToast(
          `${moving ? 'Base moved' : 'Sector claimed'} — locked in orbit around ${domWell.name}!`,
          'success'
        );
        await this.shareClaim(signed);
      } else if (domWell && domWell.inGravity) {
        const speedNow = Math.round(deployVel.length());
        const need = Math.round(domWell.orbitalSpeed);
        const tooSlow = orbCheck.vTan < domWell.orbitalSpeed * 0.62;
        this.spawnExplosion(base.position, tooSlow ? 0xf97316 : 0xa78bfa, 22);
        this.emitToast(
          tooSlow
            ? `Warning: Base velocity (${speedNow} u/s) too slow for ${domWell.name} orbit (~${need} u/s) — it will fall!`
            : `Base deployed near ${domWell.name} at ${speedNow} u/s (orbit ~${need} u/s)`,
          tooSlow ? 'warning' : 'info'
        );
        if (!tooSlow) await this.shareClaim(signed);
      } else {
        this.spawnExplosion(base.position, 0xa78bfa, 24);
        this.emitToast(
          moving
            ? `Base moved — drifting at ${Math.round(deployVel.length())} u/s`
            : `Sector claimed — drifting at ${Math.round(deployVel.length())} u/s. Press B to go inside`,
          'success'
        );
        await this.shareClaim(signed);
      }
    } catch (err) {
      console.error('Occupy failed:', err);
      this.emitToast('The claim was not signed, so nothing changed', 'error');
    } finally {
      this.occupying = false;
      this.pushHudState(true);
    }
  }

  signClaim(place) {
    return this.signEvent({
      kind: NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA,
      pubkey: this.nostrPubKey,
      // Two changes in one second would tie, and relays break ties at random
      created_at: Math.max(Math.floor(Date.now() / 1000), this.home.createdAt + 1),
      tags: [
        ['d', 'NostrSpacePosition'],
        ['t', NOSTR_CONSTANTS.NOSTR_SPACE_TAG],
        [NOSTR_CONSTANTS.NOSTR_SPACE_POSITION_TAG, JSON.stringify(place)],
        [NOSTR_CONSTANTS.NOSTR_SPACE_BASE_TAG, serializeTurrets(this.home.bays)],
      ],
      content: `Claimed sector (${place.x}, ${place.y}, ${place.z})`,
    });
  }

  /** Sends a signed claim out. The base is already saved here if no relay answers. */
  async shareClaim(signed) {
    const shared = this.home.bays;
    try {
      await this.publishToPool(signed);
      if (this.home.bays === shared) this.home.unpublished = false;
      this.home.save();
    } catch (err) {
      console.warn('No relay accepted the claim:', err);
      this.emitToast('No relay answered. Your base is saved here and will be shared later', 'warning');
    }
  }

  /** Shares turret changes with other pilots. */
  async publishBase() {
    const { home } = this;
    if (!home.unpublished || !home.place || !this.connected) return;
    try {
      const signed = await this.signClaim(home.place);
      home.createdAt = signed.created_at;
      this.claimStamps[this.nostrPubKey] = signed.created_at;
      await this.shareClaim(signed);
    } catch (err) {
      console.warn('Base changes were not signed:', err);
      this.emitToast('Changes are saved here. Other pilots see them once you sign', 'warning');
    }
  }

  // --- On foot ---

  boardBase() {
    const near = this.nearestBase;
    const base = near && this.profiles[near.pubkey];
    if (!base || this.walk.active) return;
    this.dockedAtBase = null;
    const { view, name } = base.userData;
    this.walk.enter(view, near.pubkey, name, near.pubkey === this.nostrPubKey, hueOf(this.netId));
    // The ship waits exactly where it is, out of the way of the view
    this.player.visible = false;
    this.playerVelocity.set(0, 0, 0);
    this.isBoosting = false;
    this.playerSpeedDisplay = 0;
    this.takeMouse();
    this.pushHudState(true);
  }

  /** Returns the instantaneous 3D velocity vector of a space base (Newtonian or orbital). */
  getBaseVelocity(base) {
    const out = new THREE.Vector3(0, 0, 0);
    if (!base) return out;
    if (base.userData?.physicsMode === 'newtonian' && base.userData.freeVelocity) {
      return out.copy(base.userData.freeVelocity);
    }
    const o = base.userData?.orbit;
    if (o && o.basisU && o.basisV) {
      const sin = Math.sin(o.orbitAngle);
      const cos = Math.cos(o.orbitAngle);
      const tanSpeed = o.orbitRadius * o.orbitSpeed;
      out.set(
        (-o.basisU.x * sin + o.basisV.x * cos) * tanSpeed,
        (-o.basisU.y * sin + o.basisV.y * cos) * tanSpeed,
        (-o.basisU.z * sin + o.basisV.z * cos) * tanSpeed
      );
      if (o.bodyType === 'planet' && o.bodyRef?.orbitRadius && o.bodyRef?.orbitSpeed) {
        const pa = o.bodyRef.orbitAngle || 0;
        const pSpeed = o.bodyRef.orbitRadius * o.bodyRef.orbitSpeed;
        out.x += -Math.sin(pa) * pSpeed;
        out.z += Math.cos(pa) * pSpeed;
      }
    }
    return out;
  }

  /** Spawns the player inside their own space base on first entry if they own one. */
  spawnAtOwnSpaceBase() {
    if (this.didInitialBaseSpawn || !this.player || this.walk.active || this.planetWalk.active) {
      return false;
    }
    const base = this.ownBase();
    if (!base || !base.userData?.claimed || !base.userData?.view) return false;
    this.didInitialBaseSpawn = true;
    this.player.position.copy(base.position);
    this.walk.enter(
      base.userData.view,
      this.nostrPubKey,
      base.userData.name || this.playerName,
      true,
      hueOf(this.netId)
    );
    this.player.visible = false;
    this.playerVelocity.set(0, 0, 0);
    this.isBoosting = false;
    this.playerSpeedDisplay = 0;
    this.walk.updateCamera(this.third.camera);
    this.pushHudState(true);
    return true;
  }

  boardShip() {
    if (!this.walk.active) return;
    if (this.planetTurret.active && this.planetTurret.isSpaceBase) {
      this.leaveSpaceBaseTurret();
    }
    const { base } = this.walk.view;
    const pubkey = this.walk.pubkey;
    const baseName = base.userData?.name || this.walk.name || 'Space Base';
    const baseVel = this.getBaseVelocity(base);
    this.walk.leave();
    this.player.visible = true;

    // Dock/park the ship physically right against the station's outer airlock collar (~1.81u hull + ship clearance)
    const localOffset = new THREE.Vector3(2.38, 0.08, 0);
    const worldPos = base.position.clone().add(localOffset.clone().applyQuaternion(base.quaternion));

    let worldQuat;
    if (baseVel.lengthSq() > 0.04) {
      const fwd = baseVel.clone().normalize();
      const refU = Math.abs(fwd.y) > 0.96 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const rVec = new THREE.Vector3().crossVectors(refU, fwd).normalize();
      const tUp = new THREE.Vector3().crossVectors(fwd, rVec).normalize();
      this._tmpMatrix.makeBasis(rVec, tUp, fwd);
      worldQuat = new THREE.Quaternion().setFromRotationMatrix(this._tmpMatrix);
    } else {
      worldQuat = base.quaternion.clone();
    }
    const localQuat = base.quaternion.clone().invert().multiply(worldQuat);

    this.dockedAtBase = {
      base,
      pubkey,
      name: baseName,
      localOffset,
      localQuat,
    };

    this.playerShipModel?.setLandingGear?.(1);
    this.syncParkedShipTransform(worldPos, worldQuat);
    this.controls.setOrientation(worldQuat);
    this.playerVelocity.set(0, 0, 0);
    this.playerSpeedDisplay = 0;
    this.isBoosting = false;

    this.takeMouse();
    this.invulnUntil = Date.now() + GAME_CONSTANTS.PLAYER_RESPAWN_INVULN_MS;
    this.publishLayoutAt = 0;
    this.publishBase();
    this.pushHudState(true);
  }

  enterSpaceBaseTurret() {
    if (!this.walk.active || this.planetTurret.active) return;
    const baseObj = this.walk.view?.base;
    if (!baseObj) return;
    if (this.walk.view.room) this.walk.view.room.visible = false;
    if (this.walk.view.exterior) this.walk.view.exterior.visible = true;
    if (this.walk.body?.root) this.walk.body.root.visible = false;
    this.planetTurret.enter(
      {
        isSpaceBase: true,
        baseObj,
        ownerName: this.walk.name || 'Space Base',
        isOwn: this.walk.own,
        pubkey: this.walk.pubkey,
      },
      this.third.camera,
      this.third.scene
    );
    this.takeMouse();
    this.emitToast('Mounted space base machine gun — Click/F to fire, E to exit', 'info');
    this.pushHudState(true);
  }

  leaveSpaceBaseTurret() {
    if (!this.planetTurret.active || !this.planetTurret.isSpaceBase) return;
    this.planetTurret.leave(this.third.scene);
    if (this.walk.active) {
      if (this.walk.view?.room) this.walk.view.room.visible = true;
      if (this.walk.view?.exterior) this.walk.view.exterior.visible = false;
      if (this.walk.body?.root) this.walk.body.root.visible = true;
      this.walk.updateCamera(this.third.camera);
    }
    this.takeMouse();
    this.pushHudState(true);
  }

  /** The mouse steers again at once, and leftover movement does not carry over. */
  takeMouse() {
    this.moveRight = 0;
    this.moveTop = 0;
    this.lockPointer();
  }

  /** Prompt actions, from keys, clicks and touch alike. */
  footAction(action) {
    const { walk, home } = this;
    if (!walk.active) return;
    if (action === 'leave') {
      this.boardShip();
      return;
    }
    if (action === 'turret') {
      if (this.planetTurret.active && this.planetTurret.isSpaceBase) {
        this.leaveSpaceBaseTurret();
      } else {
        this.enterSpaceBaseTurret();
      }
      return;
    }
    if (action === 'upgradeSpaceShield') {
      this.upgradeSpaceShield();
      return;
    }
    if (action === 'repairShip') {
      this.repairShip();
      return;
    }
    if (action !== 'upgrade' || !walk.own || walk.bay === null) return;
    const { bay } = walk;
    const refused = home.upgrade(bay);
    if (refused) {
      this.emitToast(refused, 'warning');
      return;
    }
    const level = home.bays[bay];
    this.emitToast(level === 1 ? 'Turret built' : `Turret raised to level ${level}`, 'success');
    this.setTurrets(walk.view.base, home.bays);
    // A local key signs silently. A browser extension asks each time, so wait until boarding
    if (this.sk) this.publishLayoutAt = performance.now() + 3000;
    this.pushHudState(true);
  }

  /** Applies stellar & black-hole heat while the player is inside a space base. */
  applyBaseInteriorHeat(base, dt, now) {
    if (!base || this.isRespawning) return;
    for (const sys of GALAXY_LAYOUT.systems) {
      if (this.isRespawning) break;
      const sg = starGravityAt(sys, base.position);
      if (sg.overheating) {
        this.applyHeatDamage(sg.heatDamageRate * dt, `stellar heat inside base near ${sys.name}`, now);
        if (now - this.lastHeatToastAt > 3600) {
          this.lastHeatToastAt = now;
          this.emitToast(`Warning: Base hull overheating near ${sys.name}!`, 'warning');
        }
      }
    }
    for (const bh of GALAXY_LAYOUT.blackHoles) {
      if (this.isRespawning) break;
      const bg = blackHoleGravityAt(bh, base.position);
      if (bg.overheating) {
        this.applyHeatDamage(
          bg.heatDamageRate * dt,
          `accretion heat inside base near ${bh.name || 'Black Hole'}`,
          now
        );
      }
    }
  }

  updateOnFoot(dt, now, held, pressed) {
    const { walk, keys } = this;
    const baseObj = this.profiles[walk.pubkey];
    if (!baseObj) {
      this.boardShip();
      return;
    }

    // Keep parked player ship reference synced to moving base & apply star/black-hole heat inside
    this.player.position.copy(baseObj.position);
    this.applyBaseInteriorHeat(baseObj, dt, now);
    if (this.isRespawning || !this.walk.active) return;

    // First-person mounted rotary machine gun on the space base dorsal cupola
    if (this.planetTurret.active && this.planetTurret.isSpaceBase) {
      if (!this.uiBlocked) {
        const lookDx = this.moveRight + this.touchLookX * 1.25;
        const lookDy = -this.moveTop + this.touchLookY * 1.25;
        if (lookDx !== 0 || lookDy !== 0) {
          this.planetTurret.look(lookDx, lookDy);
        }
      }
      this.moveRight = 0;
      this.moveTop = 0;
      this.touchLookX = 0;
      this.touchLookY = 0;
      if (pressed(keys.e)) {
        this.leaveSpaceBaseTurret();
        return;
      }
      if (pressed(keys.b)) {
        this.boardShip();
        return;
      }
      if (pressed(keys.x)) {
        this.broadcastPosition();
      }
      if (held(keys.f, keys.space) || this.mouseFireHeld || this.touchFireHeld) {
        this.shoot();
      }
      this.planetTurret.update(dt, this.third.camera);
      this.playerVelocity.set(0, 0, 0);
      this.boostEnergy = Math.min(100, this.boostEnergy + dt * 22);
      this.updateWorld(dt, now);
      return;
    }

    const axis = (plus, minus) => (plus ? 1 : 0) - (minus ? 1 : 0);
    let x = axis(held(keys.d, keys.right), held(keys.a, keys.left));
    let z = axis(held(keys.w, keys.up), held(keys.s, keys.down));
    if (!this.uiBlocked) {
      if (isTouchDevice) {
        x = THREE.MathUtils.clamp(x + this.touchStickX, -1, 1);
        z = THREE.MathUtils.clamp(z + this.touchStickY, -1, 1) || (this.move ? 1 : 0);
      }
      const lookDx = this.moveRight + this.touchLookX * 1.25;
      const lookDy = -this.moveTop + this.touchLookY * 1.25;
      if (lookDx !== 0 || lookDy !== 0) {
        walk.look(lookDx, lookDy);
      }
    }
    this.moveRight = 0;
    this.moveTop = 0;
    this.touchLookX = 0;
    this.touchLookY = 0;

    if (pressed(keys.e)) {
      this.enterSpaceBaseTurret();
      return;
    }
    if (pressed(keys.f)) this.footAction('upgrade');
    if (pressed(keys.h)) this.upgradeSpaceShield();
    if (pressed(keys.r)) this.repairShip();
    if (pressed(keys.x)) this.broadcastPosition();
    if (pressed(keys.b)) {
      this.boardShip();
      return;
    }

    walk.update(dt, {
      x,
      z,
      run: held(keys.shift) || this.boostHeld,
      jump: held(keys.space) || this.touchJumpHeld,
    });
    walk.updateCamera(this.third.camera);

    this.playerVelocity.set(0, 0, 0);
    const cam = this.third.camera;
    if (Math.abs(cam.fov - 65) > 0.05) {
      cam.fov = THREE.MathUtils.lerp(cam.fov, 65, Math.min(1, dt * 6));
      cam.updateProjectionMatrix();
    }
    this.boostEnergy = Math.min(100, this.boostEnergy + dt * 22);
    this.updateWorld(dt, now);
  }

  // --- On foot on a planet ---

  landOnPlanet() {
    if (this.planetWalk.active || this.walk.active) return;
    if (!this.landedPlanet) {
      if (this.nearPlanet?.inAtmosphere) {
        this.emitToast(
          `Touch down on ${this.nearPlanet.name} first before exiting your ship!`,
          'warning'
        );
      }
      return;
    }
    const { def, localDir, localFwd } = this.landedPlanet;
    this.landedPlanet = null;
    this.planetWalk.enter(
      def,
      this.player.position,
      this.pilotHue(),
      this.third.scene,
      localDir,
      localFwd
    );
    if (this.wildlife?.planet?.id !== def.id) {
      this.wildlife?.setActivePlanet(def, this.recentNostrActions, this.planetWalk.up);
    }
    if (this.reentryMesh) this.reentryMesh.visible = false;
    // Anchor the parked ship upright and flush on the ground right where the pilot landed
    const parked = this.planetWalk.getParkedShipTransform(this._tmpVecA, this._tmpQuat);
    this.syncParkedShipTransform(parked.position, parked.quaternion);
    this.playerVelocity.set(0, 0, 0);
    this.isBoosting = false;
    this.playerSpeedDisplay = 0;
    this.takeMouse();
    this.emitToast(`Landed on ${def.name} · ${def.gravityRatio.toFixed(2)}g gravity`, 'success');
    this.pushHudState(true);
  }

  leavePlanet() {
    if (!this.planetWalk.active) return;
    const dist = this.planetWalk.distanceToParkedShip();
    if (dist > 8.5) {
      this.emitToast(
        `Walk closer to your ship (${Math.round(dist)}u away) to board and fly!`,
        'warning'
      );
      return;
    }
    const def = this.planetWalk.planet;
    const localDir = this.planetWalk.parkedLocalDir.clone();
    const localFwd = this.planetWalk.parkedLocalFwd.clone();
    this.planetWalk.leave(this.third.scene);
    // Keep wildlife visible on the surface as the player boards & takes off; updateWorld clears it out of range
    this.landedPlanet = { def, localDir, localFwd };
    this.takeMouse();
    this.invulnUntil = Date.now() + GAME_CONSTANTS.PLAYER_RESPAWN_INVULN_MS;
    this.emitToast(`Boarded ship on ${def.name}. Press [R] or [W] to take off!`, 'success');
    this.pushHudState(true);
  }

  nearestPlanetBase(maxDist = 9.5) {
    if (!this.planetWalk.active || !this.planetWalk.planet || !this.planetBases) return null;
    const planetId = this.planetWalk.planet.id;
    let closest = null;
    let bestDistSq = maxDist * maxDist;
    for (const pb of this.planetBases.values()) {
      if (pb.planetDef?.id !== planetId) continue;
      const dSq = pb.getWorldPosition(this._tmpVecA).distanceToSquared(this.planetWalk.worldPos);
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        closest = pb;
      }
    }
    return closest;
  }

  enterPlanetBase() {
    if (!this.planetWalk.active || this.planetTurret.active) return;
    const pb = this.nearestPlanetBase(9.5);
    if (!pb) return;
    if (this.planetWalk.body?.root) this.planetWalk.body.root.visible = false;
    this.planetTurret.enter(pb, this.third.camera, this.third.scene);
    this.takeMouse();
    this.emitToast(
      `Manning ${pb.isOwn ? 'your outpost' : `${pb.ownerName}'s outpost`} machine gun! Hold [F]/Click to fire, [E] to exit.`,
      'info'
    );
    this.pushHudState(true);
  }

  exitPlanetBase() {
    if (!this.planetTurret.active) return;
    this.planetTurret.leave(this.third.scene);
    if (this.planetWalk.body?.root) this.planetWalk.body.root.visible = true;
    this.pushHudState(true);
  }

  updateOnPlanet(dt, now, held, pressed) {
    const { planetWalk, keys } = this;

    if (this.planetTurret.active) {
      if (!this.uiBlocked) {
        const lookDx = this.moveRight + this.touchLookX * 1.25;
        const lookDy = -this.moveTop + this.touchLookY * 1.25;
        if (lookDx !== 0 || lookDy !== 0) {
          this.planetTurret.look(lookDx, lookDy);
        }
      }
      this.moveRight = 0;
      this.moveTop = 0;
      this.touchLookX = 0;
      this.touchLookY = 0;

      if (pressed(keys.e) || pressed(keys.b)) {
        this.exitPlanetBase();
        return;
      }
      if (pressed(keys.u) && this.planetTurret.base?.isOwn) {
        this.upgradeOwnPlanetBase();
      }
      if (pressed(keys.j) && !this.planetTurret.isSpaceBase && this.planetTurret.base?.isOwn) {
        this.recruitOwnPlanetGarrison();
      }
      if (pressed(keys.x)) {
        this.broadcastPosition();
      }
      if (held(keys.f, keys.space) || this.mouseFireHeld || this.touchFireHeld) {
        this.shoot();
      }

      this.playerVelocity.set(0, 0, 0);
      const cam = this.third.camera;
      if (Math.abs(cam.fov - 62) > 0.05) {
        cam.fov = THREE.MathUtils.lerp(cam.fov, 62, Math.min(1, dt * 6));
        cam.updateProjectionMatrix();
      }
      this.boostEnergy = Math.min(100, this.boostEnergy + dt * 22);
      this.updateWorld(dt, now);
      if (this.planetTurret.active) {
        const parked = planetWalk.getParkedShipTransform(this._tmpVecA, this._tmpQuat);
        this.syncParkedShipTransform(parked.position, parked.quaternion);
        this.planetTurret.update(dt, this.third.camera);
      }
      return;
    }

    const axis = (plus, minus) => (plus ? 1 : 0) - (minus ? 1 : 0);
    let x = axis(held(keys.d, keys.right), held(keys.a, keys.left));
    let z = axis(held(keys.w, keys.up), held(keys.s, keys.down));
    if (!this.uiBlocked) {
      if (isTouchDevice) {
        x = THREE.MathUtils.clamp(x + this.touchStickX, -1, 1);
        z = THREE.MathUtils.clamp(z + this.touchStickY, -1, 1) || (this.move ? 1 : 0);
      }
      const lookDx = this.moveRight + this.touchLookX * 1.25;
      const lookDy = -this.moveTop + this.touchLookY * 1.25;
      if (lookDx !== 0 || lookDy !== 0) {
        planetWalk.look(lookDx, lookDy);
      }
    }
    this.moveRight = 0;
    this.moveTop = 0;
    this.touchLookX = 0;
    this.touchLookY = 0;

    if (pressed(keys.e)) {
      this.enterPlanetBase();
      if (this.planetTurret.active) return;
    }

    if (pressed(keys.b)) {
      this.leavePlanet();
      return;
    }

    if (pressed(keys.o)) {
      this.occupyPlanetBase();
    }

    if (pressed(keys.u)) {
      this.upgradeOwnPlanetBase();
    }

    if (pressed(keys.j)) {
      this.recruitOwnPlanetGarrison();
    }

    if (pressed(keys.h)) {
      this.upgradePlanetShield();
    }

    if (pressed(keys.r)) {
      if (this.getShipUpgradeProximity().allowed) {
        this.repairShip();
      }
    }

    if (pressed(keys.x)) {
      this.broadcastPosition();
    }

    if (held(keys.f) || this.mouseFireHeld || this.touchFireHeld) {
      this.shoot();
    }

    const jumpInput = held(keys.space) || this.touchJumpHeld;
    const willJump = jumpInput && planetWalk.altitude <= 0.02;
    let surfaceProps = planetWalk.planet ? this.planets?.getSurfaceProps(planetWalk.planet.id) : null;
    if (
      planetWalk.planet &&
      this.enemyCity &&
      this.enemyCity.planetDef?.id === planetWalk.planet.id
    ) {
      const cityCols = this.enemyCity.getSurfaceColliders();
      if (cityCols.length > 0) {
        surfaceProps = surfaceProps ? [...surfaceProps, ...cityCols] : cityCols;
      }
    }
    planetWalk.update(
      dt,
      {
        x,
        z,
        run: held(keys.shift) || this.boostHeld,
        jump: jumpInput,
      },
      surfaceProps
    );
    if (willJump) {
      this.planetAudio?.playJump();
    }

    this.playerVelocity.set(0, 0, 0);
    const cam = this.third.camera;
    if (Math.abs(cam.fov - 62) > 0.05) {
      cam.fov = THREE.MathUtils.lerp(cam.fov, 62, Math.min(1, dt * 6));
      cam.updateProjectionMatrix();
    }
    this.boostEnergy = Math.min(100, this.boostEnergy + dt * 22);
    this.updateWorld(dt, now);
    // Lock astronaut, parked ship, and camera to the planet's updated spin & orbit
    if (planetWalk.active) {
      planetWalk.syncTransform();
      const parked = planetWalk.getParkedShipTransform(this._tmpVecA, this._tmpQuat);
      this.syncParkedShipTransform(parked.position, parked.quaternion);
      planetWalk.updateCamera(this.third.camera);
    }
  }

  /** Buttons in the HUD. */
  uiAction(action) {
    if (this.uiBlocked || this.isRespawning) return;
    if (action === 'broadcastPosition') {
      this.broadcastPosition();
      return;
    }
    if (this.planetTurret.active) {
      if (action === 'exitPlanetBase') {
        if (this.planetTurret.isSpaceBase) this.leaveSpaceBaseTurret();
        else this.exitPlanetBase();
        return;
      }
      if (action === 'upgradePlanetBase' && !this.planetTurret.isSpaceBase) {
        this.upgradeOwnPlanetBase();
        return;
      }
      if (action === 'recruitPlanetGarrison' && !this.planetTurret.isSpaceBase) {
        this.recruitOwnPlanetGarrison();
        return;
      }
    }
    if (this.planetWalk.active) {
      if (action === 'enterPlanetBase') this.enterPlanetBase();
      else if (action === 'exitPlanetBase') this.exitPlanetBase();
      else if (action === 'leave') this.leavePlanet();
      else if (action === 'claimPlanetBase') this.occupyPlanetBase();
      else if (action === 'upgradePlanetBase') this.upgradeOwnPlanetBase();
      else if (action === 'recruitPlanetGarrison') this.recruitOwnPlanetGarrison();
      else if (action === 'upgradePlanetShield') this.upgradePlanetShield();
      else if (action === 'repairShip') this.repairShip();
      return;
    }
    if (this.walk.active) this.footAction(action);
    else if (action === 'boardPlanet') this.landOnPlanet();
    else if (action === 'board') this.boardBase();
    else if (action === 'inspect') this.inspectNearestBase();
    else if (action === 'claim') this.occupy();
  }

  runAction(action) {
    return this.uiAction(action);
  }

  buildMovementPayload() {
    if (!this.player) return null;
    const mode = this.planetTurret.active
      ? 'planetTurret'
      : this.planetWalk.active
      ? 'planet'
      : this.walk.active
      ? 'base'
      : 'space';

    let pos;
    let vel;
    let q;
    let planetId = null;
    let inside = null;
    let shipPos = null;
    let shipQuat = null;

    if (mode === 'planet') {
      pos = this.planetWalk.worldPos;
      vel = this.planetWalk.worldVel;
      q = this.planetWalk.body?.root?.quaternion || this.controls.quaternion;
      planetId = this.planetWalk.planet?.id || null;
      shipPos = this.player.position;
      shipQuat = this.player.quaternion;
    } else if (mode === 'planetTurret') {
      pos = this.planetTurret.base?.group?.position || this.planetWalk.worldPos;
      vel = this._tmpVecA.set(0, 0, 0);
      q =
        this.planetTurret.base?.group?.quaternion ||
        this.planetWalk.body?.root?.quaternion ||
        this.controls.quaternion;
      planetId = this.planetWalk.planet?.id || null;
      shipPos = this.player.position;
      shipQuat = this.player.quaternion;
    } else if (mode === 'base') {
      pos = this.walk.body.root.getWorldPosition(this._tmpVecA);
      vel = this.walk.velocity;
      q = this.walk.body.root.getWorldQuaternion(this._tmpQuat);
      inside = this.walk.pubkey;
    } else {
      pos = this.player.position;
      vel = this.playerVelocity;
      q = this.controls.quaternion;
    }

    const f = this._tmpVecC.set(0, 0, 1).applyQuaternion(q);
    return {
      type: 'movement',
      from: this.peerId || this.netId,
      data: {
        pubkey: this.nostrPubKey,
        name: this.playerName,
        mode,
        position: { x: round2(pos.x), y: round2(pos.y), z: round2(pos.z) },
        velocity: { x: round2(vel.x), y: round2(vel.y), z: round2(vel.z) },
        facing: { x: round2(f.x), y: round2(f.y), z: round2(f.z) },
        q: packQuaternion(q),
        planetId,
        inside,
        shipPos: shipPos
          ? { x: round2(shipPos.x), y: round2(shipPos.y), z: round2(shipPos.z) }
          : null,
        shipQuat: shipQuat ? packQuaternion(shipQuat) : null,
        alive: !this.isRespawning && !this.docked,
      },
    };
  }

  syncPlayer(now) {
    if (!this.inLobby || !this.player || now - this.lastMoveSyncTime < GAME_CONSTANTS.PLAYER_SYNC_MS) return;
    if (!this.conn && this.connections.length === 0) return;
    this.lastMoveSyncTime = now;
    const payload = this.buildMovementPayload();
    if (payload) this.broadcastPeerMessage(payload);
  }

  inspectNearestBase() {
    if (!this.nearestBase) return;
    const pubkey = this.nearestBase.pubkey;
    const base = this.profiles[pubkey];
    if (!base) return;

    const range = GAME_CONSTANTS.BASE_DEFENSE_RANGE;
    const rangeSq = range * range;
    let nearbyHostiles = 0;
    for (const enemy of this.enemies.values()) {
      if (base.position.distanceToSquared(enemy.mesh.position) <= rangeSq) {
        nearbyHostiles += 1;
      }
    }

    let npub = '';
    try {
      npub = nip19.npubEncode(pubkey);
    } catch {
      npub = pubkey;
    }

    this.unlockPointer();
    if (this.onInspectBase) {
      this.onInspectBase({
        pubkey,
        npub,
        name: base.userData?.name || shortNpub(pubkey),
        about: base.userData?.about || '',
        picture: base.userData?.picture || null,
        website: base.userData?.website || '',
        position: {
          x: Math.round(base.position.x),
          y: Math.round(base.position.y),
          z: Math.round(base.position.z),
        },
        distance: Math.round(this.nearestBase.dist),
        nearbyHostiles,
        defenseRange: range,
        fireCooldownSec: (GAME_CONSTANTS.BASE_FIRE_COOLDOWN_MS / 1000).toFixed(1),
      });
    }
  }

  async keysend() {
    const webln = window.webln || this.nwc;
    if (!webln) {
      this.emitToast('Install Alby/WebLN to send Lightning tips.', 'info');
      this.keysending = false;
      return;
    }
    try {
      await webln.enable();
      await webln.lnurl(NOSTR_CONSTANTS.KEYSEND_LNURL);
      this.emitToast('Lightning tip sent! Thank you!', 'success');
    } catch (err) {
      console.warn('Keysend cancelled/failed:', err);
    } finally {
      this.keysending = false;
    }
  }

  update(time, delta) {
    if (this.isDemoMode) return;
    const dt = Math.min((delta || 16) / 1000, 0.05);
    const now = performance.now();

    if (this.player && this.controls && this.keys) {
      // Menu-first staging: cycle live scenic views across the galaxy (black holes, planet orbits, surfaces, stars)
      if (!this.inLobby) {
        this.menuCamera.update(dt, this.third.camera);
        this.playerVelocity.set(0, 0, 0);
        this.updateWorld(dt, now);
        return;
      }

      // Dramatic death sequence & delayed respawn countdown (paused while watching a rewarded ad)
      if (this.isRespawning) {
        if (!this._audioPausedForAd) {
          this.respawnTimer -= dt;
        }
        // Gently orbit & pull camera back so player sees the ship destruction
        this.controls.targetRadius = THREE.MathUtils.lerp(
          this.controls.targetRadius,
          3.8,
          Math.min(1, dt * 2.5)
        );
        this.controls.update(this.player.position, dt * 90, 0, 0, dt);
        if (this.respawnTimer <= 0) {
          this.respawn(true);
        }
        this.playerVelocity.set(0, 0, 0);
        this.updateWorld(dt, now);
        return;
      }

      if (this.uiBlocked) {
        this.moveRight = 0;
        this.moveTop = 0;
      }
      const held = (...keys) => !this.uiBlocked && keys.some((k) => k.isDown);
      // Always read the key, so a press made inside a menu is not acted on afterwards
      const pressed = (key) => Boolean(this.keyboard?.justDown(key)) && !this.uiBlocked;

      // Smooth retractable landing gear animation
      const gearTarget =
        this.landedPlanet ||
        this.planetWalk.active ||
        (this.nearPlanet && this.nearPlanet.altitude <= 16)
          ? 1
          : 0;
      this.landingGear = THREE.MathUtils.lerp(this.landingGear, gearTarget, Math.min(1, dt * 4.5));
      this.playerShipModel?.setLandingGear(this.landingGear);

      if (this.walk.active) {
        this.updateOnFoot(dt, now, held, pressed);
        return;
      }
      if (this.planetWalk.active) {
        this.updateOnPlanet(dt, now, held, pressed);
        return;
      }

      // Grounded cockpit mode: ship resting upright on a rotating/orbiting planet surface
      if (this.landedPlanet && !this.planetWalk.active && !this.walk.active) {
        const { def, localDir, localFwd } = this.landedPlanet;
        const wUpObj = planetLocalToWorldDir(def, localDir);
        const wFwdObj = planetLocalToWorldDir(def, localFwd);
        const wUp = this._tmpUp.set(wUpObj.x, wUpObj.y, wUpObj.z).normalize();
        const wFwd = this._tmpForward.set(wFwdObj.x, wFwdObj.y, wFwdObj.z).normalize();
        const rad = def.radius + planetGround(def, localDir) + 0.14;
        this._tmpVecA.set(
          def.position.x + wUp.x * rad,
          def.position.y + wUp.y * rad,
          def.position.z + wUp.z * rad
        );
        this._tmpRight.crossVectors(wUp, wFwd).normalize();
        this._tmpVecB.crossVectors(this._tmpRight, wUp).normalize();
        this._tmpMatrix.makeBasis(this._tmpRight, wUp, this._tmpVecB);
        this._tmpQuat.setFromRotationMatrix(this._tmpMatrix);
        this.syncParkedShipTransform(this._tmpVecA, this._tmpQuat);

        this.playerVelocity.set(0, 0, 0);
        this.playerSpeedDisplay = 0;
        this.isBoosting = false;
        this.boostEnergy = Math.min(100, this.boostEnergy + dt * 22);

        this.controls.update(
          this.player.position,
          this.moveRight * 1.9,
          -this.moveTop * 1.9,
          0,
          dt
        );
        if (!isTouchDevice) {
          this.moveRight = 0;
          this.moveTop = 0;
        }

        if (this.reentryMesh) this.reentryMesh.visible = false;

        if (this.thrusterPlumes.length > 0) {
          const flicker = 0.9 + Math.random() * 0.2;
          for (let i = 0; i < this.thrusterPlumes.length; i += 1) {
            const p = this.thrusterPlumes[i];
            p.mesh.scale.set(0.6, 0.6, 0.22 * flicker);
            p.mat.color.setHex(0x0ea5e9);
            p.mat.opacity = 0.28;
          }
        }

        this.nearPlanet = {
          id: def.id,
          name: def.name,
          altitude: 0,
          inAtmosphere: true,
          gravityRatio: def.gravityRatio,
          canLand: true,
          landed: true,
          gearDeployed: true,
          color: def.palette.radar,
        };
        this.gravityWell = {
          type: 'planet',
          id: def.id,
          name: def.name,
          pullG: def.gravityRatio,
          surfaceGravityG: def.gravityRatio,
          altitude: 0,
          inAtmosphere: true,
          overheating: false,
          inOrbit: false,
          orbitalSpeed: 0,
        };

        // Exit ship on foot
        if (pressed(this.keys.b)) {
          this.landOnPlanet();
          return;
        }

        // Liftoff along radial up
        if (held(this.keys.r) || held(this.keys.w, this.keys.up) || this.move || this.touchUpHeld) {
          const launchPos = {
            x: this.player.position.x + wUp.x * 0.75,
            y: this.player.position.y + wUp.y * 0.75,
            z: this.player.position.z + wUp.z * 0.75,
          };
          const launchVel = {
            x: wUp.x * 10,
            y: wUp.y * 10,
            z: wUp.z * 10,
          };
          this.syncPlayerBody(launchPos, launchVel);
          this.controls.setOrientation(this._tmpQuat);
          this.landedPlanet = null;
          this.takeoffGraceUntil = now + 900;
          this.planetAudio?.playLiftoff();
          this.emitToast(`Liftoff from ${def.name}!`, 'info');
          this.pushHudState(true);
          this.updateNearestBase();
          this.updateWorld(dt, now);
          return;
        }

        if (held(this.keys.f, this.keys.space) || this.mouseFireHeld || this.touchFireHeld) {
          this.shoot();
        }
        if (pressed(this.keys.o)) {
          this.occupy();
        }

        this.updateNearestBase();
        this.updateWorld(dt, now);
        return;
      }

      // Docked/parked cockpit mode: ship attached to a space base's external docking clamp
      if (this.dockedAtBase && !this.walk.active && !this.planetWalk.active) {
        const { base, pubkey, name, localOffset, localQuat } = this.dockedAtBase;
        if (this.profiles[pubkey] !== base) {
          this.dockedAtBase = null;
          this.pushHudState(true);
        } else {
          const worldPos = this._tmpVecA
            .copy(localOffset)
            .applyQuaternion(base.quaternion)
            .add(base.position);
          const baseVel = this.getBaseVelocity(base);
          if (baseVel.lengthSq() > 0.04) {
            const fwd = this._tmpForward.copy(baseVel).normalize();
            const refU =
              Math.abs(fwd.y) > 0.96
                ? this._tmpUp.set(1, 0, 0)
                : this._tmpUp.set(0, 1, 0);
            const rVec = this._tmpRight.crossVectors(refU, fwd).normalize();
            const tUp = this._tmpVecB.crossVectors(fwd, rVec).normalize();
            this._tmpMatrix.makeBasis(rVec, tUp, fwd);
            this._tmpQuat.setFromRotationMatrix(this._tmpMatrix);
          } else {
            this._tmpQuat.copy(base.quaternion).multiply(localQuat);
          }

          const wantsUndock =
            held(this.keys.w, this.keys.up) ||
            held(this.keys.s, this.keys.down) ||
            held(this.keys.a, this.keys.left) ||
            held(this.keys.d, this.keys.right) ||
            held(this.keys.r) ||
            held(this.keys.shift) ||
            this.move ||
            this.boostHeld ||
            this.touchUpHeld ||
            this.touchBrakeHeld;

          if (wantsUndock) {
            const launchVel = baseVel.clone();
            const bodies = {
              planets: PLANET_DEFS,
              stars: GALAXY_LAYOUT.systems,
              blackHoles: GALAXY_LAYOUT.blackHoles,
            };
            const baseWell = evaluateDominantGravityWell(base.position, bodies);
            const spawnWell = evaluateDominantGravityWell(worldPos, bodies);
            const baseIsOrbiting =
              (base.userData?.physicsMode !== 'newtonian' &&
                Boolean(base.userData?.orbit) &&
                !base.userData.orbit.decaying) ||
              (baseWell && evaluateOrbitState(baseVel, baseWell).inOrbit);

            if (
              baseIsOrbiting &&
              spawnWell &&
              spawnWell.inGravity &&
              !spawnWell.inAtmosphere &&
              spawnWell.orbitalSpeed > 0.5
            ) {
              const dir =
                baseVel.lengthSq() > 0.04
                  ? baseVel.clone().normalize()
                  : new THREE.Vector3(0, 0, 1);
              const upVec = new THREE.Vector3(spawnWell.up.x, spawnWell.up.y, spawnWell.up.z);
              const tan = dir.clone().addScaledVector(upVec, -dir.dot(upVec));
              if (tan.lengthSq() < 1e-4) {
                tan.crossVectors(
                  upVec,
                  Math.abs(upVec.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)
                );
              }
              tan.normalize();
              launchVel.copy(tan).multiplyScalar(spawnWell.orbitalSpeed);
            }

            this.syncPlayerBody(worldPos, launchVel);
            this.playerVelocity.copy(launchVel);
            this.playerSpeedDisplay = launchVel.length();
            this.controls.setOrientation(this._tmpQuat);
            if (this.shipPivot) {
              this.shipPivot.quaternion.copy(this._tmpQuat);
            }
            this.playerShipModel?.setLandingGear?.(0);
            this.undockingBase = base;
            this.undockGraceUntil = now + 1100;
            this.dockedAtBase = null;
            this.pushHudState(true);
            // Fall through to normal flight so player thruster input takes effect immediately
          } else {
            this.syncParkedShipTransform(worldPos, this._tmpQuat);
            this.playerVelocity.set(0, 0, 0);
            this.playerSpeedDisplay = 0;
            this.isBoosting = false;
            this.boostEnergy = Math.min(100, this.boostEnergy + dt * 22);

            this.controls.update(
              this.player.position,
              this.moveRight * 1.9,
              -this.moveTop * 1.9,
              0,
              dt
            );
            if (!isTouchDevice) {
              this.moveRight = 0;
              this.moveTop = 0;
            }

            if (this.reentryMesh) this.reentryMesh.visible = false;
            if (this.thrusterPlumes.length > 0) {
              const flicker = 0.9 + Math.random() * 0.2;
              for (let i = 0; i < this.thrusterPlumes.length; i += 1) {
                const p = this.thrusterPlumes[i];
                p.mesh.scale.set(0.6, 0.6, 0.22 * flicker);
                p.mat.color.setHex(0x0ea5e9);
                p.mat.opacity = 0.28;
              }
            }

            if (held(this.keys.f, this.keys.space) || this.mouseFireHeld) {
              this.shoot();
            }
            if (pressed(this.keys.b)) {
              this.nearestBase = { pubkey, name };
              this.boardBase();
              return;
            }
            if (pressed(this.keys.x)) {
              this.broadcastPosition();
            }

            this.updateNearestBase();
            this.updateWorld(dt, now);
            return;
          }
        }
      }

      const stickTurnX = isTouchDevice && !this.uiBlocked ? this.touchStickX * 2.4 : 0;
      const stickTurnY = isTouchDevice && !this.uiBlocked ? this.touchStickY * 2.4 : 0;
      const lookYaw = this.moveRight * 1.9 + stickTurnX * 1.9 + this.touchLookX * 2.2;
      const lookPitch = -this.moveTop * 1.9 - stickTurnY * 1.9 + this.touchLookY * 2.2;
      const turnInput = this.moveRight + stickTurnX + this.touchLookX * 0.5;
      const rollInput =
        (held(this.keys.e) ? 1 : 0) - (held(this.keys.q) ? 1 : 0) + (this.uiBlocked ? 0 : this.touchRoll);
      this.controls.update(
        this.player.position,
        lookYaw,
        lookPitch,
        rollInput,
        dt
      );
      this.moveRight = 0;
      this.moveTop = 0;
      this.touchLookX = 0;
      this.touchLookY = 0;

      // Camera forward direction in full 3D
      const camDir = this._tmpForward.copy(this.controls.forward);

      // Spacecraft flight: forward main engine, vertical/lateral RCS thrusters, no reverse thrust
      const right = this._tmpRight.copy(this.controls.right);
      const shipUp = this._tmpVecA.copy(this.controls.up);
      const desired = this._tmpDesired.set(0, 0, 0);
      let strafeInput = 0;
      const braking = held(this.keys.s, this.keys.down) || this.touchBrakeHeld;

      if (held(this.keys.w, this.keys.up) || this.move || (isTouchDevice && this.boostHeld)) {
        desired.add(camDir);
      }
      if (held(this.keys.r) || this.touchUpHeld) {
        desired.addScaledVector(shipUp, 0.78);
      }
      if (held(this.keys.a, this.keys.left)) {
        desired.addScaledVector(right, -0.72);
        strafeInput -= 1;
      }
      if (held(this.keys.d, this.keys.right)) {
        desired.addScaledVector(right, 0.72);
        strafeInput += 1;
      }

      const thrusting = desired.lengthSq() > 0.01;
      const boosting = (held(this.keys.shift) || this.boostHeld) && thrusting && this.boostEnergy > 1;
      const upgStats = this.shipUpgrades.getStats();
      this.isBoosting = boosting;
      if (boosting) {
        this.boostEnergy = Math.max(0, this.boostEnergy - dt * 36 * upgStats.boostDrainMult);
      } else {
        this.boostEnergy = Math.min(100, this.boostEnergy + dt * 22 * upgStats.boostRegenMult);
      }

      const baseSpeed = GAME_CONSTANTS.PLAYER_SPEED * this.speedMultiplier;
      const targetSpeed = boosting
        ? baseSpeed * GAME_CONSTANTS.PLAYER_BOOST_MULTIPLIER
        : baseSpeed;

      this._tmpVel.copy(this.playerVelocity);

      const activeBlackHoles = this.hazards.filter((h) => h.type === 'blackhole');
      const preWell = evaluateDominantGravityWell(this.player.position, {
        planets: PLANET_DEFS,
        stars: GALAXY_LAYOUT.systems,
        blackHoles: activeBlackHoles,
      });
      const preOrbit = evaluateOrbitState(this._tmpVel, preWell);

      if (thrusting) {
        // Near the rim every direction feels longer, and outward endlessly so
        desired.normalize().multiplyScalar(targetSpeed * (1 - 0.45 * this.edge));
        // Acceleration-limited thrust so deep stellar/black-hole wells genuinely require Boost or orbital slingshot
        applyThrusterAcceleration(
          this._tmpVel,
          desired,
          boosting ? PLAYER_BOOST_ACCEL : PLAYER_CRUISE_ACCEL,
          dt
        );
      } else if (braking) {
        // Retro-dampeners brake momentum down to zero without reversing
        this._tmpVel.multiplyScalar(Math.pow(0.06, dt));
      } else if (preWell?.type === 'planet' && preWell.inAtmosphere) {
        // Aerodynamic drag only inside a planet's atmosphere; empty space maintains velocity!
        this._tmpVel.multiplyScalar(Math.pow(0.84, dt));
      }

      // Crashing into an asteroid shatters it and destroys the ship
      const solid = this.asteroids?.at(this.player.position, GAME_CONSTANTS.PLAYER_RADIUS);
      if (solid && !this.isRespawning && !this.docked && !this.walk.active && !this.planetWalk.active) {
        this.spawnExplosion(solid.position, 0xf97316, 18);
        this.asteroids.destroy(solid, now);
        this.damagePlayer(this.maxHp, 'an asteroid collision', true);
      }

      // Bases are solid: players bounce and slide off the orbital station hull & defense ring
      let hitAnyBase = false;
      for (const base of Object.values(this.profiles)) {
        if (!base) continue;
        if (base === this.undockingBase && now < (this.undockGraceUntil || 0)) continue;
        const baseHit = resolveSphereStatic(
          this.player.position,
          this._tmpVel,
          GAME_CONSTANTS.PLAYER_RADIUS,
          base.position,
          GAME_CONSTANTS.BASE_RADIUS,
          0.35
        );
        if (!baseHit) continue;
        hitAnyBase = true;
        const ringMat = base.userData?.defenseRingMat;
        if (ringMat) {
          ringMat.color.setHex(0x7df9ff);
          ringMat.opacity = 0.95;
        }
        if (baseHit.impactSpeed > 4 && now - this.lastBaseBumpAt > 220) {
          this.lastBaseBumpAt = now;
          this.spawnExplosion(
            this._tmpVecA.set(baseHit.contact.x, baseHit.contact.y, baseHit.contact.z),
            0x7df9ff,
            6
          );
        }
      }

      // Realistic spherical gravity & mountain/ocean collisions for all 3 planets
      let closestPlanet = null;
      let hitAnyPlanet = false;
      for (const def of PLANET_DEFS) {
        const gInfo = applyPlanetGravity(this.player.position, this._tmpVel, def, dt);
        if (gInfo.inGravity && (!closestPlanet || gInfo.altitude < closestPlanet.altitude)) {
          closestPlanet = {
            id: def.id,
            name: def.name,
            altitude: Math.max(0, Math.round(gInfo.altitude)),
            inAtmosphere: gInfo.inAtmosphere,
            gravityRatio: def.gravityRatio,
            canLand: gInfo.altitude <= PLANET_LAND_ALTITUDE,
            landed: false,
            gearDeployed: gInfo.altitude <= 16,
            color: def.palette.radar,
          };
        }
        const pHit = resolvePlanetCollision(
          this.player.position,
          this._tmpVel,
          GAME_CONSTANTS.PLAYER_RADIUS,
          def,
          0.22
        );
        if (pHit) {
          hitAnyPlanet = true;
          if (now > this.takeoffGraceUntil) {
            if (pHit.impactSpeed >= 19) {
              this.damagePlayer(
                Math.round((pHit.impactSpeed - 14) * 2.5),
                `hard landing on ${def.name}`
              );
              if (now - this.lastPlanetBumpAt > 260) {
                this.lastPlanetBumpAt = now;
                this.spawnExplosion(
                  this._tmpVecA.set(pHit.contact.x, pHit.contact.y, pHit.contact.z),
                  pHit.wet ? def.palette.water : def.palette.sand,
                  10
                );
              }
            } else {
              const locDirObj = worldDirToPlanetLocal(def, pHit.normal);
              const localDir = new THREE.Vector3(
                locDirObj.x,
                locDirObj.y,
                locDirObj.z
              ).normalize();
              const locFwdObj = worldDirToPlanetLocal(def, this.controls.forward);
              const localFwd = new THREE.Vector3(locFwdObj.x, locFwdObj.y, locFwdObj.z);
              tangentOnSphere(localDir, localFwd);
              this.landedPlanet = { def, localDir, localFwd };
              this.planetAudio?.playTouchdown();
              this._tmpVel.set(0, 0, 0);
              this.spawnExplosion(
                this._tmpVecA.set(pHit.contact.x, pHit.contact.y, pHit.contact.z),
                pHit.wet ? def.palette.water : def.palette.sand,
                6
              );
              this.emitToast(
                `Touchdown on ${def.name}! Press [B] to exit ship, or [R]/[W] to take off.`,
                'success'
              );
              this.pushHudState(true);
              break;
            }
          }
        }
      }
      this.nearPlanet = closestPlanet;

      // Strong omnidirectional 3D gravity, heat damage & crashes for stars and black holes
      if (!this.isRespawning && !this.docked && !this.walk.active && !this.planetWalk.active) {
        for (const sys of GALAXY_LAYOUT.systems) {
          if (this.isRespawning) break;
          const sg = starGravityAt(sys, this.player.position);
          const crashR = sys.sunRadius + GAME_CONSTANTS.PLAYER_RADIUS;
          if (sg.dist <= crashR) {
            this.spawnExplosion(this.player.position, sys.coronaColor || 0xfbbf24, 28);
            this.damagePlayer(this.maxHp, `the star ${sys.name}`, true);
            break;
          }
          if (sg.inGravity) {
            this._tmpVel.x -= sg.up.x * sg.strength * dt;
            this._tmpVel.y -= sg.up.y * sg.strength * dt;
            this._tmpVel.z -= sg.up.z * sg.strength * dt;
          }
          if (sg.overheating) {
            this.applyHeatDamage(sg.heatDamageRate * dt, `stellar heat from ${sys.name}`, now);
            if (now - this.lastReentrySparkAt > 75) {
              this.lastReentrySparkAt = now;
              this.spawnExplosion(this.player.position, sys.coronaColor || 0xfbbf24, 2);
            }
            if (now - this.lastHeatToastAt > 3600) {
              this.lastHeatToastAt = now;
              this.emitToast(
                `Warning: Hull melting near ${sys.name} (${sg.pullG.toFixed(1)}g)! Boost [Shift] away!`,
                'warning'
              );
            }
          }
        }

        for (const bh of activeBlackHoles) {
          if (this.isRespawning) break;
          const bg = blackHoleGravityAt(bh, this.player.position);
          const horizon = bh.radius;
          const playerHitR = horizon + 1.1;
          if (bg.dist <= playerHitR) {
            this.damagePlayer(
              this.maxHp,
              bh.name ? `${bh.name}'s Event Horizon` : 'a Black Hole Event Horizon',
              true
            );
            break;
          }
          if (bg.inGravity) {
            this._tmpVel.x -= bg.up.x * bg.strength * dt;
            this._tmpVel.y -= bg.up.y * bg.strength * dt;
            this._tmpVel.z -= bg.up.z * bg.strength * dt;
            if (bg.dist < horizon * 2.8 && now - (bh.lastWarnAt || 0) > 3500) {
              bh.lastWarnAt = now;
              const warnLabel = bh.name ? `${bh.name}'s Event Horizon` : 'a Black Hole Event Horizon';
              this.emitToast(
                `Warning: ${warnLabel} (${bg.pullG.toFixed(1)}g)! Boost [Shift] to escape!`,
                'warning'
              );
            }
          }
          if (bg.overheating) {
            this.applyHeatDamage(
              bg.heatDamageRate * dt,
              `accretion heat from ${bh.name || 'a Black Hole'}`,
              now
            );
            if (now - this.lastHeatToastAt > 3800) {
              this.lastHeatToastAt = now;
              this.emitToast(
                `Warning: Extreme accretion heat near ${bh.name || 'Black Hole'}! Pull away!`,
                'warning'
              );
            }
          }
        }
      }

      // Stabilize hands-off orbits around any planet, star, or black hole and update HUD gravity readout
      const activeWell = evaluateDominantGravityWell(this.player.position, {
        planets: PLANET_DEFS,
        stars: GALAXY_LAYOUT.systems,
        blackHoles: activeBlackHoles,
      });
      let orbitLocked = false;
      let finalOrbit;
      if (!thrusting && !braking && activeWell) {
        const preCheck = evaluateOrbitState(this._tmpVel, activeWell, activeWell.bodyVel);
        if (preCheck.inOrbit) {
          if (!this.lockedOrbit || this.lockedOrbit.id !== activeWell.id) {
            this.lockedOrbit = { id: activeWell.id, radius: activeWell.dist };
          }
          finalOrbit = stabilizePlayerOrbit(
            this._tmpVel,
            activeWell,
            dt,
            activeWell.bodyVel,
            this.player.position,
            this.lockedOrbit.radius
          );
          orbitLocked = Boolean(finalOrbit.inOrbit);
        } else {
          this.lockedOrbit = null;
          finalOrbit = preCheck;
        }
      } else {
        this.lockedOrbit = null;
        finalOrbit = evaluateOrbitState(this._tmpVel, activeWell, activeWell?.bodyVel);
      }

      this.gravityWell = activeWell
        ? {
            type: activeWell.type,
            id: activeWell.id,
            name: activeWell.name,
            pullG: activeWell.pullG,
            surfaceGravityG: activeWell.surfaceGravityG ?? activeWell.pullG,
            altitude: Math.max(0, Math.round(activeWell.altitude)),
            inAtmosphere: Boolean(activeWell.inAtmosphere),
            overheating: Boolean(activeWell.overheating),
            inOrbit: Boolean(finalOrbit.inOrbit),
            orbitalSpeed: Math.round(activeWell.orbitalSpeed),
          }
        : null;

      // Atmospheric entry toast & glowing plasma bow-shock visuals during rapid descent
      const inAtmo = Boolean(this.nearPlanet?.inAtmosphere);
      if (
        !this.isRespawning &&
        !this.docked &&
        !this.walk.active &&
        !this.planetWalk.active
      ) {
        if (inAtmo && !this.wasInAtmo) {
          this.planetAudio?.playAtmoEntry();
          if (now - this.lastAtmoToastAt > 6000) {
            this.lastAtmoToastAt = now;
            this.emitToast(
              `Entering ${this.nearPlanet.name} atmosphere — descend and touch down gently to land`,
              'info'
            );
          }
        } else if (!inAtmo && this.wasInAtmo) {
          this.planetAudio?.playAtmoExit();
        }
        this.wasInAtmo = inAtmo;

        if (this.reentryMesh) {
          let showReentry = false;
          if (inAtmo && this.nearPlanet) {
            const atmoDef = PLANET_DEFS.find((p) => p.id === this.nearPlanet.id);
            if (atmoDef) {
              const { up } = gravityAt(atmoDef, this.player.position);
              const inward = -(
                this._tmpVel.x * up.x +
                this._tmpVel.y * up.y +
                this._tmpVel.z * up.z
              );
              if (inward > 1.8) {
                showReentry = true;
                const heat = Math.min(1, (inward - 1.8) / 16);
                this.reentryMesh.visible = true;
                this.reentryMesh.material.opacity = 0.22 + heat * 0.55;
                const pulse = 1 + Math.sin(now * 0.028) * 0.045 * (0.5 + heat);
                this.reentryMesh.scale.set(pulse, pulse, pulse);
                this.reentryMesh.material.color.lerpColors(
                  this._reentryColorA,
                  this._reentryColorB,
                  heat
                );
                if (now - this.lastReentrySparkAt > 45) {
                  this.lastReentrySparkAt = now;
                  const sparkMat = new THREE.MeshBasicMaterial({
                    color: 0xff8c38,
                    transparent: true,
                    opacity: 0.9,
                    blending: THREE.AdditiveBlending,
                    depthWrite: false,
                  });
                  const sparkMesh = new THREE.Mesh(this._particleGeo, sparkMat);
                  sparkMesh.position.set(
                    this.player.position.x + (Math.random() - 0.5) * 0.45,
                    this.player.position.y + (Math.random() - 0.5) * 0.45,
                    this.player.position.z + (Math.random() - 0.5) * 0.45
                  );
                  sparkMesh.scale.setScalar(0.08);
                  this.third.scene.add(sparkMesh);
                  this.particles.push({
                    mesh: sparkMesh,
                    mat: sparkMat,
                    velocity: this._tmpVecC
                      .copy(camDir)
                      .multiplyScalar(-(4 + heat * 10))
                      .addScaledVector(this._tmpRight, (Math.random() - 0.5) * 3)
                      .clone(),
                    life: 0.28 + Math.random() * 0.16,
                    maxLife: 0.44,
                    baseScale: 0.08,
                  });
                }
              }
            }
          }
          if (!showReentry) {
            this.reentryMesh.visible = false;
          }
        }
      } else {
        this.wasInAtmo = false;
        if (this.reentryMesh) this.reentryMesh.visible = false;
      }

      this.edge = limitOutwardVelocity(this._tmpVel, this.player.position, targetSpeed);
      this.playerVelocity.copy(this._tmpVel);
      if (!this.landedPlanet && !this.dockedAtBase) {
        this.player.position.addScaledVector(this.playerVelocity, dt);
      }
      this.playerSpeedDisplay = this._tmpVel.length();

      // Exact 3D quaternion orientation: ship nose (+Z) points directly along camDir (up/down/left/right)
      if (this.shipPivot) {
        this._tmpQuat.copy(this.controls.quaternion);

        // Smooth bank/roll around the ship's forward (+Z) axis when strafing or turning
        const turnBank = THREE.MathUtils.clamp(-turnInput * 0.045, -0.45, 0.45);
        const strafeBank = -strafeInput * 0.38;
        const targetBank = THREE.MathUtils.clamp(strafeBank + turnBank, -0.65, 0.65);
        this.currentBank = THREE.MathUtils.lerp(this.currentBank, targetBank, Math.min(1, dt * 8));
        this._bankQuat.setFromAxisAngle(this._zAxis, this.currentBank);
        this._tmpQuat.multiply(this._bankQuat);

        // Convert world-space target orientation to player's local space
        this.player.getWorldQuaternion(this._parentQuat).invert();
        this._tmpQuat.premultiply(this._parentQuat);

        this.shipPivot.quaternion.slerp(this._tmpQuat, Math.min(1, dt * 14));
        // The hull itself is pulled longer by the stretch
        this.shipPivot.scale.z = 1 + this.edge * 0.7;
      }

      // Dynamic engine thruster flames scaling with speed & boost
      const speedRatio = THREE.MathUtils.clamp(this.playerSpeedDisplay / baseSpeed, 0, 2.2);
      if (this.thrusterPlumes.length > 0) {
        const flicker = 0.9 + Math.random() * 0.25;
        const plumeLength = braking
          ? 0.16 * flicker
          : (0.35 + speedRatio * 1.1) * (boosting ? 1.55 : 1.0) * flicker;
        const plumeWidth = boosting ? 1.35 : braking ? 0.55 : 0.85 + speedRatio * 0.2;
        const plumeColor = boosting ? 0x7df9ff : braking ? 0xfb7185 : thrusting ? 0x38f9d7 : 0x0ea5e9;
        for (let i = 0; i < this.thrusterPlumes.length; i += 1) {
          const p = this.thrusterPlumes[i];
          p.mesh.scale.set(plumeWidth, plumeWidth, plumeLength);
          p.mat.color.setHex(plumeColor);
          p.mat.opacity = boosting ? 0.95 : THREE.MathUtils.clamp(0.35 + speedRatio * 0.45, 0.3, 0.88);
        }
      }

      // Smooth dynamic camera FOV for crisp sense of speed & boost
      if (this.third.camera.isPerspectiveCamera) {
        const targetFov =
          (boosting ? 68 : 55 + Math.min(speedRatio * 4.5, 5)) + this.edge * 26;
        if (Math.abs(this.third.camera.fov - targetFov) > 0.05) {
          this.third.camera.fov = THREE.MathUtils.lerp(
            this.third.camera.fov,
            targetFov,
            Math.min(1, dt * 6)
          );
          this.third.camera.updateProjectionMatrix();
        }
      }

      const isPortrait =
        this.third.camera?.isPerspectiveCamera && this.third.camera.aspect < 0.85;
      const baseCamRadius = isPortrait ? 2.25 : 1.95;
      this.controls.targetRadius = baseCamRadius + this.edge * 1.4;

      // Shooting (works immediately for Guest Pilots too!)
      if (held(this.keys.f, this.keys.space) || this.mouseFireHeld || this.touchFireHeld) {
        this.shoot();
      }

      // Connect Nostr
      if (pressed(this.keys.c) && !this.connecting && !this.connected) {
        this.connect();
      }

      // Broadcast pilot position beacon to other players
      if (pressed(this.keys.x)) {
        this.broadcastPosition();
      }

      // Occupy sector
      if (pressed(this.keys.o)) {
        this.occupy();
      }

      // Inspect nearby Nostr base (opens orbital station telemetry modal)
      if (pressed(this.keys.v) && this.nearestBase) {
        this.inspectNearestBase();
      }
      if (pressed(this.keys.b)) {
        if (this.nearestBase) this.boardBase();
        else if (this.nearPlanet?.canLand) this.landOnPlanet();
      }

      // Taproot assets
      if (pressed(this.keys.t) && this.connected && !this.fetchingAssets) {
        if (!this.lnc?.isConnected) {
          this.connectLNC();
        } else {
          this.fetchAssetsLNC();
        }
      }

      // Lightning tip
      if (pressed(this.keys.k) && !this.keysending) {
        this.keysending = true;
        this.keysend();
      }

      this.updateNearestBase();
      this.updateWorld(dt, now);
    } else {
      this.spinGltfModels();
    }
  }

  /** Everything that keeps going whether or not this pilot is flying. */
  updateWorld(dt, now) {
    if (this.inLobby && this.lobby?.isHost) {
      if (now - this.lobbyHeartbeatAt > 45000) {
        this.lobbyHeartbeatAt = now;
        this.announceLobby();
      }
      if (this.connections.length > 0 && now - this.lastWorldSyncAt > 5000) {
        this.lastWorldSyncAt = now;
        this.sendWorldSync();
      }
    }
    this.syncPlayer(now);
    this.updateRemotePilots(dt, now);
    this.updateEnemies(dt, now);
    this.updateBases(dt, now);
    this.updatePlanetBases(dt, now);
    // Activate and animate wildlife whenever on foot OR approaching/flying over a planet in your ship
    if (this.wildlife && this.player) {
      let wildlifePlanet = this.planetWalk.active
        ? this.planetWalk.planet
        : this.landedPlanet?.def || null;
      if (!wildlifePlanet) {
        const p = this.player.position;
        let bestDistSq = Infinity;
        for (const def of PLANET_DEFS) {
          const activateR = Math.max(def.atmoRadius * 2.2, 110);
          const dx = p.x - def.position.x;
          const dy = p.y - def.position.y;
          const dz = p.z - def.position.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq <= activateR * activateR && dSq < bestDistSq) {
            bestDistSq = dSq;
            wildlifePlanet = def;
          }
        }
      }
      if (wildlifePlanet) {
        if (this.wildlife.planet?.id !== wildlifePlanet.id) {
          const outDir = this._tmpVecA
            .set(
              this.player.position.x - wildlifePlanet.position.x,
              this.player.position.y - wildlifePlanet.position.y,
              this.player.position.z - wildlifePlanet.position.z
            )
            .normalize();
          const localDir = worldDirToPlanetLocal(wildlifePlanet, outDir);
          this.wildlife.setActivePlanet(wildlifePlanet, this.recentNostrActions, localDir);
        }
        const activePlanetBases = [];
        for (const pb of this.planetBases.values()) {
          if (pb?.planetDef?.id === wildlifePlanet.id && pb.group) {
            activePlanetBases.push({
              pubkey: pb.pubkey,
              position: pb.group.position,
              radius: 3.4,
            });
          }
        }
        this.wildlife.update(dt, now, {
          playerPos: this.planetWalk.active ? this.planetWalk.worldPos : this.player.position,
          playerAlive: this.planetWalk.active && !this.isRespawning && !this.planetTurret.active,
          planetBases: activePlanetBases,
          onPlayerBite: (dmg, name) => {
            this.planetAudio?.playBite();
            this.damagePlayer(dmg, name);
          },
          onBaseAttack: (pubkey, dmg, critterName) => {
            const pb = this.planetBases.get(pubkey);
            if (pb) {
              this.planetAudio?.playBite();
              this.damagePlanetBase(pb, dmg, critterName || 'hostile wildlife', now);
            }
          },
        });
      } else if (this.wildlife.planet) {
        // Clear wildlife only after flying well clear of the planet (hysteresis)
        const prev = this.wildlife.planet;
        const clearR = Math.max(prev.atmoRadius * 2.6, 140);
        const dx = this.player.position.x - prev.position.x;
        const dy = this.player.position.y - prev.position.y;
        const dz = this.player.position.z - prev.position.z;
        if (dx * dx + dy * dy + dz * dz > clearR * clearR) {
          this.wildlife.clear();
        }
      }
    }
    if (this.publishLayoutAt && now > this.publishLayoutAt) {
      this.publishLayoutAt = 0;
      this.publishBase();
    }
    this.galaxy?.update(dt, now * 0.001, this.third.camera);
    this.planets?.update(dt, this.player?.position);

    // Brimstone Enemy Citadel City (AA defenses, Ground Troopers & Orbital Defense Armada!)
    if (this.enemyCity && this.player) {
      const playerRefPos = this.planetWalk.active ? this.planetWalk.worldPos : this.player.position;
      const playerAlive = !this.isRespawning && !this.docked && (!this.walk.active || this.planetTurret.active);
      this.enemyCity.update(dt, now, {
        playerPos: playerRefPos,
        playerAlive,
        onFireBolt: (origin, dir, dmg) => {
          this.spawnEnemyBolt(origin, dir, dmg);
        },
        onPlayerHit: (dmg, label) => {
          this.damagePlayer(dmg, label || 'Citadel Garrison');
        },
      });

      // Scramble Brimstone's orbital fighter army whenever a pilot approaches the enemy homeworld
      if (!this.enemyCity.state.cityDestroyed && this.hasEnemyAuthority(now)) {
        const brim = this.enemyCity.planetDef;
        const distToBrim = Math.hypot(
          playerRefPos.x - brim.position.x,
          playerRefPos.y - brim.position.y,
          playerRefPos.z - brim.position.z
        );
        if (distToBrim < 280) {
          const armadaLimit = this.enemyCity.getArmadaLimit();
          let nearbyDefenders = 0;
          for (const e of this.enemies.values()) {
            const dx = e.mesh.position.x - brim.position.x;
            const dy = e.mesh.position.y - brim.position.y;
            const dz = e.mesh.position.z - brim.position.z;
            if (dx * dx + dy * dy + dz * dz < 340 * 340) nearbyDefenders += 1;
          }
          const scrambleDelay = nearbyDefenders < 3 ? 1400 : 3800;
          if (nearbyDefenders < armadaLimit && now - (this.lastCitadelScrambleAt || 0) >= scrambleDelay) {
            this.lastCitadelScrambleAt = now;
            this.addEnemy(
              {
                id: `citadel_armada_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                pubkey: '',
                content: 'Brimstone Citadel Defense Squadron scrambled!',
              },
              playerRefPos,
              { fromCitadel: true, maxCap: Math.max(GAME_CONSTANTS.ENEMY_MAX_COUNT, armadaLimit + 6) }
            );
          }
        }
      }
    }

    // Dynamic sunlight aimed from the active/nearest planet's parent star for live day/night cycles
    if (this.mainDirLight) {
      let sunPlanet = this.planetWalk.active ? this.planetWalk.planet : null;
      if (!sunPlanet && this.player) {
        const p = this.player.position;
        let bestDistSq = Infinity;
        for (const def of PLANET_DEFS) {
          const maxR = def.atmoRadius * 3.2;
          const dx = p.x - def.position.x;
          const dy = p.y - def.position.y;
          const dz = p.z - def.position.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq <= maxR * maxR && dSq < bestDistSq) {
            bestDistSq = dSq;
            sunPlanet = def;
          }
        }
      }
      if (sunPlanet && sunPlanet.sunPosition) {
        const sunDir = this._tmpVecB.set(
          sunPlanet.sunPosition.x - sunPlanet.position.x,
          sunPlanet.sunPosition.y - sunPlanet.position.y,
          sunPlanet.sunPosition.z - sunPlanet.position.z
        );
        if (sunDir.lengthSq() > 0.0001) {
          sunDir.normalize();
          this.mainDirLight.target.position.set(
            sunPlanet.position.x,
            sunPlanet.position.y,
            sunPlanet.position.z
          );
          this.mainDirLight.target.updateMatrixWorld();
          this.mainDirLight.position.set(
            sunPlanet.position.x + sunDir.x * 260,
            sunPlanet.position.y + sunDir.y * 260,
            sunPlanet.position.z + sunDir.z * 260
          );

          // When on foot or inside a planet's atmosphere, dynamically dim ambient/sun lighting on the night side
          const observerPos = this.planetWalk.active
            ? this.planetWalk.worldPos
            : this.player?.position;
          let insideAtmo = 0;
          if (observerPos) {
            const oDx = observerPos.x - sunPlanet.position.x;
            const oDy = observerPos.y - sunPlanet.position.y;
            const oDz = observerPos.z - sunPlanet.position.z;
            const oDist = Math.hypot(oDx, oDy, oDz);
            if (oDist > 0.001 && oDist < sunPlanet.atmoRadius * 1.15) {
              insideAtmo = THREE.MathUtils.clamp(
                (sunPlanet.atmoRadius * 1.15 - oDist) / Math.max(1, sunPlanet.atmoRadius * 0.35),
                0,
                1
              );
              const sunElev = (oDx * sunDir.x + oDy * sunDir.y + oDz * sunDir.z) / oDist;
              const dayAmt = THREE.MathUtils.smoothstep(sunElev, -0.18, 0.25);
              this.mainDirLight.intensity = THREE.MathUtils.lerp(2.0, THREE.MathUtils.lerp(0.1, 2.25, dayAmt), insideAtmo);
              if (this.hemiLight) {
                this.hemiLight.intensity = THREE.MathUtils.lerp(0.35, THREE.MathUtils.lerp(0.08, 0.42, dayAmt), insideAtmo);
              }
              if (this.ambientLight) {
                this.ambientLight.intensity = THREE.MathUtils.lerp(0.22, THREE.MathUtils.lerp(0.06, 0.24, dayAmt), insideAtmo);
              }
              if (this.rimLight) {
                this.rimLight.intensity = THREE.MathUtils.lerp(0.32, THREE.MathUtils.lerp(0.12, 0.28, dayAmt), insideAtmo);
              }
              // Horizon-matched planetary atmospheric fog (sky/stars/galaxies/rings have fog: false)
              if (this._atmoFog && insideAtmo > 0.02) {
                this._fogDayColor.setHex(sunPlanet.palette?.horizon || 0x38bdf8);
                this._atmoFog.color.copy(this._fogNightColor).lerp(this._fogDayColor, dayAmt * 0.72);
                this._atmoFog.density = 0.0022 * insideAtmo;
                this.third.scene.fog = this._atmoFog;
              }
            }
          }
          if (insideAtmo <= 0.02 && this.third.scene.fog) {
            this.third.scene.fog = null;
          }
          if (insideAtmo <= 0.001) {
            this.mainDirLight.intensity = 2.0;
            if (this.hemiLight) this.hemiLight.intensity = 0.35;
            if (this.ambientLight) this.ambientLight.intensity = 0.22;
            if (this.rimLight) this.rimLight.intensity = 0.32;
          }
        }
      } else {
        if (this.third.scene.fog) this.third.scene.fog = null;
        this.mainDirLight.target.position.set(0, 0, 0);
        this.mainDirLight.target.updateMatrixWorld();
        this.mainDirLight.position.set(120, 200, 100);
        this.mainDirLight.intensity = 2.0;
        if (this.hemiLight) this.hemiLight.intensity = 0.35;
        if (this.ambientLight) this.ambientLight.intensity = 0.22;
        if (this.rimLight) this.rimLight.intensity = 0.32;
      }
    }
    this.asteroids?.update(
      dt,
      now,
      this.player.position,
      Object.values(this.profiles).map((b) => b.position),
      {
        planets: PLANET_DEFS,
        stars: GALAXY_LAYOUT.systems,
        blackHoles: GALAXY_LAYOUT.blackHoles,
        onDestroy: (pos, cause) => {
          if (this.player && pos.distanceTo(this.player.position) < 260) {
            const color = cause === 'blackhole' ? 0xa855f7 : cause === 'star' ? 0xfbbf24 : 0xf97316;
            this.spawnExplosion(pos, color, 10);
          }
        },
      }
    );
    this.updateProjectiles(dt, now);
    this.updateParticles(dt);
    this.combatVfx?.update(dt);
    this.updateHazards(dt, now);
    // Glacier snowfall & windblown spindrift when inside a Glacier atmosphere or walking on it
    if (this.snowWeather) {
      const snowPlanetDef =
        this.planetWalk.active && this.planetWalk.planet?.palette?.name === 'Glacier'
          ? this.planetWalk.planet
          : this.nearPlanet?.inAtmosphere
          ? PLANET_DEFS.find(
              (p) => p.id === this.nearPlanet.id && p.palette?.name === 'Glacier'
            ) || null
          : null;
      if (snowPlanetDef) {
        const focusPos = this.planetWalk.active ? this.planetWalk.worldPos : this.player.position;
        const upVec = this._tmpVecA
          .set(
            focusPos.x - snowPlanetDef.position.x,
            focusPos.y - snowPlanetDef.position.y,
            focusPos.z - snowPlanetDef.position.z
          )
          .normalize();
        this.snowWeather.update(dt, {
          active: true,
          center: focusPos,
          planetPos: snowPlanetDef.position,
          planetRadius: snowPlanetDef.radius,
          up: upVec,
          intensity: this.planetWalk.active ? 1.0 : 0.72,
        });
      } else {
        this.snowWeather.update(dt, { active: false });
      }
    }
    // From inside a base the stretch is only a view through the windows
    this.edge = edgeAmount(this.player.position) * (this.walk.active ? 0.2 : 1);
    this.warp?.update(dt, this.edge, this.player.position, this.third.camera);
    this.updatePlanetAudio(dt);
    this.spinGltfModels();
    this.pushHudState(false);
  }

  updatePlanetAudio(dt) {
    if (!this.planetAudio || this.isDemoMode) return;
    if (!this.inLobby || this.walk.active) {
      this.planetAudio.setPlanetState({ active: false });
      this.planetAudio.update(dt, {
        walkingSpeed: 0,
        running: false,
        grounded: false,
        inPlanet: false,
      });
      return;
    }

    let planetDef = null;
    let intensity = 0;
    if (this.planetWalk.active && this.planetWalk.planet) {
      planetDef = this.planetWalk.planet;
      intensity = 1.0;
    } else if (this.planetTurret.active && !this.planetTurret.isSpaceBase) {
      planetDef = this.planetTurret.base?.planetDef || this.planetWalk.planet || null;
      intensity = 1.0;
    } else if (this.landedPlanet?.def) {
      planetDef = this.landedPlanet.def;
      intensity = 1.0;
    } else if (this.nearPlanet?.inAtmosphere) {
      planetDef = PLANET_DEFS.find((p) => p.id === this.nearPlanet.id) || null;
      if (planetDef) {
        const atmoThickness = Math.max(1, (planetDef.atmoRadius || planetDef.radius + 30) - planetDef.radius);
        const altFrac = THREE.MathUtils.clamp((this.nearPlanet.altitude || 0) / atmoThickness, 0, 1);
        intensity = THREE.MathUtils.lerp(1.0, 0.72, altFrac);
      }
    }

    const flyingInAtmo = Boolean(
      this.nearPlanet?.inAtmosphere &&
        !this.landedPlanet &&
        !this.planetWalk.active &&
        !this.walk.active
    );
    const speedRatio = flyingInAtmo
      ? Math.min(1.5, this.playerSpeedDisplay / Math.max(1, GAME_CONSTANTS.PLAYER_SPEED))
      : 0;
    this.planetAudio.setShipFlightAudio(flyingInAtmo, speedRatio, Boolean(this.isBoosting));

    if (planetDef) {
      this.planetAudio.setPlanetState({
        active: true,
        biome: planetDef.palette?.name || 'Meadow',
        inAtmosphere: true,
        intensity,
      });
    } else {
      this.planetAudio.setPlanetState({ active: false });
    }

    const inPlanet = Boolean(this.planetWalk.active && !this.planetTurret.active);
    this.planetAudio.update(dt, {
      walkingSpeed: inPlanet ? this.planetWalk.speed || 0 : 0,
      running: inPlanet && !this.uiBlocked && Boolean(this.keys?.shift?.isDown || this.boostHeld),
      grounded: inPlanet && (this.planetWalk.altitude || 0) <= 0.05,
      inPlanet,
    });
  }

  spinGltfModels() {
    for (let i = 0; i < this.spinningObjects.length; i += 1) {
      this.spinningObjects[i].rotation.z += 0.01;
    }
  }
}
