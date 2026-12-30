import {
  MAX_LEVEL,
  PLANET_GARRISON_COST,
  PLANET_GARRISON_MAX,
  STARTING_ALLOY,
  clampGarrison,
  emptyBays,
  nextCost,
  parseTurrets,
  serializeTurrets,
} from './base.js';
import { BASE_SHIELD_MAX_LEVEL, getBaseShieldNextCost } from './baseCombat.js';

function clampShieldLevel(level) {
  const n = Number(level);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(BASE_SHIELD_MAX_LEVEL, Math.floor(n)));
}

/*
 * This pilot's own base. The turrets also travel in the Nostr claim event.
 * Alloy lives only in this browser.
 */
export class HomeBase {
  constructor() {
    this.pubkey = null;
    this._pendingAlloy = 0;
    this.reset();
  }

  reset() {
    this.alloy = STARTING_ALLOY;
    this.bays = emptyBays();
    this.place = null; // { x, y, z }
    this.createdAt = 0; // of the newest claim event this reflects
    this.unpublished = false;
    this.planetBase = null; // { planetId, dir: { x, y, z }, bays: number[], garrison: number, createdAt, unpublished }
    this.spaceShieldLevel = 0;
    this.planetShieldLevel = 0;
  }

  get key() {
    return `nostr-space-home:${this.pubkey}`;
  }

  /** Alloy gathered before signing in comes along (including main-menu ad rewards). */
  open(pubkey) {
    const carried = this.alloy;
    const pending = this._pendingAlloy || 0;
    this._pendingAlloy = 0;
    this.pubkey = pubkey;
    this.reset();
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(this.key));
    } catch {
      saved = null;
    }
    if (!saved) {
      this.alloy = carried;
      if (pending > 0) this.save();
      return;
    }
    // The first version kept three materials in `stock`. They all count as alloy now
    const alloy = saved.alloy ?? (Array.isArray(saved.stock) ? saved.stock.reduce((a, b) => a + b, 0) : NaN);
    if (Number.isFinite(alloy)) this.alloy = Math.max(0, Math.floor(alloy)) + pending;
    if (pending > 0) this.save();
    this.bays = parseTurrets(saved.turrets ?? saved.layout);
    this.place = saved.place || null;
    this.createdAt = saved.createdAt || 0;
    this.unpublished = Boolean(saved.unpublished);
    this.spaceShieldLevel = clampShieldLevel(saved.spaceShieldLevel);
    this.planetShieldLevel = clampShieldLevel(saved.planetShieldLevel);
    if (saved.planetBase && saved.planetBase.planetId && saved.planetBase.dir) {
      const d = saved.planetBase.dir;
      this.planetBase = {
        planetId: String(saved.planetBase.planetId),
        dir: { x: Number(d.x) || 0, y: Number(d.y) || 0, z: Number(d.z) || 0 },
        bays: saved.planetBase.turrets
          ? parseTurrets(saved.planetBase.turrets)
          : Array.isArray(saved.planetBase.bays)
          ? parseTurrets(serializeTurrets(saved.planetBase.bays))
          : [1, 0, 0, 0, 0, 0],
        garrison: clampGarrison(saved.planetBase.garrison),
        createdAt: saved.planetBase.createdAt || 0,
        unpublished: Boolean(saved.planetBase.unpublished),
      };
    } else {
      this.planetBase = null;
    }
  }

  save() {
    if (!this.pubkey) return;
    try {
      localStorage.setItem(
        this.key,
        JSON.stringify({
          alloy: this.alloy,
          turrets: serializeTurrets(this.bays),
          place: this.place,
          createdAt: this.createdAt,
          unpublished: this.unpublished,
          spaceShieldLevel: this.spaceShieldLevel,
          planetShieldLevel: this.planetShieldLevel,
          planetBase: this.planetBase
            ? {
                planetId: this.planetBase.planetId,
                dir: this.planetBase.dir,
                turrets: serializeTurrets(this.planetBase.bays),
                garrison: clampGarrison(this.planetBase.garrison),
                createdAt: this.planetBase.createdAt || 0,
                unpublished: Boolean(this.planetBase.unpublished),
              }
            : null,
        })
      );
    } catch {
      // Private windows may refuse storage; the base still works for this visit
    }
  }

  collect(amount) {
    const qty = Math.max(0, Math.floor(Number(amount) || 0));
    if (!qty) return;
    this.alloy += qty;
    if (!this.pubkey) {
      this._pendingAlloy = (this._pendingAlloy || 0) + qty;
    } else {
      this.save();
    }
  }

  /** Deducts alloy if sufficient, persists, and returns true; otherwise returns false. */
  spend(amount) {
    if (this.alloy < amount) return false;
    this.alloy -= amount;
    this.save();
    return true;
  }

  /** Builds or improves the turret in a bay. Returns why not, or null when done. */
  upgrade(bay) {
    const cost = nextCost(this.bays[bay]);
    if (cost === null) return 'This turret is at the top level';
    if (this.alloy < cost) return `You need ${cost - this.alloy} more alloy. Shoot asteroids to get some`;
    this.alloy -= cost;
    this.bays = this.bays.map((level, i) => (i === bay ? level + 1 : level));
    this.unpublished = true;
    this.save();
    return null;
  }

  /** Creates or updates this pilot's planetary outpost independently of their space base. */
  setPlanetBase(planetId, dir, bays = null, createdAt = 0, unpublished = true, garrison = null) {
    const resolvedBays = Array.isArray(bays)
      ? parseTurrets(serializeTurrets(bays))
      : this.planetBase?.bays
      ? [...this.planetBase.bays]
      : [1, 0, 0, 0, 0, 0];
    const resolvedGarrison =
      garrison !== null && garrison !== undefined
        ? clampGarrison(garrison)
        : clampGarrison(this.planetBase?.garrison ?? 0);
    this.planetBase = {
      planetId,
      dir: { x: dir.x, y: dir.y, z: dir.z },
      bays: resolvedBays,
      garrison: resolvedGarrison,
      createdAt,
      unpublished,
    };
    this.save();
  }

  /** Recruits an additional planetary base guard trooper (up to PLANET_GARRISON_MAX). */
  recruitPlanetGarrison() {
    if (!this.planetBase) {
      return { ok: false, reason: 'Build a planetary base first' };
    }
    const current = clampGarrison(this.planetBase.garrison);
    if (current >= PLANET_GARRISON_MAX) {
      return {
        ok: false,
        reason: `Planetary garrison is at max capacity (${PLANET_GARRISON_MAX}/${PLANET_GARRISON_MAX})`,
      };
    }
    if (this.alloy < PLANET_GARRISON_COST) {
      return {
        ok: false,
        reason: `Need ${PLANET_GARRISON_COST - this.alloy} more alloy to deploy a guard (${PLANET_GARRISON_COST} alloy)`,
      };
    }
    this.alloy -= PLANET_GARRISON_COST;
    this.planetBase.garrison = current + 1;
    this.planetBase.unpublished = true;
    this.save();
    return {
      ok: true,
      count: this.planetBase.garrison,
      max: PLANET_GARRISON_MAX,
      cost: PLANET_GARRISON_COST,
    };
  }

  /** Returns the lowest-level planetary turret bay eligible for upgrade, or null. */
  nextPlanetUpgrade() {
    if (!this.planetBase) return null;
    let bestBay = -1;
    let bestLevel = MAX_LEVEL;
    for (let i = 0; i < this.planetBase.bays.length; i += 1) {
      const level = this.planetBase.bays[i];
      if (level < bestLevel) {
        bestLevel = level;
        bestBay = i;
      }
    }
    if (bestBay < 0) return null;
    const cost = nextCost(bestLevel);
    return cost === null ? null : { bay: bestBay, level: bestLevel, cost };
  }

  /** Upgrades the lowest-level planetary defense turret using alloy. */
  upgradePlanetTurret() {
    const next = this.nextPlanetUpgrade();
    if (!next) return { ok: false, reason: 'All planetary turrets are at max level' };
    const { bay, cost } = next;
    if (this.alloy < cost) {
      return { ok: false, reason: `Need ${cost - this.alloy} more alloy to upgrade turret` };
    }
    this.alloy -= cost;
    this.planetBase.bays[bay] += 1;
    this.planetBase.unpublished = true;
    this.save();
    return { ok: true, bay, level: this.planetBase.bays[bay], cost };
  }

  /** Returns alloy cost for the next space base shield level, or null if maxed. */
  nextSpaceShieldCost() {
    return getBaseShieldNextCost(this.spaceShieldLevel);
  }

  /** Upgrades the space base shield level using alloy. */
  upgradeSpaceShield() {
    const cost = this.nextSpaceShieldCost();
    if (cost === null) {
      return { ok: false, reason: 'Space base shield is at max level' };
    }
    if (!this.spend(cost)) {
      return { ok: false, reason: `Need ${cost - this.alloy} more alloy to upgrade space base shield` };
    }
    this.spaceShieldLevel += 1;
    this.save();
    return { ok: true, level: this.spaceShieldLevel, cost };
  }

  /** Returns alloy cost for the next planetary base shield level, or null if maxed. */
  nextPlanetShieldCost() {
    return getBaseShieldNextCost(this.planetShieldLevel);
  }

  /** Upgrades the planetary base shield level using alloy. */
  upgradePlanetShield() {
    const cost = this.nextPlanetShieldCost();
    if (cost === null) {
      return { ok: false, reason: 'Planetary base shield is at max level' };
    }
    if (!this.spend(cost)) {
      return { ok: false, reason: `Need ${cost - this.alloy} more alloy to upgrade planetary base shield` };
    }
    this.planetShieldLevel += 1;
    this.save();
    return { ok: true, level: this.planetShieldLevel, cost };
  }
}
