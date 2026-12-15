/**
 * Dev-only bridge to the pixel-level render checks.
 *
 * Kept in its own module and imported dynamically only under
 * `import.meta.env.DEV`, so production builds do not emit the check code.
 */
import type * as THREE from 'three';
import type { Cube4State } from '../cube4/Cube4State.ts';
import type { Cube5State } from '../cubeN/Cube5State.ts';
import { checkRenderedFaces4 } from '../../research/renderCheck4.ts';
import { checkRenderedFacesN } from '../../research/renderCheckN.ts';

export function checkRenderedFacesFor(
  n: 4 | 5,
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  state: unknown,
): { mismatches: number }[] {
  if (n === 4) return checkRenderedFaces4(renderer, scene, state as Cube4State);
  return checkRenderedFacesN(renderer, scene, state as Cube5State);
}
