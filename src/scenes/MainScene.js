import LNC from '@lightninglabs/lnc-web';
import { Buffer } from 'buffer';
import Phaser from 'phaser';
import {
  Scene3D,
  ExtendedObject3D,
  THREE,
  FLAT,
  JoyStick,
  ThirdPersonControls,
  PointerLock,
  PointerDrag,
} from '@enable3d/phaser-extension';
import makeBlockie from 'ethereum-blockies-base64';
import { SimplePool, nip19 } from 'nostr-tools';
import { finalizeEvent } from 'nostr-tools/pure';
import { stringToBytes } from 'convert-string';

import {
  connectNostrWallet as connectWallet,
  generateEphemeralKeys as generateKeys,
} from '../utils';
import { GAME_CONSTANTS, NOSTR_CONSTANTS, TEXTURE_PATHS } from '../game/constants';

const relays = NOSTR_CONSTANTS.RELAYS;
const isTouchDevice = typeof window !== 'undefined' && 'ontouchstart' in window;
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

export class MainScene extends Scene3D {
  constructor(data = {}) {
    super({ key: 'MainScene' });
    this.peerInstance = data.peerJsInstance || null;
    this.peerId = data.peerId || null;
    this.serverId = data.serverId || data.peerId || null;
    this.onHudUpdate = typeof data.onHudUpdate === 'function' ? data.onHudUpdate : null;
    this.onInspectBase = typeof data.onInspectBase === 'function' ? data.onInspectBase : null;
  }

  init() {
    this.accessThirdDimension({ maxSubSteps: 10, fixedTimeStep: 1 / 120 });
    if (this.third.renderer) {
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
    this.players = Object.create(null);
    this.publickeys = new Set();
    this.profileData = Object.create(null);
    this.images = Object.create(null);

    // Combat & world collections
    this.enemies = new Map();
    this.seenKind1Ids = new Set();
    this.projectiles = [];
    this.particles = [];
    this.hazards = []; // antimatter / blackholes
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
    this.respawnDuration = 2.8;
    this.respawnCause = '';
    this.shockwaves = [];

    // Player stats
    this.hp = GAME_CONSTANTS.PLAYER_MAX_HP;
    this.maxHp = GAME_CONSTANTS.PLAYER_MAX_HP;
    this.boostEnergy = 100;
    this.score = 0;
    this.kills = 0;
    this.invulnUntil = 0;
    this.lastFireTime = 0;
    this.lastMoveSyncTime = 0;
    this.lastHudPush = 0;
    this.pointerLocked = false;
    this.isDragging = false;
    this.lastPointer = { x: 0, y: 0 };
    this.ready = false;

    // UI feedback
    this.recentNotes = [];
    this.toast = null;
    this.toastCounter = 0;
    this.damageFlashAt = 0;
    this.hitMarkerAt = 0;
    this.nearestEnemyDist = null;
    this.nearestBase = null;
    this.playerSpeedDisplay = 0;
    this.speedMultiplier = 1;

    // PeerJS
    this.connections = [];
    this.conn = null;
    this.peerEventsBound = false;

    // Reusable vectors to avoid GC pressure in update loop
    this._tmpVecA = new THREE.Vector3();
    this._tmpVecB = new THREE.Vector3();
    this._tmpVecC = new THREE.Vector3();
    this._tmpForward = new THREE.Vector3();
    this._tmpRight = new THREE.Vector3();
    this._tmpUp = new THREE.Vector3(0, 1, 0);
    this._tmpDesired = new THREE.Vector3();
    this._tmpVel = new THREE.Vector3();
    this._tmpMatrix = new THREE.Matrix4();
    this._tmpQuat = new THREE.Quaternion();
    this._bankQuat = new THREE.Quaternion();
    this._parentQuat = new THREE.Quaternion();
    this._zAxis = new THREE.Vector3(0, 0, 1);

    // Shared projectile & particle geometries
    this._playerBoltGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.2, 6);
    this._playerBoltGeo.rotateX(Math.PI / 2);
    this._playerBoltMat = new THREE.MeshBasicMaterial({ color: 0x38f9d7 });

    this._enemyBoltGeo = new THREE.SphereGeometry(0.32, 8, 8);
    this._enemyBoltMat = new THREE.MeshBasicMaterial({ color: 0xff3b5c });

    this._baseBoltGeo = new THREE.CylinderGeometry(0.11, 0.11, 2.8, 6);
    this._baseBoltGeo.rotateX(Math.PI / 2);
    this._baseBoltMat = new THREE.MeshBasicMaterial({ color: 0xc084fc });

    this._particleGeo = new THREE.SphereGeometry(0.22, 5, 5);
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
    if (!force && now - this.lastHudPush < 80) return;
    this.lastHudPush = now;

    const pos = this.player
      ? {
          x: Math.round(this.player.position.x),
          y: Math.round(this.player.position.y),
          z: Math.round(this.player.position.z),
        }
      : { x: 0, y: 0, z: 0 };

    const peerCount = this.conn
      ? (this.conn.open ? 1 : 0)
      : this.connections.filter((c) => c && c.open).length;

    let npub = null;
    if (this.nostrPubKey) {
      try {
        npub = nip19.npubEncode(this.nostrPubKey);
      } catch {
        npub = null;
      }
    }

    this.onHudUpdate({
      ready: this.ready,
      connected: this.connected,
      connecting: this.connecting,
      playerName: this.playerName,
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
      speed: Math.round(this.playerSpeedDisplay),
      position: pos,
      nearestEnemyDist:
        this.nearestEnemyDist !== null ? Math.round(this.nearestEnemyDist) : null,
      nearestBaseName: this.nearestBase ? this.nearestBase.name : null,
      peerCount,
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

  lockPointer() {
    if (isTouchDevice || !this.game?.canvas) return;
    try {
      if (document.pointerLockElement !== this.game.canvas && this.game.canvas.requestPointerLock) {
        this.game.canvas.requestPointerLock();
      }
    } catch {
      // Ignore pointer lock rejection errors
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
    if (!this.nostrPubKey) return;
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

  async connect() {
    if (this.connecting || this.connected) return;
    this.connecting = true;
    this.pushHudState(true);

    try {
      let keys = null;
      this.isEphemeral = false;

      if (window.nostr) {
        keys = await connectWallet();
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

      // Update player visuals without destroying physics body or camera target
      await this.refreshPlayerIdentity();

      this.emitToast(
        this.isEphemeral
          ? `Connected with ephemeral key (${this.playerName})`
          : `Connected as ${this.playerName}`,
        'success'
      );

      this.time.addEvent({
        delay: 1500,
        callback: () => this.sendEnteredGameMsg(),
      });
    } catch (err) {
      console.error('Nostr connect failed:', err);
      this.connecting = false;
      this.emitToast('Nostr connection failed. Try again.', 'error');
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

  async create() {
    const { lights } = await this.third.warpSpeed('-ground', '-orbitControls', '-sky');
    if (lights) {
      lights.hemisphereLight.intensity = 0.85;
      lights.ambientLight.intensity = 0.65;
      lights.directionalLight.intensity = 1.25;
      lights.directionalLight.position.set(120, 200, 100);
    }

    // Subtle rim light so spaceships pop against dark space
    const rimLight = new THREE.DirectionalLight(0x4cc9f0, 0.7);
    rimLight.position.set(-100, -40, -120);
    this.third.scene.add(rimLight);

    this.third.physics.setGravity(0, 0, 0);

    // Load 3D assets
    const [shipObj, station, shipEnemyObj] = await Promise.all([
      this.third.load.gltf(TEXTURE_PATHS.SHIP),
      this.third.load.gltf(TEXTURE_PATHS.STATION),
      this.third.load.gltf(TEXTURE_PATHS.ENEMY_SHIP),
    ]);
    this.shipObj = shipObj;
    this.station = station;
    this.shipEnemyObj = shipEnemyObj;

    // Discover existing PeerJS server hub via Nostr
    try {
      const event = await pool.get(relays, {
        kinds: [42],
        '#t': [NOSTR_CONSTANTS.NOSTR_SPACE_TAG],
      });
      if (event && event.pubkey !== this.nostrPubKey) {
        const tagPeerId = event.tags.filter((tag) => tag[0] === 'peerJsId' && tag[1]);
        if (tagPeerId.length > 0) {
          this.serverId = tagPeerId[0][1];
        }
      } else if (!event) {
        this.serverId = this.peerId;
      }
    } catch (err) {
      console.warn('Peer discovery lookup failed, acting as hub:', err);
      this.serverId = this.peerId;
    }

    this.handlePeerEvents();
    await this.generatePlayer();
    this.setControls();
    await this.loadSkybox();
    this.createStarfield();
    this.subscribeNostrEvents();

    this.ready = true;
    this.pushHudState(true);

    // Cleanup listeners & subscriptions on shutdown
    this.events.once('shutdown', () => this.cleanup());
    this.events.once('destroy', () => this.cleanup());
  }

  cleanup() {
    for (const sub of this.subscriptions) {
      try {
        sub?.close?.();
      } catch {
        // ignore
      }
    }
    this.subscriptions = [];
    if (this._onPointerLockChange) {
      document.removeEventListener('pointerlockchange', this._onPointerLockChange);
    }
    if (this._onMouseDown) {
      this.game?.canvas?.removeEventListener('mousedown', this._onMouseDown);
    }
    if (this._onMouseUp) {
      window.removeEventListener('mouseup', this._onMouseUp);
    }
    if (this._onMouseMove) {
      window.removeEventListener('mousemove', this._onMouseMove);
    }
  }

  async loadSkybox() {
    try {
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin('anonymous');
      const texture = await loader.loadAsync(TEXTURE_PATHS.SPACE_SKYBOX);
      texture.colorSpace = THREE.SRGBColorSpace;
      const material = new THREE.MeshBasicMaterial({
        map: texture,
        side: THREE.BackSide,
        depthWrite: false,
      });
      const skyboxGeo = new THREE.SphereGeometry(GAME_CONSTANTS.SKYBOX_RADIUS, 48, 32);
      const skybox = new THREE.Mesh(skyboxGeo, material);
      skybox.position.copy(this.player.position);
      this.third.scene.add(skybox);
      this.skybox = skybox;
    } catch (err) {
      console.warn('Skybox texture failed to load, using dark space background:', err);
      this.third.scene.background = new THREE.Color(0x030611);
    }
  }

  createStarfield() {
    const count = 1400;
    const spread = 520;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const color = new THREE.Color();

    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * spread;
      positions[i * 3 + 1] = (Math.random() - 0.5) * spread;
      positions[i * 3 + 2] = (Math.random() - 0.5) * spread;

      const tint = Math.random();
      if (tint < 0.7) {
        color.setRGB(0.85, 0.9, 1.0);
      } else if (tint < 0.88) {
        color.setRGB(0.45, 0.85, 1.0);
      } else {
        color.setRGB(1.0, 0.78, 0.55);
      }
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 1.15,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      sizeAttenuation: true,
    });

    this.starfield = new THREE.Points(geo, mat);
    this.starfieldSpread = spread;
    this.starfield.position.copy(this.player.position);
    this.third.scene.add(this.starfield);
  }

  updateStarfield() {
    if (!this.starfield || !this.player) return;
    const half = this.starfieldSpread / 2;
    const dx = this.player.position.x - this.starfield.position.x;
    const dy = this.player.position.y - this.starfield.position.y;
    const dz = this.player.position.z - this.starfield.position.z;

    if (Math.abs(dx) > half || Math.abs(dy) > half || Math.abs(dz) > half) {
      this.starfield.position.copy(this.player.position);
    }
  }

  setControls() {
    if (this.controls) {
      this.controls.theta = 90;
    }

    if (!isTouchDevice && this.game?.canvas) {
      const pl = new PointerLock(this.game.canvas);
      const pd = new PointerDrag(this.game.canvas);

      pd.onMove((delta) => {
        if (pl.isLocked()) {
          this.moveTop = -delta.y;
          this.moveRight = delta.x;
        }
      });

      this._onPointerLockChange = () => {
        this.pointerLocked = document.pointerLockElement === this.game.canvas;
        this.pushHudState(true);
      };
      document.addEventListener('pointerlockchange', this._onPointerLockChange);

      // Drag fallback when pointer isn't locked & left-click shoot when locked
      this._onMouseDown = (e) => {
        if (e.button !== 0) return;
        if (document.pointerLockElement === this.game.canvas) {
          this.shoot();
        } else {
          this.isDragging = true;
          this.lastPointer = { x: e.clientX, y: e.clientY };
        }
      };
      this._onMouseMove = (e) => {
        if (!this.isDragging || document.pointerLockElement === this.game.canvas) return;
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        this.lastPointer = { x: e.clientX, y: e.clientY };
        this.moveRight += dx * 0.65;
        this.moveTop += -dy * 0.65;
      };
      this._onMouseUp = () => {
        this.isDragging = false;
      };

      this.game.canvas.addEventListener('mousedown', this._onMouseDown);
      window.addEventListener('mousemove', this._onMouseMove);
      window.addEventListener('mouseup', this._onMouseUp);
    }

    this.keys = {
      a: this.input.keyboard.addKey('a'),
      w: this.input.keyboard.addKey('w'),
      d: this.input.keyboard.addKey('d'),
      s: this.input.keyboard.addKey('s'),
      f: this.input.keyboard.addKey('f'),
      e: this.input.keyboard.addKey('e'),
      c: this.input.keyboard.addKey('c'),
      t: this.input.keyboard.addKey('t'),
      k: this.input.keyboard.addKey('k'),
      o: this.input.keyboard.addKey('o'),
      x: this.input.keyboard.addKey('x'),
      space: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE),
      shift: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT),
      up: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.UP),
      down: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.DOWN),
      left: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.LEFT),
      right: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.RIGHT),
    };

    if (isTouchDevice) {
      const joystick = new JoyStick();
      const axis = joystick.add.axis({
        styles: { left: 35, bottom: 35, size: 100 },
      });
      axis.onMove((event) => {
        const { top, right } = event;
        this.moveTop = top * 2.6;
        this.moveRight = right * 2.6;
      });
      const buttonF = joystick.add.button({
        letter: 'F',
        styles: { right: 35, bottom: 110, size: 80 },
      });
      buttonF.onClick(() => this.shoot());

      const buttonB = joystick.add.button({
        letter: 'W',
        styles: { right: 120, bottom: 35, size: 80 },
      });
      buttonB.onClick(() => {
        this.move = true;
      });
      buttonB.onRelease(() => {
        this.move = false;
      });
    }
  }

  respawn(resetHp = true) {
    if (!this.player) return;
    const base = this.nostrPubKey ? this.profiles[this.nostrPubKey] : null;
    const jitter = () => Math.random() * 14 - 7;

    let spawnX = GAME_CONSTANTS.INITIAL_SPAWN_X + jitter();
    let spawnY = GAME_CONSTANTS.INITIAL_SPAWN_Y + jitter();
    let spawnZ = GAME_CONSTANTS.INITIAL_SPAWN_Z + jitter();

    if (base) {
      // Only respawn at the player's base if it isn't dangerously close to a black hole
      const baseSafe = !this.hazards.some(
        (h) =>
          h.type === 'blackhole' &&
          h.mesh.position.distanceTo(base.position) < h.radius * 2.5
      );
      if (baseSafe) {
        spawnX = base.position.x + jitter();
        spawnY = base.position.y + 8;
        spawnZ = base.position.z + jitter();
      }
    }

    // Properly teleport an Ammo.js dynamic physics body so it doesn't snap back!
    if (this.player.body) {
      const body = this.player.body;
      body.setVelocity(0, 0, 0);
      body.setAngularVelocity(0, 0, 0);
      if (typeof body.setCollisionFlags === 'function') {
        body.setCollisionFlags(2); // Temporarily kinematic so Ammo accepts the teleport
      }
      this.player.position.set(spawnX, spawnY, spawnZ);
      body.needUpdate = true;

      // Directly sync Ammo's btTransform & motionState immediately
      if (body.ammo && typeof body.ammo.getWorldTransform === 'function') {
        const tm = body.ammo.getWorldTransform();
        tm.getOrigin().setValue(spawnX, spawnY, spawnZ);
        body.ammo.setWorldTransform(tm);
        const ms = body.ammo.getMotionState && body.ammo.getMotionState();
        if (ms && typeof ms.setWorldTransform === 'function') {
          ms.setWorldTransform(tm);
        }
        if (typeof body.ammo.clearForces === 'function') {
          body.ammo.clearForces();
        }
        if (typeof body.ammo.activate === 'function') {
          body.ammo.activate(true);
        }
      }

      if (typeof body.setCollisionFlags === 'function') {
        body.setCollisionFlags(0); // Restore dynamic body
      }
    } else {
      this.player.position.set(spawnX, spawnY, spawnZ);
    }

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
      if (this.controls) {
        this.controls.targetRadius = 6.2;
      }
      this.spawnExplosion(this.player.position, 0x38f9d7, 10);
    }
    this.pushHudState(true);
  }

  spawnShipDestructionEffect(position, isBlackHole = false) {
    // Multi-layered fiery/plasma burst
    this.spawnExplosion(position, isBlackHole ? 0xc084fc : 0xff5e78, 24);
    this.spawnExplosion(position, isBlackHole ? 0x7c3aed : 0xffb703, 18);
    this.spawnExplosion(position, 0xffffff, 10);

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
    this.isRespawning = true;
    this.respawnTimer = this.respawnDuration;
    this.respawnCause = sourceLabel;
    this.hp = 0;
    this.isBoosting = false;

    const isBlackHole = sourceLabel.toLowerCase().includes('black hole');
    this.spawnShipDestructionEffect(this.player.position, isBlackHole);

    // Hide intact ship while debris drifts outward
    if (this.shipPivot) this.shipPivot.visible = false;
    if (this.playerNameSprite) this.playerNameSprite.visible = false;
    if (this.playerAvatarCircle) this.playerAvatarCircle.visible = false;

    if (this.player.body) {
      this.player.body.setVelocity(0, 0, 0);
      this.player.body.setAngularVelocity(0, 0, 0);
    }

    this.pushHudState(true);
  }

  damagePlayer(amount, sourceLabel = 'Enemy fire', bypassInvuln = false) {
    if (this.isRespawning) return;
    if (!bypassInvuln && Date.now() < this.invulnUntil) return;
    this.hp = Math.max(0, this.hp - amount);
    this.damageFlashAt = Date.now();

    if (this.hp <= 0) {
      this.triggerPlayerDeath(sourceLabel);
    }
    this.pushHudState(true);
  }

  subscribeNostrEvents() {
    const nowSec = Math.floor(Date.now() / 1000);
    const filters = [
      {
        '#t': [NOSTR_CONSTANTS.NOSTR_SPACE_TAG],
        kinds: [NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA],
        limit: 40,
      },
      {
        kinds: [NOSTR_CONSTANTS.KIND_SHORT_TEXT_NOTE],
        since: nowSec - 20,
        limit: 6,
      },
      {
        kinds: [NOSTR_CONSTANTS.KIND_METADATA_PROFILE],
        limit: 30,
      },
      {
        kinds: [40, 42],
        limit: 6,
      },
      {
        kinds: [NOSTR_CONSTANTS.KIND_REACTION],
        since: nowSec - 30,
        limit: 4,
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

    // Kind 1: Short Text Notes -> Spawn pursuing enemy spaceship that shoots at player!
    if (data.kind === NOSTR_CONSTANTS.KIND_SHORT_TEXT_NOTE) {
      this.addEnemy(data);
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
      if (this.publickeys.size >= GAME_CONSTANTS.MAX_PROFILES) return;
      const bytes = stringToBytes(subProfileData.pubkey);
      const info = {
        x: GAME_CONSTANTS.INITIAL_SPAWN_X + (bytes[0] - 128) * 3.5,
        y: GAME_CONSTANTS.INITIAL_SPAWN_Y + (bytes[3] - 128) * 2.5,
        z: GAME_CONSTANTS.INITIAL_SPAWN_Z + (bytes[5] - 128) * 3.5,
        profile: subProfileData,
      };
      this.addProfile(info, false);
      return;
    }

    const bytesEvent = stringToBytes(data.id || data.pubkey || '00000000');

    if (data.kind === NOSTR_CONSTANTS.KIND_REACTION) {
      this.spawnAntimatter(bytesEvent);
      return;
    }

    if (data.kind === 40 || data.kind === 42) {
      this.spawnBlackHole(bytesEvent);
    }
  }

  handleBasePosition(data, subProfileData) {
    const tagPos = (data.tags || []).filter(
      (tag) => tag[0] === NOSTR_CONSTANTS.NOSTR_SPACE_POSITION_TAG && tag[1]
    );
    if (tagPos.length === 0) return;

    let pos;
    try {
      pos = JSON.parse(tagPos[0][1]);
    } catch {
      return;
    }
    if (
      typeof pos?.x !== 'number' ||
      typeof pos?.y !== 'number' ||
      typeof pos?.z !== 'number'
    ) {
      return;
    }

    const body = this.profiles[subProfileData.pubkey];
    if (body) {
      if (body.body) body.body.needUpdate = true;
      body.position.set(pos.x, pos.y, pos.z);
    } else {
      this.addProfile(
        {
          x: pos.x,
          y: pos.y,
          z: pos.z,
          profile: subProfileData,
        },
        false
      );
    }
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
    this.peerInstance.on('connection', (conn) => {
      this.connections.push(conn);
      conn.on('open', () => {
        conn.send({ type: 'newConnection', data: conn.peer });
        this.connections.forEach((c) => {
          if (c !== conn && c.open) {
            c.send({ type: 'newConnection', data: conn.peer });
          }
        });
        this.pushHudState(true);
      });

      conn.on('data', (data) => {
        this.reactToData(data);
        this.connections.forEach((c) => {
          if (c !== conn && c.open) {
            c.send(data);
          }
        });
      });

      conn.on('close', () => {
        this.connections = this.connections.filter((c) => c !== conn);
        this.pushHudState(true);
      });

      conn.on('error', (err) => {
        console.error('Peer connection error:', err);
      });
    });

    this.peerInstance.on('error', (err) => {
      console.error('PeerJS error:', err);
    });
  }

  handlePeerConn() {
    const conn = this.peerInstance.connect(this.serverId, { reliable: true });

    conn.on('open', () => {
      this.conn = conn;
      conn.send({ type: 'newConnection', data: conn.peer });
      this.pushHudState(true);
    });

    conn.on('data', (data) => {
      this.reactToData(data);
    });

    conn.on('close', () => {
      this.conn = null;
      this.pushHudState(true);
    });

    conn.on('error', (err) => {
      console.error('Peer connection error:', err);
    });

    this.peerInstance.on('error', (err) => {
      console.error('PeerJS error, falling back to hub:', err);
      this.serverId = this.peerId;
      if (conn) {
        try {
          conn.close();
        } catch {
          // ignore
        }
      }
      this.handleHubConn();
    });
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

  reactToData(msg) {
    if (!msg || typeof msg !== 'object') return;
    const data = msg.data;

    if (msg.type === 'movement' && data && data.pubkey !== this.nostrPubKey) {
      const existing = this.players[data.pubkey];
      if (existing) {
        if (existing.body) existing.body.needUpdate = true;
        existing.position.set(data.position.x, data.position.y, data.position.z);
        if (existing.body && data.velocity) {
          existing.body.setVelocity(data.velocity.x, data.velocity.y, data.velocity.z);
        }
      } else {
        const subProfileData = this.profileData[data.pubkey] || { pubkey: data.pubkey };
        this.addProfile(
          {
            x: data.position.x,
            y: data.position.y,
            z: data.position.z,
            profile: subProfileData,
          },
          true
        );
      }
    }

    if (msg.type === 'shoot' && data && msg.from !== this.nostrPubKey) {
      this.spawnProjectile({
        owner: 'peer',
        origin: new THREE.Vector3(data.origin.x, data.origin.y, data.origin.z),
        direction: new THREE.Vector3(data.direction.x, data.direction.y, data.direction.z).normalize(),
        speed: GAME_CONSTANTS.BULLET_SPEED,
        damage: GAME_CONSTANTS.ENEMY_BULLET_DAMAGE,
        lifetimeMs: GAME_CONSTANTS.BULLET_LIFETIME_MS,
      });
    }
  }

  spawnProjectile({ owner, origin, direction, speed, damage, lifetimeMs, sourceName = null }) {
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
    if (isPlayer || isBase) {
      this._tmpVecC.copy(origin).add(direction);
      mesh.lookAt(this._tmpVecC);
    }
    this.third.scene.add(mesh);

    const velocity = direction.clone().multiplyScalar(speed);
    this.projectiles.push({
      owner,
      sourceName,
      mesh,
      velocity,
      damage,
      expiresAt: performance.now() + lifetimeMs,
    });
  }

  spawnExplosion(position, color = 0xff9f1c, count = 14) {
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

  shoot() {
    if (!this.player || !this.third?.camera) return;
    const now = performance.now();
    if (now - this.lastFireTime < GAME_CONSTANTS.PLAYER_FIRE_COOLDOWN_MS) return;
    this.lastFireTime = now;

    const dir = new THREE.Vector3();
    this.third.camera.getWorldDirection(dir);
    dir.normalize();

    // Spawn slightly in front of the player ship so it never obscures the camera
    const origin = this.player.position.clone().addScaledVector(dir, 2.2);

    this.spawnProjectile({
      owner: 'player',
      origin,
      direction: dir,
      speed: GAME_CONSTANTS.BULLET_SPEED,
      damage: 1,
      lifetimeMs: GAME_CONSTANTS.BULLET_LIFETIME_MS,
    });

    if (this.nostrPubKey) {
      this.broadcastPeerMessage({
        type: 'shoot',
        from: this.nostrPubKey,
        data: {
          direction: { x: dir.x, y: dir.y, z: dir.z },
          origin: { x: origin.x, y: origin.y, z: origin.z },
        },
      });
    }
  }

  spawnAntimatter(bytesEvent) {
    if (!this.player) return;
    const angle = (bytesEvent[0] / 255) * Math.PI * 2;
    const dist = 60 + (bytesEvent[1] / 255) * 40;
    const origin = new THREE.Vector3(
      this.player.position.x + Math.cos(angle) * dist,
      this.player.position.y + ((bytesEvent[2] / 255) - 0.5) * 30,
      this.player.position.z + Math.sin(angle) * dist
    );

    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(2.2, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xff1e56, transparent: true, opacity: 0.88 })
    );
    mesh.position.copy(origin);
    this.third.scene.add(mesh);

    const dir = this.player.position.clone().sub(origin).normalize();
    this.hazards.push({
      type: 'antimatter',
      mesh,
      radius: 2.4,
      velocity: dir.multiplyScalar(22),
      expiresAt: performance.now() + GAME_CONSTANTS.ANTIMATTER_LIFETIME_MS,
    });
  }

  spawnBlackHole(bytesEvent) {
    if (this.hazards.filter((h) => h.type === 'blackhole').length >= 4) return;
    const pos = new THREE.Vector3(
      GAME_CONSTANTS.INITIAL_SPAWN_X + (bytesEvent[0] - 128) * 3.5,
      GAME_CONSTANTS.INITIAL_SPAWN_Y + (bytesEvent[4] - 128) * 2.5,
      GAME_CONSTANTS.INITIAL_SPAWN_Z + (bytesEvent[6] - 128) * 3.5
    );

    const group = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(12, 24, 24),
      new THREE.MeshBasicMaterial({ color: 0x05050a })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(18, 1.4, 12, 48),
      new THREE.MeshBasicMaterial({ color: 0x9b5de5, transparent: true, opacity: 0.78 })
    );
    ring.rotation.x = Math.PI / 2.2;

    // Faint outer gravity-well halo marking the start of the orbital pull zone
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(32, 0.35, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0x7c3aed, transparent: true, opacity: 0.22 })
    );
    halo.rotation.x = Math.PI / 2;

    group.add(core);
    group.add(ring);
    group.add(halo);
    group.position.copy(pos);
    this.third.scene.add(group);
    this.spinningObjects.push(ring);

    this.hazards.push({
      type: 'blackhole',
      mesh: group,
      radius: GAME_CONSTANTS.BLACKHOLE_EVENT_HORIZON,
      gravityRange: GAME_CONSTANTS.BLACKHOLE_GRAVITY_RANGE,
      velocity: new THREE.Vector3(),
      expiresAt: Infinity,
      lastWarnAt: 0,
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

    const player = new ExtendedObject3D();
    player.name = 'local_player';

    // Pivot group for responsive 3D pitch & bank/roll independent of physics box
    const shipPivot = new THREE.Group();
    player.add(shipPivot);
    this.shipPivot = shipPivot;

    // Ship model cleanly aligned straight forward along +Z (removed crooked +0.1 hack)
    const shipMesh = this.shipObj.scene.clone();
    shipMesh.scale.set(0.005, 0.005, 0.005);
    shipMesh.position.y = -0.35;
    shipMesh.rotateY(Math.PI);
    shipPivot.add(shipMesh);

    // Dual dynamic engine thruster plumes so thrust & boost are unmistakably visible
    this.thrusterPlumes = [];
    const plumeGeo = new THREE.ConeGeometry(0.14, 1.1, 10);
    plumeGeo.rotateX(-Math.PI / 2); // Point cone tip backward along -Z
    plumeGeo.translate(0, 0, -0.55); // Anchor base at thruster nozzle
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

    // Subtle forward nose heading line so you always see exactly where the ship points
    const guideGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -0.25, 1.15),
      new THREE.Vector3(0, -0.25, 5.2),
    ]);
    const guideMat = new THREE.LineBasicMaterial({
      color: 0x38f9d7,
      transparent: true,
      opacity: 0.35,
    });
    const headingLine = new THREE.Line(guideGeo, guideMat);
    shipPivot.add(headingLine);

    // Small glowing nose marker tip
    const noseTip = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 8, 8),
      new THREE.MeshBasicMaterial({
        color: 0x7df9ff,
        transparent: true,
        opacity: 0.7,
      })
    );
    noseTip.position.set(0, -0.25, 5.2);
    shipPivot.add(noseTip);

    // Nameplate positioned cleanly above ship so it never obscures the view ahead
    const nameTexture = new FLAT.TextTexture(this.playerName, { color: '#7df9ff' });
    const sprite3d = new FLAT.TextSprite(nameTexture);
    sprite3d.setScale(0.0022);
    sprite3d.position.y = 0.85;
    player.add(sprite3d);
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
    player.add(circle);
    this.playerAvatarCircle = circle;

    player.scale.set(0.7, 0.7, 0.7);
    this.player = player;

    this.third.add.existing(this.player);
    this.respawn(true);
    this.third.physics.add.existing(this.player, {
      shape: 'box',
      width: 1.5,
      height: 1.2,
      depth: 2,
    });
    this.player.body.setFriction(0.6);
    this.player.body.setAngularFactor(0, 0, 0);

    // Slightly elevated trailing camera gives a clear silhouette & forward view
    this.controls = new ThirdPersonControls(this.third.camera, this.player, {
      offset: new THREE.Vector3(0, 1.35, 0),
      targetRadius: 6.2,
    });
    this.controls.theta = 90;
    this.controls.phi = 14;
    if (this.third.camera.isPerspectiveCamera) {
      this.currentFov = this.third.camera.fov || 55;
    }
  }

  async refreshPlayerIdentity() {
    if (!this.player || !this.playerProfile) return;

    let content = {};
    if (this.playerProfile.content) {
      try {
        content = JSON.parse(this.playerProfile.content);
      } catch {
        content = {};
      }
    }

    this.playerName =
      content.display_name ||
      content.name ||
      shortNpub(this.playerProfile.pubkey);

    this.player.name = `player_${this.playerProfile.pubkey}`;

    // Replace nameplate texture
    if (this.playerNameSprite) {
      this.player.remove(this.playerNameSprite);
    }
    const nameTexture = new FLAT.TextTexture(this.playerName, { color: '#7df9ff' });
    const newSprite = new FLAT.TextSprite(nameTexture);
    newSprite.setScale(0.0022);
    newSprite.position.y = 0.85;
    this.player.add(newSprite);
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

  async addProfile(info, isPlayer) {
    const pubkey = info?.profile?.pubkey;
    if (!pubkey) return;
    if (!isPlayer && this.publickeys.has(pubkey)) return;
    if (!isPlayer) this.publickeys.add(pubkey);

    let content = {};
    if (info.profile.content) {
      try {
        content = JSON.parse(info.profile.content);
      } catch {
        content = {};
      }
    }

    const displayName = content.display_name || content.name || shortNpub(pubkey);
    const labelText = isPlayer ? displayName : `${displayName}'s base`;
    const texture = new FLAT.TextTexture(labelText, {
      color: isPlayer ? '#7df9ff' : '#a78bfa',
    });
    const sprite3d = new FLAT.TextSprite(texture);
    sprite3d.position.y = isPlayer ? 1.2 : 4.2;
    sprite3d.setScale(0.0024);

    let image = this.images[pubkey];
    if (!image) {
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin('anonymous');
      const picUrl = content.picture
        ? content.picture.replace('nostr.build/i/', 'image.nostr.build/')
        : makeBlockie(nip19.npubEncode(pubkey));
      try {
        image = await loader.loadAsync(picUrl);
      } catch {
        try {
          image = await loader.loadAsync(makeBlockie(pubkey));
        } catch {
          image = null;
        }
      }
      if (image) this.images[pubkey] = image;
    }

    const body = new ExtendedObject3D();
    body.userData = {
      pubkey,
      name: displayName,
      about: content.about || '',
      picture: content.picture
        ? content.picture.replace('nostr.build/i/', 'image.nostr.build/')
        : makeBlockie(nip19.npubEncode(pubkey)),
      website: content.website || '',
    };

    if (isPlayer) {
      const target = this.shipObj.scene.clone();
      target.scale.set(0.0035, 0.0035, 0.0035);
      target.position.y = -0.6;
      body.add(target);
    } else {
      const clonedStation = this.station.scene.clone();
      body.add(clonedStation);

      // Orbital defense ring showing active turret zone
      const defenseRingGeo = new THREE.TorusGeometry(6.2, 0.14, 8, 40);
      const defenseRingMat = new THREE.MeshBasicMaterial({
        color: 0xa78bfa,
        transparent: true,
        opacity: 0.42,
      });
      const defenseRing = new THREE.Mesh(defenseRingGeo, defenseRingMat);
      defenseRing.rotation.x = Math.PI / 2;
      body.add(defenseRing);

      body.userData.defenseRingMat = defenseRingMat;
      body.userData.fireCooldown = 0.6 + Math.random() * 0.8;
      body.userData.lastShotAt = 0;
    }

    if (image) {
      const mat = new THREE.SpriteMaterial({ map: image });
      const avatarSprite = new THREE.Sprite(mat);
      avatarSprite.position.y = isPlayer ? 0.45 : 3.2;
      const s = isPlayer ? 0.55 : 1.1;
      avatarSprite.scale.set(s, s, s);
      body.add(avatarSprite);
    }

    body.add(sprite3d);
    body.position.set(info.x, info.y, info.z);
    this.third.scene.add(body);

    if (isPlayer) {
      this.players[pubkey] = body;
    } else {
      this.profiles[pubkey] = body;
    }
  }

  addEnemy(eventOrId) {
    if (!this.player || !this.shipEnemyObj) return;

    const event =
      typeof eventOrId === 'string'
        ? { id: eventOrId, pubkey: '', content: 'Hostile interceptor detected!', created_at: Math.floor(Date.now() / 1000) }
        : eventOrId;

    const id = event.id || `enemy_${Date.now()}_${Math.random()}`;
    if (this.seenKind1Ids.has(id)) return;
    if (this.enemies.size >= GAME_CONSTANTS.ENEMY_MAX_COUNT) return;
    this.seenKind1Ids.add(id);

    // Spawn in a ring around the player so combat happens right where the player is!
    const theta = Math.random() * Math.PI * 2;
    const phi = (Math.random() - 0.5) * 0.9;
    const dist =
      GAME_CONSTANTS.ENEMY_SPAWN_MIN_DIST +
      Math.random() *
        (GAME_CONSTANTS.ENEMY_SPAWN_MAX_DIST - GAME_CONSTANTS.ENEMY_SPAWN_MIN_DIST);

    const spawnPos = new THREE.Vector3(
      this.player.position.x + Math.cos(theta) * Math.cos(phi) * dist,
      this.player.position.y + Math.sin(phi) * dist * 0.65,
      this.player.position.z + Math.sin(theta) * Math.cos(phi) * dist
    );

    const ship = new THREE.Group();
    const model = this.shipEnemyObj.scene.clone();
    model.scale.set(0.45, 0.45, 0.45);
    ship.add(model);

    // Glowing red hostile target ring so enemies are easy to track in space
    const ringGeo = new THREE.RingGeometry(2.6, 3.0, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff3b5c,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
    });
    const beaconRing = new THREE.Mesh(ringGeo, ringMat);
    ship.add(beaconRing);

    // Compact floating note tag
    const authorLabel = event.pubkey ? shortNpub(event.pubkey) : 'TEST-SHIP';
    const noteLabel = new FLAT.TextTexture(authorLabel, { color: '#ff8fa3' });
    const labelSprite = new FLAT.TextSprite(noteLabel);
    labelSprite.setScale(0.0042);
    labelSprite.position.y = 3.2;
    ship.add(labelSprite);

    ship.position.copy(spawnPos);
    ship.lookAt(this.player.position);
    this.third.scene.add(ship);

    const enemyData = {
      id,
      event,
      mesh: ship,
      beaconRing,
      ringMat,
      hp: GAME_CONSTANTS.ENEMY_HP,
      maxHp: GAME_CONSTANTS.ENEMY_HP,
      radius: 3.1,
      orbitDist: 18 + Math.random() * 14,
      strafeDir: Math.random() > 0.5 ? 1 : -1,
      fireCooldown: 1.4 + Math.random() * 1.6,
      hitFlashUntil: 0,
      expiresAt: performance.now() + GAME_CONSTANTS.ENEMY_LIFETIME_MS,
    };

    this.enemies.set(id, enemyData);

    // Push into recent Kind 1 feed
    this.recentNotes.unshift({
      id,
      pubkey: event.pubkey,
      author: authorLabel,
      content: truncateText(event.content || 'Kind 1 transmission', 68),
      createdAt: Date.now(),
    });
    if (this.recentNotes.length > 6) {
      this.recentNotes.length = 6;
    }
    this.pushHudState(true);
  }

  spawnTestWave(count = 3) {
    if (!this.ready || !this.player) return;
    const samples = [
      'Incoming bogey! Testing NostrSpace plasma cannons.',
      'Hostile Kind 1 scout locked onto your signature!',
      'Rogue note interceptor closing in—evade and fire!',
      'Decentralized dogfight engaged!',
    ];
    for (let i = 0; i < count; i += 1) {
      this.addEnemy({
        id: `test_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        pubkey: '',
        content: samples[i % samples.length],
        created_at: Math.floor(Date.now() / 1000),
      });
    }
    this.emitToast(`Spawned ${count} hostile scout ships!`, 'warning');
  }

  destroyEnemy(id, awardedKill = false) {
    const enemy = this.enemies.get(id);
    if (!enemy) return;

    if (awardedKill) {
      this.spawnExplosion(enemy.mesh.position, 0xff9f1c, 18);
      this.score += 100;
      this.kills += 1;
      this.emitToast('Hostile destroyed! +100 pts', 'success');
    }

    this.third.scene.remove(enemy.mesh);
    this.enemies.delete(id);
    this.pushHudState(true);
  }

  updateEnemies(dt, now) {
    if (!this.player) return;
    let nearest = null;

    for (const [id, enemy] of this.enemies.entries()) {
      if (now > enemy.expiresAt) {
        this.destroyEnemy(id, false);
        continue;
      }

      // Vector from enemy -> player
      const toPlayer = this._tmpVecA.copy(this.player.position).sub(enemy.mesh.position);
      const dist = toPlayer.length();
      if (nearest === null || dist < nearest) {
        nearest = dist;
      }

      if (dist > 0.01) {
        toPlayer.divideScalar(dist);
      }

      // Lateral strafe vector perpendicular to player line
      const strafe = this._tmpVecB.crossVectors(toPlayer, this._tmpUp);
      if (strafe.lengthSq() < 0.001) strafe.set(1, 0, 0);
      strafe.normalize().multiplyScalar(enemy.strafeDir);

      // Combine pursuit + strafing orbit so enemies actively follow & dogfight
      const desired = this._tmpDesired.set(0, 0, 0);
      if (dist > enemy.orbitDist + 5) {
        desired.addScaledVector(toPlayer, 1.0);
        desired.addScaledVector(strafe, 0.35);
      } else if (dist < enemy.orbitDist - 5) {
        desired.addScaledVector(toPlayer, -0.6);
        desired.addScaledVector(strafe, 0.9);
      } else {
        desired.addScaledVector(strafe, 1.0);
      }

      if (desired.lengthSq() > 0.001) {
        desired.normalize();
        const moveSpeed = GAME_CONSTANTS.ENEMY_SPEED * (dist > 70 ? 1.35 : 1.0);
        enemy.mesh.position.addScaledVector(desired, moveSpeed * dt);
      }

      // Face player smoothly and keep hostile beacon oriented toward camera
      enemy.mesh.lookAt(this.player.position);
      enemy.beaconRing.lookAt(this.third.camera.position);

      // Hit flash feedback
      if (now < enemy.hitFlashUntil) {
        enemy.ringMat.color.setHex(0xffffff);
        enemy.ringMat.opacity = 1.0;
      } else {
        enemy.ringMat.color.setHex(0xff3b5c);
        enemy.ringMat.opacity = 0.72;
      }

      // Direct collision with player
      if (dist < enemy.radius + 1.4) {
        this.damagePlayer(GAME_CONSTANTS.ENEMY_COLLISION_DAMAGE, 'enemy collision');
        // Knock enemy back so it doesn't chain-damage every frame
        enemy.mesh.position.addScaledVector(toPlayer, -12);
        this.spawnExplosion(this.player.position, 0xff5e78, 8);
      }

      // Active shooting toward player!
      enemy.fireCooldown -= dt;
      if (enemy.fireCooldown <= 0 && dist < GAME_CONSTANTS.ENEMY_FIRE_RANGE) {
        enemy.fireCooldown = 2.0 + Math.random() * 1.9;

        const shotDir = this._tmpVecC
          .copy(this.player.position)
          .sub(enemy.mesh.position)
          .normalize();

        // Slight random spread so skilled pilots can dodge
        shotDir.x += (Math.random() - 0.5) * 0.06;
        shotDir.y += (Math.random() - 0.5) * 0.06;
        shotDir.z += (Math.random() - 0.5) * 0.06;
        shotDir.normalize();

        const muzzlePos = enemy.mesh.position.clone().addScaledVector(shotDir, 2.5);
        this.spawnProjectile({
          owner: 'enemy',
          origin: muzzlePos,
          direction: shotDir,
          speed: GAME_CONSTANTS.ENEMY_BULLET_SPEED,
          damage: GAME_CONSTANTS.ENEMY_BULLET_DAMAGE,
          lifetimeMs: 3200,
        });
      }
    }

    this.nearestEnemyDist = nearest;
  }

  updateBases(dt, now) {
    if (this.enemies.size === 0) {
      // Gently return defense rings to idle state when no enemies are present
      for (const pubkey of Object.keys(this.profiles)) {
        const base = this.profiles[pubkey];
        const ringMat = base?.userData?.defenseRingMat;
        if (ringMat) {
          ringMat.color.setHex(0xa78bfa);
          ringMat.opacity = 0.35;
        }
      }
      return;
    }

    const rangeSq = GAME_CONSTANTS.BASE_DEFENSE_RANGE * GAME_CONSTANTS.BASE_DEFENSE_RANGE;

    for (const pubkey of Object.keys(this.profiles)) {
      const base = this.profiles[pubkey];
      if (!base) continue;

      const data = base.userData || {};
      const ringMat = data.defenseRingMat;

      // Find nearest enemy inside this base's defense perimeter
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

      data.fireCooldown = (data.fireCooldown ?? 0.5) - dt;
      if (data.fireCooldown <= 0) {
        data.fireCooldown = GAME_CONSTANTS.BASE_FIRE_COOLDOWN_MS / 1000;
        data.lastShotAt = now;

        const muzzlePos = new THREE.Vector3(
          base.position.x,
          base.position.y + 1.8,
          base.position.z
        );
        const shotDir = this._tmpVecA
          .copy(target.mesh.position)
          .sub(muzzlePos)
          .normalize();

        this.spawnProjectile({
          owner: 'base',
          sourceName: data.name || 'Base',
          origin: muzzlePos.addScaledVector(shotDir, 2.2),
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

      p.mesh.position.addScaledVector(p.velocity, dt);

      if (p.owner === 'player' || p.owner === 'base') {
        let hit = false;
        const fromBase = p.owner === 'base';
        for (const [id, enemy] of this.enemies.entries()) {
          if (p.mesh.position.distanceToSquared(enemy.mesh.position) <= enemy.radius * enemy.radius) {
            hit = true;
            enemy.hp -= p.damage;
            enemy.hitFlashUntil = now + 110;
            if (!fromBase) {
              this.hitMarkerAt = Date.now();
            }
            this.spawnExplosion(p.mesh.position, fromBase ? 0xc084fc : 0x38f9d7, 6);

            if (enemy.hp <= 0) {
              if (fromBase) {
                this.spawnExplosion(enemy.mesh.position, 0xc084fc, 16);
                this.score += 50;
                this.kills += 1;
                this.emitToast(`${p.sourceName}'s base destroyed a hostile! +50 pts`, 'success');
                this.third.scene.remove(enemy.mesh);
                this.enemies.delete(id);
                this.pushHudState(true);
              } else {
                this.destroyEnemy(id, true);
              }
            } else if (!fromBase) {
              this.score += 15;
              this.pushHudState(true);
            }
            break;
          }
        }
        if (hit) {
          this.third.scene.remove(p.mesh);
          this.projectiles.splice(i, 1);
        }
      } else if (this.player) {
        // Enemy or remote peer bolt hitting player
        if (p.mesh.position.distanceToSquared(this.player.position) <= 2.3 * 2.3) {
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
      pt.mesh.scale.setScalar(pt.spin ? 0.5 + ratio * 0.9 : ratio * 1.4);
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
        continue;
      }

      h.mesh.position.addScaledVector(h.velocity, dt);
      const dist = h.mesh.position.distanceTo(this.player.position);
      if (dist < h.radius + 1.1) {
        this.damagePlayer(35, 'Antimatter');
        this.spawnExplosion(h.mesh.position, 0xff1e56, 14);
        this.third.scene.remove(h.mesh);
        this.hazards.splice(i, 1);
      }
    }

    if (blackHoles.length === 0) return;

    const pullStrength = GAME_CONSTANTS.BLACKHOLE_PULL_STRENGTH;
    const orbitSwirl = GAME_CONSTANTS.BLACKHOLE_ORBIT_SWIRL;

    for (const bh of blackHoles) {
      const bhPos = bh.mesh.position;
      const horizon = bh.radius;
      const range = bh.gravityRange || GAME_CONSTANTS.BLACKHOLE_GRAVITY_RANGE;
      const rangeSq = range * range;

      // 1) Pull player into orbital swirl; touching the black sphere destroys player immediately
      if (!this.isRespawning && this.player.body) {
        const toBh = this._tmpVecA.copy(bhPos).sub(this.player.position);
        const distSq = toBh.lengthSq();
        const playerHitR = horizon + 1.1;
        if (distSq <= playerHitR * playerHitR) {
          this.damagePlayer(this.maxHp, 'a Black Hole Event Horizon', true);
        } else if (distSq < rangeSq && distSq > 0.01) {
          const dist = Math.sqrt(distSq);
          const falloff = Math.pow(1 - dist / range, 1.35);
          toBh.divideScalar(dist);

          // Tangential orbit direction around vertical axis
          const tangent = this._tmpVecB.crossVectors(toBh, this._tmpUp);
          if (tangent.lengthSq() < 0.0001) tangent.set(1, 0, 0);
          tangent.normalize();

          const ammoVel = this.player.body.ammo.getLinearVelocity();
          this._tmpVel.set(ammoVel.x(), ammoVel.y(), ammoVel.z());
          this._tmpVel.addScaledVector(toBh, pullStrength * falloff * dt);
          this._tmpVel.addScaledVector(tangent, orbitSwirl * falloff * dt);
          this.player.body.setVelocity(this._tmpVel.x, this._tmpVel.y, this._tmpVel.z);

          if (dist < horizon * 2.6 && now - (bh.lastWarnAt || 0) > 3500) {
            bh.lastWarnAt = now;
            this.emitToast('Warning: Black Hole gravity well! Boost [Shift] to escape!', 'warning');
          }
        }
      }

      // 2) Pull nearby enemy ships into orbit & destroy them on touching the black sphere
      for (const [id, enemy] of this.enemies.entries()) {
        const toBh = this._tmpVecA.copy(bhPos).sub(enemy.mesh.position);
        const distSq = toBh.lengthSq();
        const enemyHitR = horizon + enemy.radius;
        if (distSq <= enemyHitR * enemyHitR) {
          this.spawnExplosion(enemy.mesh.position, 0x9b5de5, 18);
          this.score += 75;
          this.kills += 1;
          this.emitToast('Hostile crossed Event Horizon! +75 pts', 'success');
          this.third.scene.remove(enemy.mesh);
          this.enemies.delete(id);
          this.pushHudState(true);
        } else if (distSq < rangeSq && distSq > 0.01) {
          const dist = Math.sqrt(distSq);
          const falloff = Math.pow(1 - dist / range, 1.25);
          toBh.divideScalar(dist);
          const tangent = this._tmpVecB.crossVectors(toBh, this._tmpUp);
          if (tangent.lengthSq() < 0.0001) tangent.set(1, 0, 0);
          tangent.normalize();
          enemy.mesh.position.addScaledVector(toBh, pullStrength * 1.15 * falloff * dt);
          enemy.mesh.position.addScaledVector(tangent, orbitSwirl * 1.25 * falloff * dt);
        }
      }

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

      // 4) Pull antimatter orbs into orbit & destroy them on touching the black sphere
      for (let k = this.hazards.length - 1; k >= 0; k -= 1) {
        const orb = this.hazards[k];
        if (orb.type !== 'antimatter') continue;
        const toBh = this._tmpVecA.copy(bhPos).sub(orb.mesh.position);
        const distSq = toBh.lengthSq();
        const orbHitR = horizon + orb.radius;
        if (distSq <= orbHitR * orbHitR) {
          this.spawnExplosion(orb.mesh.position, 0xff1e56, 12);
          this.third.scene.remove(orb.mesh);
          this.hazards.splice(k, 1);
        } else if (distSq < rangeSq && distSq > 0.01) {
          const dist = Math.sqrt(distSq);
          const falloff = Math.pow(1 - dist / range, 1.3);
          toBh.divideScalar(dist);
          const tangent = this._tmpVecB.crossVectors(toBh, this._tmpUp);
          if (tangent.lengthSq() < 0.0001) tangent.set(1, 0, 0);
          tangent.normalize();
          orb.velocity.addScaledVector(toBh, pullStrength * 1.4 * falloff * dt);
          orb.velocity.addScaledVector(tangent, orbitSwirl * 1.2 * falloff * dt);
        }
      }

      // 5) Pull nearby bases into slow orbit & destroy them on touching the black sphere
      const baseHitR = horizon + 3.0;
      for (const pubkey of Object.keys(this.profiles)) {
        const base = this.profiles[pubkey];
        if (!base) continue;
        const toBh = this._tmpVecA.copy(bhPos).sub(base.position);
        const distSq = toBh.lengthSq();
        if (distSq <= baseHitR * baseHitR) {
          const baseName = base.userData?.name || shortNpub(pubkey);
          this.spawnExplosion(base.position, 0xc084fc, 24);
          this.emitToast(`${baseName}'s base was swallowed by a Black Hole!`, 'warning');
          this.third.scene.remove(base);
          delete this.profiles[pubkey];
          if (this.nearestBase?.pubkey === pubkey) {
            this.nearestBase = null;
          }
          this.pushHudState(true);
        } else if (distSq < rangeSq && distSq > 0.01) {
          const dist = Math.sqrt(distSq);
          const falloff = Math.pow(1 - dist / range, 1.4);
          toBh.divideScalar(dist);
          const tangent = this._tmpVecB.crossVectors(toBh, this._tmpUp);
          if (tangent.lengthSq() < 0.0001) tangent.set(1, 0, 0);
          tangent.normalize();
          base.position.addScaledVector(toBh, pullStrength * 0.45 * falloff * dt);
          base.position.addScaledVector(tangent, orbitSwirl * 0.65 * falloff * dt);
        }
      }
    }
  }

  updateNearestBase() {
    if (!this.player) return;
    let closest = null;
    let minDist = 14;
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

  async occupy() {
    if (!this.nostrPubKey || this.occupying) return;
    this.occupying = true;
    try {
      const pos = {
        x: Math.round(this.player.position.x * 100) / 100,
        y: Math.round((this.player.position.y - 3.5) * 100) / 100,
        z: Math.round(this.player.position.z * 100) / 100,
      };
      const event = {
        kind: NOSTR_CONSTANTS.KIND_CUSTOM_APP_DATA,
        pubkey: this.nostrPubKey,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['d', 'NostrSpacePosition'],
          ['t', NOSTR_CONSTANTS.NOSTR_SPACE_TAG],
          [NOSTR_CONSTANTS.NOSTR_SPACE_POSITION_TAG, JSON.stringify(pos)],
        ],
        content: `Claimed sector (${pos.x}, ${pos.y}, ${pos.z})`,
      };
      const signed = await this.signEvent(event);
      await this.publishToPool(signed);
      this.emitToast(`Sector occupied at (${Math.round(pos.x)}, ${Math.round(pos.y)}, ${Math.round(pos.z)})!`, 'success');
    } catch (err) {
      console.error('Occupy failed:', err);
      this.emitToast('Failed to publish base position.', 'error');
    } finally {
      this.occupying = false;
    }
  }

  setPlayerPos() {
    if (!this.nostrPubKey || !this.player?.body) return;
    const vel = this.player.body.velocity;
    this.broadcastPeerMessage({
      type: 'movement',
      data: {
        pubkey: this.nostrPubKey,
        position: {
          x: this.player.position.x,
          y: this.player.position.y,
          z: this.player.position.z,
        },
        velocity: { x: vel.x, y: vel.y, z: vel.z },
      },
    });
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
    const dt = Math.min((delta || 16) / 1000, 0.05);
    const now = performance.now();

    if (this.player && this.player.body && this.controls && this.keys) {
      // Dramatic death sequence & delayed respawn countdown
      if (this.isRespawning) {
        this.respawnTimer -= dt;
        // Gently orbit & pull camera back so player sees the ship destruction
        this.controls.targetRadius = THREE.MathUtils.lerp(
          this.controls.targetRadius,
          12.5,
          Math.min(1, dt * 2.5)
        );
        this.controls.update(dt * 12, 0);
        this.player.body.setVelocity(0, 0, 0);
        this.player.body.setAngularVelocity(0, 0, 0);
        if (this.respawnTimer <= 0) {
          this.respawn(true);
        }
        this.updateEnemies(dt, now);
        this.updateBases(dt, now);
        this.updateProjectiles(dt, now);
        this.updateParticles(dt);
        this.updateHazards(dt, now);
        this.pushHudState(false);
        this.spinGltfModels();
        return;
      }

      const turnInput = this.moveRight;
      // Camera controls
      this.controls.update(this.moveRight * 1.9, -this.moveTop * 1.9);
      if (!isTouchDevice) {
        this.moveRight = 0;
        this.moveTop = 0;
      }

      // Camera forward direction in full 3D
      const camDir = this.third.camera.getWorldDirection(this._tmpForward).normalize();
      // Keep physics box upright and non-spinning; shipPivot handles exact 3D orientation
      this.player.body.setAngularVelocity(0, 0, 0);

      // 3D Flight movement
      const right = this._tmpRight.crossVectors(camDir, this._tmpUp);
      if (right.lengthSq() < 0.0001) {
        right.setFromMatrixColumn(this.third.camera.matrixWorld, 0);
      }
      right.normalize();
      const desired = this._tmpDesired.set(0, 0, 0);
      let strafeInput = 0;

      if (this.keys.w.isDown || this.keys.up.isDown || this.move) {
        desired.add(camDir);
      }
      if (this.keys.s.isDown || this.keys.down.isDown) {
        desired.sub(camDir);
      }
      if (this.keys.a.isDown || this.keys.left.isDown) {
        desired.sub(right);
        strafeInput -= 1;
      }
      if (this.keys.d.isDown || this.keys.right.isDown) {
        desired.add(right);
        strafeInput += 1;
      }

      const boosting =
        this.keys.shift.isDown && desired.lengthSq() > 0 && this.boostEnergy > 1;
      this.isBoosting = boosting;
      if (boosting) {
        this.boostEnergy = Math.max(0, this.boostEnergy - dt * 36);
      } else {
        this.boostEnergy = Math.min(100, this.boostEnergy + dt * 22);
      }

      const baseSpeed = GAME_CONSTANTS.PLAYER_SPEED * this.speedMultiplier;
      const targetSpeed = boosting
        ? baseSpeed * GAME_CONSTANTS.PLAYER_BOOST_MULTIPLIER
        : baseSpeed;

      const ammoVel = this.player.body.ammo.getLinearVelocity();
      this._tmpVel.set(ammoVel.x(), ammoVel.y(), ammoVel.z());

      if (desired.lengthSq() > 0.01) {
        desired.normalize().multiplyScalar(targetSpeed);
        this._tmpVel.lerp(desired, Math.min(1, dt * 7));
      } else {
        // Gentle space damping so braking feels responsive
        this._tmpVel.multiplyScalar(Math.pow(0.18, dt));
      }

      this.player.body.setVelocity(this._tmpVel.x, this._tmpVel.y, this._tmpVel.z);
      this.playerSpeedDisplay = this._tmpVel.length();

      // Exact 3D quaternion orientation: ship nose (+Z) points directly along camDir (up/down/left/right)
      if (this.shipPivot) {
        const rightBasis = this._tmpVecA.crossVectors(this._tmpUp, camDir);
        if (rightBasis.lengthSq() < 0.0001) {
          rightBasis.setFromMatrixColumn(this.third.camera.matrixWorld, 0).negate();
        }
        rightBasis.normalize();
        const upBasis = this._tmpVecB.crossVectors(camDir, rightBasis).normalize();
        this._tmpMatrix.makeBasis(rightBasis, upBasis, camDir);
        this._tmpQuat.setFromRotationMatrix(this._tmpMatrix);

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
      }

      // Dynamic engine thruster plumes scaling with speed & boost
      const speedRatio = THREE.MathUtils.clamp(this.playerSpeedDisplay / baseSpeed, 0, 2.2);
      if (this.thrusterPlumes.length > 0) {
        const flicker = 0.9 + Math.random() * 0.25;
        const plumeLength = (0.35 + speedRatio * 1.1) * (boosting ? 1.55 : 1.0) * flicker;
        const plumeWidth = boosting ? 1.35 : 0.85 + speedRatio * 0.2;
        const plumeColor = boosting ? 0x7df9ff : desired.lengthSq() > 0.01 ? 0x38f9d7 : 0x0ea5e9;
        for (let i = 0; i < this.thrusterPlumes.length; i += 1) {
          const p = this.thrusterPlumes[i];
          p.mesh.scale.set(plumeWidth, plumeWidth, plumeLength);
          p.mat.color.setHex(plumeColor);
          p.mat.opacity = boosting ? 0.95 : THREE.MathUtils.clamp(0.35 + speedRatio * 0.45, 0.3, 0.88);
        }
      }

      // Subtle thruster wake trail behind ship while moving
      if (this.playerSpeedDisplay > 4 && now - this.lastTrailTime > (boosting ? 28 : 65)) {
        this.lastTrailTime = now;
        const trailPos = this._tmpVecB
          .copy(this.player.position)
          .addScaledVector(camDir, -1.1);
        const trailMat = new THREE.MeshBasicMaterial({
          color: boosting ? 0x7df9ff : 0x38f9d7,
          transparent: true,
          opacity: boosting ? 0.75 : 0.4,
        });
        const trailMesh = new THREE.Mesh(this._particleGeo, trailMat);
        trailMesh.position.copy(trailPos);
        const s = boosting ? 0.55 : 0.32;
        trailMesh.scale.setScalar(s);
        this.third.scene.add(trailMesh);
        this.particles.push({
          mesh: trailMesh,
          mat: trailMat,
          velocity: this._tmpVecC.copy(camDir).multiplyScalar(-3).clone(),
          life: boosting ? 0.45 : 0.3,
          maxLife: boosting ? 0.45 : 0.3,
        });
      }

      // Smooth dynamic camera FOV for crisp sense of speed & boost
      if (this.third.camera.isPerspectiveCamera) {
        const targetFov = boosting ? 68 : 55 + Math.min(speedRatio * 4.5, 5);
        if (Math.abs(this.third.camera.fov - targetFov) > 0.05) {
          this.third.camera.fov = THREE.MathUtils.lerp(
            this.third.camera.fov,
            targetFov,
            Math.min(1, dt * 6)
          );
          this.third.camera.updateProjectionMatrix();
        }
      }

      // Keep skybox & starfield centered around player
      if (this.skybox) {
        this.skybox.position.copy(this.player.position);
      }
      this.updateStarfield();

      // Shooting (works immediately for Guest Pilots too!)
      if (this.keys.f.isDown || this.keys.space.isDown) {
        this.shoot();
      }

      // Connect Nostr
      if (this.keys.c.isDown && !this.connecting && !this.connected) {
        this.connect();
      }

      // Spawn local test wave
      if (Phaser.Input.Keyboard.JustDown(this.keys.x)) {
        this.spawnTestWave(3);
      }

      // Occupy sector
      if (Phaser.Input.Keyboard.JustDown(this.keys.o) && this.connected) {
        this.occupy();
      }

      // Inspect nearby Nostr base (opens orbital station telemetry modal)
      if (Phaser.Input.Keyboard.JustDown(this.keys.e) && this.nearestBase) {
        this.inspectNearestBase();
      }

      // Taproot assets
      if (Phaser.Input.Keyboard.JustDown(this.keys.t) && this.connected && !this.fetchingAssets) {
        if (!this.lnc?.isConnected) {
          this.connectLNC();
        } else {
          this.fetchAssetsLNC();
        }
      }

      // Lightning tip
      if (Phaser.Input.Keyboard.JustDown(this.keys.k) && !this.keysending) {
        this.keysending = true;
        this.keysend();
      }

      // Sync player position to peers
      if (
        this.connected &&
        (this.conn || this.connections.length > 0) &&
        now - this.lastMoveSyncTime > 250
      ) {
        this.lastMoveSyncTime = now;
        this.setPlayerPos();
      }

      // Combat updates
      this.updateEnemies(dt, now);
      this.updateBases(dt, now);
      this.updateProjectiles(dt, now);
      this.updateParticles(dt);
      this.updateHazards(dt, now);
      this.updateNearestBase();
      this.pushHudState(false);
    }

    this.spinGltfModels();
  }

  spinGltfModels() {
    for (let i = 0; i < this.spinningObjects.length; i += 1) {
      this.spinningObjects[i].rotation.z += 0.01;
    }
  }
}
