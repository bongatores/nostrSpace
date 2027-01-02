/*
 * Lightweight pure-JS keyboard state tracker replacing Phaser's KeyboardPlugin.
 * Tracks held state (`key.isDown`) and edge-triggered presses (`justDown(key)`),
 * ignores events while typing in form fields, and resets on window blur.
 */

const CODE_TO_NAME = {
  Space: 'space',
  ShiftLeft: 'shift',
  ShiftRight: 'shift',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

const KEY_TO_NAME = {
  ' ': 'space',
  Shift: 'shift',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

export function normalizeKeyEvent(event) {
  if (!event) return null;
  if (event.code && CODE_TO_NAME[event.code]) return CODE_TO_NAME[event.code];
  if (event.code && event.code.startsWith('Key') && event.code.length === 4) {
    return event.code[3].toLowerCase();
  }
  if (event.key && KEY_TO_NAME[event.key]) return KEY_TO_NAME[event.key];
  if (typeof event.key === 'string' && event.key.length === 1) {
    return event.key.toLowerCase();
  }
  return null;
}

function isEditableTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(target.isContentEditable);
}

export class KeyboardState {
  constructor(target = typeof window !== 'undefined' ? window : null) {
    this._target = target;
    this._keys = Object.create(null);
    this._anyDownListeners = new Set();

    this._onKeyDown = (event) => {
      if (isEditableTarget(event?.target)) return;
      for (const cb of this._anyDownListeners) cb(event);
      const name = normalizeKeyEvent(event);
      if (!name) return;
      const entry = this._keys[name];
      if (!entry) return;
      if (!entry.isDown && !event.repeat) {
        entry._justDown = true;
      }
      entry.isDown = true;
    };

    this._onKeyUp = (event) => {
      const name = normalizeKeyEvent(event);
      if (!name) return;
      const entry = this._keys[name];
      if (!entry) return;
      entry.isDown = false;
      entry._justDown = false;
    };

    this._onBlur = () => {
      this.reset();
    };

    if (this._target?.addEventListener) {
      this._target.addEventListener('keydown', this._onKeyDown);
      this._target.addEventListener('keyup', this._onKeyUp);
      this._target.addEventListener('blur', this._onBlur);
    }
  }

  addKey(name) {
    const k = String(name).toLowerCase();
    if (!this._keys[k]) {
      this._keys[k] = { isDown: false, _justDown: false };
    }
    return this._keys[k];
  }

  justDown(key) {
    if (!key || !key._justDown) return false;
    key._justDown = false;
    return true;
  }

  onAnyKeyDown(cb) {
    if (typeof cb === 'function') this._anyDownListeners.add(cb);
  }

  reset() {
    for (const k of Object.keys(this._keys)) {
      this._keys[k].isDown = false;
      this._keys[k]._justDown = false;
    }
  }

  dispose() {
    if (this._target?.removeEventListener) {
      this._target.removeEventListener('keydown', this._onKeyDown);
      this._target.removeEventListener('keyup', this._onKeyUp);
      this._target.removeEventListener('blur', this._onBlur);
    }
    this._anyDownListeners.clear();
  }
}
