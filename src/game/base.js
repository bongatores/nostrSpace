/*
 * Rules for player bases. Every base is the same station with six turret bays, and
 * turrets are the only upgrade. The bays are stored in the owner's Nostr claim event,
 * so anything read from the network goes through parseTurrets.
 */
export const BAYS = 6;
export const MAX_LEVEL = 3;
export const STARTING_ALLOY = 40;
/** Alloy required to construct a space base or a planetary base. */
export const SPACE_BASE_COST = 100;
export const PLANET_BASE_COST = 300;
export const PLANET_GARRISON_MAX = 6;
export const PLANET_GARRISON_COST = 50;

export function clampGarrison(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(PLANET_GARRISON_MAX, Math.floor(n)));
}
/** Alloy to reach level 1, 2 and 3. */
export const TURRET_COST = [20, 35, 60];

export const emptyBays = () => Array(BAYS).fill(0);
export const nextCost = (level) => (level < MAX_LEVEL ? TURRET_COST[level] : null);
/** Seconds between shots of a turret. */
export const fireInterval = (level) => 1.5 / (1 + 0.5 * (level - 1));
/** Direction of a bay around the station, the same inside and outside. */
export const bayAngle = (bay) => (bay / BAYS) * Math.PI * 2;

export const serializeTurrets = (bays) => JSON.stringify({ v: 2, t: bays });

export function parseTurrets(text) {
  const bays = emptyBays();
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return bays;
  }
  // Claims from the short-lived first version listed modules as [kind, level, x, z, turn]
  const levels = Array.isArray(raw?.t)
    ? raw.t
    : Array.isArray(raw?.m)
    ? raw.m.filter((m) => Array.isArray(m) && m[0] === 0).map((m) => m[1])
    : [];
  levels.slice(0, BAYS).forEach((level, i) => {
    if (Number.isInteger(level) && level >= 0 && level <= MAX_LEVEL) bays[i] = level;
  });
  return bays;
}
