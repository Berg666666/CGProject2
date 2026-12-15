/**
 * three.js side of the baked ambient occlusion (see `cube/aoField.ts`).
 *
 * The AO field is sampled once per cubie vertex at startup (three canonical
 * pieces, memoised, ~0.2 s) and stored as the `aBakeAo` vertex attribute on a
 * per-cubie clone of the body geometry. The body material then scales three's
 * indirect lighting terms by that attribute in the same place three applies an
 * aoMap — so the grooves between cubies lose their environment reflection while
 * direct light and the shadow map are untouched.
 *
 * Only cubie bodies carry the attribute: stickers sit 0.04 above the body top,
 * above the neighbouring cubies, so their baked AO is 1.0 everywhere (asserted
 * in `research/verify.ts`).
 */
import * as THREE from 'three';
import { aoAt } from '../cube/aoField.ts';
import type { Vec3 } from '../cube/math.ts';

/** Vertex attribute name, referenced by the injected GLSL below. */
const AO_ATTRIBUTE = 'aBakeAo';

/**
 * Clones `base` and adds the baked AO of a piece sitting at `home` as a
 * per-vertex attribute. The geometry positions are in the piece's own frame,
 * which is exactly what `aoAt` expects.
 */
export function withBakedAo(
  base: THREE.BufferGeometry,
  home: Vec3,
  sample: (home: Vec3, local: Vec3, normal: Vec3) => number = aoAt,
): THREE.BufferGeometry {
  const geometry = base.clone();
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const count = position.count;
  const ao = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const local: Vec3 = [position.getX(i), position.getY(i), position.getZ(i)];
    const n: Vec3 = [normal.getX(i), normal.getY(i), normal.getZ(i)];
    ao[i] = sample(home, local, n);
  }

  geometry.setAttribute(AO_ATTRIBUTE, new THREE.BufferAttribute(ao, 1));
  return geometry;
}

/** Material callback: forwards the attribute to the fragment stage and scales indirect light. */
export function injectBakedAo(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>\nattribute float ${AO_ATTRIBUTE};\nvarying float vBakeAo;`,
    )
    .replace('#include <begin_vertex>', `#include <begin_vertex>\nvBakeAo = ${AO_ATTRIBUTE};`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nuniform float uBakeAoAmount;\nvarying float vBakeAo;`)
    .replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
float bakeAo = mix( 1.0, vBakeAo, uBakeAoAmount );
reflectedLight.indirectDiffuse *= bakeAo;
#ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= bakeAo;
#endif
reflectedLight.indirectSpecular *= bakeAo;`,
    );
}
