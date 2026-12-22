# NostrSpace

**A 3D universe where all places can be yours.** Explore a 3D world shaped by Nostr events, land on living spherical planets, build orbital bases, and fight alongside other pilots in real-time!

NostrSpace transforms decentralized Nostr activity into a playable 3D sector powered by Three.js, Phaser/Enable3D, and PeerJS.

## Key Features

### Nostr-Driven World Generation
- **Profiles (Kind 0):** Each Nostr profile (`npub`) creates an orbital base station in 3D space with automatic turret defenses.
- **Short Text Notes (Kind 1):** Spawn hostile interceptor ships that patrol the sector, lock onto the first pilot in sensor range, flank, evade, and search if you escape. Above planets, enemies hold safe orbit (`radius + 22`) and fire downward at grounded pilots.
- **Claimed Bases (Kind 30078):** Claim space ahead of your ship to place or move your own base (`nostr-space-position`) and publish your turret bay upgrades (`nostr-space-base`).
- **Black Holes (Kind 40 / 42):** Create gravitational singularities that pull ships, enemies, projectiles, and unclaimed bases into orbit and destroy anything that crosses the event horizon. Also used to coordinate PeerJS discovery.

### Spherical Planets (`nostrPlanet`-style)
Three distinct worlds sit in the sector, each with procedural 3D noise terrain, ridged mountains, oceans, glowing Fresnel atmospheres, orbiting clouds, trees, rocks, crystals, and realistic inverse-square radial gravity:
- **Orunia** (Meadow palette, `1.00g` gravity) — near the initial spawn sector.
- **Veldor** (Rust palette, `1.15g` gravity, taller mountain ridges).
- **Lumwen** (Glacier palette, `0.78g` low gravity).

Fly through the atmosphere and approach the surface (`alt ≤ 11 u`) to land and step out on foot. Walk around the entire globe with great-circle movement, wade across lakes, jump under each planet's true gravity, and aim skyward with your blaster (`F` or left-click) to fight orbiting enemy ships.

### Solid Physics & Combat
- **Base, Enemy, Ship & Projectile Collisions:** Stations, asteroids, enemy ships, and the player ship all have solid collision physics (`physics.js`) so ships bounce and slide off hulls instead of passing through them.
- **Enemy Separation:** Hostile ships separate physically from each other and from the player ship with impulse exchange.
- **Shield Feedback:** Bolts and hard ship impacts spark against orbital defense rings without damaging a base from its own turrets.
- **Asteroid Mining:** Shoot asteroids across 12 seeded rock fields to salvage alloy for turret upgrades.

### Walkable Bases & Upgrades
Fly near any base and press **`B`** to go inside. Inside your own base, spend salvaged alloy at the six window consoles to build and upgrade turrets up to level 3. Turret layouts are stored in your Nostr claim event (`Kind 30078`, tag `'nostr-space-base'`), so every pilot sees them. Alloy is stored locally in your browser.

### Real-Time Multiplayer
- **PeerJS Sync:** Player ship/astronaut movement and gunfire sync directly between peers.
- **Dynamic Host Authority:** The host simulates enemies and streams snapshots to all pilots; if the host goes silent, each client seamlessly takes over its own sector.
- **Nostr Discovery:** Your PeerJS hub ID is published to the NostrChat channel (`https://www.nostrchat.io/channel/6afddc25a8ed486b0c1e6e556077a9eef3e0d7236014b891495ae20d557a2346`).

### The Rim & Tactical HUD
- **Spacetime Rim:** The universe is a sphere (`WORLD_RADIUS = 520`). Near the edge, space stretches and slows you down so you never quite reach the boundary.
- **3D Plane Radar:** Displays nearby bases, your home base, all 3 planets (color-coded), asteroids, black holes, remote pilots, and hostile ships (highlighting those locked onto you).
- **Atmosphere & Ground Telemetry:** Shows planet name, gravity (`g`), atmosphere/gravity-well status, and altitude when approaching or walking on a world.

## Technologies

- **React 19** + **Vite 7** + **Tailwind CSS 4**
- **Three.js** + **Phaser 3** + **@enable3d/phaser-extension** (3D rendering & Ammo.js physics)
- **Nostr (`nostr-tools`)** for identity, world events, base claims, and peer discovery
- **PeerJS** for low-latency peer-to-peer multiplayer
- **Alby / WebLN / LNC** for optional Nostr login, Lightning tips, and Taproot assets

## Controls

### In Space
- **`W` / `Up`**: Forward main engine thrust (no reverse flight)
- **`S` / `Down`**: Inertial retro-brakes (slows to a stop)
- **`A` / `D`** (or Left/Right): Lateral RCS thrusters left / right
- **`R`**: Vertical RCS thruster up (helpful for planetary liftoff)
- **`Q` / `E`**: Roll (free 6-DOF orientation)
- **`Shift`**: Boost
- **`Mouse`**: Aim camera (click canvas to lock pointer)
- **`Space` / `F` / Left-click**: Fire ship lasers
- **`B`**: Enter nearby base, or land & walk on a planet when close to the surface (`alt ≤ 11 u`)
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
- **`F` / Left-click**: Fire blaster (aim up to hit orbiting ships)
- **`B`**: Board your ship and lift off

## Development & Tests

```bash
pnpm install
pnpm dev
pnpm build
node --test "src/game/*.test.js"
```
