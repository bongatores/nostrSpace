# NostrSpace

**A 3D universe where all places can be yours.** Explore a 3D world shaped by Nostr events, land on living spherical planets, build orbital bases, and fight alongside other pilots in real-time!

NostrSpace transforms decentralized Nostr activity into a playable 3D sector powered by Three.js, Phaser/Enable3D, and PeerJS.

## Key Features

### Nostr-Driven World Generation
- **Profiles (Kind 0):** Each Nostr profile (`npub`) creates an orbital base station in 3D space—using a custom procedural 3D aerospace model—with automatic turret defenses.
- **Short Text Notes (Kind 1):** Spawn hostile interceptor ships (custom procedural 3D aerospace models) that patrol the sector, lock onto the first pilot in sensor range, flank, evade, and search if you escape. Above planets, enemies hold safe orbit (`radius + 22`) and fire downward at grounded pilots.
- **Planetary Wildlife (Kind 30023, Kind 1984 & Kind 9735):** Dedicated low-volume Nostr events populate planetary surfaces with biome-specific procedural 3D fauna across all 7 biomes (with spawn & post-kill cooldowns so cleared areas stay calm):
  - **Kind 1984 (Reports):** Spawn hostile predators that pursue nearby pilots and deal melee damage.
  - **Kind 30023 (Long-Form Articles):** Spawn passive grazers that roam the terrain.
  - **Kind 9735 (Zaps):** Spawn rare golden creatures with an emissive aura and higher alloy rewards.
  - All creatures—passive, golden, and hostile—can be targeted with your blaster to salvage alloy and score points.
- **Claimed Space & Planetary Bases (Kind 30078):** Claim space ahead of your ship to place or move your orbital space base (`nostr-space-position` / `nostr-space-base`), and claim ground on any planet to build or relocate an independent planetary outpost (`d: 'NostrSpacePlanetBase'`).
- **Peer Discovery (Kind 42):** Coordinates PeerJS multiplayer hub discovery via the NostrChat channel (`nostr-space`).

### 3-Arm Spiral Galaxy, Singularities & Distant Galaxies
- **Living Spiral Galaxy:** A deterministic 3-arm grand spiral galaxy (`WORLD_RADIUS = 2100`) with 2,100 swirling stars, volumetric nebula clouds, and 14 spectral star systems (`O`, `B`, `G`, `K`, `M`, `P`) with glowing coronas, orbital rings, omnidirectional 3D radial gravity wells, intense stellar heat zones that damage your hull up close, and fatal star collisions.
- **Galactic Core & Rogue Black Holes:** Permanent cosmic singularities anchor the galaxy — the supermassive **Cypher Core** at the galactic center and three rogue black holes (**Erebus Singularity**, **Vesper Rift**, and **Relay Maw**) in the spiral gaps. Each features a swirling relativistic accretion disk (radiating intense accretion heat that damages nearby hulls), billboarded gravitational lensing with an Einstein photon ring, Keplerian captured stellar streams, and gravity wells that pull ships, enemies, projectiles, and unclaimed bases into orbit and destroy anything crossing the event horizon.
- **Distant Galaxies Background:** A procedural deep-space sky dome with multi-scale twinkling stars, a cosmic dust band, and 24 tilted distant extragalactic objects (logarithmic spirals, barred spirals, edge-on disk galaxies with dark dust lanes, and golden ellipticals) hanging across the horizon.

### Spherical Planets (`nostrPlanet`-style)
**56 walkable planets** across **7 distinct biomes** (Meadow, Rust, Glacier, Volcanic, Amethyst, Oceanic, and Desert) actively orbit the galaxy's **14 spectral star systems** and rotate on unique axes for real-time day/night cycles—four worlds per system, complete with procedural 3D noise terrain, ridged mountains, oceans (or glowing magma seas on volcanic worlds), parent-star-aligned Fresnel atmospheres, inner day/twilight/night atmospheric sky domes (letting you feel inside the atmosphere while still seeing the galaxy's stars, sibling planets, and distant galaxies overhead), planetary rings, orbiting clouds, trees, rocks, crystals, and realistic inverse-square radial gravity. The starting **Solis Prime** system features:
- **Orunia** (Meadow biome, `1.00g` gravity) — right near the initial spawn sector.
- **Veldor** (Rust biome, `1.15g` gravity, taller mountain ridges).
- **Lumwen** (Glacier biome, `0.78g` low gravity).
- Plus **Pyraxis** and 52 other worlds scattered across the remaining 13 star systems.

Fly through the atmosphere to experience **atmospheric re-entry** visuals as you descend toward a world—your ship's **retractable landing gear deploys automatically** in the atmosphere—then touch down gently on the surface and press **`B`** to exit your ship on foot beside your parked craft (or press **`R` / `W`** to lift off again without leaving the cockpit). Player ships, enemy interceptors, and orbital bases all use custom procedural 3D aerospace models. Walk around the entire globe with great-circle movement (or stand still and watch the sun rise and set as your planet rotates), wade across lakes, jump under each planet's true gravity, and aim skyward with your blaster (`F` or left-click) to fight orbiting enemy ships or hunt planetary wildlife for alloy. When you are ready to fly again, walk back to your parked ship and press **`B`** (proximity-to-ship boarding) to climb aboard and lift off.

### Solid Physics & Combat
- **Base, Enemy, Ship & Projectile Collisions:** Stations, enemy ships, and the player ship all have solid collision physics (`physics.js`) so ships bounce and slide off hulls instead of passing through them. Crashing directly into an asteroid or star is fatal.
- **Enemy Separation:** Hostile ships separate physically from each other and from the player ship with impulse exchange.
- **Shield Feedback:** Bolts and hard ship impacts spark against orbital defense rings without damaging a base from its own turrets.
- **Orbiting Asteroids & Mining:** Asteroids orbit stars and black holes across the galaxy and shatter on colliding with each other, planets, stars, or black holes. Shoot them to salvage alloy for turret upgrades—just don't collide with them.

### Walkable Orbiting Bases & Planetary Bases
- **Orbital Space Bases:** Orbital bases revolve in non-crossing orbital shells around their nearest planet, star, or black hole, spaced cleanly outside planetary atmospheres and landing zones. Fly near any base and press **`B`** to go inside. Inside your own base, spend salvaged alloy at the six window consoles to build and upgrade turrets up to level 3. Turret layouts are stored in your Nostr claim event (`Kind 30078`, tag `'nostr-space-base'`), so every pilot sees them. Alloy is stored locally in your browser.
- **Planetary Bases:** Every pilot can also build an independent planetary outpost (`Kind 30078`, `d: 'NostrSpacePlanetBase'`) on any walkable planet without replacing their orbital space base. Press **`O`** while walking on a planet surface to build or relocate your planetary base at your current spot, and press **`U`** when standing near your outpost to spend alloy upgrading its surface defense turrets (which automatically defend against **both** hostile surface wildlife and enemy ships in the sky). You can also press **`E`** near any planetary base to enter its cupola and fire the **first-person mounted machine gun**.
- **Smart Planetary / Space Respawn:** If you are destroyed while fighting on a planet (or in space), respawn routes intelligently—returning you to your planetary base if you have one on that world, or to your orbital space base / nearest safe sector when in space.

### Real-Time 20-Player Lobbies & Multiplayer
- **Menu-First Lobby System:** Create your own named lobby (up to **20 pilots**), join a friend's lobby via shareable `#/?lobby=<id>` invite link or code, or pick any live public lobby announced across Nostr relays (`Kind 42`, `#t: nostr-space-lobby`).
- **Always-Nostr Identity:** Every pilot enters with a cryptographic Nostr `pubkey` / `npub`—via `window.nostr` browser extension or an automatic persistent local keypair with custom callsign.
- **Host-Authoritative World Sync:** Planet orbits, spins, and join-near-host spawns synchronize directly from the host so all pilots share the exact same galaxy.
- **Full Space & Surface Sync:** Remote pilots appear as spaceships in flight and as animated astronauts beside their parked ships on planetary surfaces, with a live **Pilots in Lobby** distance list and planet-oriented radar.
- **Dynamic Host Authority:** The host simulates enemies and streams snapshots to all pilots; if the host goes silent or leaves, clients seamlessly transition to hosting their own sector.

### The Rim & Tactical HUD
- **Spacetime Rim:** The universe is a sphere (`WORLD_RADIUS = 2100`). Near the edge, space stretches and slows you down so you never quite reach the boundary.
- **3D Plane Radar:** Displays nearby bases, your home base, nearby planets (color-coded, or the nearest world if none are in range), spectral star systems, asteroids, core and rogue black holes (with gravity-well rings), remote pilots, and hostile ships (highlighting those locked onto you).
- **Atmosphere & Ground Telemetry:** Shows planet name, gravity (`g`), atmosphere/gravity-well status, and altitude when approaching or walking on a world.

## Technologies

- **React 19** + **Vite 7** + **Tailwind CSS 4**
- **Three.js** + **Phaser 3** + **@enable3d/phaser-extension** (3D rendering & Ammo.js physics)
- **Nostr (`nostr-tools`)** for identity, world events, base claims, and peer discovery
- **PeerJS** for low-latency peer-to-peer multiplayer
- **Alby / WebLN / LNC** for optional Nostr login, Lightning tips, and Taproot assets

## Controls

### In Space
- **`W` / `Up`**: Forward main engine thrust (also lifts off after touching down on a planet; no reverse flight)
- **`S` / `Down`**: Inertial retro-brakes (slows to a stop)
- **`A` / `D`** (or Left/Right): Lateral RCS thrusters left / right
- **`R`**: Vertical RCS thruster up (lifts off smoothly after touching down on a planet)
- **`Q` / `E`**: Roll (free 6-DOF orientation)
- **`Shift`**: Boost
- **`Mouse`**: Aim camera (click canvas to lock pointer)
- **`Space` / `F` / Left-click**: Fire ship lasers
- **`B`**: Enter nearby orbital base, or exit your ship on foot after touching down gently on a planet surface (with landing gear deployed)
- **`V`**: Inspect a nearby base
- **`O`**: Claim the space ahead for your base (or move it there)
- **`X`**: Call in a wave of enemy scouts
- **`C`**: Connect to Nostr
- **`T`**: Fetch Taproot assets (when connected)
- **`K`**: Send a Lightning tip
- **`I`**: Toggle help / instructions modal

### Inside a Base
- **`W` / `A` / `S` / `D`**: Walk
- **`Shift`**: Run
- **`Space`**: Jump
- **`F`**: Build or upgrade a turret at a window console
- **`B`**: Return to your ship

### On a Planet Surface
- **`W` / `A` / `S` / `D`**: Walk (great-circle around the globe)
- **`Shift`**: Run
- **`Space`**: Jump (under the planet's gravity)
- **`F` / Left-click**: Fire blaster (aim up at orbiting ships or shoot planetary wildlife for alloy)
- **`O`**: Build or move your planetary base (`d: 'NostrSpacePlanetBase'`) at your current location
- **`U`**: Upgrade defense turrets when standing near your planetary base
- **`E`**: Enter any nearby planetary base cupola to operate its **first-person mounted machine gun** (hold **`F`** or left-click for rapid fire; press **`E`** again to exit)
- **`B`**: Board your parked ship and lift off (must be near your ship)

## Development & Tests

```bash
pnpm install
pnpm dev
pnpm build
node --test "src/game/*.test.js"
```
