/**
 * Composable Three.js onBeforeCompile shader chaining utility.
 *
 * Adapted from Plastic Jungle's `chain()` architecture: preserves any prior
 * `onBeforeCompile` hook on a material and composes a deterministic
 * `customProgramCacheKey` from structural patch keys only (never baking
 * uniform values into the cache key so WebGL programs are shared across colors).
 */

/**
 * Attaches a composable shader patch to a Three.js material.
 *
 * @template {import('three').Material} M
 * @param {M} material
 * @param {string} key Structural cache key (must reflect shader code shape only)
 * @param {(shader: any, renderer?: any) => void} patchFn
 * @returns {M}
 */
export function chainShader(material, key, patchFn) {
  if (!material || typeof patchFn !== 'function') return material;

  const hasOwnCompile = Object.prototype.hasOwnProperty.call(material, 'onBeforeCompile');
  const prevCompile = hasOwnCompile ? material.onBeforeCompile : null;

  const hasOwnKey = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey');
  const prevKeyFn = hasOwnKey ? material.customProgramCacheKey : null;

  material.customProgramCacheKey = function () {
    const prev = prevKeyFn ? prevKeyFn.call(this) : '';
    return prev ? `${prev}|${key}` : key;
  };

  material.onBeforeCompile = function (shader, renderer) {
    if (prevCompile) prevCompile.call(this, shader, renderer);
    patchFn(shader, renderer);
  };

  material.needsUpdate = true;
  return material;
}

/**
 * Idempotently injects a `varying vec3 <name>` computed in `#include <begin_vertex>`.
 */
export function injectVaryingVec3(shader, name, vertexExpr) {
  const decl = `varying vec3 ${name};`;
  if (!shader.vertexShader.includes(decl)) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${decl}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${name} = ${vertexExpr};`);
  }
  if (!shader.fragmentShader.includes(decl)) {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>\n${decl}`
    );
  }
}

/**
 * Idempotently injects `varying mat3 vGfxTurn` carrying object-to-view rotation
 * (including `instanceMatrix` for InstancedMesh) so analytic object-space
 * surface gradients orient cleanly into view space.
 */
export function injectTurnBasis(shader) {
  const decl = 'varying mat3 vGfxTurn;';
  if (!shader.vertexShader.includes(decl)) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${decl}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGfxTurn = mat3(modelViewMatrix);
        #ifdef USE_INSTANCING
          vGfxTurn = vGfxTurn * mat3(instanceMatrix);
        #endif`
      );
  }
  if (!shader.fragmentShader.includes(decl)) {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>\n${decl}`
    );
  }
}
