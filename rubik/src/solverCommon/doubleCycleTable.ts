/**
 * Shared lookup builder for conjugated double 3-cycles on a 24-slot orbit.
 *
 * The base macro moves six slots as two disjoint 3-cycles (a0→a1→a2 and
 * b0→b1→b2, with the same orientation convention as the single-cycle setup
 * table). A BFS over pairs of cycles up to depth 3 reaches every ordered pair
 * of disjoint oriented triples; each entry stores the setup path's simplified
 * conjugated macro and its length.
 */
export interface DoubleCycleTable<M> {
  /** Cycle A and cycle B slots per entry (piece moves a0→a1→a2→a0). */
  a0: Uint8Array;
  a1: Uint8Array;
  a2: Uint8Array;
  b0: Uint8Array;
  b1: Uint8Array;
  b2: Uint8Array;
  /** Simplified macro length per entry. */
  cost: Uint8Array;
  macros: M[][];
  count: number;
}

/** Ordered movement cycles of a slot permutation (piece moves from→to). */
export function movementCycles(perm: Int32Array): number[][] {
  // perm[slot] = source slot of the piece currently in `slot`.
  const next = new Int32Array(perm.length);
  for (let slot = 0; slot < perm.length; slot++) next[perm[slot]] = slot;
  const seen = new Uint8Array(perm.length);
  const out: number[][] = [];
  for (let start = 0; start < perm.length; start++) {
    if (next[start] === start || seen[start]) continue;
    const cycle: number[] = [];
    let cur = start;
    while (!seen[cur]) {
      seen[cur] = 1;
      cycle.push(cur);
      cur = next[cur];
    }
    out.push(cycle);
  }
  return out;
}

export interface DoubleCycleTableInput<M> {
  a0: readonly number[];
  b0: readonly number[];
  perms: readonly Int32Array[];
  allMoves: readonly M[];
  baseMacro: readonly M[];
  inverseMoves: (moves: readonly M[]) => M[];
  simplify: (moves: readonly M[]) => M[];
}

export function buildDoubleCycleTable<M>(input: DoubleCycleTableInput<M>): DoubleCycleTable<M> {
  const { a0, b0, perms, allMoves, baseMacro, inverseMoves, simplify } = input;

  const keys = new Map<number, { parent: number; move: number }>();
  const enc = (a: readonly number[], b: readonly number[]): number =>
    ((((a[0] * 25 + a[1]) * 25 + a[2]) * 25 + b[0]) * 25 + b[1]) * 25 + b[2];

  const startKey = enc(a0, b0);
  keys.set(startKey, { parent: -2, move: -1 });
  let frontier: { a: number[]; b: number[]; key: number }[] = [{ a: [...a0], b: [...b0], key: startKey }];
  const ordered: { a: number[]; b: number[]; key: number }[] = [{ a: [...a0], b: [...b0], key: startKey }];

  const MAX_DEPTH = 3;
  for (let depth = 1; depth <= MAX_DEPTH; depth++) {
    const nextFrontier: typeof frontier = [];
    for (const state of frontier) {
      for (let mi = 0; mi < perms.length; mi++) {
        const perm = perms[mi];
        const na = [perm[state.a[0]], perm[state.a[1]], perm[state.a[2]]];
        if (na[0] === na[1] || na[0] === na[2] || na[1] === na[2]) continue;
        const nb = [perm[state.b[0]], perm[state.b[1]], perm[state.b[2]]];
        if (nb[0] === nb[1] || nb[0] === nb[2] || nb[1] === nb[2]) continue;
        if (na.includes(nb[0]) || na.includes(nb[1]) || na.includes(nb[2])) continue;
        const key = enc(na, nb);
        if (keys.has(key)) continue;
        keys.set(key, { parent: state.key, move: mi });
        const node = { a: na, b: nb, key };
        nextFrontier.push(node);
        ordered.push(node);
      }
    }
    frontier = nextFrontier;
  }

  const table: DoubleCycleTable<M> = {
    a0: new Uint8Array(ordered.length),
    a1: new Uint8Array(ordered.length),
    a2: new Uint8Array(ordered.length),
    b0: new Uint8Array(ordered.length),
    b1: new Uint8Array(ordered.length),
    b2: new Uint8Array(ordered.length),
    cost: new Uint8Array(ordered.length),
    macros: new Array<M[]>(ordered.length),
    count: ordered.length,
  };

  ordered.forEach((node, index) => {
    const setupMoves: number[] = [];
    let key = node.key;
    for (;;) {
      const entry = keys.get(key);
      if (!entry || entry.parent === -2) break;
      setupMoves.push(entry.move);
      key = entry.parent;
    }
    setupMoves.reverse();
    const setup = setupMoves.map((mi) => allMoves[mi]);
    const macro = simplify([...inverseMoves(setup), ...baseMacro, ...setup]);

    table.a0[index] = node.a[0];
    table.a1[index] = node.a[1];
    table.a2[index] = node.a[2];
    table.b0[index] = node.b[0];
    table.b1[index] = node.b[1];
    table.b2[index] = node.b[2];
    table.cost[index] = macro.length;
    table.macros[index] = macro;
  });

  return table;
}
