/**
 * Persistent Ship Upgrades system with base-proximity gating.
 * Players can upgrade 4 tracks (hull, weapons, engines, boost) using alloy
 * only while near/docked at a space base or near a planetary outpost.
 */

export const MAX_UPGRADE_LEVEL = 4;
export const SHIP_UPGRADE_BASE_RANGE = 38;
export const SHIP_UPGRADE_STORAGE_KEY = 'nostr-ship-upgrades-v1';

export const SHIP_UPGRADE_TRACK_ORDER = ['hull', 'weapons', 'engines', 'boost'];

export const SHIP_UPGRADE_TRACKS = {
  hull: {
    id: 'hull',
    name: 'Hull Armor',
    description: 'Reinforces hull plating to increase maximum ship integrity.',
    maxHp: [100, 130, 165, 205, 250],
    costs: [60, 110, 180, 280],
    formatLevel(level) {
      return `${this.maxHp[level]} HP`;
    },
  },
  weapons: {
    id: 'weapons',
    name: 'Plasma Blasters',
    description: 'Overclocks cannon output for higher damage and faster fire rate.',
    damage: [1, 1.35, 1.75, 2.25, 2.85],
    fireCooldownMult: [1.0, 0.88, 0.78, 0.68, 0.58],
    costs: [75, 130, 210, 320],
    formatLevel(level) {
      const dmg = this.damage[level];
      const rof = (1 / this.fireCooldownMult[level]).toFixed(2);
      return `${dmg}x DMG · ${rof}x ROF`;
    },
  },
  engines: {
    id: 'engines',
    name: 'Ion Thrusters',
    description: 'Upgrades main propulsion coils for higher top cruise speed.',
    speedMult: [1.0, 1.14, 1.28, 1.44, 1.62],
    costs: [65, 120, 195, 300],
    formatLevel(level) {
      return `${Math.round(this.speedMult[level] * 100)}% Speed`;
    },
  },
  boost: {
    id: 'boost',
    name: 'Boost Capacitors',
    description: 'Reduces afterburner energy drain and accelerates capacitor recharge.',
    drainMult: [1.0, 0.85, 0.72, 0.60, 0.48],
    regenMult: [1.0, 1.2, 1.42, 1.68, 2.0],
    costs: [55, 105, 175, 270],
    formatLevel(level) {
      const drainPct = Math.round(this.drainMult[level] * 100);
      const regenPct = Math.round(this.regenMult[level] * 100);
      return `${drainPct}% Drain · ${regenPct}% Regen`;
    },
  },
};

/**
 * Checks whether the player can upgrade their ship right now.
 * Upgrades are only allowed OUTSIDE the ship (on foot):
 * 1) Inside the player's own space base, OR
 * 2) On foot near the player's own planetary base with their parked ship nearby.
 *
 * @param {{
 *   inOwnSpaceBase?: boolean,
 *   onPlanetFoot?: boolean,
 *   nearOwnPlanetBase?: boolean,
 *   shipNearPlanetBase?: boolean,
 *   planetBaseLabel?: string | null,
 * }} [proximity]
 * @returns {{ allowed: boolean, baseLabel: string | null, baseType: 'space' | 'planet' | null, reason: string | null }}
 */
export function canUpgradeShipAtBase(proximity = {}) {
  if (proximity && proximity.allowed === true) {
    return {
      allowed: true,
      baseLabel: proximity.baseLabel || 'Your Base',
      baseType: proximity.baseType || 'space',
      reason: null,
    };
  }
  const {
    inOwnSpaceBase = false,
    onPlanetFoot = false,
    nearOwnPlanetBase = false,
    shipNearPlanetBase = false,
    planetBaseLabel = null,
  } = proximity || {};

  if (inOwnSpaceBase) {
    return { allowed: true, baseLabel: 'Your Space Base', baseType: 'space', reason: null };
  }
  if (onPlanetFoot && nearOwnPlanetBase && shipNearPlanetBase) {
    return {
      allowed: true,
      baseLabel: planetBaseLabel || 'Your Planetary Base',
      baseType: 'planet',
      reason: null,
    };
  }
  if (onPlanetFoot && nearOwnPlanetBase && !shipNearPlanetBase) {
    return {
      allowed: false,
      baseLabel: null,
      baseType: null,
      reason: 'Park your ship closer to your planetary base to upgrade it.',
    };
  }
  return {
    allowed: false,
    baseLabel: null,
    baseType: null,
    reason: 'Exit your ship inside your space base, or stand near your planetary base with your ship parked nearby.',
  };
}

function clampLevel(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.floor(num)));
}

function defaultLevels() {
  return { hull: 0, weapons: 0, engines: 0, boost: 0 };
}

function resolveStorage(storageOrOptions) {
  if (storageOrOptions && typeof storageOrOptions.getItem === 'function') {
    return storageOrOptions;
  }
  if (storageOrOptions && typeof storageOrOptions === 'object' && 'storage' in storageOrOptions) {
    return storageOrOptions.storage || null;
  }
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Storage access blocked (e.g., restricted browser context)
  }
  return null;
}

export class ShipUpgrades {
  /**
   * @param {{ storage?: Pick<Storage, 'getItem' | 'setItem'> } | Pick<Storage, 'getItem' | 'setItem'>} [options]
   */
  constructor(options = {}) {
    this.storage = resolveStorage(options);
    this.levels = defaultLevels();
    this.load();
  }

  load() {
    this.levels = defaultLevels();
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(SHIP_UPGRADE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      for (const id of SHIP_UPGRADE_TRACK_ORDER) {
        this.levels[id] = clampLevel(parsed[id]);
      }
    } catch {
      this.levels = defaultLevels();
    }
  }

  save() {
    if (!this.storage) return;
    try {
      this.storage.setItem(SHIP_UPGRADE_STORAGE_KEY, JSON.stringify(this.levels));
    } catch {
      // Private windows or quota limits may refuse storage; upgrades still work in-memory
    }
  }

  reset() {
    this.levels = defaultLevels();
    this.save();
  }

  getStats() {
    const { hull, weapons, engines, boost } = this.levels;
    return {
      maxHp: SHIP_UPGRADE_TRACKS.hull.maxHp[hull],
      weaponDamage: SHIP_UPGRADE_TRACKS.weapons.damage[weapons],
      fireCooldownMult: SHIP_UPGRADE_TRACKS.weapons.fireCooldownMult[weapons],
      speedMult: SHIP_UPGRADE_TRACKS.engines.speedMult[engines],
      boostDrainMult: SHIP_UPGRADE_TRACKS.boost.drainMult[boost],
      boostRegenMult: SHIP_UPGRADE_TRACKS.boost.regenMult[boost],
      levels: { ...this.levels },
    };
  }

  getNextCost(trackId) {
    const track = SHIP_UPGRADE_TRACKS[trackId];
    if (!track) return null;
    const level = this.levels[trackId];
    if (level >= MAX_UPGRADE_LEVEL) return null;
    return track.costs[level];
  }

  upgrade(trackId, homeBase, proximity) {
    const gate = canUpgradeShipAtBase(proximity);
    if (!gate.allowed) {
      return { ok: false, reason: 'not_near_base' };
    }

    const track = SHIP_UPGRADE_TRACKS[trackId];
    if (!track) {
      return { ok: false, reason: 'unknown_track' };
    }

    const cost = this.getNextCost(trackId);
    if (cost === null) {
      return { ok: false, reason: 'max_level' };
    }

    if (!homeBase || typeof homeBase.spend !== 'function' || !homeBase.spend(cost)) {
      return { ok: false, reason: 'insufficient_alloy', cost };
    }

    this.levels[trackId] += 1;
    this.save();

    return {
      ok: true,
      trackId,
      level: this.levels[trackId],
      cost,
      stats: this.getStats(),
    };
  }

  serialize() {
    return SHIP_UPGRADE_TRACK_ORDER.map((id) => {
      const track = SHIP_UPGRADE_TRACKS[id];
      const level = this.levels[id];
      const nextCost = this.getNextCost(id);
      const currentLabel = track.formatLevel(level);
      const nextLabel = level < MAX_UPGRADE_LEVEL ? track.formatLevel(level + 1) : null;
      return {
        id: track.id,
        name: track.name,
        description: track.description,
        level,
        maxLevel: MAX_UPGRADE_LEVEL,
        nextCost,
        currentLabel,
        nextLabel,
      };
    });
  }
}
