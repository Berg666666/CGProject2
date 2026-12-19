import type { CubeNView } from './CubeNView.ts';
import {
  moveToTurnN,
  turnAngleDegreesN,
  type CubeNState,
  type CubieStateN,
  type MoveN,
  type TurnN,
} from './CubeNState.ts';
import { TurnAnimatorCore, type TurnAnimatorHooks } from '../cube/turnAnimatorCore.ts';

/** Plays N x N slice rotations one at a time (shared engine in `TurnAnimatorCore`). */
export class TurnAnimatorN extends TurnAnimatorCore<
  TurnN,
  MoveN,
  CubieStateN,
  CubeNState,
  CubeNView
> {
  constructor(state: CubeNState, view: CubeNView) {
    const hooks: TurnAnimatorHooks<TurnN, MoveN, CubieStateN> = {
      moveToTurn: (move) => moveToTurnN(move, state.n),
      angleDegrees: turnAngleDegreesN,
      inLayer: (turn, cubie) => turn.layers.includes(cubie.pos[turn.axis]),
      sameLayer: (a, b) =>
        a.axis === b.axis &&
        a.layers.length === b.layers.length &&
        a.layers.every((layer, i) => layer === b.layers[i]),
      withTurns: (turn, turns) => ({ ...turn, turns }),
    };
    super(state, view, hooks);
  }
}
