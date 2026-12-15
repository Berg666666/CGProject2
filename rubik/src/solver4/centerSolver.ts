/**
 * 4x4 centre solver.
 *
 * Centres only need to end up with the right colour on each face, not in a
 * particular permutation. A commutator of an inner slice with an outer turn
 * gives a base 3-cycle of centre positions, and conjugating it by a setup
 * sequence (found in an ordered-triple BFS) cycles any three centre slots.
 * Sorting the 24 colours with those 3-cycles keeps every centre in place once
 * placed, without needing a case table.
 */
import { Cube4State, parseMoves4, type Move4 } from '../cube4/Cube4State.ts';
import { CENTER_SLOTS, centerColorsAt, centerFaceOfSlot } from './slots4.ts';
import { buildTripleSetupTable, type TripleSetupTable } from './tripleTable.ts';

/** 2U R 2U' R' 2U' B 2U B' cycles three centre positions (slot 14→23→21→14). */
export const CENTER_BASE_MACRO: readonly Move4[] = parseMoves4("2U R 2U' R' 2U' B 2U B'");

let table: TripleSetupTable | null = null;

export function centerSetupTable(): TripleSetupTable {
  if (!table) table = buildTripleSetupTable(1, CENTER_BASE_MACRO);
  return table;
}

export interface CenterSolution {
  moves: Move4[];
  /** Number of 3-cycle macros used. */
  cycles: number;
}

export function solveCenters4(input: Cube4State): CenterSolution {
  const setup = centerSetupTable();
  const work = input.clone();
  const moves: Move4[] = [];
  let cycles = 0;
  let colors = centerColorsAt(work);
  const target = CENTER_SLOTS.map((_, i) => centerFaceOfSlot(i));

  const apply = (macro: readonly Move4[]) => {
    for (const move of macro) {
      work.applyMove(move);
      moves.push(move);
    }
    cycles++;
    colors = centerColorsAt(work);
  };

  for (let i = 0; i < CENTER_SLOTS.length; i++) {
    if (colors[i] === target[i]) continue;

    // Prefer bringing the needed colour from an unlocked slot > i: the slot i
    // becomes correct and no already-locked slot is touched.
    let j = -1;
    for (let k = i + 1; k < CENTER_SLOTS.length; k++) {
      if (colors[k] === target[i]) {
        j = k;
        break;
      }
    }

    if (j >= 0) {
      // Prefer a third slot k whose colour is what j needs: cycling
      // j→i→k→j then fixes both i and j instead of only i. Among equally
      // good candidates, pick the one with the shortest conjugated macro.
      const preferred: number[] = [];
      for (let t = i + 1; t < CENTER_SLOTS.length; t++) {
        if (t !== j && t !== i && colors[t] === target[j]) preferred.push(t);
      }
      const candidates = preferred.length > 0 ? preferred : [];
      if (candidates.length === 0) {
        for (let t = i + 1; t < CENTER_SLOTS.length; t++) {
          if (t !== j && t !== i) candidates.push(t);
        }
      }
      if (candidates.length > 0) {
        let bestMacro = setup.cycleMacro(j, i, candidates[0]);
        for (let c = 1; c < candidates.length; c++) {
          const macro = setup.cycleMacro(j, i, candidates[c]);
          if (macro.length < bestMacro.length) bestMacro = macro;
        }
        // Cycle j→i→k→j: colour from j lands in i.
        apply(bestMacro);
        continue;
      }
    }

    // Only two slots are left unlocked (i and one partner): borrow a locked
    // slot k whose colour is the one i needs. Because colours are four copies
    // per face, such a locked slot always exists.
    if (j < 0) {
      for (let t = 0; t < CENTER_SLOTS.length; t++) {
        if (t !== i && colors[t] === target[i]) {
          j = t;
          break;
        }
      }
    }
    if (j < 0) throw new Error('centre solver: needed colour not found');
    let k = -1;
    for (let t = 0; t < i; t++) {
      if (t !== i && t !== j && colors[t] === target[i]) {
        k = t;
        break;
      }
    }
    if (k < 0) {
      for (let t = 0; t < CENTER_SLOTS.length; t++) {
        if (t !== i && t !== j) {
          k = t;
          break;
        }
      }
    }
    // k→i, i→j, j→k: i receives k's colour, j receives i's, k receives j's
    // (same as k's own colour in the two-slot tail).
    apply(setup.cycleMacro(k, i, j));
  }

  const finalColors = centerColorsAt(work);
  for (let i = 0; i < CENTER_SLOTS.length; i++) {
    if (finalColors[i] !== target[i]) throw new Error(`centre slot ${i} is wrong after solve`);
  }

  return { moves, cycles };
}
