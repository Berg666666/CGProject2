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
 * Shortest single 3-cycle on wings that is pointwise identity on centres
 * (9 moves), found by searching centre-safe 6-support macros for pairs whose
 * product is a 3-cycle.
 */
export const WING_BASE_MACRO: readonly Move4[] = parseMoves4(
  "2R U R U' 2R U R' U' 2R2",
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

  // Target arrangement: each slot gets its own home piece, or both wings of
  // some edges are swapped. Flipping one edge changes the target parity, so an
  // odd cue takes one flip and an even cue takes none or two. Among the valid
  // choices, pick the one whose relative permutation has the most cycles: that
  // is the fewest 3-cycles needed to finish the pairing.
  const identityTarget = WING_SLOTS.map((_, i) => i);
  const pieceAt = pieceAtSlots(work, 2);
  const arrangementParity = permutationParity(pieceAt);

  const relativeTo = (targetPiece: number[]): Int32Array => {
    const targetSlotOf = new Array<number>(WING_SLOTS.length);
    for (let slot = 0; slot < targetPiece.length; slot++) targetSlotOf[targetPiece[slot]] = slot;
    const relative = new Int32Array(WING_SLOTS.length);
    for (let slot = 0; slot < WING_SLOTS.length; slot++) relative[slot] = targetSlotOf[pieceAt[slot]];
    return relative;
  };
  const countCycles = (perm: Int32Array): number => {
    const visited = new Uint8Array(perm.length);
    let cyclesCount = 0;
    for (let i = 0; i < perm.length; i++) {
      if (visited[i]) continue;
      cyclesCount++;
      let cur = i;
      while (!visited[cur]) {
        visited[cur] = 1;
        cur = perm[cur];
      }
    }
    return cyclesCount;
  };
  const withFlips = (groups: readonly number[]): number[] => {
    const target = identityTarget.slice();
    for (const group of groups) {
      const [a, b] = EDGE_GROUPS[group].slots;
      const tmp = target[a];
      target[a] = target[b];
      target[b] = tmp;
    }
    return target;
  };

  let targetPiece = identityTarget.slice();
  let bestCycles = arrangementParity === 0 ? countCycles(relativeTo(targetPiece)) : -1;
  if (arrangementParity === 0) {
    for (let g = 0; g < EDGE_GROUPS.length; g++) {
      for (let h = g + 1; h < EDGE_GROUPS.length; h++) {
        const candidate = withFlips([g, h]);
        const cyclesCount = countCycles(relativeTo(candidate));
        if (cyclesCount > bestCycles) {
          bestCycles = cyclesCount;
          targetPiece = candidate;
        }
      }
    }
  } else {
    for (let g = 0; g < EDGE_GROUPS.length; g++) {
      const candidate = withFlips([g]);
      const cyclesCount = countCycles(relativeTo(candidate));
      if (cyclesCount > bestCycles) {
        bestCycles = cyclesCount;
        targetPiece = candidate;
      }
    }
  }

  const targetSlotOf = new Array<number>(WING_SLOTS.length);
  for (let slot = 0; slot < targetPiece.length; slot++) targetSlotOf[targetPiece[slot]] = slot;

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
    // Gather every equally valid k and take the shortest conjugated macro.
    const candidates: number[] = [];
    for (let slot = 0; slot < q.length; slot++) {
      if (q[slot] === j && slot !== i && slot !== j) candidates.push(slot);
    }
    if (candidates.length === 0) {
      // 2-cycle i<->j: bring in any other misplaced slot to keep the operation
      // even. Overall parity is even, so another misplaced slot must exist.
      for (let slot = 0; slot < q.length; slot++) {
        if (slot !== i && slot !== j && q[slot] !== slot) candidates.push(slot);
      }
    }
    if (candidates.length === 0) throw new Error('wing solver: parity invariant broken');

    let bestMacro = setup.cycleMacro(j, i, candidates[0]);
    for (let c = 1; c < candidates.length; c++) {
      const macro = setup.cycleMacro(j, i, candidates[c]);
      if (macro.length < bestMacro.length) bestMacro = macro;
    }
    apply(bestMacro);
  }

  if (!wingPairingSolved(work)) throw new Error('wing solver: pairing check failed');
  return { moves, cycles };
}

export function wingMacroIsCenterSafe(): boolean {
  return centerPointwiseIdentity(WING_BASE_MACRO) && cycleTripleOf(WING_BASE_MACRO, 2).length === 3;
}
