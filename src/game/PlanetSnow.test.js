import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyGlacierSnowShader, PlanetSnowWeather } from './PlanetSnow.js';

function createMockShader() {
  return {
    uniforms: {},
    vertexShader: [
      '#include <common>',
      'void main() {',
      '  #include <begin_vertex>',
      '}',
    ].join('\n'),
    fragmentShader: [
      '#include <common>',
      'void main() {',
      '  vec3 outgoingLight = vec3(1.0);',
      '  vec4 diffuseColor = vec4(1.0);',
      '  #include <opaque_fragment>',
      '  #include <tonemapping_fragment>',
      '}',
    ].join('\n'),
  };
}

test('applyGlacierSnowShader is null-safe and chains cleanly with existing onBeforeCompile and customProgramCacheKey', () => {
  assert.equal(applyGlacierSnowShader(null), null);

  const calls = [];
  const mat = {
    needsUpdate: false,
    customProgramCacheKey() {
      return 'planet-base_planet-daynight-0.08-0.16';
    },
    onBeforeCompile(shader) {
      calls.push('daynight');
      shader.uniforms.uPlanetSunDir = { value: new THREE.Vector3(0, 1, 0) };
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <tonemapping_fragment>',
        '/* daynight */\n#include <tonemapping_fragment>'
      );
    },
  };

  const sunUniform = { value: new THREE.Vector3(0.4, 0.85, 0.3).normalize() };
  const timeUniform = { value: 12.5 };

  const returned = applyGlacierSnowShader(mat, { sunUniform, timeUniform });
  assert.equal(returned, mat);
  assert.equal(mat.needsUpdate, true);

  const cacheKey = mat.customProgramCacheKey();
  assert.ok(cacheKey.includes('planet-base_planet-daynight-0.08-0.16'), 'must preserve prior cache key');
  assert.ok(cacheKey.includes('glacier-snow'), 'must append snow cache key suffix');

  const shader = createMockShader();
  mat.onBeforeCompile(shader, null);

  assert.deepEqual(calls, ['daynight'], 'must invoke prior onBeforeCompile hook');
  assert.equal(shader.uniforms.uSnowSunDir, sunUniform, 'must bind provided sunUniform directly');
  assert.equal(shader.uniforms.uSnowTime, timeUniform, 'must bind provided timeUniform directly');
  assert.ok(shader.uniforms.uPlanetSunDir, 'prior hook uniforms must remain intact');

  // Vertex shader object-space & world-space varyings
  assert.ok(shader.vertexShader.includes('varying vec3 vSnowObjPos;'));
  assert.ok(shader.vertexShader.includes('varying vec3 vSnowWorldPos;'));
  assert.ok(shader.vertexShader.includes('varying vec3 vSnowWorldNormal;'));
  assert.ok(shader.vertexShader.includes('vSnowObjPos = transformed;'));

  // Fragment shader wobble-fx snow layers injected before #include <opaque_fragment>
  const frag = shader.fragmentShader;
  const opaqueIdx = frag.indexOf('#include <opaque_fragment>');
  assert.ok(opaqueIdx > 0, 'fragment shader must retain #include <opaque_fragment>');

  const requiredSnippets = [
    '_snowSkyTint',       // 1. Cool arctic skylight shadow tint
    '_snowIceBounce',     // 1. Multi-bounce ice shadow tint
    '_snowSss',           // 2. Wrap + backlit subsurface scattering
    '_snowWrap',          // 2. Wrap diffuse term
    '_snowBack',          // 2. Backlit forward scatter
    '_snowCrystalGlint',  // 3. View-dependent micro-crystal glints
    '_snowGlintTotal',    // 3. Glint contribution added to outgoingLight
    '_snowGrainNoise',    // 4. Powdery snowdrift micro-grain
    '_snowPits',          // 4. Close-up grain modulation
  ];

  for (const snippet of requiredSnippets) {
    const idx = frag.indexOf(snippet);
    assert.ok(idx !== -1, `missing expected GLSL snow snippet: ${snippet}`);
    assert.ok(idx < opaqueIdx, `${snippet} must be injected before #include <opaque_fragment>`);
  }

  // Day/night terminator hook remains after opaque_fragment
  assert.ok(frag.includes('/* daynight */'));
});

test('PlanetSnowWeather toggles visibility, obeys spherical radial gravity, and disposes cleanly', () => {
  const scene = new THREE.Scene();
  const desktopWeather = new PlanetSnowWeather(scene, { isMobile: false });
  const mobileWeather = new PlanetSnowWeather(null, { isMobile: true });

  assert.ok(desktopWeather.points instanceof THREE.Points);
  assert.equal(desktopWeather.points.visible, false, 'starts hidden until near a Glacier planet');
  assert.equal(scene.children.includes(desktopWeather.points), true, 'added to scene');
  assert.ok(
    mobileWeather.count < desktopWeather.count,
    `mobile count (${mobileWeather.count}) should be smaller than desktop (${desktopWeather.count})`
  );

  // Inactive update keeps weather hidden and does zero particle work
  const planetPos = new THREE.Vector3(100, 0, 0);
  const planetRadius = 24;
  // Player standing on the +X equator of the spherical planet (radial up = +X, gravity = -X)
  const up = new THREE.Vector3(1, 0, 0);
  const center = new THREE.Vector3(100 + planetRadius + 2.0, 0, 0);

  desktopWeather.update(0.016, { active: false, center, planetPos, planetRadius, up, intensity: 1 });
  assert.equal(desktopWeather.points.visible, false);
  assert.equal(desktopWeather.time, 0, 'inactive update must not advance simulation time');

  // First active update seeds particles and makes weather visible
  desktopWeather.update(0, { active: true, center, planetPos, planetRadius, up, intensity: 1 });
  assert.equal(desktopWeather.points.visible, true);

  const posArr = desktopWeather.points.geometry.attributes.position.array;
  const beforeDistances = [];
  for (let i = 0; i < desktopWeather.flakeCount; i += 1) {
    const px = posArr[i * 3];
    const py = posArr[i * 3 + 1];
    const pz = posArr[i * 3 + 2];
    assert.ok(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz));
    beforeDistances.push(Math.hypot(px - planetPos.x, py - planetPos.y, pz - planetPos.z));
  }

  // Advance one frame: non-respawned snowflakes must fall radially inward toward planetPos (-up)
  desktopWeather.update(0.05, { active: true, center, planetPos, planetRadius, up, intensity: 1 });
  let inwardCount = 0;
  let comparedCount = 0;
  for (let i = 0; i < desktopWeather.flakeCount; i += 1) {
    const px = posArr[i * 3];
    const py = posArr[i * 3 + 1];
    const pz = posArr[i * 3 + 2];
    assert.ok(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz));
    const afterDist = Math.hypot(px - planetPos.x, py - planetPos.y, pz - planetPos.z);
    // Ignore flakes that wrapped/respawned to the top of the volume
    if (afterDist - beforeDistances[i] < 1.0) {
      comparedCount += 1;
      if (afterDist < beforeDistances[i]) inwardCount += 1;
    }
  }
  assert.ok(comparedCount > 100, 'should have plenty of non-wrapped flakes to compare');
  assert.ok(
    inwardCount / comparedCount > 0.85,
    `expected snowflakes to fall radially inward along -up, got ${inwardCount}/${comparedCount}`
  );

  // Deactivating hides the weather again
  desktopWeather.update(0.016, { active: false, center, planetPos, planetRadius, up, intensity: 1 });
  assert.equal(desktopWeather.points.visible, false);

  // Dispose removes from scene and marks disposed
  desktopWeather.dispose(scene);
  assert.equal(desktopWeather.disposed, true);
  assert.equal(scene.children.includes(desktopWeather.points), false);

  // Post-dispose update is a safe no-op
  desktopWeather.update(0.016, { active: true, center, planetPos, planetRadius, up, intensity: 1 });
  assert.equal(desktopWeather.points.visible, false);

  mobileWeather.dispose();
});
