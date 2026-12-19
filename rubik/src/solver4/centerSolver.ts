/**
 * 4x4 centre solver.
 *
 * Centres only need to end up with the right colour on each face, not in a
 * particular permutation, so the solver picks the cheapest 3-cycle that
 * increases the number of correctly coloured slots anywhere on the cube
 * (a global greedy instead of a fixed slot order).
 *
 * Two families of macros are available:
 *   - single 3-cycles: conjugation of `2U R 2U' R' 2U' B 2U B'` (cycles three
 *     centre slots; also moves wings, which are solved later);
 *   - double 3-cycles: conjugation of `2U R2 2U' R2` (4 moves, cycles six
 *     centre slots as two disjoint 3-cycles, again with wings only as
 *     collateral). Each double is only considered when all six of its slots
 *     are currently wrong, so applying one can only increase the correct
 *     count.
 *
 * Conjugating a base macro by a setup sequence S (found in an ordered-triple
 * BFS) moves the base cycles to any target slots; the setup and the macro are
 * simplified before their length is charged.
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

/** 2U R 2U' R' 2U' B 2U B' cycles three centre positions (slot 14→23→21→14). */
export const CENTER_BASE_MACRO: readonly Move4[] = parseMoves4("2U R 2U' R' 2U' B 2U B'");

/** 4-move double 3-cycle on centres: two disjoint 3-cycles, wings as collateral. */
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
 * Builds the lookup of every double 3-cycle reachable by a setup sequence of
 * at most three moves (the pair orbit explodes at depth four). The setup path
 * is reconstructed from the BFS parents, then the conjugated macro is
 * simplified so its length reflects what the solver actually emits.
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
  /** Number of macros applied (single or double 3-cycles). */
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

    // Best double 3-cycle whose six slots are all wrong right now.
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

    // Best single 3-cycle (movement a→b→c→a) by net change in correct slots.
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
