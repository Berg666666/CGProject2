/**
 * 两阶段（Kociemba）求解器：公共入口。
 *
 * 构建剪枝表需要几秒钟，且只做一次；希望保持主线程响应的调用方应在 worker 中
 * 调用 `solveKociemba`。
 */
import { CubeState, type Move } from '../../cube/CubeState.ts';
import { FastCube, MOVE_LIST } from '../fastCube.ts';
import { buildCoordTables, type CoordTables } from './coords.ts';
import { pruningTables, type PruningStats, type PruningTables } from './pruning.ts';
import { DEFAULT_LIMITS, searchTwoPhase, type RawSolution } from './search.ts';

export interface KociembaTables {
  coords: CoordTables;
  prune: PruningTables;
  stats: PruningStats;
  buildMs: number;
}

let tables: KociembaTables | null = null;

export function prepareKociemba(onProgress?: (label: string, fraction: number) => void): KociembaTables {
  if (tables) return tables;

  const started = performance.now();
  const coords = buildCoordTables();
  onProgress?.('坐标表', 0.1);

  const { tables: prune, stats } = pruningTables(coords, (label, fraction) =>
    onProgress?.(label, 0.1 + fraction * 0.9),
  );

  tables = { coords, prune, stats, buildMs: performance.now() - started };
  return tables;
}

export interface KociembaSolution {
  moves: Move[];
  /** 合并冗余转动后，`moves` 中属于第 1 阶段的步数。 */
  split: number;
  /** 进入 G1 的第 1 阶段路径长度。 */
  phase1: number;
  /** 在 G1 内第 2 阶段路径长度。 */
  phase2: number;
  /** 合并冗余转动后的最终长度。 */
  length: number;
  nodes: number;
  searchMs: number;
  /** 节点预算提前中止搜索时为 true；结果可能更长。 */
  truncated: boolean;
  /** 答案需要兜底轮次，即超过目标时为 true。 */
  fallback: boolean;
}

export interface SolveOptions {
  onProgress?: (label: string, fraction: number) => void;
  /** 期望的最大长度；一旦达到该长度就停止搜索。 */
  targetLength?: number;
  /** 每轮搜索的墙钟时间预算，单位毫秒。 */
  budgetMs?: number;
  /**
   * 第一轮无法达到 `targetLength` 时，多加深一步第 1 阶段重试。
   * 默认关闭：额外一轮会多花一秒，只能把百分之几的 21 步解变成 20 步。
   */
  escalate?: boolean;
  /**
   * 兜底搜索可以尝试多少个每次放宽一步的档位（默认 2）。
   *
   * 兜底的作用是回答“从这里无法达到目标”；它不需要目标的确切长度，而强求
   * 确切长度会让同一轮搜索为此昂贵数倍。每个档位只需几十毫秒，且只对少数
   * 未达到目标的情况运行。
   */
  fallbackSlack?: number;
}

const DEFAULT_BUDGET_MS = 3000;

export function solveKociemba(state: CubeState, options: SolveOptions = {}): KociembaSolution {
  return solveKociembaFast(FastCube.from(state), options);
}

/** 相同的搜索，但从跨线程使用的紧凑状态开始。 */
export function solveKociembaFast(fast: FastCube, options: SolveOptions = {}): KociembaSolution {
  const started = performance.now();
  const t = prepareKociemba(options.onProgress);

  const targetLength = options.targetLength ?? DEFAULT_LIMITS.targetLength;
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;

  const pass = (
    maxPhase1Depth: number,
    target: number,
    acceptAboveTarget: boolean,
  ): RawSolution | null =>
    searchTwoPhase(fast, t.coords, t.prune, {
      targetLength: target,
      maxNodes: DEFAULT_LIMITS.maxNodes,
      maxPhase1Depth,
      maxMs: budgetMs,
      acceptAboveTarget,
    });

  /**
   * 阶梯式搜索，从代价最低的开始。每一档都是一次完整搜索，因此顺序决定了
   * 常见情况为何足够快：
   *
   *   1. 目标驱动——第 2 阶段只获得满足 ≤target 的解所需的空间；
   *   2..n. 每档多放宽一步——在 120 个样本上测得，多一步的代价只有第 1 档
   *      失败路径的四分之一，并且仍能得出同样的 21 步解；
   *   最后. 无界——接受任意尾部，这样阶梯无法满足的状态也会给出解而不是报错。
   */
  const slack = options.fallbackSlack ?? 2;
  let raw = pass(DEFAULT_LIMITS.maxPhase1Depth, targetLength, false);
  for (let extra = 1; extra <= slack && !raw; extra++) {
    raw = pass(DEFAULT_LIMITS.maxPhase1Depth, targetLength + extra, true);
    if (raw) raw.fallback = true;
  }
  if (!raw) {
    raw = pass(DEFAULT_LIMITS.maxPhase1Depth, Number.POSITIVE_INFINITY, true);
    if (raw) raw.fallback = true;
  }

  if (options.escalate && raw && raw.moves.length > targetLength) {
    const deeper = pass(DEFAULT_LIMITS.maxPhase1Depth + 1, targetLength, false);
    if (deeper && deeper.moves.length < raw.moves.length) raw = deeper;
  }

  if (!raw) {
    throw new Error('two-phase search found no solution within its limits');
  }

  return {
    moves: raw.moves.map((index) => MOVE_LIST[index]),
    split: raw.split,
    phase1: raw.phase1,
    phase2: raw.phase2,
    length: raw.moves.length,
    nodes: raw.nodes,
    searchMs: performance.now() - started,
    truncated: raw.truncated,
    fallback: raw.fallback === true,
  };
}

export type { PruningStats } from './pruning.ts';
