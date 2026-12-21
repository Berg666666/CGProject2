/**
 * 5x5 中心求解器：两个相互独立的 24 槽位轨道。
 *
 * 先还原 T 中心（轨道 4,2,0），使用交换子（commutator）`2R U 2R' U'`，
 * 它循环三个 T 中心（同时也会置换 X 中心和翼棱，但这些目前尚未还原）。
 * 再还原 X 中心（轨道 4,2,2），使用一个逐点固定其他所有块的纯 10 步三循环，
 * 外加一个 4 步双三循环 `2U 2R 2U' 2R'`，它把六个 X 中心作为两个不相交的
 * 三循环移动，不影响任何其他块。
 *
 * 两个基础公式都借助 4x4 求解器所用的同一个 24 槽位三元组 BFS，用 setup
 * 序列进行共轭；贪心步骤枚举所有有序三元组，选出能以最少的化简后步数最多
 * 增加正确颜色槽位数的转动。
 */
import { CubeNState, parseMovesN, type MoveN } from '../cubeN/CubeNState.ts';
import { createSimplifiedCycleCache, type SimplifiedCycleTable } from '../cube/macroCache.ts';
import { buildTripleSetupTableN, type TripleSetupTableN } from './tripleTableN.ts';
import {
  allMovesN,
  faceIndexOfSlot,
  inverseMovesN,
  movePermutationN,
  pieceAtOrbit,
  slotsForOrbit,
} from './slotsN.ts';
import { simplifyMovesN } from './simplifyN.ts';
import type { Vec3 } from '../cube/math.ts';
import {
  buildDoubleCycleTable,
  movementCycles,
  type DoubleCycleTable,
} from '../solverCommon/doubleCycleTable.ts';

export const N5 = 5;

/** T 中心三循环（同时也会移动 X 中心和翼棱，它们稍后才还原）。 */
export const CENTER_T_MACRO: readonly MoveN[] = parseMovesN("2R U 2R' U'");

/** 纯 X 中心三循环：逐点固定 T 中心、翼棱、中棱和角块。 */
export const CENTER_X_MACRO: readonly MoveN[] = parseMovesN(
  "2U 2R 2U' 2R' D' 2R 2U 2R' 2U' D",
);

/** 4 步 X 中心双三循环；固定 T 中心、翼棱和中棱。 */
export const CENTER_X_DOUBLE_MACRO: readonly MoveN[] = parseMovesN("2U 2R 2U' 2R'");

export const CENTER_T_SLOTS: readonly Vec3[] = slotsForOrbit(N5, '4,2,0');
export const CENTER_X_SLOTS: readonly Vec3[] = slotsForOrbit(N5, '4,2,2');

let tTable: TripleSetupTableN | null = null;
let xTable: TripleSetupTableN | null = null;

export function centerTTable(): TripleSetupTableN {
  if (!tTable) tTable = buildTripleSetupTableN(N5, CENTER_T_SLOTS, CENTER_T_MACRO);
  return tTable;
}

export function centerXTable(): TripleSetupTableN {
  if (!xTable) xTable = buildTripleSetupTableN(N5, CENTER_X_SLOTS, CENTER_X_MACRO);
  return xTable;
}

const singleCaches = new WeakMap<TripleSetupTableN, SimplifiedCycleTable<MoveN>>();

function singlesFor(table: TripleSetupTableN): SimplifiedCycleTable<MoveN> {
  let cache = singleCaches.get(table);
  if (!cache) {
    cache = createSimplifiedCycleCache(table, simplifyMovesN);
    singleCaches.set(table, cache);
  }
  return cache;
}

export type CenterDoubleTableN = DoubleCycleTable<MoveN>;

let xDoubleTable: CenterDoubleTableN | null = null;

/**
 * X 中心轨道上可由至多三步 setup 到达的双三循环（到深度四时配对轨道会
 * 急剧膨胀），每个条目都带有其化简后的共轭公式。
 */
export function centerXDoubleTable(): CenterDoubleTableN {
  if (xDoubleTable) return xDoubleTable;

  const baseState = new CubeNState(N5);
  baseState.applyMoves(CENTER_X_DOUBLE_MACRO);
  const baseCycles = movementCycles(pieceAtOrbit(baseState, CENTER_X_SLOTS));
  if (baseCycles.length !== 2 || baseCycles[0].length !== 3 || baseCycles[1].length !== 3) {
    throw new Error('5x5 X-centre double macro is not two disjoint 3-cycles');
  }

  const allMoves = allMovesN();
  const perms = allMoves.map((move) => movePermutationN(move, CENTER_X_SLOTS, N5));
  xDoubleTable = buildDoubleCycleTable({
    a0: baseCycles[0],
    b0: baseCycles[1],
    perms,
    allMoves,
    baseMacro: CENTER_X_DOUBLE_MACRO,
    inverseMoves: inverseMovesN,
    simplify: simplifyMovesN,
  });
  return xDoubleTable;
}

export interface CenterOrbitResult {
  moves: MoveN[];
  cycles: number;
}

/** 按颜色对一个中心轨道进行贪心三循环排序。 */
export function solveCenterOrbit(
  state: CubeNState,
  slots: readonly Vec3[],
  table: TripleSetupTableN,
  doubles?: CenterDoubleTableN,
): CenterOrbitResult {
  const singles = singlesFor(table);
  const size = slots.length;
  const target = slots.map((slot) => faceIndexOfSlot(slot, state.n));
  const colors = new Array<number>(size).fill(-1);
  const moves: MoveN[] = [];
  let cycles = 0;

  for (let iter = 0; iter < 80; iter++) {
    const pieceAt = pieceAtOrbit(state, slots);
    let wrong = 0;
    for (let i = 0; i < size; i++) {
      colors[i] = target[pieceAt[i]];
      if (colors[i] !== target[i]) wrong++;
    }
    if (wrong === 0) break;

    let bestDouble = -1;
    let bestDoubleScore = -Infinity;
    let bestDoubleCost = 0;
    if (doubles) {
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
    }

    let bestA = -1;
    let bestB = -1;
    let bestC = -1;
    let bestSingleScore = -Infinity;
    let bestSingleCost = 0;
    for (let a = 0; a < size; a++) {
      const ca = colors[a];
      const ta = target[a];
      for (let b = 0; b < size; b++) {
        if (b === a) continue;
        const fixB = ca === target[b] ? 1 : 0;
        const cb = colors[b];
        const beforeB = cb === target[b] ? 1 : 0;
        for (let c = 0; c < size; c++) {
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

    let chosen: MoveN[] | null = null;
    if (bestDouble >= 0 && bestDoubleScore >= bestSingleScore) {
      chosen = doubles!.macros[bestDouble];
    } else if (bestA >= 0) {
      chosen = singles.macro(bestA, bestB, bestC);
    }
    if (!chosen) throw new Error('5x5 centre solver: no improving 3-cycle found');

    for (const move of chosen) {
      state.applyMove(move);
      moves.push(move);
    }
    cycles++;
  }

  const finalAt = pieceAtOrbit(state, slots);
  for (let i = 0; i < size; i++) {
    if (target[finalAt[i]] !== target[i]) {
      throw new Error(`5x5 centre slot ${i} is wrong`);
    }
  }
  return { moves, cycles };
}

export interface CenterSolution5 {
  moves: MoveN[];
  cycles: number;
}

export function solveCenters5(input: CubeNState): CenterSolution5 {
  const work = input.clone();
  const moves: MoveN[] = [];
  let cycles = 0;

  // 先 T 中心，后 X 中心（X 中心的公式会保持 T 中心不变）。
  const t = solveCenterOrbit(work, CENTER_T_SLOTS, centerTTable());
  moves.push(...t.moves);
  cycles += t.cycles;

  const x = solveCenterOrbit(work, CENTER_X_SLOTS, centerXTable(), centerXDoubleTable());
  moves.push(...x.moves);
  cycles += x.cycles;

  return { moves, cycles };
}
