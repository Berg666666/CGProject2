/**
 * Setup-search table for 3-cycles on one family of slots.
 *
 * A single base macro cycles three slots a→b→c→a. Conjugating that macro by a
 * setup sequence S (`S⁻¹ · base · S`) cycles the images of those three slots
 * under S, so any ordered triple of slots is reachable once a path from the
 * base triple to it is known. There are only 24·23·22 = 12144 ordered triples,
 * so a one-off BFS gives O(1) setup lookups.
 */
import { Cube4State, type Move4 } from '../cube4/Cube4State.ts';
import {
  ALL_MOVES4,
  CENTER_SLOT_INDEX,
  CORNER_SLOT_INDEX,
  SLOTS_BY_KIND,
  WING_SLOT_INDEX,
  inverseMoves4,
  movePermutation,
} from './slots4.ts';
import {
  buildTripleSetupTableCore,
  cycleTripleFromPermutation,
  type TripleSetupTable as GenericTripleSetupTable,
} from '../solverCommon/tripleTableCore.ts';

export type TripleSetupTable = GenericTripleSetupTable<Move4>;
export type { TripleSetupTable as TripleSetupTableCore } from '../solverCommon/tripleTableCore.ts';

const indexForKind = (kind: 1 | 2 | 3) =>
  kind === 1 ? CENTER_SLOT_INDEX : kind === 2 ? WING_SLOT_INDEX : CORNER_SLOT_INDEX;

export function sequencePermutation(moves: readonly Move4[], kind: 1 | 2 | 3): Int32Array {
  const slots = SLOTS_BY_KIND[kind];
  const index = indexForKind(kind);
  const state = new Cube4State();
  state.applyMoves(moves);
  const perm = new Int32Array(slots.length);
  for (let from = 0; from < slots.length; from++) {
    const home = slots[from];
    const cubie = state.cubies.find(
      (c) => c.home[0] === home[0] && c.home[1] === home[1] && c.home[2] === home[2],
    );
    if (!cubie) throw new Error('slot missing after sequence');
    perm[from] = index.get(cubie.pos.join(','))!;
  }
  return perm;
}

/** Extracts the ordered 3-cycle of a base macro, rejecting anything else. */
export function cycleTripleOf(moves: readonly Move4[], kind: 1 | 2 | 3): [number, number, number] {
  return cycleTripleFromPermutation(
    sequencePermutation(moves, kind),
    `base macro on kind ${kind}`,
  );
}

export function buildTripleSetupTable(
  kind: 1 | 2 | 3,
  baseMacro: readonly Move4[],
): TripleSetupTable {
  const baseTriple = cycleTripleOf(baseMacro, kind);
  const perms = ALL_MOVES4.map((move) => movePermutation(move, kind));
  return buildTripleSetupTableCore({
    baseTriple,
    baseMacro,
    allMoves: ALL_MOVES4,
    movePerms: perms,
    inverseMoves: inverseMoves4,
  });
}
