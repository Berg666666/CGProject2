/**
 * Pruning tables: exact distances from the solved coordinate pair.
 *
 * Each table is a breadth-first flood fill over a pair of coordinates, so the
 * stored number is a perfect lower bound on the moves still needed. The search
 * uses the maximum over the pairs that share a phase, which is what lets IDA*
 * cut whole subtrees.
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
 * Flood fill over `sizeA * sizeB` states, using two coordinate move tables that
 * must both be indexed `[state * stride + moveIndex]`.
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
  /** twist (2187) x flip (2048) */
  twistFlip: Uint8Array;
  /** flip (2048) x slice (495) */
  flipSlice: Uint8Array;
  /** twist (2187) x slice (495) */
  twistSlice: Uint8Array;
  /** cornerPerm (40320) x slicePerm (24) */
  cornerSlice: Uint8Array;
  /** edgePerm (40320) x slicePerm (24) */
  edgeSlice: Uint8Array;
}

export interface PruningStats {
  /** Deepest entry in each table, i.e. the true diameter of that pair. */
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

/** Rebuilds tables from a serialised copy (e.g. out of IndexedDB). */
export function adoptPruningTables(tables: PruningTables, stats: PruningStats): void {
  cached = { tables, stats };
}

export function clearPruningTables(): void {
  cached = null;
}
