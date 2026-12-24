// Game-specific constants
export const GAME_CONSTANTS = {
    PLAYER_SPEED: 24,
    PLAYER_BOOST_MULTIPLIER: 3.0,
    PLAYER_MAX_HP: 100,
    PLAYER_RESPAWN_INVULN_MS: 2000,
    PLAYER_FIRE_COOLDOWN_MS: 220,
    BULLET_SPEED: 145,
    BULLET_FORCE: 8,
    BULLET_LIFETIME_MS: 2200,
    ENEMY_BULLET_SPEED: 58,
    ENEMY_BULLET_DAMAGE: 12,
    ENEMY_COLLISION_DAMAGE: 18,
    ENEMY_HP: 3,
    ENEMY_MAX_COUNT: 12,
    ENEMY_SPEED: 15,
    ENEMY_PATROL_SPEED: 10,
    ENEMY_DETECT_RANGE: 90, // first pilot inside this range gets locked
    ENEMY_LOSE_RANGE: 120, // a lock breaks after ENEMY_LOSE_MS beyond this range
    ENEMY_LOSE_MS: 2500,
    ENEMY_FIRE_RANGE: 80,
    ENEMY_SPAWN_MIN_DIST: 105,
    ENEMY_SPAWN_MAX_DIST: 165,
    ENEMY_LIFETIME_MS: 180000,
    ENEMY_SYNC_MS: 100,
    PLAYER_SYNC_MS: 100,
    PLAYER_STALE_MS: 5000,
    HOST_SILENCE_MS: 4000, // clients run enemies themselves if the host goes quiet
    RADAR_RANGE: 480,
    WORLD_RADIUS: 2100,
    WORLD_EDGE_ZONE: 340, // space starts stretching this far from the rim
    ENEMY_FORCE: 0.08,
    BASE_RADIUS: 2.6,
    PLAYER_RADIUS: 0.38,
    ENEMY_RADIUS: 1.5,
    BASE_DEFENSE_RANGE: 95,
    BASE_FIRE_COOLDOWN_MS: 1400,
    BASE_BULLET_SPEED: 92,
    BASE_BULLET_DAMAGE: 1,
    BLACKHOLE_GRAVITY_RANGE: 200,
    BLACKHOLE_EVENT_HORIZON: 32,
    BLACKHOLE_PULL_STRENGTH: 34,
    BLACKHOLE_ORBIT_SWIRL: 24,
    INITIAL_SPAWN_X: 700,
    INITIAL_SPAWN_Y: 400,
    INITIAL_SPAWN_Z: 400,
    SKYBOX_RADIUS: 1000,
    MAX_PROFILES: 60,
    MAX_LOBBY_PLAYERS: 20,
    PEER_MSG_MOVEMENT: "movement",
    PEER_MSG_SHOOT: "shoot",
    PEER_MSG_NEW_CONNECTION: "newConnection",
  };
  
  // Nostr-specific constants
  export const NOSTR_CONSTANTS = {
    RELAYS: [
      'wss://relay.damus.io',
      'wss://relay.primal.net',
      'wss://nos.lol',
      'wss://relay.snort.social'
    ],
    NOSTR_SPACE_ROOT_EVENT_ID: '6afddc25a8ed486b0c1e6e556077a9eef3e0d7236014b891495ae20d557a2346',
    KIND_ENTERED_GAME: 42,
    KIND_SHORT_TEXT_NOTE: 1,
    KIND_METADATA_PROFILE: 0,
    KIND_REPORT: 1984,
    KIND_ZAP_RECEIPT: 9735,
    KIND_LONG_FORM: 30023,
    KIND_CUSTOM_APP_DATA: 30078,
    NOSTR_SPACE_TAG: 'nostr-space',
    NOSTR_SPACE_LOBBY_TAG: 'nostr-space-lobby',
    NOSTR_SPACE_POSITION_TAG: 'nostr-space-position',
    NOSTR_SPACE_BASE_TAG: 'nostr-space-base', // deck and modules, inside the claim event
    NOSTR_SPACE_PLANET_BASE_D: 'NostrSpacePlanetBase',
    NOSTR_SPACE_PLANET_TAG: 'nostr-space-planet',
    NOSTR_SPACE_PLANET_DIR_TAG: 'nostr-space-planet-dir',
    NOSTR_SPACE_MOVEMENT_TAG: 'nostr-space-movement', // If ephemeral events are re-enabled
    NOSTR_SPACE_SHOOT_TAG: 'nostr-space-shoot', // If ephemeral events are re-enabled
    NOSTR_ASSETS_PUBKEY: '6c0fde2a3b2e481e21bdf09b377e0c3e5391bf0353db06ab37c88945a8a77402', // Keep if LNC still checks this, otherwise remove
    KEYSEND_LNURL: "LNURL1DP68GURN8GHJ7EM9W3SKCCNE9E3K7MF0D3H82UNVWQHKC6TWVAJHY6TWVAMKZAR9WFNXZMRVXGENQWP4MJMXA4",
  };
  
  export const TEXTURE_PATHS = {
    SHIP: '/assets/gltf/ship/scene.gltf',
    STATION: '/assets/gltf/station/scene.gltf',
    ENEMY_SHIP: '/assets/gltf/ship_notes/scene.gltf',
    SPACE_SKYBOX: '/img/space.png',
    DEFAULT_PROFILE_PIC: "https://image.nostr.build/nostr.build_a3bc5db060142c8c49b9cc40d2024b1ac8e602c44bb68ea2d81a85a1135211dc.jpg"
  };