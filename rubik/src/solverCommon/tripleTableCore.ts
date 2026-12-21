/**
 * 24 槽位轨道上三循环的共用 setup 搜索表核心。
 *
 * 基础公式循环三个槽位 a→b→c→a。用 setup 序列 S（`S⁻¹ · base · S`）共轭它，
 * 会在这些槽位于 S 作用下的像上形成循环，因此对有序三元组做一次 BFS
 * （24·23·22 = 12144 个状态）即可让每次 setup 查询都在 O(1) 时间内完成。
 * 4x4 和 5x5 求解器只在转动、槽位和角度的表示方式上不同；BFS 与公式缓存
 * 在这里只实现一次。
 */
export interface TripleSetupTable<M> {
  readonly baseTriple: readonly [number, number, number];
  /** 把基础三元组带到 `(a, b, c)` 的转动序列；基础三元组本身为空。 */
  setupTo(a: number, b: number, c: number): M[];
  /** `S⁻¹ · base · S`，把小块按 a→b→c→a 移动。 */
  cycleMacro(a: number, b: number, c: number): M[];
}

const KEY_SIZE = 25 * 25 * 25;
const encode = (a: number, b: number, c: number): number => a * 625 + b * 25 + c;

/** 从槽位置换中提取有序三循环，其他任何情况都会报错。 */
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

    // 共轭到反向三元组再对结果求逆会产生相同的循环；两条 setup 路径的长度
    // 可能不同，因此取较短的那条。
    const direct = buildMacro(a, b, c);
    const reversed = inverseMoves(buildMacro(a, c, b));
    const macro = reversed.length < direct.length ? reversed : direct;
    cache.set(key, macro);
    return macro;
  };

  return { baseTriple, setupTo, cycleMacro };
}
