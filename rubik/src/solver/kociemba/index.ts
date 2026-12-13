/**
 * Two-phase (Kociemba) solver: public entry point.
 *
 * Table construction takes a few seconds and is done once; callers that want to
 * keep the main thread responsive should call `solveKociemba` from a worker.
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

export function kociembaTables(): KociembaTables | null {
  return tables;
}

export interface KociembaSolution {
  moves: Move[];
  /** How many of `moves` belong to phase 1, after merging redundant turns. */
  split: number;
  /** Length of the phase-1 path into G1. */
  phase1: number;
  /** Length of the phase-2 path inside G1. */
  phase2: number;
  /** Final length after merging redundant turns. */
  length: number;
  nodes: number;
  searchMs: number;
  /** True when the node budget cut the search short; the result may be longer. */
  truncated: boolean;
}

export interface SolveOptions {
  onProgress?: (label: string, fraction: number) => void;
  /** Preferred maximum length; the search stops as soon as it is reached. */
  targetLength?: number;
  /** Wall-clock budget for each search pass, in milliseconds. */
  budgetMs?: number;
  /**
   * When the first pass cannot reach `targetLength`, retry one phase-1 move
   * deeper. Off by default: the extra pass costs a second and only converts a
   * few percent of 21s into 20s.
   */
  escalate?: boolean;
}

const DEFAULT_BUDGET_MS = 3000;

export function solveKociemba(state: CubeState, options: SolveOptions = {}): KociembaSolution {
  return solveKociembaFast(FastCube.from(state), options);
}

/** Same search, but starting from the compact state used across threads. */
export function solveKociembaFast(fast: FastCube, options: SolveOptions = {}): KociembaSolution {
  const started = performance.now();
  const t = prepareKociemba(options.onProgress);

  const targetLength = options.targetLength ?? DEFAULT_LIMITS.targetLength;
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;

  const pass = (maxPhase1Depth: number): RawSolution | null =>
    searchTwoPhase(fast, t.coords, t.prune, {
      targetLength,
      maxNodes: DEFAULT_LIMITS.maxNodes,
      maxPhase1Depth,
      maxMs: budgetMs,
    });

  let raw = pass(DEFAULT_LIMITS.maxPhase1Depth);

  if (options.escalate && raw && raw.moves.length > targetLength) {
    const deeper = pass(DEFAULT_LIMITS.maxPhase1Depth + 1);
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
  };
}

export type { PruningStats } from './pruning.ts';
