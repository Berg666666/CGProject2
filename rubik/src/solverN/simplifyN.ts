/**
 * 消除 N x N 记号中的冗余转动。
 *
 * 与 4x4 求解器共用同一份实现（`cube/layeredSimplify.ts`）：同面各层转动
 * 求和，以及相对两面可交换（R/L、U/D、F/B）。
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
