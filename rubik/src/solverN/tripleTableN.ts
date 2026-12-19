/**
 * Setup-search table for 3-cycles on an orbit of 24 slots.
 *
 * Given a base macro that cycles three slots (a -> b -> c -> a) and fixes the
 * rest of its orbit, conjugating it with a setup sequence S gives the same
 * cycle on the images of those slots under S. A BFS over the ordered triples
 * of a 24-slot orbit (24*23*22 = 12144 states) answers every setup lookup in
 * O(1) time.
 */
import { CubeNState, type MoveN } from '../cubeN/CubeNState.ts';
import {
  allMovesN,
  inverseMovesN,
  movePermutationN,
} from './slotsN.ts';
import type { Vec3 } from '../cube/math.ts';
import {
  buildTripleSetupTableCore,
  cycleTripleFromPermutation,
  type TripleSetupTable as GenericTripleSetupTable,
} from '../solverCommon/tripleTableCore.ts';

export type TripleSetupTableN = GenericTripleSetupTable<MoveN>;

export function cycleTripleOfN(
  moves: readonly MoveN[],
  slots: readonly Vec3[],
  n: number,
): [number, number, number] {
  const state = new CubeNState(n);
  state.applyMoves(moves);

  // The slot permutation maps home slots to the slots they move to.
  const index = new Map(slots.map((p, i) => [p.join(','), i]));
  const perm = new Int32Array(slots.length);
  for (let from = 0; from < slots.length; from++) {
    const home = slots[from];
    const cubie = state.cubies.find(
      (c) => c.home[0] === home[0] && c.home[1] === home[1] && c.home[2] === home[2],
    );
    if (!cubie) throw new Error('slot missing after sequence');
    perm[from] = index.get(cubie.pos.join(','))!;
  }
  return cycleTripleFromPermutation(perm, 'base macro');
}

export function buildTripleSetupTableN(
  n: number,
  slots: readonly Vec3[],
  baseMacro: readonly MoveN[],
): TripleSetupTableN {
  const baseTriple = cycleTripleOfN(baseMacro, slots, n);
  const allMoves = allMovesN();
  const perms = allMoves.map((move) => movePermutationN(move, slots, n));
  return buildTripleSetupTableCore({
    baseTriple,
    baseMacro,
    allMoves,
    movePerms: perms,
    inverseMoves: inverseMovesN,
  });
}
