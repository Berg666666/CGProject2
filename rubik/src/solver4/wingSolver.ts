/**
 * 4x4 wing pairing solver.
 *
 * A wing piece's orientation is fixed by its home slot and current slot, so the
 * wing state is a pure permutation of 24 pieces. The goal of this stage is not
 * to solve wings to exact home slots (the 3x3 phase does that) but to pair
 * them: both wings of every edge must sit in the two wing slots of that edge,
 * in either order.
 *
 * The base macro is a single 3-cycle of wing slots that also fixes every
 * centre position pointwise, so any setup sequence can conjugate it to cycle
 * any three wing slots while keeping the solved centres untouched. Sorting to
 * an even permutation target with those 3-cycles pairs all 12 edges.
 */
import { Cube4State, parseMoves4, type Move4 } from '../cube4/Cube4State.ts';
import {
  EDGE_GROUPS,
  WING_SLOTS,
  centerPointwiseIdentity,
  colorOnFace,
  pieceAtSlots,
} from './slots4.ts';
import { buildTripleSetupTable, cycleTripleOf, type TripleSetupTable } from './tripleTable.ts';

/**
 * Single 3-cycle on wings, pointwise identity on centres:
 * 2U U R U' R' 2U' 2U2 R U R' U' 2U2, with 2U' 2U2 merged into 2U.
 */
export const WING_BASE_MACRO: readonly Move4[] = parseMoves4(
  "2U U R U' R' 2U R U R' U' 2U2",
);

let table: TripleSetupTable | null = null;

export function wingSetupTable(): TripleSetupTable {
  if (!table) table = buildTripleSetupTable(2, WING_BASE_MACRO);
  return table;
}

export interface WingSolution {
  moves: Move4[];
  cycles: number;
}

function permutationParity(perm: Int32Array): number {
  // Sign via cycle decomposition: a cycle of length L contributes (-1)^(L-1).
  const n = perm.length;
  const visited = new Uint8Array(n);
  let parity = 0;
  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    let length = 0;
    let cur = i;
    while (!visited[cur]) {
      visited[cur] = 1;
      cur = perm[cur];
      length++;
    }
    parity ^= (length - 1) & 1;
  }
  return parity;
}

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

export function solveWings4(input: Cube4State): WingSolution {
  const setup = wingSetupTable();
  const work = input.clone();
  const moves: Move4[] = [];
  let cycles = 0;

  // Target arrangement: each slot gets its own home piece, except that one
  // edge's two slots may be swapped to choose the parity that 3-cycles reach.
  const targetPiece = WING_SLOTS.map((_, i) => i);

  const pieceAt = pieceAtSlots(work, 2);
  // Q[slot] = target slot of the piece currently in `slot`.
  const targetSlotOf = new Array<number>(WING_SLOTS.length);
  for (let slot = 0; slot < targetPiece.length; slot++) targetSlotOf[targetPiece[slot]] = slot;

  const relative = new Int32Array(WING_SLOTS.length);
  for (let slot = 0; slot < WING_SLOTS.length; slot++) relative[slot] = targetSlotOf[pieceAt[slot]];

  if (permutationParity(relative) !== 0) {
    const [a, b] = EDGE_GROUPS[0].slots;
    const tmp = targetPiece[a];
    targetPiece[a] = targetPiece[b];
    targetPiece[b] = tmp;
    for (let slot = 0; slot < targetPiece.length; slot++) targetSlotOf[targetPiece[slot]] = slot;
  }

  const apply = (macro: readonly Move4[]) => {
    for (const move of macro) {
      work.applyMove(move);
      moves.push(move);
    }
    cycles++;
  };

  // Greedy 3-cycle sorting; each step fixes at least one slot (usually two)
  // without disturbing already-fixed slots.
  for (let guard = 0; guard < 40; guard++) {
    const now = pieceAtSlots(work, 2);
    const q = new Int32Array(WING_SLOTS.length);
    for (let slot = 0; slot < q.length; slot++) q[slot] = targetSlotOf[now[slot]];

    let i = -1;
    for (let slot = 0; slot < q.length; slot++) {
      if (q[slot] !== slot) {
        i = slot;
        break;
      }
    }
    if (i < 0) break;

    // j holds the piece that belongs in i.
    let j = -1;
    for (let slot = 0; slot < q.length; slot++) {
      if (q[slot] === i) {
        j = slot;
        break;
      }
    }
    if (j < 0) throw new Error('wing solver: piece for slot missing');

    // If k holds the piece that belongs in j, cycling j→i→k→j fixes both.
    let k = -1;
    for (let slot = 0; slot < q.length; slot++) {
      if (q[slot] === j && slot !== i && slot !== j) {
        k = slot;
        break;
      }
    }
    if (k < 0) {
      // 2-cycle i<->j: bring in any other misplaced slot to keep the operation
      // even. Overall parity is even, so another misplaced slot must exist.
      for (let slot = 0; slot < q.length; slot++) {
        if (slot !== i && slot !== j && q[slot] !== slot) {
          k = slot;
          break;
        }
      }
    }
    if (k < 0) throw new Error('wing solver: parity invariant broken');

    apply(setup.cycleMacro(j, i, k));
  }

  if (!wingPairingSolved(work)) throw new Error('wing solver: pairing check failed');
  return { moves, cycles };
}

export function wingMacroIsCenterSafe(): boolean {
  return centerPointwiseIdentity(WING_BASE_MACRO) && cycleTripleOf(WING_BASE_MACRO, 2).length === 3;
}
