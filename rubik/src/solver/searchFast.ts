import { INVERSE_MOVE, type FastCube } from './fastCube.ts';

export interface FastSearchStats {
  nodes: number;
  elapsedMs: number;
}

let stats: FastSearchStats = { nodes: 0, elapsedMs: 0 };

export function fastSearchStats(): FastSearchStats {
  return stats;
}

/**
 * Iterative deepening over a move subset on the compact state.
 *
 * Returns the move indices of the shallowest solution found, leaving `start`
 * untouched. The goal is evaluated at every node.
 */
export function searchFast(
  start: FastCube,
  goal: (cube: FastCube) => boolean,
  moves: readonly number[],
  maxDepth: number,
): number[] | null {
  const started = performance.now();
  stats = { nodes: 0, elapsedMs: 0 };

  if (goal(start)) {
    stats.elapsedMs = performance.now() - started;
    return [];
  }

  const work = start.clone();
  const path: number[] = [];
  let nodes = 0;

  const dfs = (depth: number, lastFace: number): boolean => {
    if (depth === 0) return false;

    for (const move of moves) {
      if (Math.floor(move / 3) === lastFace) continue;

      nodes++;
      work.applyMove(move);
      path.push(move);

      if (goal(work) || dfs(depth - 1, Math.floor(move / 3))) return true;

      path.pop();
      work.applyMove(INVERSE_MOVE[move]);
    }

    return false;
  };

  try {
    for (let depth = 1; depth <= maxDepth; depth++) {
      path.length = 0;
      if (dfs(depth, -1)) return [...path];
    }
    return null;
  } finally {
    stats = { nodes, elapsedMs: performance.now() - started };
  }
}

export interface Macro {
  moves: number[];
  /** Rotation of the whole U face, used to prune two U turns in a row. */
  isAuf: boolean;
}

export interface MacroSearchStats {
  nodes: number;
  elapsedMs: number;
}

/**
 * Same idea one level up: depth-first search over whole algorithms.
 *
 * The last layer has only a few hundred reachable states, so searching over
 * "algorithm + alignment" pairs is both faster to write and easier to trust
 * than transcribing a case table.
 */
export function searchMacros(
  start: FastCube,
  goal: (cube: FastCube) => boolean,
  macros: readonly Macro[],
  maxDepth: number,
): { moves: number[]; stats: MacroSearchStats } | null {
  const started = performance.now();
  const work = start.clone();
  const path: Macro[] = [];
  let nodes = 0;

  if (goal(work)) {
    return { moves: [], stats: { nodes: 0, elapsedMs: 0 } };
  }

  const undo = (macro: Macro) => {
    for (let i = macro.moves.length - 1; i >= 0; i--) work.applyMove(INVERSE_MOVE[macro.moves[i]]);
  };

  const dfs = (depth: number, lastWasAuf: boolean): boolean => {
    if (depth === 0) return false;

    for (const macro of macros) {
      if (macro.isAuf && lastWasAuf) continue;

      nodes++;
      for (const move of macro.moves) work.applyMove(move);
      path.push(macro);

      if (goal(work) || dfs(depth - 1, macro.isAuf)) return true;

      path.pop();
      undo(macro);
    }

    return false;
  };

  for (let depth = 1; depth <= maxDepth; depth++) {
    path.length = 0;
    if (dfs(depth, false)) {
      return {
        moves: path.flatMap((macro) => macro.moves),
        stats: { nodes, elapsedMs: performance.now() - started },
      };
    }
  }

  return null;
}