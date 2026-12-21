/**
 * 24 槽位轨道上共轭双三循环的共用查找表构建器。
 *
 * 基础公式以两个不相交的三循环移动六个槽位（a0→a1→a2 和 b0→b1→b2，
 * 朝向约定与单循环 setup 表相同）。对循环对做深度至多 3 的 BFS，即可到达
 * 所有不相交的有向三元组有序对；每个条目保存 setup 路径化简后的共轭公式
 * 及其长度。
 */
export interface DoubleCycleTable<M> {
  /** 每个条目的循环 A 与循环 B 槽位（小块按 a0→a1→a2→a0 移动）。 */
  a0: Uint8Array;
  a1: Uint8Array;
  a2: Uint8Array;
  b0: Uint8Array;
  b1: Uint8Array;
  b2: Uint8Array;
  /** 每个条目化简后的公式长度。 */
  cost: Uint8Array;
  macros: M[][];
  count: number;
}

/** 槽位置换的有向移动循环（小块从 from→to 移动）。 */
export function movementCycles(perm: Int32Array): number[][] {
  // perm[slot] = 当前位于 `slot` 的小块的来源槽。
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
