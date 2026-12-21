/**
 * 某一类槽位上三循环的 setup 搜索表。
 *
 * 一个基础公式循环三个槽位 a→b→c→a。用 setup 序列 S 共轭这个公式
 * （`S⁻¹ · base · S`）会循环这三个槽位在 S 作用下的像，因此只要知道从基础
 * 三元组到目标三元组的路径，就能到达任意槽位有序三元组。有序三元组总共只有
 * 24·23·22 = 12144 个，所以一次性 BFS 即可实现 O(1) 的 setup 查询。
 */
import { Cube4State, type Move4 } from '../cube4/Cube4State.ts';
import {
  ALL_MOVES4,
  CENTER_SLOT_INDEX,
  CORNER_SLOT_INDEX,
  SLOTS_BY_KIND,
  WING_SLOT_INDEX,
  inverseMoves4,
  movePermutation,
} from './slots4.ts';
import {
  buildTripleSetupTableCore,
  cycleTripleFromPermutation,
  type TripleSetupTable as GenericTripleSetupTable,
} from '../solverCommon/tripleTableCore.ts';

export type TripleSetupTable = GenericTripleSetupTable<Move4>;
export type { TripleSetupTable as TripleSetupTableCore } from '../solverCommon/tripleTableCore.ts';

const indexForKind = (kind: 1 | 2 | 3) =>
  kind === 1 ? CENTER_SLOT_INDEX : kind === 2 ? WING_SLOT_INDEX : CORNER_SLOT_INDEX;

export function sequencePermutation(moves: readonly Move4[], kind: 1 | 2 | 3): Int32Array {
  const slots = SLOTS_BY_KIND[kind];
  const index = indexForKind(kind);
  const state = new Cube4State();
  state.applyMoves(moves);
  const perm = new Int32Array(slots.length);
  for (let from = 0; from < slots.length; from++) {
    const home = slots[from];
    const cubie = state.cubies.find(
      (c) => c.home[0] === home[0] && c.home[1] === home[1] && c.home[2] === home[2],
    );
    if (!cubie) throw new Error('slot missing after sequence');
    perm[from] = index.get(cubie.pos.join(','))!;
  }
  return perm;
}

/** 提取基础公式的有序三循环，其他任何情况都会报错。 */
export function cycleTripleOf(moves: readonly Move4[], kind: 1 | 2 | 3): [number, number, number] {
  return cycleTripleFromPermutation(
    sequencePermutation(moves, kind),
    `base macro on kind ${kind}`,
  );
}

export function buildTripleSetupTable(
  kind: 1 | 2 | 3,
  baseMacro: readonly Move4[],
): TripleSetupTable {
  const baseTriple = cycleTripleOf(baseMacro, kind);
  const perms = ALL_MOVES4.map((move) => movePermutation(move, kind));
  return buildTripleSetupTableCore({
    baseTriple,
    baseMacro,
    allMoves: ALL_MOVES4,
    movePerms: perms,
    inverseMoves: inverseMoves4,
  });
}
