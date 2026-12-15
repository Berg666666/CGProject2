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

const KEY_SIZE = 25 * 25 * 25;
const encode = (a: number, b: number, c: number): number => a * 625 + b * 25 + c;

export interface TripleSetupTable {
  readonly baseTriple: readonly [number, number, number];
  /** Moves taking the base triple to `(a, b, c)`; empty for the base triple. */
  setupTo(a: number, b: number, c: number): Move4[];
  /** `S⁻¹ · base · S`, which maps pieces a→b→c→a. */
  cycleMacro(a: number, b: number, c: number): Move4[];
}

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
  const perm = sequencePermutation(moves, kind);
  const moved: number[] = [];
  for (let i = 0; i < perm.length; i++) if (perm[i] !== i) moved.push(i);
  if (moved.length !== 3) {
    throw new Error(`base macro moves ${moved.length} slots of kind ${kind}, expected 3`);
  }
  const first = moved[0];
  const second = perm[first];
  const third = perm[second];
  if (perm[third] !== first || second === first || third === first || third === second) {
    throw new Error('base macro is not a single 3-cycle');
  }
  return [first, second, third];
}

export function buildTripleSetupTable(
  kind: 1 | 2 | 3,
  baseMacro: readonly Move4[],
): TripleSetupTable {
  const baseTriple = cycleTripleOf(baseMacro, kind);

  const perms = ALL_MOVES4.map((move) => movePermutation(move, kind));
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

  const setupTo = (a: number, b: number, c: number): Move4[] => {
    let key = encode(a, b, c);
    if (prevKey[key] === -1) throw new Error(`triple ${a},${b},${c} unreachable`);
    const reversed: Move4[] = [];
    while (prevKey[key] !== -2) {
      const mi = prevMove[key];
      if (mi < 0) throw new Error('broken setup table');
      reversed.push(ALL_MOVES4[mi]);
      key = prevKey[key];
    }
    return reversed.reverse();
  };

  const cache = new Map<number, Move4[]>();
  const buildMacro = (a: number, b: number, c: number): Move4[] => {
    const setup = setupTo(a, b, c);
    return [...inverseMoves4(setup), ...baseMacro, ...setup];
  };
  const cycleMacro = (a: number, b: number, c: number): Move4[] => {
    const key = encode(a, b, c);
    const cached = cache.get(key);
    if (cached) return cached;

    // Conjugating to the reversed triple and inverting the result produces the
    // same cycle; the two setup paths can differ in length, so take the shorter.
    const direct = buildMacro(a, b, c);
    const reversed = inverseMoves4(buildMacro(a, c, b));
    const macro = reversed.length < direct.length ? reversed : direct;
    cache.set(key, macro);
    return macro;
  };

  return { baseTriple, setupTo, cycleMacro };
}
