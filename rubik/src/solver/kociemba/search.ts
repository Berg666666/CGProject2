/**
 * 两阶段 IDA*。
 *
 * Phase 1 把魔方驱动进 G1 = <U, D, R2, L2, F2, B2>；Phase 2 在该子群内完成
 * 还原。两个阶段都是深度优先搜索，并以剪枝表作为精确下界。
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
  /** 一旦找到长度不超过该值的解就立即停止。 */
  targetLength: number;
  /** 探索节点的硬性上限，避免病态状态卡死标签页。 */
  maxNodes: number;
  /** 考虑的第 1 阶段路径最大深度；实际直径不超过 12。 */
  maxPhase1Depth: number;
  /** 以毫秒计的墙钟时间预算；超时后返回目前最好的结果。 */
  maxMs: number;
  /**
   * 让第 2 阶段拥有完整的 18 步预算，而不是只使用 `targetLength - depth`。
   *
   * 默认值（false）正是搜索*以目标为导向*的原因：只有当剩余步骤有望短到满足
   * `targetLength` 时，才会展开第 1 阶段的叶节点，因此搜索不会把第一次命中
   * “浪费”在很长的尾部上，随后又无法改进它。需要接受任意解的兜底轮次可传入
   * true，这正是无法得到 ≤target 的解的状态所需要的。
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
  /** 全局转动索引，同一面的两次连续转动已经合并。 */
  moves: number[];
  /** `moves` 中有多少步来自第 1 阶段，用于标注回放。 */
  split: number;
  phase1: number;
  phase2: number;
  nodes: number;
  elapsedMs: number;
  /** 当节点预算在搜索穷尽前将其中止时为 true。 */
  truncated: boolean;
  /** 当兜底轮次不得不接受超过目标的解时为 true。 */
  fallback?: boolean;
}

/**
 * 合并同一面的连续转动，并报告结果中有多少步来自前 `split` 个输入。
 *
 * 两阶段搜索会把第 1 阶段路径和第 2 阶段路径拼接起来；当一方的最后一步与
 * 另一方的第一步作用于同一面时它们会合并，因此只有运行本函数后，报告的
 * 边界才是准确的。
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
  // 放进对象中保存，避免 TypeScript 在使用处把它收窄为 `null`：
  // 赋值发生在嵌套闭包内。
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
   * 枚举长度恰好为 `maxDepth` 步的第 1 阶段路径，使每次外层迭代覆盖一种长度，
   * 并优先找到最短的总解。
   */
  const phase1 = (depth: number, maxDepth: number, lastFace: number): void => {
    if (done || truncated) return;

    if (depth === maxDepth) {
      if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) {
        // 严格模式牺牲第 2 阶段的搜索广度来换取目标感知：比
        // `targetLength - depth` 更长的尾部绝不可能优于目标，在它上面
        // 耗费节点只会拖慢搜索。一旦已有解，`bestLength - 1` 会保证
        // 之后每个叶节点都只能严格改进。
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
