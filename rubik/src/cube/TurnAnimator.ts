import type { CubeView } from './CubeView.ts';
import { moveToTurn, turnAngleDegrees, type CubeState, type CubieState, type Move, type Turn } from './CubeState.ts';
import { TurnAnimatorCore, type TurnAnimatorHooks } from './turnAnimatorCore.ts';

const HOOKS: TurnAnimatorHooks<Turn, Move, CubieState> = {
  moveToTurn,
  angleDegrees: turnAngleDegrees,
  inLayer: (turn, cubie) => cubie.pos[turn.axis] === turn.layer,
  sameLayer: (a, b) => a.axis === b.axis && a.layer === b.layer,
  withTurns: (turn, turns) => ({ axis: turn.axis, layer: turn.layer, turns }),
};

/**
 * 逐个播放 3x3 切片旋转（共享回放引擎见 `TurnAnimatorCore`）。
 */
export class TurnAnimator extends TurnAnimatorCore<Turn, Move, CubieState, CubeState, CubeView> {
  constructor(state: CubeState, view: CubeView) {
    super(state, view, HOOKS);
  }
}
