/**
 * Shared setup-search table core for 3-cycles on a 24-slot orbit.
 *
 * A base macro cycles three slots a→b→c→a. Conjugating it with a setup
 * sequence S (`S⁻¹ · base · S`) cycles the images of those slots under S, so
 * a BFS over ordered triples (24·23·22 = 12144 states) answers every setup
 * lookup in O(1). The 4x4 and 5x5 solvers differ only in how moves, slots and
 * angles are represented; the BFS and macro caching live here once.
 */
export interface TripleSetupTable<M> {
  readonly baseTriple: readonly [number, number, number];
  /** Moves taking the base triple to `(a, b, c)`; empty for the base triple. */
  setupTo(a: number, b: number, c: number): M[];
  /** `S⁻¹ · base · S`, which maps pieces a→b→c→a. */
  cycleMacro(a: number, b: number, c: number): M[];
}

const KEY_SIZE = 25 * 25 * 25;
const encode = (a: number, b: number, c: number): number => a * 625 + b * 25 + c;

/** Extracts the ordered 3-cycle from a slot permutation, rejecting anything else. */
export function cycleTripleFromPermutation(
  perm: Int32Array,
  label: string,
): [number, number, number] {
  const moved: number[] = [];
  for (let i = 0; i < perm.length; i++) if (perm[i] !== i) moved.push(i);
  if (moved.length !== 3) {
    throw new Error(`${label} moves ${moved.length} slots, expected 3`);
  }
  const first = moved[0];
  const second = perm[first];
  const third = perm[second];
  if (perm[third] !== first || second === first || third === first || third === second) {
    throw new Error(`${label} is not a single 3-cycle`);
  }
  return [first, second, third];
}

export interface TripleTableInput<M> {
  baseTriple: readonly [number, number, number];
  baseMacro: readonly M[];
  allMoves: readonly M[];
  movePerms: readonly Int32Array[];
  inverseMoves: (moves: readonly M[]) => M[];
}

export function buildTripleSetupTableCore<M>(input: TripleTableInput<M>): TripleSetupTable<M> {
  const { baseTriple, baseMacro, allMoves, movePerms: perms, inverseMoves } = input;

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

  const setupTo = (a: number, b: number, c: number): M[] => {
    let key = encode(a, b, c);
    if (prevKey[key] === -1) throw new Error(`triple ${a},${b},${c} unreachable`);
    const reversed: M[] = [];
    while (prevKey[key] !== -2) {
      const mi = prevMove[key];
      if (mi < 0) throw new Error('broken setup table');
      reversed.push(allMoves[mi]);
      key = prevKey[key];
    }
    return reversed.reverse();
  };

  const cache = new Map<number, M[]>();
  const buildMacro = (a: number, b: number, c: number): M[] => {
    const setup = setupTo(a, b, c);
    return [...inverseMoves(setup), ...baseMacro, ...setup];
  };
  const cycleMacro = (a: number, b: number, c: number): M[] => {
    const key = encode(a, b, c);
    const cached = cache.get(key);
    if (cached) return cached;

    // Conjugating to the reversed triple and inverting the result produces the
    // same cycle; the two setup paths can differ in length, so take the shorter.
    const direct = buildMacro(a, b, c);
    const reversed = inverseMoves(buildMacro(a, c, b));
    const macro = reversed.length < direct.length ? reversed : direct;
    cache.set(key, macro);
    return macro;
  };

  return { baseTriple, setupTo, cycleMacro };
}
