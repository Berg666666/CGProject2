/**
 * 4x4 wing pairing solver.
 *
 * A wing piece's orientation is fixed by its home slot and current slot, so the
 * wing state is a pure permutation of 24 pieces. The goal of this stage is not
 * to solve wings to exact home slots (the 3x3 phase does that) but to pair
 * them: both wings of every edge must sit in the two wing slots of that edge,
 * in either order. Any assignment of the twelve colour pairs to the twelve
 * edge groups is a valid reduction — the 3x3 finish permutes the resulting
 * dedges and the existing parity repair takes care of the two illegal cases.
 *
 * The base macro is a single 3-cycle of wing slots that also fixes every
 * centre position pointwise, so any setup sequence can conjugate it to cycle
 * any three wing slots while keeping the solved centres untouched. The greedy
 * step enumerates every ordered triple and picks the one that maximises the
 * number of paired edge groups for the fewest simplified moves.
 */
import { Cube4State, parseMoves4, type Move4 } from '../cube4/Cube4State.ts';
import { createSimplifiedCycleCache, type SimplifiedCycleTable } from '../cube/macroCache.ts';
import {
  EDGE_GROUPS,
  WING_SLOTS,
  centerPointwiseIdentity,
  colorOnFace,
  pieceAtSlots,
} from './slots4.ts';
import { buildTripleSetupTable, cycleTripleOf, type TripleSetupTable } from './tripleTable.ts';
import { simplifyMoves4 } from './simplify4.ts';

/**
 * Shortest single 3-cycle on wings that is pointwise identity on centres
 * (9 moves), found by searching centre-safe 6-support macros for pairs whose
 * product is a 3-cycle.
 */
export const WING_BASE_MACRO: readonly Move4[] = parseMoves4(
  "2R U R U' 2R U R' U' 2R2",
);

const SLOT_COUNT = 24;

let table: TripleSetupTable | null = null;

export function wingSetupTable(): TripleSetupTable {
  if (!table) table = buildTripleSetupTable(2, WING_BASE_MACRO);
  return table;
}

let singleCache: SimplifiedCycleTable<Move4> | null = null;

function wingSingles(): SimplifiedCycleTable<Move4> {
  if (!singleCache) singleCache = createSimplifiedCycleCache(wingSetupTable(), simplifyMoves4);
  return singleCache;
}

export interface WingSolution {
  moves: Move4[];
  cycles: number;
}

const GROUP_OF_SLOT: readonly number[] = (() => {
  const map = new Array<number>(SLOT_COUNT).fill(-1);
  EDGE_GROUPS.forEach((group, index) => {
    map[group.slots[0]] = index;
    map[group.slots[1]] = index;
  });
  return map;
})();

const GROUP_SLOTS: readonly (readonly [number, number])[] = EDGE_GROUPS.map(
  (group) => group.slots,
);

/** True when each edge's two wing slots hold its own pair (home-group pairing). */
export function wingPairingSolved(state: Cube4State): boolean {
  const pieceAt = pieceAtSlots(state, 2);
  for (const group of EDGE_GROUPS) {
    const [a, b] = group.slots;
    const x = pieceAt[a];
    const y = pieceAt[b];
    if (!((x === a && y === b) || (x === b && y === a))) return false;
  }
  return true;
}

/**
 * Physical pairing: both wings of every edge slot are aligned (both cells show
 * the same colour on each face), no matter which edge's colours they carry.
 * Parity algorithms may move a paired dedge to another slot, so this is the
 * invariant that has to survive them.
 */
export function wingPairingValid(state: Cube4State): boolean {
  for (const group of EDGE_GROUPS) {
    const [fa, fb] = group.faces;
    const [pa, pb] = group.slots.map((slot) => WING_SLOTS[slot]);
    const a0 = colorOnFace(state, fa, pa);
    const b0 = colorOnFace(state, fb, pa);
    const a1 = colorOnFace(state, fa, pb);
    const b1 = colorOnFace(state, fb, pb);
    if (a0 !== a1 || b0 !== b1) return false;
  }
  return true;
}

/** Groups already paired: both wings in a group's slots come from one home group. */
function pairedFlags(pieceAt: Int32Array): Uint8Array {
  const flags = new Uint8Array(EDGE_GROUPS.length);
  for (let g = 0; g < EDGE_GROUPS.length; g++) {
    const [a, b] = GROUP_SLOTS[g];
    if (GROUP_OF_SLOT[pieceAt[a]] === GROUP_OF_SLOT[pieceAt[b]]) flags[g] = 1;
  }
  return flags;
}

/**
 * Change in paired status of group `g` after the movement a→b, b→c, c→a
 * (new piece at a = old c, at b = old a, at c = old b).
 */
function pairedDelta(
  g: number,
  a: number,
  b: number,
  c: number,
  pa: number,
  pb: number,
  pc: number,
  pieceAt: Int32Array,
): number {
  const [x, y] = GROUP_SLOTS[g];
  const beforeX = x === a ? pa : x === b ? pb : x === c ? pc : pieceAt[x];
  const beforeY = y === a ? pa : y === b ? pb : y === c ? pc : pieceAt[y];
  const afterX = x === a ? pc : x === b ? pa : x === c ? pb : pieceAt[x];
  const afterY = y === a ? pc : y === b ? pa : y === c ? pb : pieceAt[y];
  const before = GROUP_OF_SLOT[beforeX] === GROUP_OF_SLOT[beforeY] ? 1 : 0;
  const after = GROUP_OF_SLOT[afterX] === GROUP_OF_SLOT[afterY] ? 1 : 0;
  return after - before;
}

export function solveWings4(input: Cube4State): WingSolution {
  const singles = wingSingles();
  const work = input.clone();
  const moves: Move4[] = [];
  let cycles = 0;

  for (let iter = 0; iter < 80; iter++) {
    const pieceAt = pieceAtSlots(work, 2);
    const paired = pairedFlags(pieceAt);
    let pairedCount = 0;
    for (let g = 0; g < paired.length; g++) pairedCount += paired[g];
    if (pairedCount === EDGE_GROUPS.length) break;

    let bestA = -1;
    let bestB = -1;
    let bestC = -1;
    let bestScore = -Infinity;
    let bestCost = 0;

    for (let a = 0; a < SLOT_COUNT; a++) {
      const pa = pieceAt[a];
      for (let b = 0; b < SLOT_COUNT; b++) {
        if (b === a) continue;
        const pb = pieceAt[b];
        for (let c = 0; c < SLOT_COUNT; c++) {
          if (c === a || c === b) continue;
          const pc = pieceAt[c];
          // Piece movement a→b, b→c, c→a: newPieceAt[b] = old[a], etc.
          // Only the groups touched by a, b or c can change.
          const gx = GROUP_OF_SLOT[a];
          const gy = GROUP_OF_SLOT[b];
          const gz = GROUP_OF_SLOT[c];
          let gain = pairedDelta(gx, a, b, c, pa, pb, pc, pieceAt);
          if (gy !== gx) gain += pairedDelta(gy, a, b, c, pa, pb, pc, pieceAt);
          if (gz !== gx && gz !== gy) gain += pairedDelta(gz, a, b, c, pa, pb, pc, pieceAt);
          if (gain <= 0) continue;

          const cost = singles.length(a, b, c);
          const score = gain * 10 - cost;
          if (score > bestScore || (score === bestScore && cost < bestCost)) {
            bestA = a;
            bestB = b;
            bestC = c;
            bestScore = score;
            bestCost = cost;
          }
        }
      }
    }

    if (bestA < 0) throw new Error('wing solver: no improving 3-cycle found');
    const macro = singles.macro(bestA, bestB, bestC);
    for (const move of macro) {
      work.applyMove(move);
      moves.push(move);
    }
    cycles++;
  }

  if (!wingPairingValid(work)) throw new Error('wing solver: pairing check failed');
  return { moves, cycles };
}

export function wingMacroIsCenterSafe(): boolean {
  return centerPointwiseIdentity(WING_BASE_MACRO) && cycleTripleOf(WING_BASE_MACRO, 2).length === 3;
}
