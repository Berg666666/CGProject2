import { INVERSE_MOVE, type FastCube } from './fastCube.ts';

/**
 * 在紧凑状态上，对一个转动子集进行迭代加深搜索。
 *
 * 返回找到的最浅解的转动索引，且不修改 `start`。每个节点都会评估一次目标。
 */
export function searchFast(
  start: FastCube,
  goal: (cube: FastCube) => boolean,
  moves: readonly number[],
  maxDepth: number,
): number[] | null {
  if (goal(start)) return [];

  const work = start.clone();
  const path: number[] = [];

  const dfs = (depth: number, lastFace: number): boolean => {
    if (depth === 0) return false;

    for (const move of moves) {
      if (Math.floor(move / 3) === lastFace) continue;

      work.applyMove(move);
      path.push(move);

      if (goal(work) || dfs(depth - 1, Math.floor(move / 3))) return true;

      path.pop();
      work.applyMove(INVERSE_MOVE[move]);
    }

    return false;
  };

  for (let depth = 1; depth <= maxDepth; depth++) {
    path.length = 0;
    if (dfs(depth, -1)) return [...path];
  }
  return null;
}

export interface Macro {
  moves: number[];
  /** 整个 U 面的转动，用于剪掉连续两次 U 面转动。 */
  isAuf: boolean;
}

export interface MacroSearchStats {
  nodes: number;
  elapsedMs: number;
}

/**
 * 同一思路再上一层：以整条公式为单位进行深度优先搜索。
 *
 * 顶层只有几百种可达状态，因此在“公式 + 对齐”的组合上搜索，比手抄情况表
 * 写起来更快，也更值得信赖。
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