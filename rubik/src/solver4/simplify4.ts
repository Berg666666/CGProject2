/**
 * Cancels redundant moves in 4x4 notation.
 *
 * The rules live in `cube/layeredSimplify.ts` so the 4x4 and 5x5 solvers use
 * the same implementation: same-face layer sums plus commuting opposite faces.
 */
import type { Move4 } from '../cube4/Cube4State.ts';
import { simplifyLayered, simplifyLayeredTagged } from '../cube/layeredSimplify.ts';

export function simplifyMoves4(moves: readonly Move4[]): Move4[] {
  return simplifyLayered<Move4>(moves);
}

export interface TaggedMove4 {
  move: Move4;
  /** Index of the stage the move is attributed to. */
  stage: number;
}

/**
 * Same simplification as `simplifyMoves4`, but keeps a stage tag on each move
 * so a merged move across a stage boundary can still be attributed to one
 * stage in the timeline summary.
 */
export function simplifyTaggedMoves4(moves: readonly TaggedMove4[]): TaggedMove4[] {
  return simplifyLayeredTagged<Move4>(moves);
}
