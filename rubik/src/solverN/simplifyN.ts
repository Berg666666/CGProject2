/**
 * Cancels redundant moves in N x N notation.
 *
 * Shares the implementation with the 4x4 solver (`cube/layeredSimplify.ts`):
 * same-face layer sums plus commuting opposite faces (R/L, U/D, F/B).
 */
import type { MoveN } from '../cubeN/CubeNState.ts';
import { simplifyLayered, simplifyLayeredTagged } from '../cube/layeredSimplify.ts';

export interface TaggedMoveN {
  move: MoveN;
  stage: number;
}

export function simplifyMovesN(moves: readonly MoveN[]): MoveN[] {
  return simplifyLayered<MoveN>(moves);
}

export function simplifyTaggedMovesN(moves: readonly TaggedMoveN[]): TaggedMoveN[] {
  return simplifyLayeredTagged<MoveN>(moves);
}
