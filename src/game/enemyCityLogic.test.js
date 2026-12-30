import assert from 'node:assert/strict';
import test from 'node:test';
import { PLANET_DEFS, planetWet } from './planets.js';
import {
  CITADEL_CITY_VICTORY_ALLOY,
  CITADEL_CITY_VICTORY_SCORE,
  CITADEL_REBUILD_MS,
  canRebuildCitadel,
  createCitadelState,
  damageCitadelStructure,
  getCitadelArmadaLimit,
  getCitadelGroundTrooperLimit,
  getCitadelHudSummary,
  stepCitadelRegen,
} from './enemyCityLogic.js';

function arcDistance(a, b, radius) {
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  return Math.acos(dot) * radius;
}

test('createCitadelState builds 15 deterministic non-overlapping structures on Brimstone', () => {
  const brimstone = PLANET_DEFS.find((p) => p.id === 'brimstone');
  assert.ok(brimstone, 'Brimstone planet must exist in PLANET_DEFS');

  const s1 = createCitadelState(77);
  const s2 = createCitadelState(77);
  assert.deepEqual(s1, s2, 'createCitadelState must be deterministic for the same seed');

  assert.equal(s1.totalStructures, 15);
  assert.equal(s1.aliveCount, 15);
  assert.equal(s1.structures.length, 15);
  assert.equal(s1.cityDestroyed, false);
  assert.equal(s1.destroyedAt, 0);
  assert.deepEqual(s1.troopers, []);

  const cores = s1.structures.filter((s) => s.type === 'core');
  const generators = s1.structures.filter((s) => s.type === 'generator');
  const turrets = s1.structures.filter((s) => s.type === 'turret');
  const hangars = s1.structures.filter((s) => s.type === 'hangar');

  assert.equal(cores.length, 1);
  assert.equal(generators.length, 4);
  assert.equal(turrets.length, 6);
  assert.equal(hangars.length, 4);

  const core = cores[0];
  assert.equal(core.maxHp, 1200);
  assert.equal(core.maxShield, 600);
  assert.equal(core.shield, 600);
  assert.equal(core.radius, 4.2);
  assert.equal(core.height, 18.0);
  assert.equal(core.alloyReward, 400);
  assert.equal(core.scoreReward, 1000);

  for (const g of generators) {
    assert.equal(g.maxHp, 350);
    assert.equal(g.maxShield, 120);
    assert.equal(g.radius, 2.3);
    assert.equal(g.height, 7.5);
    assert.equal(g.alloyReward, 120);
    assert.equal(g.scoreReward, 250);
    const d = arcDistance(s1.centerDir, g.dir, brimstone.radius);
    assert.ok(d >= 9.5 && d <= 12.5, `Generator ring distance ${d.toFixed(2)} out of range`);
  }

  for (const h of hangars) {
    assert.equal(h.maxHp, 320);
    assert.equal(h.maxShield, 100);
    assert.equal(h.radius, 3.1);
    assert.equal(h.height, 6.0);
    assert.equal(h.alloyReward, 90);
    assert.equal(h.scoreReward, 200);
    const d = arcDistance(s1.centerDir, h.dir, brimstone.radius);
    assert.ok(d >= 13.5 && d <= 16.5, `Hangar ring distance ${d.toFixed(2)} out of range`);
  }

  for (const t of turrets) {
    assert.equal(t.maxHp, 280);
    assert.equal(t.maxShield, 80);
    assert.equal(t.radius, 2.1);
    assert.equal(t.height, 9.5);
    assert.equal(t.fireCooldownMs, 1150);
    assert.equal(t.range, 165);
    assert.equal(t.damage, 14);
    assert.equal(t.alloyReward, 80);
    assert.equal(t.scoreReward, 180);
    const d = arcDistance(s1.centerDir, t.dir, brimstone.radius);
    assert.ok(d >= 16.8 && d <= 21.5, `Turret ring distance ${d.toFixed(2)} out of range`);
  }

  // Every structure must have a valid unit direction, dry placement, and zero overlaps
  const ids = new Set();
  for (let i = 0; i < s1.structures.length; i += 1) {
    const a = s1.structures[i];
    ids.add(a.id);
    const norm = Math.hypot(a.dir.x, a.dir.y, a.dir.z);
    assert.ok(Math.abs(norm - 1) < 1e-6, `Structure ${a.id} dir is not normalized: ${norm}`);
    assert.equal(planetWet(brimstone, a.dir), false, `Structure ${a.id} should sit on dry plateau`);

    for (let j = i + 1; j < s1.structures.length; j += 1) {
      const b = s1.structures[j];
      const sep = arcDistance(a.dir, b.dir, brimstone.radius);
      assert.ok(
        sep > a.radius + b.radius + 1.0,
        `Structures ${a.id} and ${b.id} overlap or crowd (sep=${sep.toFixed(2)}, min=${(a.radius + b.radius + 1.0).toFixed(2)})`
      );
    }
  }
  assert.equal(ids.size, 15);
});

test('Shield Generators grant Core rapid regen and damage resistance until all 4 are destroyed', () => {
  const state = createCitadelState(77);
  const core = state.structures.find((s) => s.type === 'core');
  const generators = state.structures.filter((s) => s.type === 'generator');
  const turret = state.structures.find((s) => s.type === 'turret');
  const t0 = 10_000;

  // With generators alive, 100 raw damage to Core shield only deals 40 (0.4x)
  const hit1 = damageCitadelStructure(state, core.id, 100, t0);
  assert.equal(hit1.hit, true);
  assert.equal(hit1.destroyed, false);
  assert.equal(core.shield, 560);
  assert.equal(core.hp, 1200);

  // Damage a turret too so we can verify slower 10s regen delay on non-core structures
  damageCitadelStructure(state, turret.id, 50, t0);
  assert.equal(turret.shield, 30);

  // Before 3s delay: no core shield regen yet
  stepCitadelRegen(state, 1.0, t0 + 2500);
  assert.equal(core.shield, 560);
  assert.equal(turret.shield, 30);

  // After 3s delay: core shield regenerates rapidly at 28/s; turret still waiting for 10s
  stepCitadelRegen(state, 1.0, t0 + 3000);
  assert.equal(core.shield, 588);
  assert.equal(turret.shield, 30);

  // Caps cleanly at maxShield
  stepCitadelRegen(state, 2.0, t0 + 5000);
  assert.equal(core.shield, 600);
  assert.equal(turret.shield, 30);

  // After 10s delay: turret shield regenerates slowly at 6/s
  stepCitadelRegen(state, 2.0, t0 + 10_000);
  assert.equal(turret.shield, 42);

  // Destroy 3 of 4 generators: Core STILL protected while 1 generator survives
  for (let i = 0; i < 3; i += 1) {
    const res = damageCitadelStructure(state, generators[i].id, 600, t0 + 11_000);
    assert.equal(res.destroyed, true);
    assert.equal(res.alloyEarned, 120);
    assert.equal(res.scoreEarned, 250);
  }
  damageCitadelStructure(state, core.id, 100, t0 + 12_000);
  assert.equal(core.shield, 560, 'Single surviving generator must still grant 0.4x core shield scale');
  stepCitadelRegen(state, 1.0, t0 + 15_500);
  assert.equal(core.shield, 588, 'Single surviving generator must still power core shield regen');

  // Destroy the 4th and final Shield Generator
  const lastGenRes = damageCitadelStructure(state, generators[3].id, 600, t0 + 16_000);
  assert.equal(lastGenRes.destroyed, true);
  assert.equal(getCitadelHudSummary(state).generatorsAlive, 0);

  // Now Core takes full 1.0x damage on shield AND shield regen is shut down!
  damageCitadelStructure(state, core.id, 100, t0 + 17_000);
  assert.equal(core.shield, 488, 'Without generators, Core shield takes full 1.0x damage');

  // Wait 20 seconds: Core shield must NOT regenerate once all generators are down
  stepCitadelRegen(state, 5.0, t0 + 37_000);
  assert.equal(core.shield, 488, 'Core shield regen must stop once all 4 generators are destroyed');

  // Breaking shield cleanly overflows excess damage onto hull HP
  damageCitadelStructure(state, core.id, 588, t0 + 38_000);
  assert.equal(core.shield, 0);
  assert.equal(core.hp, 1100);
});

test('destroying all 15 structures clears the city, awards victory bonus, and zeros army limits', () => {
  const state = createCitadelState(77);
  const t0 = 50_000;
  let lastResult = null;
  let totalStructureAlloy = 0;

  for (let i = 0; i < state.structures.length; i += 1) {
    const s = state.structures[i];
    const res = damageCitadelStructure(state, s.id, 5000, t0 + i * 100);
    assert.equal(res.hit, true);
    assert.equal(res.destroyed, true);
    totalStructureAlloy += res.alloyEarned;

    if (i < state.structures.length - 1) {
      assert.equal(res.cityCleared, false);
      assert.equal(res.victoryAlloy, 0);
      assert.equal(res.victoryScore, 0);
      assert.equal(state.cityDestroyed, false);
    } else {
      lastResult = res;
    }
  }

  assert.ok(lastResult);
  assert.equal(lastResult.cityCleared, true);
  assert.equal(lastResult.victoryAlloy, CITADEL_CITY_VICTORY_ALLOY);
  assert.equal(lastResult.victoryScore, CITADEL_CITY_VICTORY_SCORE);
  assert.equal(CITADEL_CITY_VICTORY_ALLOY, 1000);
  assert.equal(CITADEL_CITY_VICTORY_SCORE, 2500);
  assert.equal(state.cityDestroyed, true);
  assert.equal(state.aliveCount, 0);
  assert.ok(totalStructureAlloy > 0);

  // Hitting already-destroyed structure returns hit: false
  const deadHit = damageCitadelStructure(state, 'citadel-core', 500, t0 + 2000);
  assert.equal(deadHit.hit, false);
  assert.equal(deadHit.destroyed, false);

  // Army & trooper limits drop to 0 on both mobile and desktop
  assert.equal(getCitadelArmadaLimit(state, true), 0);
  assert.equal(getCitadelArmadaLimit(state, false), 0);
  assert.equal(getCitadelGroundTrooperLimit(state, true), 0);
  assert.equal(getCitadelGroundTrooperLimit(state, false), 0);

  // HUD summary reports full completion
  const hud = getCitadelHudSummary(state);
  assert.equal(hud.aliveCount, 0);
  assert.equal(hud.totalStructures, 15);
  assert.equal(hud.coreHp, 0);
  assert.equal(hud.coreShield, 0);
  assert.equal(hud.generatorsAlive, 0);
  assert.equal(hud.turretsAlive, 0);
  assert.equal(hud.hangarsAlive, 0);
  assert.equal(hud.cityDestroyed, true);
  assert.equal(hud.progressPct, 100);

  // Rebuild cooldown is exactly 5 minutes
  assert.equal(CITADEL_REBUILD_MS, 5 * 60 * 1000);
  assert.equal(canRebuildCitadel(state, state.destroyedAt + CITADEL_REBUILD_MS - 1), false);
  assert.equal(canRebuildCitadel(state, state.destroyedAt + CITADEL_REBUILD_MS), true);
});

test('mobile vs desktop armada and ground trooper caps scale down as Hangars fall', () => {
  const state = createCitadelState(77);
  const hangars = state.structures.filter((s) => s.type === 'hangar');
  const core = state.structures.find((s) => s.type === 'core');

  // Full citadel caps
  const fullMobShips = getCitadelArmadaLimit(state, true);
  const fullDeskShips = getCitadelArmadaLimit(state, false);
  const fullMobTroops = getCitadelGroundTrooperLimit(state, true);
  const fullDeskTroops = getCitadelGroundTrooperLimit(state, false);

  assert.equal(fullMobShips, 8);
  assert.equal(fullDeskShips, 14);
  assert.equal(fullMobTroops, 6);
  assert.equal(fullDeskTroops, 10);
  assert.ok(fullMobShips <= 8 && fullMobTroops <= 6);
  assert.ok(fullDeskShips <= 14 && fullDeskTroops <= 10);

  // Knock out hangars one by one and verify caps strictly decrease
  let prevMobShips = fullMobShips;
  let prevDeskShips = fullDeskShips;
  let prevMobTroops = fullMobTroops;
  let prevDeskTroops = fullDeskTroops;

  for (const h of hangars) {
    damageCitadelStructure(state, h.id, 1000, 1000);
    const mobS = getCitadelArmadaLimit(state, true);
    const deskS = getCitadelArmadaLimit(state, false);
    const mobT = getCitadelGroundTrooperLimit(state, true);
    const deskT = getCitadelGroundTrooperLimit(state, false);

    assert.ok(mobS < prevMobShips && mobS <= 8);
    assert.ok(deskS < prevDeskShips && deskS <= 14);
    assert.ok(mobT < prevMobTroops && mobT <= 6);
    assert.ok(deskT < prevDeskTroops && deskT <= 10);

    prevMobShips = mobS;
    prevDeskShips = deskS;
    prevMobTroops = mobT;
    prevDeskTroops = deskT;
  }

  // With all hangars destroyed and Core alive: mobile 4 ships / 2 troopers, desktop 6 ships / 2 troopers
  assert.equal(prevMobShips, 4);
  assert.equal(prevDeskShips, 6);

  // Knock out Core too (turrets & generators remain): drops further
  damageCitadelStructure(state, core.id, 5000, 2000);
  assert.equal(getCitadelArmadaLimit(state, true), 2);
  assert.equal(getCitadelArmadaLimit(state, false), 4);
  assert.ok(getCitadelGroundTrooperLimit(state, true) <= 1);
  assert.ok(getCitadelGroundTrooperLimit(state, false) <= 1);
});
