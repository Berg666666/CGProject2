/**
 * 完整的 4x4 求解器：降阶为 3x3、奇偶修正，然后交给现有的 3x3 求解器。
 *
 * 各阶段：
 *   1. 中心块   — 三循环交换子（commutator，见 `centerSolver.ts`）
 *   2. 翼棱配对 — 保持中心不动的翼棱三循环（见 `wingSolver.ts`）
 *   3. 奇偶修正 — 仅在降阶后的状态需要时使用 OLL/PLL 算法
 *   4. 3x3 收尾 — 对降阶后的面片运行 3x3 Kociemba 求解器
 */
import { Cube4State, type Move4 } from '../cube4/Cube4State.ts';
import { FACES } from '../cube/CubeState.ts';
import { FaceletError, fromFacelets } from '../cube/codec.ts';
import { solveKociemba } from '../solver/kociemba/index.ts';
import { solveLayerByLayer } from '../solver/beginner.ts';
import { solveCenters4 } from './centerSolver.ts';
import { solveWings4, wingPairingValid } from './wingSolver.ts';
import { OLL_PARITY_MOVES, PLL_PARITY_MOVES } from './parity.ts';
import { simplifyMoves4, simplifyTaggedMoves4, type TaggedMove4 } from './simplify4.ts';

export interface Stage4Record {
  name: string;
  moves: number;
}

/** 降阶后的 3x3 状态如何收尾：接近最优的 Kociemba，或人类风格的层先法。 */
export type Finish4 = 'kociemba' | 'layer';

export interface Solve4Options {
  finish?: Finish4;
}

export interface Solve4Result {
  moves: Move4[];
  stages: Stage4Record[];
  /** 每种奇偶情形是否需要进行修正。 */
  ollParity: boolean;
  pllParity: boolean;
  finish: Finish4;
  elapsedMs: number;
}

/**
 * 按 3x3 网格位置采样 4x4 的面片：
 *   3x3 角块 → 4x4 角块；3x3 棱格 → 该棱上的一个翼棱格；
 *   3x3 中心 → 4x4 中心（中心还原后，一个面的四个中心颜色相同）。
 * 当中心已还原且翼棱已配对时，一条棱的两个翼棱在每个面上显示相同的颜色，
 * 因此采样其中任意一个都能得到降阶后的 3x3 贴纸颜色。
 */
export function reducedFacelets(state: Cube4State): string {
  const f4 = state.toFacelets();
  const map3 = [0, 1, 3];
  const out: string[] = [];

  for (let faceIndex = 0; faceIndex < FACES.length; faceIndex++) {
    const base = faceIndex * 16;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        if (r === 1 && c === 1) {
          out.push(FACES[faceIndex]);
          continue;
        }
        const r4 = map3[r];
        const c4 = map3[c];
        out.push(f4[base + r4 * 4 + c4]);
      }
    }
  }
  return out.join('');
}

export function solve4(input: Cube4State, options: Solve4Options = {}): Solve4Result {
  const started = performance.now();
  const finish = options.finish ?? 'kociemba';
  const state = input.clone();
  const moves: Move4[] = [];
  const stageNames: string[] = [];
  const tagged: TaggedMove4[] = [];

  const pushStage = (name: string, stageMoves: readonly Move4[]) => {
    const simplified = simplifyMoves4(stageMoves);
    if (simplified.length === 0) return;
    const stageIndex = stageNames.length;
    stageNames.push(name);
    for (const move of simplified) {
      state.applyMove(move);
      moves.push(move);
      tagged.push({ move, stage: stageIndex });
    }
  };

  // 1. 中心块
  const centerSolution = solveCenters4(state);
  pushStage('中心块', centerSolution.moves);

  // 2. 翼棱
  const wingSolution = solveWings4(state);
  pushStage('棱块配对', wingSolution.moves);

  // 3. 奇偶修正
  const parityMoves: Move4[] = [];
  let ollParity = false;
  let pllParity = false;
  let repaired = false;

  for (let attempt = 0; attempt < 6 && !repaired; attempt++) {
    const facelets = reducedFacelets(state);
    try {
      fromFacelets(facelets);
      repaired = true;
    } catch (error) {
      const code = error instanceof FaceletError ? error.code : null;
      let algorithm: readonly Move4[] | null = null;
      if (code === 'EDGE_FLIP') {
        algorithm = OLL_PARITY_MOVES;
        ollParity = true;
      } else if (code === 'PARITY') {
        algorithm = PLL_PARITY_MOVES;
        pllParity = true;
      }
      if (!algorithm) throw error;
      const simplifiedParity = simplifyMoves4(algorithm);
      for (const move of simplifiedParity) {
        state.applyMove(move);
        parityMoves.push(move);
      }
      if (!wingPairingValid(state)) {
        throw new Error('parity algorithm broke wing pairing');
      }
    }
  }

  if (!repaired) throw new Error('4x4 parity repair did not converge');
  if (parityMoves.length > 0) {
    const stageIndex = stageNames.length;
    stageNames.push('奇偶修正');
    for (const move of parityMoves) {
      moves.push(move);
      tagged.push({ move, stage: stageIndex });
    }
  }

  // 4. 3x3 收尾：Kociemba（接近最优）或人类风格的层先法。
  const legal3 = fromFacelets(reducedFacelets(state));
  const solution3 = finish === 'layer' ? solveLayerByLayer(legal3) : solveKociemba(legal3);
  const finishMoves: Move4[] = solution3.moves.map((move) => ({
    face: move.face,
    slice: 'outer',
    turns: move.turns,
  }));
  pushStage(finish === 'layer' ? '层先法收尾' : '两阶段收尾', finishMoves);

  if (!state.isSolved()) throw new Error('4x4 solver finished but the cube is not solved');

  const summarize = (entries: readonly TaggedMove4[]): Stage4Record[] => {
    const counts = new Array<number>(stageNames.length).fill(0);
    for (const entry of entries) counts[entry.stage]++;
    return stageNames
      .map((name, index) => ({ name, moves: counts[index] }))
      .filter((stage) => stage.moves > 0);
  };

  // 也跨阶段边界进行化简（交界处的 `R R'` 可以抵消）。只有当从原始状态
  // 重放合并后的序列能还原魔方时，才会采用它。
  const merged = simplifyTaggedMoves4(tagged);
  const candidate = merged.map((entry) => entry.move);
  const replay = input.clone();
  replay.applyMoves(candidate);
  const useMerged = replay.isSolved();

  return {
    moves: useMerged ? candidate : moves,
    stages: summarize(useMerged ? merged : tagged),
    ollParity,
    pllParity,
    finish,
    elapsedMs: performance.now() - started,
  };
}
