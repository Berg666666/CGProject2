/**
 * Two-phase IDA*.
 *
 * Phase 1 drives the cube into G1 = <U, D, R2, L2, F2, B2>; phase 2 finishes
 * inside that subgroup. Both phases are depth-first searches with pruning
 * tables as a perfect lower bound.
 */
import { INVERSE_MOVE, type FastCube } from '../fastCube.ts';
import {
  N_FLIP,
  N_MOVES,
  N_MOVES_P2,
  N_SLICE,
  N_SLICE_PERM,
  PHASE2_MOVES,
  SLICE_SOLVED,
  encodeFlip,
  encodeSlice,
  encodeTwist,
  moveAllowed,
  moveFace,
  permRank,
  slicePermRank,
  type CoordTables,
} from './coords.ts';
import type { PruningTables } from './pruning.ts';

export interface SearchLimits {
  /** Stop as soon as a solution this short is found. */
  targetLength: number;
  /** Hard cap on explored nodes, so a pathological state cannot hang the tab. */
  maxNodes: number;
  /** Deepest phase-1 path considered; the true diameter is at most 12. */
  maxPhase1Depth: number;
  /** Wall-clock budget in milliseconds; the best result so far is returned. */
  maxMs: number;
  /**
   * Give phase 2 the whole 18-move budget instead of `targetLength - depth`.
   *
   * The default (false) is what makes the search *target driven*: a phase-1
   * leaf is only expanded when a tail short enough to fit `targetLength` could
   * still exist, so the search cannot "waste" its first hit on a long tail and
   * then fail to improve on it. Pass true for a fallback pass that accepts any
   * solution at all, which is what a state without a ≤target answer needs.
   */
  acceptAboveTarget?: boolean;
}

export const DEFAULT_LIMITS: SearchLimits = {
  targetLength: 20,
  maxNodes: 30_000_000,
  maxPhase1Depth: 12,
  maxMs: Number.POSITIVE_INFINITY,
};

export interface RawSolution {
  /** Global move indices, already merged where two turns of one face met. */
  moves: number[];
  /** How many of `moves` come from phase 1, for annotating the replay. */
  split: number;
  phase1: number;
  phase2: number;
  nodes: number;
  elapsedMs: number;
  /** True when the node budget stopped the search before exhausting it. */
  truncated: boolean;
  /** True when a fallback pass had to accept a solution above the target. */
  fallback?: boolean;
}

/**
 * Merges consecutive turns of the same face and reports how many of the
 * resulting moves came from the first `split` inputs.
 *
 * The two-phase search concatenates a phase-1 path with a phase-2 path; when
 * the last move of one and the first move of the other share a face they merge,
 * so the reported boundary is exact only after this function has run.
 */
export function simplifyWithSplit(
  moves: readonly number[],
  split: number,
): { moves: number[]; split: number } {
  const out: number[] = [];
  const fromFirst: boolean[] = [];

  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const last = out.length > 0 ? out[out.length - 1] : -1;

    if (last >= 0 && (last / 3 | 0) === (move / 3 | 0)) {
      const turns = (((last % 3) + 1 + (move % 3) + 1) % 4);
      out.pop();
      const first = fromFirst.pop()!;
      if (turns !== 0) {
        out.push((last / 3 | 0) * 3 + (turns - 1));
        fromFirst.push(first);
      }
    } else {
      out.push(move);
      fromFirst.push(i < split);
    }
  }

  let boundary = 0;
  for (const first of fromFirst) if (first) boundary++;

  return { moves: out, split: boundary };
}

export function searchTwoPhase(
  cube: FastCube,
  coords: CoordTables,
  prune: PruningTables,
  limits: SearchLimits = DEFAULT_LIMITS,
): RawSolution | null {
  const started = performance.now();
  const deadline = started + limits.maxMs;
  const work = cube.clone();

  const { twistFlip, flipSlice, twistSlice, cornerSlice, edgeSlice } = prune;
  const { twist: twistMove, flip: flipMove, slice: sliceMove } = coords;
  const { cornerPerm: cornerMove, edgePerm: edgeMove, slicePerm: slicePermMove } = coords;

  let twist = encodeTwist(work.co);
  let flip = encodeFlip(work.eo);
  let slice = encodeSlice(work.ep);

  const path1: number[] = [];
  // Held in an object so TypeScript does not narrow it to `null` at the use
  // site: the assignment happens inside a nested closure.
  const found: { best: { p1: number[]; p2: number[] } | null } = { best: null };
  let bestLength = Infinity;
  let nodes = 0;
  let done = false;
  let truncated = false;

  const heuristic1 = (t: number, f: number, s: number): number => {
    let h = twistFlip[t * N_FLIP + f];
    const a = flipSlice[f * N_SLICE + s];
    if (a > h) h = a;
    const b = twistSlice[t * N_SLICE + s];
    if (b > h) h = b;
    return h;
  };

  const phase2 = (limit: number, lastFace: number): number[] | null => {
    const cap = Math.min(limit, 18);
    let cp = permRank(work.cp, 8);
    let ep = permRank(work.ep.subarray(0, 8), 8);
    let sp = slicePermRank(work.ep);

    if (cp === 0 && ep === 0 && sp === 0) return [];

    const path: number[] = [];

    const dfs = (depth: number, lastF: number): boolean => {
      if (depth >= cap) return false;

      let h = cornerSlice[cp * N_SLICE_PERM + sp];
      const e = edgeSlice[ep * N_SLICE_PERM + sp];
      if (e > h) h = e;
      if (h > cap - depth) return false;

      for (let i = 0; i < N_MOVES_P2; i++) {
        const move = PHASE2_MOVES[i];
        if (!moveAllowed(move, lastF)) continue;

        const ncp = cornerMove[cp * N_MOVES_P2 + i];
        const nep = edgeMove[ep * N_MOVES_P2 + i];
        const nsp = slicePermMove[sp * N_MOVES_P2 + i];

        let nh = cornerSlice[ncp * N_SLICE_PERM + nsp];
        const ne = edgeSlice[nep * N_SLICE_PERM + nsp];
        if (ne > nh) nh = ne;
        if (nh > cap - depth - 1) continue;

        nodes++;
        if (nodes > limits.maxNodes) {
          truncated = true;
          return false;
        }
        if ((nodes & 0x1fff) === 0 && performance.now() > deadline) {
          truncated = true;
          return false;
        }

        const ocp = cp;
        const oep = ep;
        const osp = sp;
        cp = ncp;
        ep = nep;
        sp = nsp;
        path.push(move);

        if (cp === 0 && ep === 0 && sp === 0) return true;
        if (dfs(depth + 1, moveFace(move))) return true;

        path.pop();
        cp = ocp;
        ep = oep;
        sp = osp;
      }

      if (truncated) return false;
      return false;
    };

    return dfs(0, lastFace) ? [...path] : null;
  };

  /**
   * Enumerates phase-1 paths of exactly `maxDepth` moves, so each outer
   * iteration covers one length and the shortest total is found first.
   */
  const phase1 = (depth: number, maxDepth: number, lastFace: number): void => {
    if (done || truncated) return;

    if (depth === maxDepth) {
      if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) {
        // Strict mode trades phase-2 breadth for target awareness: a tail
        // longer than `targetLength - depth` could never beat the target, so
        // spending nodes on it only delays the search. Once a solution is in
        // hand, `bestLength - 1` keeps every later leaf strictly improving.
        const room =
          bestLength === Infinity
            ? (limits.acceptAboveTarget ? 18 : limits.targetLength - depth)
            : bestLength - 1 - depth;
        if (room >= 0) {
          const tail = phase2(room, lastFace);
          if (tail && depth + tail.length < bestLength) {
            found.best = { p1: [...path1], p2: tail };
            bestLength = depth + tail.length;
            if (bestLength <= limits.targetLength) done = true;
          }
        }
      }
      return;
    }

    const remaining = maxDepth - depth - 1;

    for (let move = 0; move < N_MOVES; move++) {
      if (done || truncated) return;
      if (!moveAllowed(move, lastFace)) continue;

      const nt = twistMove[twist * N_MOVES + move];
      const nf = flipMove[flip * N_MOVES + move];
      const ns = sliceMove[slice * N_MOVES + move];
      if (heuristic1(nt, nf, ns) > remaining) continue;

      const ot = twist;
      const of = flip;
      const os = slice;

      nodes++;
      if (nodes > limits.maxNodes) {
        truncated = true;
        return;
      }
      if ((nodes & 0x1fff) === 0 && performance.now() > deadline) {
        truncated = true;
        return;
      }

      twist = nt;
      flip = nf;
      slice = ns;
      work.applyMove(move);
      path1.push(move);

      phase1(depth + 1, maxDepth, moveFace(move));

      path1.pop();
      work.applyMove(INVERSE_MOVE[move]);
      twist = ot;
      flip = of;
      slice = os;
    }
  };

  for (let d1 = 0; d1 <= limits.maxPhase1Depth && !done && !truncated; d1++) {
    path1.length = 0;
    phase1(0, d1, -1);
  }

  if (!found.best) return null;

  const merged = simplifyWithSplit([...found.best.p1, ...found.best.p2], found.best.p1.length);

  return {
    moves: merged.moves,
    split: merged.split,
    phase1: found.best.p1.length,
    phase2: found.best.p2.length,
    nodes,
    elapsedMs: performance.now() - started,
    truncated,
  };
}
