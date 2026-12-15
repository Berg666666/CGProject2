/**
 * Render-versus-state consistency check for the 4x4 cube — the generic N x N
 * check (`checkRenderedFacesN`) applied to `Cube4State`.
 */
import type * as THREE from 'three';
import type { Cube4State } from '../src/cube4/Cube4State.ts';
import { checkRenderedFacesN, type FaceCheckN } from './renderCheckN.ts';

export type FaceCheck4 = FaceCheckN;

export function checkRenderedFaces4(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  state: Cube4State,
): FaceCheck4[] {
  return checkRenderedFacesN(renderer, scene, state);
}