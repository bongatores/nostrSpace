import test from 'node:test';
import assert from 'node:assert/strict';
import { BIOME_AUDIO_PROFILES, PlanetAudio } from './PlanetAudio.js';

const EXPECTED_BIOMES = [
  'Meadow',
  'Rust',
  'Glacier',
  'Magma',
  'Biolume',
  'Oceanic',
  'Crystal',
];

test('BIOME_AUDIO_PROFILES defines all 7 biomes with valid numeric audio parameters', () => {
  for (const biome of EXPECTED_BIOMES) {
    const profile = BIOME_AUDIO_PROFILES[biome];
    assert.ok(profile, `missing profile for ${biome}`);
    assert.equal(typeof profile.windFreq, 'number');
    assert.ok(profile.windFreq > 40 && profile.windFreq < 4000, `${biome} windFreq out of range`);
    assert.equal(typeof profile.windQ, 'number');
    assert.ok(profile.windQ > 0 && profile.windQ < 20, `${biome} windQ out of range`);
    assert.equal(typeof profile.droneFreq, 'number');
    assert.ok(profile.droneFreq > 20 && profile.droneFreq < 1000, `${biome} droneFreq out of range`);
    assert.equal(typeof profile.pulseRate, 'number');
    assert.ok(profile.pulseRate > 0 && profile.pulseRate < 5, `${biome} pulseRate out of range`);
    assert.equal(typeof profile.pulseDepth, 'number');
    assert.ok(profile.pulseDepth > 0, `${biome} pulseDepth must be positive`);
    assert.equal(typeof profile.accentType, 'string');
  }

  // Biomes should have distinct wind filter frequencies so each planet feels unique
  const uniqueWindFreqs = new Set(EXPECTED_BIOMES.map((b) => BIOME_AUDIO_PROFILES[b].windFreq));
  assert.equal(uniqueWindFreqs.size, EXPECTED_BIOMES.length);
});

test('PlanetAudio safely instantiates, toggles mute, updates, and plays all cues without AudioContext', () => {
  const audio = new PlanetAudio();
  assert.equal(audio.muted, false);

  // Unlock is a safe no-op in Node (no window / AudioContext)
  assert.equal(audio.unlock(), false);

  // Mute toggling works cleanly
  assert.equal(audio.toggleMute(), true);
  assert.equal(audio.muted, true);
  assert.equal(audio.setMuted(false), false);
  assert.equal(audio.muted, false);

  // Planet state transitions (atmosphere -> surface -> vacuum) do not throw
  assert.doesNotThrow(() => {
    audio.setPlanetState({ active: false, biome: 'Oceanic', inAtmosphere: true, intensity: 0.7 });
    audio.setPlanetState({ active: true, biome: 'Crystal', inAtmosphere: true, intensity: 1 });
    audio.setPlanetState({ active: true, biome: 'Volcanic', inAtmosphere: true, intensity: 0.9 });
    audio.setPlanetState({ active: false, biome: 'Meadow', inAtmosphere: false, intensity: 0 });
  });

  // Update loop handles walking, running, airborne, and invalid dt safely
  assert.doesNotThrow(() => {
    for (let i = 0; i < 20; i++) {
      audio.update(0.05, { walkingSpeed: 5.5, running: false, grounded: true, inPlanet: true });
    }
    for (let i = 0; i < 20; i++) {
      audio.update(0.05, { walkingSpeed: 8.6, running: true, grounded: true, inPlanet: true });
    }
    audio.update(0.05, { walkingSpeed: 0, running: false, grounded: false, inPlanet: false });
    audio.update(NaN, {});
    audio.update(-1, {});
  });

  // All SFX methods are safe no-ops in Node
  assert.doesNotThrow(() => {
    audio.playFootstep(false);
    audio.playFootstep(true);
    audio.playJump();
    audio.playLand();
    audio.playBlaster();
    audio.playMachineGun();
    audio.playHit(false, false);
    audio.playHit(true, false);
    audio.playHit(true, true);
    audio.playBite();
    audio.playTouchdown();
    audio.playLiftoff();
    audio.playAtmoEntry();
    audio.playAtmoExit();
    audio.setShipFlightAudio(true, 0.8, true);
    audio.setShipFlightAudio(false, 0, false);
  });

  // Dispose is idempotent
  assert.doesNotThrow(() => {
    audio.dispose();
    audio.dispose();
  });
});
