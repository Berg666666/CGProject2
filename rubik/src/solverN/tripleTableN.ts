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

const KEY_SIZE = 25 * 25 * 25;
const encode = (a: number, b: number, c: number): number => a * 625 + b * 25 + c;

export interface TripleSetupTableN {
  readonly baseTriple: readonly [number, number, number];
  setupTo(a: number, b: number, c: number): MoveN[];
  /** `S⁻¹ · base · S`, which maps pieces a→b→c→a. */
  cycleMacro(a: number, b: number, c: number): MoveN[];
}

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

  const moved: number[] = [];
  for (let i = 0; i < perm.length; i++) if (perm[i] !== i) moved.push(i);
  if (moved.length !== 3) {
    throw new Error(`base macro moves ${moved.length} slots, expected 3`);
  }
  const first = moved[0];
  const second = perm[first];
  const third = perm[second];
  if (perm[third] !== first || second === first || third === first || third === second) {
    throw new Error('base macro is not a single 3-cycle');
  }
  return [first, second, third];
}

export function buildTripleSetupTableN(
  n: number,
  slots: readonly Vec3[],
  baseMacro: readonly MoveN[],
): TripleSetupTableN {
  const baseTriple = cycleTripleOfN(baseMacro, slots, n);
  const allMoves = allMovesN();
  const perms = allMoves.map((move) => movePermutationN(move, slots, n));

  const prevKey = new Int32Array(KEY_SIZE).fill(-1);
  const prevMove = new Int8Array(KEY_SIZE).fill(-1);
  const queue = new Int32Array(KEY_SIZE);
  let head = 0;
  let tail = 0;

  const start = encode(baseTriple[0], baseTriple[1], baseTriple[2]);
  prevKey[start] = -2;
  queue[tail++] = start;

  while (head < tail) {
    const key = queue[head++];
    const a = Math.floor(key / 625);
    const b = Math.floor((key % 625) / 25);
    const c = key % 25;
    for (let mi = 0; mi < perms.length; mi++) {
      const perm = perms[mi];
      const next = encode(perm[a], perm[b], perm[c]);
      if (prevKey[next] !== -1) continue;
      prevKey[next] = key;
      prevMove[next] = mi;
      queue[tail++] = next;
    }
  }

  const setupTo = (a: number, b: number, c: number): MoveN[] => {
    let key = encode(a, b, c);
    if (prevKey[key] === -1) throw new Error(`triple ${a},${b},${c} unreachable`);
    const reversed: MoveN[] = [];
    while (prevKey[key] !== -2) {
      const mi = prevMove[key];
      if (mi < 0) throw new Error('broken setup table');
      reversed.push(allMoves[mi]);
      key = prevKey[key];
    }
    return reversed.reverse();
  };

  const cache = new Map<number, MoveN[]>();
  const buildMacro = (a: number, b: number, c: number): MoveN[] => {
    const setup = setupTo(a, b, c);
    return [...inverseMovesN(setup), ...baseMacro, ...setup];
  };
  const cycleMacro = (a: number, b: number, c: number): MoveN[] => {
    const key = encode(a, b, c);
    const cached = cache.get(key);
    if (cached) return cached;

    const direct = buildMacro(a, b, c);
    const reversed = inverseMovesN(buildMacro(a, c, b));
    const macro = reversed.length < direct.length ? reversed : direct;
    cache.set(key, macro);
    return macro;
  };

  return { baseTriple, setupTo, cycleMacro };
}
