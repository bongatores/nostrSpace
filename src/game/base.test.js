// Run with: node --test "src/game/*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from './base.js';

test('turret bays survive the trip through Nostr', () => {
  const bays = [3, 0, 1, 2, 0, 0];
  assert.deepEqual(B.parseTurrets(B.serializeTurrets(bays)), bays);
});

test('claims from strangers cannot break the rules', () => {
  for (const bad of ['', 'null', '[]', '{"t":5}', '{"t":[9,-1,"3",1.5,null]}', undefined]) {
    assert.deepEqual(B.parseTurrets(bad), B.emptyBays());
  }
  assert.equal(B.parseTurrets(JSON.stringify({ t: Array(500).fill(3) })).length, B.BAYS);
});

test('turrets built in the first version are kept', () => {
  const old = '{"v":1,"d":2,"m":[[0,2,-4,3,6],[1,2,6,-3,3],[0,1,7,4,3]]}';
  assert.deepEqual(B.parseTurrets(old), [2, 1, 0, 0, 0, 0]);
});

test('a new pilot can afford a turret, and levels always help', () => {
  assert.ok(B.STARTING_ALLOY >= B.nextCost(0));
  assert.equal(B.nextCost(B.MAX_LEVEL), null);
  assert.ok(B.fireInterval(3) < B.fireInterval(2) && B.fireInterval(2) < B.fireInterval(1));
});
