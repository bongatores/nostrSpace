import { GAME_CONSTANTS as G } from './constants.js';

// The universe is a sphere around the spawn sector. Its rim is never reached:
// the closer you get, the more space stretches and the shorter your steps become.
export const WORLD_CENTER = {
  x: G.INITIAL_SPAWN_X,
  y: G.INITIAL_SPAWN_Y,
  z: G.INITIAL_SPAWN_Z,
};

export function distanceFromCenter(pos) {
  return Math.hypot(pos.x - WORLD_CENTER.x, pos.y - WORLD_CENTER.y, pos.z - WORLD_CENTER.z);
}

/** 0 in open space, rising smoothly to 1 at the rim. */
export function edgeAmount(pos) {
  const start = G.WORLD_RADIUS - G.WORLD_EDGE_ZONE;
  const t = Math.min(1, Math.max(0, (distanceFromCenter(pos) - start) / G.WORLD_EDGE_ZONE));
  return t * t * (3 - 2 * t);
}

/** How many times longer distances feel at this edge amount (shown in the HUD). */
export function dilationFactor(edge) {
  return 1 / (1 - 0.8 * edge);
}

/** Limits outward velocity in place so the rim is approached but never crossed. */
export function limitOutwardVelocity(vel, pos, maxSpeed) {
  const r = distanceFromCenter(pos);
  const edge = edgeAmount(pos);
  if (edge <= 0 || r < 0.001) return edge;
  const nx = (pos.x - WORLD_CENTER.x) / r;
  const ny = (pos.y - WORLD_CENTER.y) / r;
  const nz = (pos.z - WORLD_CENTER.z) / r;
  const outward = vel.x * nx + vel.y * ny + vel.z * nz;
  const maxOutward = maxSpeed * (1 - edge) - Math.max(0, r - G.WORLD_RADIUS) * 2;
  if (outward > maxOutward) {
    const excess = outward - maxOutward;
    vel.x -= nx * excess;
    vel.y -= ny * excess;
    vel.z -= nz * excess;
  }
  return edge;
}

/** Moves a position in place so it lies inside `fraction` of the world radius. */
export function clampToWorld(pos, fraction = 0.95) {
  const r = distanceFromCenter(pos);
  const max = G.WORLD_RADIUS * fraction;
  if (r > max) {
    const k = max / r;
    pos.x = WORLD_CENTER.x + (pos.x - WORLD_CENTER.x) * k;
    pos.y = WORLD_CENTER.y + (pos.y - WORLD_CENTER.y) * k;
    pos.z = WORLD_CENTER.z + (pos.z - WORLD_CENTER.z) * k;
  }
  return pos;
}
