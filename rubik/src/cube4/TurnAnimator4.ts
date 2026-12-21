/**
 * 4x4 转动动画器——即通用的 N x N 动画器（`cubeN/TurnAnimatorN.ts`）。
 */
import { TurnAnimatorN } from '../cubeN/TurnAnimatorN.ts';
import type { CubeNView } from '../cubeN/CubeNView.ts';
import type { Cube4State } from './Cube4State.ts';

export class TurnAnimator4 extends TurnAnimatorN {
  constructor(state: Cube4State, view: CubeNView) {
    super(state, view);
  }
}