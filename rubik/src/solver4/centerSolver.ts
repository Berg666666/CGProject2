/**
 * 4x4 中心求解器。
 *
 * 中心块只要求每个面最终是正确颜色，而不要求特定的排列，因此求解器会
 * 选择代价最小的三循环，只要它能增加整个魔方上颜色正确的槽位数量
 * （全局贪心，而非固定的槽位顺序）。
 *
 * 有两类公式可用：
 *   - 单三循环：共轭 `2U R 2U' R' 2U' B 2U B'`（循环三个中心槽；同时也会
 *     移动翼棱，翼棱稍后再还原）；
 *   - 双三循环：共轭 `2U R2 2U' R2`（4 步，以两个不相交三循环的方式循环
 *     六个中心槽，同样只把翼棱作为附带影响）。只有当某个双三循环的六个
 *     槽位当前全部错误时才会考虑它，这样应用它必然只能增加正确数量。
 *
 * 用 setup 序列 S（由有序三元组 BFS 求得）共轭基础公式，可把基础循环移动
 * 到任意目标槽位；在计算步数之前，setup 和公式都会先化简。
 */
import { Cube4State, parseMoves4, type Move4 } from '../cube4/Cube4State.ts';
import type { Face } from '../cube/CubeState.ts';
import { createSimplifiedCycleCache, type SimplifiedCycleTable } from '../cube/macroCache.ts';
import { ALL_MOVES4, CENTER_SLOTS, centerFaceOfSlot, movePermutation, pieceAtSlots, inverseMoves4 } from './slots4.ts';
import { buildTripleSetupTable, type TripleSetupTable } from './tripleTable.ts';
import { simplifyMoves4 } from './simplify4.ts';
import {
  buildDoubleCycleTable,
  movementCycles,
  type DoubleCycleTable,
} from '../solverCommon/doubleCycleTable.ts';

/** `2U R 2U' R' 2U' B 2U B'` 循环三个中心位置（槽 14→23→21→14）。 */
export const CENTER_BASE_MACRO: readonly Move4[] = parseMoves4("2U R 2U' R' 2U' B 2U B'");

/** 4 步中心双三循环：两个不相交的三循环，翼棱只受附带影响。 */
export const CENTER_DOUBLE_MACRO: readonly Move4[] = parseMoves4("2U R2 2U' R2");

const SLOT_COUNT = 24;

let table: TripleSetupTable | null = null;

export function centerSetupTable(): TripleSetupTable {
  if (!table) table = buildTripleSetupTable(1, CENTER_BASE_MACRO);
  return table;
}

let singleCache: SimplifiedCycleTable<Move4> | null = null;

function centerSingles(): SimplifiedCycleTable<Move4> {
  if (!singleCache) singleCache = createSimplifiedCycleCache(centerSetupTable(), simplifyMoves4);
  return singleCache;
}

export type CenterDoubleTable = DoubleCycleTable<Move4>;

let doubleTable: CenterDoubleTable | null = null;

/**
 * 构建所有可由至多三步 setup 序列到达的双三循环查找表（到深度四时，
 * 配对轨道会急剧膨胀）。setup 路径由 BFS 的父节点回溯重构，然后对共轭后的
 * 公式做化简，使其长度反映求解器实际输出的步数。
 */
export function centerDoubleTable(): CenterDoubleTable {
  if (doubleTable) return doubleTable;

  const baseState = new Cube4State();
  baseState.applyMoves(CENTER_DOUBLE_MACRO);
  const baseCycles = movementCycles(pieceAtSlots(baseState, 1));
  if (
    baseCycles.length !== 2 ||
    baseCycles[0].length !== 3 ||
    baseCycles[1].length !== 3
  ) {
    throw new Error('centre double macro is not two disjoint 3-cycles');
  }

  const perms = ALL_MOVES4.map((move) => movePermutation(move, 1));
  doubleTable = buildDoubleCycleTable({
    a0: baseCycles[0],
    b0: baseCycles[1],
    perms,
    allMoves: ALL_MOVES4,
    baseMacro: CENTER_DOUBLE_MACRO,
    inverseMoves: inverseMoves4,
    simplify: simplifyMoves4,
  });
  return doubleTable;
}

export interface CenterSolution {
  moves: Move4[];
  /** 应用的公式数量（单三循环或双三循环）。 */
  cycles: number;
}

export function solveCenters4(input: Cube4State): CenterSolution {
  const singles = centerSingles();
  const doubles = centerDoubleTable();
  const work = input.clone();
  const moves: Move4[] = [];
  let cycles = 0;

  const target: Face[] = CENTER_SLOTS.map((_, i) => centerFaceOfSlot(i));
  const colors: Face[] = new Array<Face>(SLOT_COUNT).fill('U');

  for (let iter = 0; iter < 80; iter++) {
    const pieceAt = pieceAtSlots(work, 1);
    let wrong = 0;
    for (let i = 0; i < SLOT_COUNT; i++) {
      colors[i] = target[pieceAt[i]];
      if (colors[i] !== target[i]) wrong++;
    }
    if (wrong === 0) break;

    // 六个槽位当前全部错误的最佳双三循环。
    let bestDouble = -1;
    let bestDoubleScore = -Infinity;
    let bestDoubleCost = 0;
    for (let entry = 0; entry < doubles.count; entry++) {
      const a0 = doubles.a0[entry];
      const a1 = doubles.a1[entry];
      const a2 = doubles.a2[entry];
      const b0 = doubles.b0[entry];
      const b1 = doubles.b1[entry];
      const b2 = doubles.b2[entry];
      if (
        colors[a0] === target[a0] ||
        colors[a1] === target[a1] ||
        colors[a2] === target[a2] ||
        colors[b0] === target[b0] ||
        colors[b1] === target[b1] ||
        colors[b2] === target[b2]
      ) {
        continue;
      }
      let gain = 0;
      if (colors[a0] === target[a1]) gain++;
      if (colors[a1] === target[a2]) gain++;
      if (colors[a2] === target[a0]) gain++;
      if (colors[b0] === target[b1]) gain++;
      if (colors[b1] === target[b2]) gain++;
      if (colors[b2] === target[b0]) gain++;
      if (gain < 2) continue;

      const cost = doubles.cost[entry];
      const score = gain * 10 - cost;
      if (score > bestDoubleScore || (score === bestDoubleScore && cost < bestDoubleCost)) {
        bestDouble = entry;
        bestDoubleScore = score;
        bestDoubleCost = cost;
      }
    }

    // 按正确槽位净增量选出的最佳单三循环（移动方向 a→b→c→a）。
    let bestA = -1;
    let bestB = -1;
    let bestC = -1;
    let bestSingleScore = -Infinity;
    let bestSingleCost = 0;
    for (let a = 0; a < SLOT_COUNT; a++) {
      const ca = colors[a];
      const ta = target[a];
      for (let b = 0; b < SLOT_COUNT; b++) {
        if (b === a) continue;
        const fixB = ca === target[b] ? 1 : 0;
        const cb = colors[b];
        const beforeB = cb === target[b] ? 1 : 0;
        for (let c = 0; c < SLOT_COUNT; c++) {
          if (c === a || c === b) continue;
          const cc = colors[c];
          const before = (ca === ta ? 1 : 0) + beforeB + (cc === target[c] ? 1 : 0);
          const after = fixB + (cb === target[c] ? 1 : 0) + (cc === ta ? 1 : 0);
          const gain = after - before;
          if (gain <= 0) continue;
          const cost = singles.length(a, b, c);
          const score = gain * 10 - cost;
          if (score > bestSingleScore || (score === bestSingleScore && cost < bestSingleCost)) {
            bestA = a;
            bestB = b;
            bestC = c;
            bestSingleScore = score;
            bestSingleCost = cost;
          }
        }
      }
    }

    let chosen: Move4[] | null = null;
    if (bestDouble >= 0 && bestDoubleScore >= bestSingleScore) {
      chosen = doubles.macros[bestDouble];
    } else if (bestA >= 0) {
      chosen = singles.macro(bestA, bestB, bestC);
    }
    if (!chosen) throw new Error('centre solver: no improving 3-cycle found');

    for (const move of chosen) {
      work.applyMove(move);
      moves.push(move);
    }
    cycles++;
  }

  const pieceAt = pieceAtSlots(work, 1);
  for (let i = 0; i < SLOT_COUNT; i++) {
    if (target[pieceAt[i]] !== target[i]) {
      throw new Error(`centre slot ${i} is wrong after solve`);
    }
  }

  return { moves, cycles };
}
