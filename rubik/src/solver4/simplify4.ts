/**
 * 消除 4x4 记号中的冗余转动。
 *
 * 规则实现在 `cube/layeredSimplify.ts` 中，以便 4x4 与 5x5 求解器共用同一份
 * 实现：同面各层转动求和，以及相对两面可交换。
 */
import type { Move4 } from '../cube4/Cube4State.ts';
import { simplifyLayered, simplifyLayeredTagged } from '../cube/layeredSimplify.ts';

export function simplifyMoves4(moves: readonly Move4[]): Move4[] {
  return simplifyLayered<Move4>(moves);
}

export interface TaggedMove4 {
  move: Move4;
  /** 该转动所归属阶段的索引。 */
  stage: number;
}

/**
 * 与 `simplifyMoves4` 相同的化简，但会为每个转动保留阶段标签，这样跨阶段
 * 边界合并得到的转动在时间线汇总中仍可归属于某一个阶段。
 */
export function simplifyTaggedMoves4(moves: readonly TaggedMove4[]): TaggedMove4[] {
  return simplifyLayeredTagged<Move4>(moves);
}
