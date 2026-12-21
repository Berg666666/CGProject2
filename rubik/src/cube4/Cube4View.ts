/**
 * 4x4 视图——n = 4 的通用 N x N 视图（`cubeN/CubeNView.ts`）。
 */
import { CubeNView } from '../cubeN/CubeNView.ts';
import type { Cube4State } from './Cube4State.ts';

export class Cube4View extends CubeNView {
  constructor(state: Cube4State) {
    super(state);
  }
}