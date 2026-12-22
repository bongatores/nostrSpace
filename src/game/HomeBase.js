import { STARTING_ALLOY, emptyBays, nextCost, parseTurrets, serializeTurrets } from './base';

/*
 * This pilot's own base. The turrets also travel in the Nostr claim event.
 * Alloy lives only in this browser.
 */
export class HomeBase {
  constructor() {
    this.pubkey = null;
    this.reset();
  }

  reset() {
    this.alloy = STARTING_ALLOY;
    this.bays = emptyBays();
    this.place = null; // { x, y, z }
    this.createdAt = 0; // of the newest claim event this reflects
    this.unpublished = false;
  }

  get key() {
    return `nostr-space-home:${this.pubkey}`;
  }

  /** Alloy gathered before signing in comes along. */
  open(pubkey) {
    const carried = this.alloy;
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
      return;
    }
    // The first version kept three materials in `stock`. They all count as alloy now
    const alloy = saved.alloy ?? (Array.isArray(saved.stock) ? saved.stock.reduce((a, b) => a + b, 0) : NaN);
    if (Number.isFinite(alloy)) this.alloy = Math.max(0, Math.floor(alloy));
    this.bays = parseTurrets(saved.turrets ?? saved.layout);
    this.place = saved.place || null;
    this.createdAt = saved.createdAt || 0;
    this.unpublished = Boolean(saved.unpublished);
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
        })
      );
    } catch {
      // Private windows may refuse storage; the base still works for this visit
    }
  }

  collect(amount) {
    this.alloy += amount;
    this.save();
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
}
