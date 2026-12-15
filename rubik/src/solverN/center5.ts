/**
 * 5x5 centre solver: two independent 24-slot orbits.
 *
 * T-centres (orbit 4,2,0) are solved first with the commutator
 * `2R U 2R' U'`, which cycles three T-centres (it also permutes X-centres and
 * wings, but those are not solved yet). X-centres (orbit 4,2,2) are solved
 * second with a pure 10-move 3-cycle that fixes every other piece.
 *
 * Both base macros are conjugated by setup sequences through the same
 * 24-slot triple BFS used by the 4x4 solver.
 */
import { CubeNState, parseMovesN, type MoveN } from '../cubeN/CubeNState.ts';
import { buildTripleSetupTableN, type TripleSetupTableN } from './tripleTableN.ts';
import { faceIndexOfSlot, pieceAtOrbit, slotsForOrbit } from './slotsN.ts';
import type { Vec3 } from '../cube/math.ts';

export const N5 = 5;

/** T-centre 3-cycle (also moves X-centres/wings, which are solved later). */
export const CENTER_T_MACRO: readonly MoveN[] = parseMovesN("2R U 2R' U'");

/** Pure X-centre 3-cycle: fixes T-centres, wings, midges and corners pointwise. */
export const CENTER_X_MACRO: readonly MoveN[] = parseMovesN(
  "2U 2R 2U' 2R' D' 2R 2U 2R' 2U' D",
);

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

export interface CenterOrbitResult {
  moves: MoveN[];
  cycles: number;
}

/** Greedy 3-cycle sorting of one centre orbit, fixing two slots when possible. */
export function solveCenterOrbit(
  state: CubeNState,
  slots: readonly Vec3[],
  table: TripleSetupTableN,
): CenterOrbitResult {
  const n = state.n;
  const targetFace = slots.map((slot) => faceIndexOfSlot(slot, n));
  const size = slots.length;
  const moves: MoveN[] = [];
  let cycles = 0;

  const colorsAt = () => {
    const pieceAt = pieceAtOrbit(state, slots);
    return Array.from(pieceAt, (homeSlot) => targetFace[homeSlot]);
  };

  const apply = (macro: readonly MoveN[]) => {
    for (const move of macro) {
      state.applyMove(move);
      moves.push(move);
    }
    cycles++;
  };

  for (let i = 0; i < size; i++) {
    let colors = colorsAt();
    if (colors[i] === targetFace[i]) continue;

    // Bring the needed colour from an unlocked slot > i.
    let j = -1;
    for (let k = i + 1; k < size; k++) {
      if (colors[k] === targetFace[i]) {
        j = k;
        break;
      }
    }

    if (j >= 0) {
      const preferred: number[] = [];
      for (let t = i + 1; t < size; t++) {
        if (t !== j && t !== i && colors[t] === targetFace[j]) preferred.push(t);
      }
      const candidates = preferred.length > 0 ? preferred : [];
      if (candidates.length === 0) {
        for (let t = i + 1; t < size; t++) {
          if (t !== j && t !== i) candidates.push(t);
        }
      }
      if (candidates.length > 0) {
        let bestMacro = table.cycleMacro(j, i, candidates[0]);
        for (let c = 1; c < candidates.length; c++) {
          const macro = table.cycleMacro(j, i, candidates[c]);
          if (macro.length < bestMacro.length) bestMacro = macro;
        }
        apply(bestMacro);
        continue;
      }
    }

    // Only two unlocked slots remain: borrow a locked slot carrying the colour.
    if (j < 0) {
      for (let t = 0; t < size; t++) {
        if (t !== i && colors[t] === targetFace[i]) {
          j = t;
          break;
        }
      }
    }
    if (j < 0) throw new Error('5x5 centre solver: needed colour not found');

    let k = -1;
    for (let t = 0; t < i; t++) {
      if (t !== i && t !== j && colors[t] === targetFace[i]) {
        k = t;
        break;
      }
    }
    if (k < 0) {
      for (let t = 0; t < size; t++) {
        if (t !== i && t !== j) {
          k = t;
          break;
        }
      }
    }
    apply(table.cycleMacro(k, i, j));
    colors = colorsAt();
    if (colors[i] !== targetFace[i]) throw new Error('5x5 centre solver: slot not fixed');
  }

  const finalColors = colorsAt();
  for (let i = 0; i < size; i++) {
    if (finalColors[i] !== targetFace[i]) throw new Error(`5x5 centre slot ${i} is wrong`);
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

  // T-centres first, then X-centres (whose macro preserves T-centres).
  const t = solveCenterOrbit(work, CENTER_T_SLOTS, centerTTable());
  moves.push(...t.moves);
  cycles += t.cycles;

  const x = solveCenterOrbit(work, CENTER_X_SLOTS, centerXTable());
  moves.push(...x.moves);
  cycles += x.cycles;

  return { moves, cycles };
}
