/**
 * 剪枝表：从已复原的坐标对出发的精确距离。
 *
 * 每张表都是在一对坐标上进行的广度优先泛洪填充，因此存储的数值是剩余所需
 * 转动步数的精确下界。搜索会取同一阶段内各坐标对对应值的最大值，这正是
 * IDA* 能够剪掉整棵子树的原因。
 */
import {
  N_CORNER_PERM,
  N_EDGE_PERM,
  N_FLIP,
  N_MOVES,
  N_MOVES_P2,
  N_SLICE,
  N_SLICE_PERM,
  N_TWIST,
  SLICE_SOLVED,
  type CoordTables,
} from './coords.ts';

const UNVISITED = 0xff;

/**
 * 在 `sizeA * sizeB` 个状态上做泛洪填充，使用两张坐标转动表，二者都必须以
 * `[state * stride + moveIndex]` 索引。
 */
function floodFill(
  sizeA: number,
  sizeB: number,
  moveA: Uint16Array | Uint8Array,
  strideA: number,
  moveB: Uint16Array | Uint8Array,
  strideB: number,
  nMoves: number,
  startA: number,
  startB: number,
): Uint8Array {
  const total = sizeA * sizeB;
  const table = new Uint8Array(total).fill(UNVISITED);
  const queue = new Uint32Array(total);

  const start = startA * sizeB + startB;
  table[start] = 0;
  queue[0] = start;
  let head = 0;
  let tail = 1;

  while (head < tail) {
    const index = queue[head++];
    const a = (index / sizeB) | 0;
    const b = index - a * sizeB;
    const next = table[index] + 1;

    const aBase = a * strideA;
    const bBase = b * strideB;

    for (let i = 0; i < nMoves; i++) {
      const na = moveA[aBase + i];
      const nb = moveB[bBase + i];
      const n = na * sizeB + nb;
      if (table[n] === UNVISITED) {
        table[n] = next;
        queue[tail++] = n;
      }
    }
  }

  return table;
}

export interface PruningTables {
  /** 角块朝向（twist，2187）× 棱块翻转（flip，2048）剪枝表 */
  twistFlip: Uint8Array;
  /** 棱块翻转（flip，2048）× 中层棱分布（slice，495）剪枝表 */
  flipSlice: Uint8Array;
  /** 角块朝向（twist，2187）× 中层棱分布（slice，495）剪枝表 */
  twistSlice: Uint8Array;
  /** 角块置换（cornerPerm，40320）× 中层棱排列（slicePerm，24）剪枝表 */
  cornerSlice: Uint8Array;
  /** 棱块置换（edgePerm，40320）× 中层棱排列（slicePerm，24）剪枝表 */
  edgeSlice: Uint8Array;
}

export interface PruningStats {
  /** 每张表中最深的表项，即该坐标对的真实直径。 */
  diameters: Record<keyof PruningTables, number>;
  bytes: number;
  elapsedMs: number;
}

let cached: { tables: PruningTables; stats: PruningStats } | null = null;

export function pruningTables(
  coords: CoordTables,
  onProgress?: (label: string, fraction: number) => void,
): { tables: PruningTables; stats: PruningStats } {
  if (cached) return cached;

  const started = performance.now();
  const report = (label: string, fraction: number) => onProgress?.(label, fraction);

  report('twist x flip', 0);
  const twistFlip = floodFill(
    N_TWIST, N_FLIP,
    coords.twist, N_MOVES,
    coords.flip, N_MOVES,
    N_MOVES,
    0, 0,
  );

  report('flip x slice', 0.35);
  const flipSlice = floodFill(
    N_FLIP, N_SLICE,
    coords.flip, N_MOVES,
    coords.slice, N_MOVES,
    N_MOVES,
    0, SLICE_SOLVED,
  );

  report('twist x slice', 0.5);
  const twistSlice = floodFill(
    N_TWIST, N_SLICE,
    coords.twist, N_MOVES,
    coords.slice, N_MOVES,
    N_MOVES,
    0, SLICE_SOLVED,
  );

  report('corner perm x slice perm', 0.66);
  const cornerSlice = floodFill(
    N_CORNER_PERM, N_SLICE_PERM,
    coords.cornerPerm, N_MOVES_P2,
    coords.slicePerm, N_MOVES_P2,
    N_MOVES_P2,
    0, 0,
  );

  report('edge perm x slice perm', 0.83);
  const edgeSlice = floodFill(
    N_EDGE_PERM, N_SLICE_PERM,
    coords.edgePerm, N_MOVES_P2,
    coords.slicePerm, N_MOVES_P2,
    N_MOVES_P2,
    0, 0,
  );

  report('done', 1);

  const tables: PruningTables = { twistFlip, flipSlice, twistSlice, cornerSlice, edgeSlice };
  const diameters = {
    twistFlip: maxOf(twistFlip),
    flipSlice: maxOf(flipSlice),
    twistSlice: maxOf(twistSlice),
    cornerSlice: maxOf(cornerSlice),
    edgeSlice: maxOf(edgeSlice),
  };

  const bytes =
    twistFlip.length + flipSlice.length + twistSlice.length + cornerSlice.length + edgeSlice.length;

  cached = { tables, stats: { diameters, bytes, elapsedMs: performance.now() - started } };
  return cached;
}

function maxOf(table: Uint8Array): number {
  let max = 0;
  for (let i = 0; i < table.length; i++) if (table[i] !== UNVISITED && table[i] > max) max = table[i];
  return max;
}
