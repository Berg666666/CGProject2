/**
 * 24 槽位轨道上三循环的 setup 搜索表。
 *
 * 给定一个循环三个槽位（a -> b -> c -> a）并固定轨道上其余槽位的基础公式，
 * 用 setup 序列 S 共轭它，会在这些槽位于 S 作用下的像上产生相同的循环。
 * 对 24 槽位轨道的有序三元组做一次 BFS（24*23*22 = 12144 个状态），即可
 * 让每次 setup 查询都在 O(1) 时间内完成。
 */
import { CubeNState, type MoveN } from '../cubeN/CubeNState.ts';
import {
  allMovesN,
  inverseMovesN,
  movePermutationN,
} from './slotsN.ts';
import type { Vec3 } from '../cube/math.ts';
import {
  buildTripleSetupTableCore,
  cycleTripleFromPermutation,
  type TripleSetupTable as GenericTripleSetupTable,
} from '../solverCommon/tripleTableCore.ts';

export type TripleSetupTableN = GenericTripleSetupTable<MoveN>;

export function cycleTripleOfN(
  moves: readonly MoveN[],
  slots: readonly Vec3[],
  n: number,
): [number, number, number] {
  const state = new CubeNState(n);
  state.applyMoves(moves);

  // 槽位置换把归位槽映射到它们移动后到达的槽位。
  const index = new Map(slots.map((p, i) => [p.join(','), i]));
  const perm = new Int32Array(slots.length);
  for (let from = 0; from < slots.length; from++) {
    const home = slots[from];
    const cubie = state.cubies.find(
      (c) => c.home[0] === home[0] && c.home[1] === home[1] && c.home[2] === home[2],
    );
    if (!cubie) throw new Error('slot missing after sequence');
    perm[from] = index.get(cubie.pos.join(','))!;
  }
  return cycleTripleFromPermutation(perm, 'base macro');
}

export function buildTripleSetupTableN(
  n: number,
  slots: readonly Vec3[],
  baseMacro: readonly MoveN[],
): TripleSetupTableN {
  const baseTriple = cycleTripleOfN(baseMacro, slots, n);
  const allMoves = allMovesN();
  const perms = allMoves.map((move) => movePermutationN(move, slots, n));
  return buildTripleSetupTableCore({
    baseTriple,
    baseMacro,
    allMoves,
    movePerms: perms,
    inverseMoves: inverseMovesN,
  });
}
