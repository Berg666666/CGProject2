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

export interface CenterDoubleTable {
  /** Cycle A and cycle B slots, flattened per entry (piece moves a0→a1→a2→a0). */
  a0: Uint8Array;
  a1: Uint8Array;
  a2: Uint8Array;
  b0: Uint8Array;
  b1: Uint8Array;
  b2: Uint8Array;
  /** Simplified macro length per entry. */
  cost: Uint8Array;
  macros: Move4[][];
  count: number;
}

/** Ordered movement cycles of a slot permutation (piece moves from→to). */
function movementCycles(perm: Int32Array): number[][] {
  // perm[slot] = source slot of the piece currently in `slot`.
  const next = new Int32Array(perm.length);
  for (let slot = 0; slot < perm.length; slot++) next[perm[slot]] = slot;
  const seen = new Uint8Array(perm.length);
  const out: number[][] = [];
  for (let start = 0; start < perm.length; start++) {
    if (next[start] === start || seen[start]) continue;
    const cycle: number[] = [];
    let cur = start;
    while (!seen[cur]) {
      seen[cur] = 1;
      cycle.push(cur);
      cur = next[cur];
    }
    out.push(cycle);
  }
  return out;
}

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
  const a0 = baseCycles[0];
  const b0 = baseCycles[1];

  const perms = ALL_MOVES4.map((move) => movePermutation(move, 1));
  const keys = new Map<number, { parent: number; move: number }>();
  const enc = (a: readonly number[], b: readonly number[]): number =>
    ((((a[0] * 25 + a[1]) * 25 + a[2]) * 25 + b[0]) * 25 + b[1]) * 25 + b[2];

  const startKey = enc(a0, b0);
  keys.set(startKey, { parent: -2, move: -1 });
  let frontier: { a: number[]; b: number[]; key: number }[] = [{ a: a0, b: b0, key: startKey }];
  const ordered: { a: number[]; b: number[]; key: number }[] = [{ a: a0, b: b0, key: startKey }];

  const MAX_DEPTH = 3;
  for (let depth = 1; depth <= MAX_DEPTH; depth++) {
    const nextFrontier: typeof frontier = [];
    for (const state of frontier) {
      for (let mi = 0; mi < perms.length; mi++) {
        const perm = perms[mi];
        const na = [perm[state.a[0]], perm[state.a[1]], perm[state.a[2]]];
        if (na[0] === na[1] || na[0] === na[2] || na[1] === na[2]) continue;
        const nb = [perm[state.b[0]], perm[state.b[1]], perm[state.b[2]]];
        if (nb[0] === nb[1] || nb[0] === nb[2] || nb[1] === nb[2]) continue;
        if (na.includes(nb[0]) || na.includes(nb[1]) || na.includes(nb[2])) continue;
        const key = enc(na, nb);
        if (keys.has(key)) continue;
        keys.set(key, { parent: state.key, move: mi });
        const node = { a: na, b: nb, key };
        nextFrontier.push(node);
        ordered.push(node);
      }
    }
    frontier = nextFrontier;
  }

  const table: CenterDoubleTable = {
    a0: new Uint8Array(ordered.length),
    a1: new Uint8Array(ordered.length),
    a2: new Uint8Array(ordered.length),
    b0: new Uint8Array(ordered.length),
    b1: new Uint8Array(ordered.length),
    b2: new Uint8Array(ordered.length),
    cost: new Uint8Array(ordered.length),
    macros: new Array<Move4[]>(ordered.length),
    count: ordered.length,
  };

  ordered.forEach((node, index) => {
    const setupMoves: number[] = [];
    let key = node.key;
    for (;;) {
      const entry = keys.get(key);
      if (!entry || entry.parent === -2) break;
      setupMoves.push(entry.move);
      key = entry.parent;
    }
    setupMoves.reverse();
    const setup = setupMoves.map((mi) => ALL_MOVES4[mi]);
    const macro = simplifyMoves4([...inverseMoves4(setup), ...CENTER_DOUBLE_MACRO, ...setup]);

    table.a0[index] = node.a[0];
    table.a1[index] = node.a[1];
    table.a2[index] = node.a[2];
    table.b0[index] = node.b[0];
    table.b1[index] = node.b[1];
    table.b2[index] = node.b[2];
    table.cost[index] = macro.length;
    table.macros[index] = macro;
  });

  doubleTable = table;
  return table;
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
