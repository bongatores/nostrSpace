// Run with: node --test "src/game/*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import { KeyboardState, normalizeKeyEvent } from './Keyboard.js';

function makeTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
    fire(type, event) {
      listeners.get(type)?.(event);
    },
  };
}

test('normalizeKeyEvent maps letters, space, shift, and arrows consistently', () => {
  assert.equal(normalizeKeyEvent({ code: 'KeyW', key: 'W' }), 'w');
  assert.equal(normalizeKeyEvent({ code: 'Space', key: ' ' }), 'space');
  assert.equal(normalizeKeyEvent({ code: 'ShiftLeft', key: 'Shift' }), 'shift');
  assert.equal(normalizeKeyEvent({ code: 'ArrowUp', key: 'ArrowUp' }), 'up');
});

test('KeyboardState tracks isDown, single-fire justDown, ignores inputs, and resets on blur', () => {
  const target = makeTarget();
  const kb = new KeyboardState(target);
  const w = kb.addKey('w');
  const b = kb.addKey('b');

  target.fire('keydown', { code: 'KeyW', key: 'w', repeat: false });
  assert.equal(w.isDown, true);
  assert.equal(kb.justDown(w), true);
  assert.equal(kb.justDown(w), false);

  // Repeat keydown should not re-trigger justDown
  target.fire('keydown', { code: 'KeyW', key: 'w', repeat: true });
  assert.equal(kb.justDown(w), false);

  // Input element events are ignored
  target.fire('keydown', { code: 'KeyB', key: 'b', target: { tagName: 'INPUT' } });
  assert.equal(b.isDown, false);
  assert.equal(kb.justDown(b), false);

  // Window blur clears held keys
  target.fire('blur', {});
  assert.equal(w.isDown, false);
  kb.dispose();
});
