/**
 * 4x4 view — the generic N x N view (`cubeN/CubeNView.ts`) with n = 4.
 */
import { CubeNView } from '../cubeN/CubeNView.ts';
import type { Cube4State } from './Cube4State.ts';

export class Cube4View extends CubeNView {
  constructor(state: Cube4State) {
    super(state);
  }
}