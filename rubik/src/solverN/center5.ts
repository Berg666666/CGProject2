/**
 * 5x5 centre solver: two independent 24-slot orbits.
 *
 * T-centres (orbit 4,2,0) are solved first with the commutator
 * `2R U 2R' U'`, which cycles three T-centres (it also permutes X-centres and
 * wings, but those are not solved yet). X-centres (orbit 4,2,2) are solved
 * second with a pure 10-move 3-cycle that fixes every other piece, plus a
 * 4-move double 3-cycle `2U 2R 2U' 2R'` that moves six X-centres as two
 * disjoint 3-cycles and nothing else.
 *
 * Both base macros are conjugated by setup sequences through the same 24-slot
 * triple BFS used by the 4x4 solver; the greedy step enumerates every ordered
 * triple and picks the move that increases the number of correctly coloured
 * slots the most for the fewest simplified moves.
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

export const N5 = 5;

/** T-centre 3-cycle (also moves X-centres/wings, which are solved later). */
export const CENTER_T_MACRO: readonly MoveN[] = parseMovesN("2R U 2R' U'");

/** Pure X-centre 3-cycle: fixes T-centres, wings, midges and corners pointwise. */
export const CENTER_X_MACRO: readonly MoveN[] = parseMovesN(
  "2U 2R 2U' 2R' D' 2R 2U 2R' 2U' D",
);

/** 4-move double 3-cycle on X-centres; fixes T-centres, wings and midges. */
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

export interface CenterDoubleTableN {
  /** Cycle A and cycle B slots per entry (piece moves a0→a1→a2→a0). */
  a0: Uint8Array;
  a1: Uint8Array;
  a2: Uint8Array;
  b0: Uint8Array;
  b1: Uint8Array;
  b2: Uint8Array;
  /** Simplified macro length per entry. */
  cost: Uint8Array;
  macros: MoveN[][];
  count: number;
}

/** Ordered movement cycles of a slot permutation (piece moves from→to). */
function movementCycles(perm: Int32Array): number[][] {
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

let xDoubleTable: CenterDoubleTableN | null = null;

/**
 * Double 3-cycles on the X-centre orbit reachable by setups of at most three
 * moves (the pair orbit explodes at depth four), each with its simplified
 * conjugated macro.
 */
export function centerXDoubleTable(): CenterDoubleTableN {
  if (xDoubleTable) return xDoubleTable;

  const baseState = new CubeNState(N5);
  baseState.applyMoves(CENTER_X_DOUBLE_MACRO);
  const baseCycles = movementCycles(pieceAtOrbit(baseState, CENTER_X_SLOTS));
  if (baseCycles.length !== 2 || baseCycles[0].length !== 3 || baseCycles[1].length !== 3) {
    throw new Error('5x5 X-centre double macro is not two disjoint 3-cycles');
  }
  const a0 = baseCycles[0];
  const b0 = baseCycles[1];

  const allMoves = allMovesN();
  const perms = allMoves.map((move) => movePermutationN(move, CENTER_X_SLOTS, N5));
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

  const table: CenterDoubleTableN = {
    a0: new Uint8Array(ordered.length),
    a1: new Uint8Array(ordered.length),
    a2: new Uint8Array(ordered.length),
    b0: new Uint8Array(ordered.length),
    b1: new Uint8Array(ordered.length),
    b2: new Uint8Array(ordered.length),
    cost: new Uint8Array(ordered.length),
    macros: new Array<MoveN[]>(ordered.length),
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
    const setup = setupMoves.map((mi) => allMoves[mi]);
    const macro = simplifyMovesN([...inverseMovesN(setup), ...CENTER_X_DOUBLE_MACRO, ...setup]);

    table.a0[index] = node.a[0];
    table.a1[index] = node.a[1];
    table.a2[index] = node.a[2];
    table.b0[index] = node.b[0];
    table.b1[index] = node.b[1];
    table.b2[index] = node.b[2];
    table.cost[index] = macro.length;
    table.macros[index] = macro;
  });

  xDoubleTable = table;
  return table;
}

export interface CenterOrbitResult {
  moves: MoveN[];
  cycles: number;
}

/** Greedy 3-cycle sorting of one centre orbit by colour. */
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

  // T-centres first, then X-centres (whose macros preserve T-centres).
  const t = solveCenterOrbit(work, CENTER_T_SLOTS, centerTTable());
  moves.push(...t.moves);
  cycles += t.cycles;

  const x = solveCenterOrbit(work, CENTER_X_SLOTS, centerXTable(), centerXDoubleTable());
  moves.push(...x.moves);
  cycles += x.cycles;

  return { moves, cycles };
}
