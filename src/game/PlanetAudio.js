/*
 * Procedural Web Audio synthesizer for planetary ambience and gameplay SFX.
 * Zero external audio files required; safe no-op in headless/Node environments.
 *
 * Signal flow:
 *   ambienceBed + accents -> ambienceBus -> ambienceDuck -> masterLimiter -> masterGain -> destination
 *   weapons               -> weaponsLimiter -> sfxBus    -> masterLimiter -> masterGain -> destination
 *   foley / ui            -> sfxBus                      -> masterLimiter -> masterGain -> destination
 */

const MUTE_STORAGE_KEY = 'nostr-space-muted';

export const BIOME_AUDIO_PROFILES = {
  Meadow: {
    windFreq: 520,
    windQ: 1.2,
    windGain: 0.16,
    droneFreq: 110,
    droneDetune: 5,
    droneGain: 0.055,
    pulseRate: 0.14,
    pulseDepth: 110,
    accentType: 'birds',
    accentInterval: 5.5,
  },
  Rust: {
    windFreq: 360,
    windQ: 2.1,
    windGain: 0.21,
    droneFreq: 82.4,
    droneDetune: 7,
    droneGain: 0.06,
    pulseRate: 0.19,
    pulseDepth: 145,
    accentType: 'gusts',
    accentInterval: 5.0,
  },
  Glacier: {
    windFreq: 740,
    windQ: 3.1,
    windGain: 0.19,
    droneFreq: 130.8,
    droneDetune: 4,
    droneGain: 0.05,
    pulseRate: 0.16,
    pulseDepth: 190,
    accentType: 'gusts',
    accentInterval: 4.8,
  },
  Magma: {
    windFreq: 165,
    windQ: 1.5,
    windGain: 0.22,
    droneFreq: 55,
    droneDetune: 9,
    droneGain: 0.08,
    pulseRate: 0.11,
    pulseDepth: 55,
    accentType: 'rumble',
    accentInterval: 6.2,
  },
  Biolume: {
    windFreq: 440,
    windQ: 1.8,
    windGain: 0.15,
    droneFreq: 146.8,
    droneDetune: 6,
    droneGain: 0.06,
    pulseRate: 0.12,
    pulseDepth: 95,
    accentType: 'chimes',
    accentInterval: 5.2,
  },
  Oceanic: {
    windFreq: 290,
    windQ: 0.9,
    windGain: 0.2,
    droneFreq: 98,
    droneDetune: 5,
    droneGain: 0.055,
    pulseRate: 0.09,
    pulseDepth: 120,
    accentType: 'surf',
    accentInterval: 5.8,
  },
  Crystal: {
    windFreq: 880,
    windQ: 3.4,
    windGain: 0.14,
    droneFreq: 196,
    droneDetune: 3,
    droneGain: 0.05,
    pulseRate: 0.15,
    pulseDepth: 170,
    accentType: 'chimes',
    accentInterval: 4.6,
  },
};

const BIOME_ALIASES = {
  volcanic: 'Magma',
  amethyst: 'Crystal',
  desert: 'Rust',
};

function resolveBiomeName(biome) {
  if (typeof biome !== 'string' || !biome) return 'Meadow';
  if (BIOME_AUDIO_PROFILES[biome]) return biome;
  const lower = biome.toLowerCase();
  if (BIOME_ALIASES[lower]) return BIOME_ALIASES[lower];
  for (const key of Object.keys(BIOME_AUDIO_PROFILES)) {
    if (key.toLowerCase() === lower) return key;
  }
  return 'Meadow';
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function readStoredMute() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStoredMute(muted) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage errors (private browsing / restricted storage)
  }
}

function getAudioContextCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

/** Smoothly ramp an AudioParam without clicks. */
function rampParam(param, target, now, duration) {
  if (!param) return;
  try {
    param.cancelScheduledValues(now);
    const current = Number.isFinite(param.value) ? param.value : target;
    param.setValueAtTime(current, now);
    param.linearRampToValueAtTime(target, now + Math.max(0.005, duration));
  } catch {
    // Ignore scheduling errors on disposed contexts
  }
}

export class PlanetAudio {
  constructor() {
    this._ctx = null;
    this._masterGain = null;
    this._masterLimiter = null;
    this._ambienceBus = null;
    this._ambienceDuck = null;
    this._sfxBus = null;
    this._weaponsLimiter = null;

    // Continuous planetary ambience nodes
    this._noiseBuffer = null;
    this._windSource = null;
    this._windFilter = null;
    this._windGain = null;
    this._lfoOsc = null;
    this._lfoGain = null;
    this._droneOscA = null;
    this._droneOscB = null;
    this._droneFilter = null;
    this._droneGain = null;

    this._muted = readStoredMute();
    this._disposed = false;
    this._planetState = {
      active: false,
      biome: 'Meadow',
      inAtmosphere: false,
      intensity: 0,
    };

    // Cadence & anti-repetition state
    this._stepTimer = 0.25;
    this._accentTimer = 2.8;
    this._lastStepVariant = -1;
    this._lastMgTime = 0;
    this._activeHitStop = null;
  }

  get muted() {
    return this._muted;
  }

  setMuted(muted) {
    const next = Boolean(muted);
    this._muted = next;
    writeStoredMute(next);
    if (this._ctx && this._masterGain) {
      const now = this._ctx.currentTime;
      rampParam(this._masterGain.gain, next ? 0 : 0.85, now, 0.04);
    }
    return this._muted;
  }

  toggleMute() {
    return this.setMuted(!this._muted);
  }

  unlock() {
    if (this._disposed) return false;
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return false;

    if (!this._ctx) {
      try {
        const ctx = new AudioCtx();
        this._ctx = ctx;

        // Master ceiling limiter -> masterGain -> destination
        const masterLimiter = ctx.createDynamicsCompressor();
        masterLimiter.threshold.value = -2.0;
        masterLimiter.knee.value = 6.0;
        masterLimiter.ratio.value = 20.0;
        masterLimiter.attack.value = 0.002;
        masterLimiter.release.value = 0.08;

        const masterGain = ctx.createGain();
        masterGain.gain.value = this._muted ? 0 : 0.85;

        masterLimiter.connect(masterGain);
        masterGain.connect(ctx.destination);

        // Ambience bus with separate ducking stage
        const ambienceBus = ctx.createGain();
        ambienceBus.gain.value = 0.0;

        const ambienceDuck = ctx.createGain();
        ambienceDuck.gain.value = 1.0;

        ambienceBus.connect(ambienceDuck);
        ambienceDuck.connect(masterLimiter);

        // SFX bus + dedicated weapons limiter so rapid fire never pumps the mix
        const sfxBus = ctx.createGain();
        sfxBus.gain.value = 0.9;
        sfxBus.connect(masterLimiter);

        const weaponsLimiter = ctx.createDynamicsCompressor();
        weaponsLimiter.threshold.value = -7.0;
        weaponsLimiter.knee.value = 4.0;
        weaponsLimiter.ratio.value = 20.0;
        weaponsLimiter.attack.value = 0.001;
        weaponsLimiter.release.value = 0.09;
        weaponsLimiter.connect(sfxBus);

        this._masterLimiter = masterLimiter;
        this._masterGain = masterGain;
        this._ambienceBus = ambienceBus;
        this._ambienceDuck = ambienceDuck;
        this._sfxBus = sfxBus;
        this._weaponsLimiter = weaponsLimiter;

        this._noiseBuffer = this._createNoiseBuffer(ctx, 5.0);
        this._buildAmbienceBed(ctx);
        this._applyPlanetState(0.4);
      } catch {
        this._ctx = null;
        return false;
      }
    }

    if (this._ctx.state === 'suspended' && typeof this._ctx.resume === 'function') {
      this._ctx.resume().catch(() => {});
    }
    return true;
  }

  _createNoiseBuffer(ctx, seconds) {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Soft pink-tinted noise so wind and impacts have warmth without harsh hiss
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = clamp((b0 + b1 + b2 + white * 0.14) * 0.55, -1, 1);
    }

    // Crossfade tail into head over 40 ms to guarantee a click-free loop
    const fade = Math.min(Math.floor(ctx.sampleRate * 0.04), Math.floor(length / 4));
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      data[i] = data[i] * t + data[length - fade + i] * (1 - t);
    }
    return buffer;
  }

  _buildAmbienceBed(ctx) {
    const profile = BIOME_AUDIO_PROFILES[this._planetState.biome] || BIOME_AUDIO_PROFILES.Meadow;

    // Wind layer: looped filtered pink noise modulated by a slow LFO
    const windSource = ctx.createBufferSource();
    windSource.buffer = this._noiseBuffer;
    windSource.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = profile.windFreq;
    windFilter.Q.value = profile.windQ;

    const windGain = ctx.createGain();
    windGain.gain.value = profile.windGain;

    const lfoOsc = ctx.createOscillator();
    lfoOsc.type = 'sine';
    lfoOsc.frequency.value = profile.pulseRate;

    const lfoGain = ctx.createGain();
    lfoGain.gain.value = profile.pulseDepth;

    lfoOsc.connect(lfoGain);
    lfoGain.connect(windFilter.frequency);

    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this._ambienceBus);

    // Subtle harmonic planetary drone
    const droneOscA = ctx.createOscillator();
    droneOscA.type = 'sine';
    droneOscA.frequency.value = profile.droneFreq;

    const droneOscB = ctx.createOscillator();
    droneOscB.type = 'triangle';
    droneOscB.frequency.value = profile.droneFreq * 1.5;
    droneOscB.detune.value = profile.droneDetune;

    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = Math.min(480, profile.droneFreq * 3.2);

    const droneGain = ctx.createGain();
    droneGain.gain.value = profile.droneGain;

    droneOscA.connect(droneFilter);
    droneOscB.connect(droneFilter);
    droneFilter.connect(droneGain);
    droneGain.connect(this._ambienceBus);

    const now = ctx.currentTime;
    windSource.start(now);
    lfoOsc.start(now);
    droneOscA.start(now);
    droneOscB.start(now);

    // Continuous aerodynamic ship-rush node (strictly silent in vacuum; swells with speed/boost inside a planet's air)
    const flightSource = ctx.createBufferSource();
    flightSource.buffer = this._noiseBuffer;
    flightSource.loop = true;
    const flightFilter = ctx.createBiquadFilter();
    flightFilter.type = 'bandpass';
    flightFilter.frequency.value = 340;
    flightFilter.Q.value = 0.7;
    const flightGain = ctx.createGain();
    flightGain.gain.value = 0.0;
    flightSource.connect(flightFilter);
    flightFilter.connect(flightGain);
    flightGain.connect(this._ambienceBus);
    flightSource.start(now);

    this._windSource = windSource;
    this._flightSource = flightSource;
    this._flightFilter = flightFilter;
    this._flightGain = flightGain;
    this._windFilter = windFilter;
    this._windGain = windGain;
    this._lfoOsc = lfoOsc;
    this._lfoGain = lfoGain;
    this._droneOscA = droneOscA;
    this._droneOscB = droneOscB;
    this._droneFilter = droneFilter;
    this._droneGain = droneGain;
  }

  setPlanetState({ active = false, biome = 'Meadow', inAtmosphere = false, intensity = 1 } = {}) {
    const resolvedBiome = resolveBiomeName(biome);
    const clampedIntensity = Number.isFinite(intensity) ? clamp(intensity, 0, 1) : 1;
    const isAudible = Boolean(active || inAtmosphere) && clampedIntensity > 0;

    this._planetState = {
      active: Boolean(active),
      biome: resolvedBiome,
      inAtmosphere: Boolean(inAtmosphere),
      intensity: isAudible ? clampedIntensity : 0,
    };

    this._applyPlanetState(isAudible ? 0.6 : 0.8);
  }

  _applyPlanetState(rampSeconds) {
    if (!this._ctx || !this._ambienceBus) return;
    const now = this._ctx.currentTime;
    const { active, biome, inAtmosphere, intensity } = this._planetState;
    const profile = BIOME_AUDIO_PROFILES[biome] || BIOME_AUDIO_PROFILES.Meadow;
    const audible = (active || inAtmosphere) && intensity > 0;
    const targetBusGain = audible ? intensity * (active ? 1.0 : 0.65) : 0.0;

    rampParam(this._ambienceBus.gain, targetBusGain, now, audible ? 0.6 : Math.max(0.8, rampSeconds));

    if (audible) {
      const morph = 0.6;
      rampParam(this._windFilter?.frequency, profile.windFreq, now, morph);
      rampParam(this._windFilter?.Q, profile.windQ, now, morph);
      rampParam(this._windGain?.gain, profile.windGain, now, morph);
      rampParam(this._lfoOsc?.frequency, profile.pulseRate, now, morph);
      rampParam(this._lfoGain?.gain, profile.pulseDepth, now, morph);
      rampParam(this._droneOscA?.frequency, profile.droneFreq, now, morph);
      rampParam(this._droneOscB?.frequency, profile.droneFreq * 1.5, now, morph);
      rampParam(this._droneOscB?.detune, profile.droneDetune, now, morph);
      rampParam(this._droneFilter?.frequency, Math.min(480, profile.droneFreq * 3.2), now, morph);
      rampParam(this._droneGain?.gain, profile.droneGain, now, morph);
    }
  }

  _duckAmbience(depth = 0.72, hold = 0.08, release = 0.28) {
    if (!this._ctx || !this._ambienceDuck) return;
    const now = this._ctx.currentTime;
    const gain = this._ambienceDuck.gain;
    try {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(depth, now + 0.01);
      gain.setValueAtTime(depth, now + 0.01 + hold);
      gain.linearRampToValueAtTime(1.0, now + 0.01 + hold + release);
    } catch {
      // Ignore scheduling errors
    }
  }

  _canPlay() {
    if (this._disposed || !this._ctx || !this._sfxBus) return false;
    if (this._ctx.state === 'suspended') return false;
    return true;
  }

  update(dt, { walkingSpeed = 0, running = false, grounded = true, inPlanet = false } = {}) {
    if (!Number.isFinite(dt) || dt <= 0 || this._disposed) return;
    const stepDt = Math.min(dt, 0.15);

    // Footstep cadence while moving on a planetary surface
    if (inPlanet && grounded && walkingSpeed > 0.35) {
      const cadence = running ? 0.31 : 0.46;
      this._stepTimer += stepDt;
      if (this._stepTimer >= cadence) {
        this._stepTimer -= cadence;
        this.playFootstep(running);
      }
    } else {
      this._stepTimer = 0.25;
    }

    // Soft biome atmospheric accents only while on a planet or in its atmosphere
    const inAnyBiome = inPlanet || this._planetState.active || this._planetState.inAtmosphere;
    if (inAnyBiome && this._planetState.intensity > 0) {
      this._accentTimer -= stepDt;
      if (this._accentTimer <= 0) {
        const profile = BIOME_AUDIO_PROFILES[this._planetState.biome] || BIOME_AUDIO_PROFILES.Meadow;
        this._accentTimer = profile.accentInterval * (0.75 + Math.random() * 0.7);
        if (this._canPlay() && !this._muted) {
          this._playBiomeAccent(profile);
        }
      }
    }
  }

  _playBiomeAccent(profile) {
    const ctx = this._ctx;
    const now = ctx.currentTime;
    const dest = this._ambienceBus;

    if (profile.accentType === 'birds') {
      const base = 1850 + Math.random() * 750;
      const notes = Math.random() < 0.55 ? 2 : 3;
      for (let i = 0; i < notes; i++) {
        const t = now + i * 0.11;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(base * (1 + i * 0.08), t);
        osc.frequency.exponentialRampToValueAtTime(base * (1.22 + i * 0.06), t + 0.065);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.032, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.1);
      }
      return;
    }

    if (profile.accentType === 'chimes') {
      const scale = [523.25, 659.25, 783.99, 987.77, 1174.66, 1318.51];
      const freq = scale[Math.floor(Math.random() * scale.length)];
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      harmonic.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      harmonic.frequency.setValueAtTime(freq * 2, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.036, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);
      osc.connect(g);
      harmonic.connect(g);
      g.connect(dest);
      osc.start(now);
      harmonic.start(now);
      osc.stop(now + 1.4);
      harmonic.stop(now + 1.4);
      return;
    }

    if (profile.accentType === 'surf') {
      const src = ctx.createBufferSource();
      src.buffer = this._noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(170, now);
      filter.frequency.linearRampToValueAtTime(430, now + 0.9);
      filter.frequency.linearRampToValueAtTime(150, now + 2.5);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.11, now + 0.9);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
      src.connect(filter);
      filter.connect(g);
      g.connect(dest);
      src.start(now, Math.random() * 2.0, 2.65);
      return;
    }

    if (profile.accentType === 'rumble') {
      const src = ctx.createBufferSource();
      src.buffer = this._noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(115, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.14, now + 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.1);
      src.connect(filter);
      filter.connect(g);
      g.connect(dest);
      src.start(now, Math.random() * 2.0, 2.15);
      return;
    }

    // Default: gusts (Glacier / Rust)
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const startFreq = profile.windFreq * 0.9;
    const peakFreq = profile.windFreq * 1.45;
    filter.frequency.setValueAtTime(startFreq, now);
    filter.frequency.linearRampToValueAtTime(peakFreq, now + 0.65);
    filter.frequency.linearRampToValueAtTime(startFreq * 0.85, now + 1.85);
    filter.Q.value = Math.min(4.0, profile.windQ + 0.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.9);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(now, Math.random() * 2.0, 1.95);
  }

  playFootstep(running = false) {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    // Pick a pitch variant that never repeats the immediately preceding step
    let variant = Math.floor(Math.random() * 4);
    if (variant === this._lastStepVariant) variant = (variant + 1) % 4;
    this._lastStepVariant = variant;
    const pitchScale = 0.88 + variant * 0.08 + (Math.random() * 0.04 - 0.02);

    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime((running ? 460 : 340) * pitchScale, now);
    filter.Q.value = 1.4;

    const g = ctx.createGain();
    const peak = running ? 0.16 : 0.105;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    src.connect(filter);
    filter.connect(g);
    g.connect(this._sfxBus);
    src.start(now, Math.random() * 3.5, 0.095);

    // Soft low boot thump
    const thump = ctx.createOscillator();
    const tg = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime((running ? 112 : 94) * pitchScale, now);
    thump.frequency.exponentialRampToValueAtTime(48, now + 0.055);
    tg.gain.setValueAtTime(0.0001, now);
    tg.gain.linearRampToValueAtTime(running ? 0.11 : 0.07, now + 0.006);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    thump.connect(tg);
    tg.connect(this._sfxBus);
    thump.start(now);
    thump.stop(now + 0.075);
  }

  playJump() {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    // Subtle suit thruster whoosh
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(280, now);
    filter.frequency.exponentialRampToValueAtTime(920, now + 0.16);
    filter.Q.value = 1.5;

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.14, now + 0.025);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    src.connect(filter);
    filter.connect(ng);
    ng.connect(this._sfxBus);
    src.start(now, Math.random() * 3.0, 0.2);

    // Gentle upward spring tone
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.14);
    og.gain.setValueAtTime(0.0001, now);
    og.gain.linearRampToValueAtTime(0.085, now + 0.015);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
    osc.connect(og);
    og.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playLand() {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    // Grounded boot thump
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(122, now);
    osc.frequency.exponentialRampToValueAtTime(44, now + 0.11);
    og.gain.setValueAtTime(0.0001, now);
    og.gain.linearRampToValueAtTime(0.22, now + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(og);
    og.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + 0.14);

    // Short terrain scuff
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.14, now + 0.008);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(this._sfxBus);
    src.start(now, Math.random() * 3.0, 0.12);
  }

  playBlaster() {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    // Low-end punch so the shot has weight on small speakers
    const punch = ctx.createOscillator();
    const pg = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(175 * jitter, now);
    punch.frequency.exponentialRampToValueAtTime(52, now + 0.12);
    pg.gain.setValueAtTime(0.0001, now);
    pg.gain.linearRampToValueAtTime(0.28, now + 0.004);
    pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    punch.connect(pg);
    pg.connect(this._weaponsLimiter);
    punch.start(now);
    punch.stop(now + 0.15);

    // Crisp sci-fi harmonic sweep
    const sweep = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const sg = ctx.createGain();
    sweep.type = 'sawtooth';
    sweep.frequency.setValueAtTime(1180 * jitter, now);
    sweep.frequency.exponentialRampToValueAtTime(240 * jitter, now + 0.13);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2600, now);
    filter.frequency.exponentialRampToValueAtTime(620, now + 0.13);
    sg.gain.setValueAtTime(0.0001, now);
    sg.gain.linearRampToValueAtTime(0.2, now + 0.003);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);

    sweep.connect(filter);
    filter.connect(sg);
    sg.connect(this._weaponsLimiter);
    sweep.start(now);
    sweep.stop(now + 0.155);

    this._duckAmbience(0.75, 0.05, 0.22);
  }

  playMachineGun() {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    // Prevent micro-stacking faster than 45 ms so rapid fire stays crisp and never turns to mud
    if (now - this._lastMgTime < 0.045) return;
    this._lastMgTime = now;

    const jitter = 0.94 + Math.random() * 0.12;

    // Tight rotary autocannon body
    const body = ctx.createOscillator();
    const bg = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(155 * jitter, now);
    body.frequency.exponentialRampToValueAtTime(56, now + 0.06);
    bg.gain.setValueAtTime(0.0001, now);
    bg.gain.linearRampToValueAtTime(0.24, now + 0.003);
    bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);
    body.connect(bg);
    bg.connect(this._weaponsLimiter);
    body.start(now);
    body.stop(now + 0.08);

    // Short ballistic crack
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1350 * jitter, now);
    filter.Q.value = 1.1;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.22, now + 0.002);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.058);

    src.connect(filter);
    filter.connect(ng);
    ng.connect(this._weaponsLimiter);
    src.start(now, Math.random() * 3.5, 0.065);

    this._duckAmbience(0.78, 0.04, 0.18);
  }

  playHit(killed = false, hostile = false) {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    // Ranked confirmation channel: fade out any prior hit tick before starting a new one
    if (this._activeHitStop) {
      this._activeHitStop();
      this._activeHitStop = null;
    }

    if (killed) {
      const base = hostile ? 740 : 620;
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const g = ctx.createGain();
      oscA.type = 'sine';
      oscB.type = 'triangle';
      oscA.frequency.setValueAtTime(base, now);
      oscA.frequency.setValueAtTime(base * 1.25, now + 0.055);
      oscB.frequency.setValueAtTime(base * 1.5, now + 0.055);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.18, now + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

      oscA.connect(g);
      oscB.connect(g);
      g.connect(this._sfxBus);
      oscA.start(now);
      oscB.start(now + 0.055);
      oscA.stop(now + 0.2);
      oscB.stop(now + 0.2);

      this._activeHitStop = () => {
        try {
          const t = ctx.currentTime;
          g.gain.cancelScheduledValues(t);
          g.gain.setValueAtTime(g.gain.value, t);
          g.gain.linearRampToValueAtTime(0.0001, t + 0.012);
        } catch {
          // Ignore
        }
      };
      return;
    }

    // Crisp dry hit confirmation tick
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(hostile ? 1280 : 1040, now);
    osc.frequency.exponentialRampToValueAtTime(hostile ? 880 : 720, now + 0.045);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
    osc.connect(g);
    g.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + 0.055);

    this._activeHitStop = () => {
      try {
        const t = ctx.currentTime;
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(g.gain.value, t);
        g.gain.linearRampToValueAtTime(0.0001, t + 0.01);
      } catch {
        // Ignore
      }
    };
  }

  playBite() {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    // Low snarly growl + impact thud
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(46, now + 0.2);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.exponentialRampToValueAtTime(160, now + 0.2);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    osc.connect(filter);
    filter.connect(g);
    g.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + 0.23);

    // Impact crunch
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.setValueAtTime(420, now);
    nf.Q.value = 1.2;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.18, now + 0.006);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    src.connect(nf);
    nf.connect(ng);
    ng.connect(this._sfxBus);
    src.start(now, Math.random() * 3.0, 0.15);
  }

  playTouchdown() {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    // Heavy atmospheric settle thud
    const thud = ctx.createOscillator();
    const tg = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(98, now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.34);
    tg.gain.setValueAtTime(0.0001, now);
    tg.gain.linearRampToValueAtTime(0.3, now + 0.015);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    thud.connect(tg);
    tg.connect(this._sfxBus);
    thud.start(now);
    thud.stop(now + 0.4);

    // Hydraulic landing strut hiss
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(940, now + 0.04);
    filter.frequency.exponentialRampToValueAtTime(320, now + 0.42);
    filter.Q.value = 2.0;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now + 0.04);
    ng.gain.linearRampToValueAtTime(0.14, now + 0.09);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(this._sfxBus);
    src.start(now + 0.04, Math.random() * 2.5, 0.42);
  }

  playLiftoff() {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    // Rising thruster ignition roar
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(160, now);
    filter.frequency.exponentialRampToValueAtTime(1180, now + 0.55);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.24, now + 0.14);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(this._sfxBus);
    src.start(now, Math.random() * 2.5, 0.7);

    // Rising harmonic turbine sweep
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(76, now);
    osc.frequency.exponentialRampToValueAtTime(248, now + 0.58);
    og.gain.setValueAtTime(0.0001, now);
    og.gain.linearRampToValueAtTime(0.16, now + 0.1);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
    osc.connect(og);
    og.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + 0.68);
  }

  /** Smoothly modulates atmospheric ship engine/air-rush hum while flying inside a planet's atmosphere. */
  setShipFlightAudio(active, speedRatio = 0, boosting = false) {
    if (!this._ctx || !this._flightGain || !this._flightFilter) return;
    const now = this._ctx.currentTime;
    const sp = clamp(Number(speedRatio) || 0, 0, 1.5);
    const targetGain = active ? (0.04 + Math.min(1, sp) * 0.14 + (boosting ? 0.08 : 0)) : 0.0;
    const targetFreq = active ? 220 + sp * 620 + (boosting ? 420 : 0) : 220;
    this._flightGain.gain.setTargetAtTime(targetGain, now, active ? 0.14 : 0.25);
    this._flightFilter.frequency.setTargetAtTime(targetFreq, now, 0.16);
  }

  /** Aerodynamic plasma rush + low-pressure bass swell when crossing into a planet's atmosphere. */
  playAtmoEntry() {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(220, now);
    filter.frequency.exponentialRampToValueAtTime(1650, now + 0.52);
    filter.frequency.exponentialRampToValueAtTime(540, now + 0.92);
    filter.Q.value = 1.1;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.28, now + 0.28);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(this._sfxBus);
    src.start(now, Math.random() * 2.5, 1.0);

    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(98, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.65);
    sg.gain.setValueAtTime(0.0001, now);
    sg.gain.linearRampToValueAtTime(0.22, now + 0.14);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
    sub.connect(sg);
    sg.connect(this._sfxBus);
    sub.start(now);
    sub.stop(now + 0.75);
  }

  /** Air-thinning decompression sweep into vacuum silence when leaving a planet's atmosphere. */
  playAtmoExit() {
    if (!this._canPlay()) return;
    const ctx = this._ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1450, now);
    filter.frequency.exponentialRampToValueAtTime(175, now + 0.75);
    filter.Q.value = 0.9;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.22, now + 0.08);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.78);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(this._sfxBus);
    src.start(now, Math.random() * 2.5, 0.85);

    const tone = ctx.createOscillator();
    const tg = ctx.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(320, now);
    tone.frequency.exponentialRampToValueAtTime(92, now + 0.62);
    tg.gain.setValueAtTime(0.0001, now);
    tg.gain.linearRampToValueAtTime(0.11, now + 0.06);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.66);
    tone.connect(tg);
    tg.connect(this._sfxBus);
    tone.start(now);
    tone.stop(now + 0.7);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._activeHitStop = null;

    const stopNode = (node) => {
      if (!node) return;
      try {
        if (typeof node.stop === 'function') node.stop();
      } catch {
        // Ignore already stopped
      }
      try {
        if (typeof node.disconnect === 'function') node.disconnect();
      } catch {
        // Ignore
      }
    };

    stopNode(this._windSource);
    stopNode(this._flightSource);
    stopNode(this._lfoOsc);
    stopNode(this._droneOscA);
    stopNode(this._droneOscB);

    this._windSource = null;
    this._flightSource = null;
    this._flightFilter = null;
    this._flightGain = null;
    this._lfoOsc = null;
    this._droneOscA = null;
    this._droneOscB = null;
    this._windFilter = null;
    this._windGain = null;
    this._lfoGain = null;
    this._droneFilter = null;
    this._droneGain = null;
    this._ambienceBus = null;
    this._ambienceDuck = null;
    this._sfxBus = null;
    this._weaponsLimiter = null;
    this._masterLimiter = null;
    this._masterGain = null;
    this._noiseBuffer = null;

    if (this._ctx) {
      const ctx = this._ctx;
      this._ctx = null;
      if (typeof ctx.close === 'function') {
        ctx.close().catch(() => {});
      }
    }
  }
}
