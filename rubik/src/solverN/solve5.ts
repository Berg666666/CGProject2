/**
 * 完整的 5x5 求解器：中心块（先 T 后 X）→ 翼棱配对 → 3x3 Kociemba 收尾。
 *
 * 5x5 是奇数阶魔方，具有固定的面中心和棱中棱；因此由角块、中棱（midge）
 * 和面中心构成的降阶 3x3 状态总是合法的，不需要 OLL/PLL 奇偶修正。
 */
import { Cube5State, type Move5 as MoveN } from '../cubeN/Cube5State.ts';
import { FACES } from '../cube/CubeState.ts';
import { fromFacelets } from '../cube/codec.ts';
import { solveKociemba } from '../solver/kociemba/index.ts';
import { solveLayerByLayer } from '../solver/beginner.ts';
import { solveCenters5 } from './center5.ts';
import { parseMovesN } from '../cubeN/CubeNState.ts';
import { planWings5, solveWings5, wingPairingValid5 } from './wing5.ts';
import { simplifyTaggedMovesN, type TaggedMoveN } from './simplifyN.ts';

export interface Stage5Record {
  name: string;
  moves: number;
}

/** 降阶后的 3x3 状态如何收尾：接近最优的 Kociemba，或人类风格的层先法。 */
export type Finish5 = 'kociemba' | 'layer';

export interface Solve5Options {
  finish?: Finish5;
}

export interface Solve5Result {
  moves: MoveN[];
  stages: Stage5Record[];
  finish: Finish5;
  elapsedMs: number;
}

/** 采样角块、中棱和固定面中心，生成 3x3 的 URFDLB 面片串。 */
export function reducedFacelets5(state: Cube5State): string {
  const n = state.n;
  const f5 = state.toFacelets();
  const sample = [0, (n - 1) / 2, n - 1];
  const out: string[] = [];
  for (let faceIndex = 0; faceIndex < FACES.length; faceIndex++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const r5 = sample[r];
        const c5 = sample[c];
        out.push(f5[faceIndex * n * n + r5 * n + c5]);
      }
    }
  }
  return out.join('');
}

export function solve5(input: Cube5State, options: Solve5Options = {}): Solve5Result {
  const started = performance.now();
  const finish = options.finish ?? 'kociemba';
  const state = input.clone();
  const moves: MoveN[] = [];
  const stageNames: string[] = [];
  const tagged: TaggedMoveN[] = [];

  const recordStage = (name: string, stageMoves: readonly MoveN[], alreadyApplied = false) => {
    if (stageMoves.length === 0) return;
    const stageIndex = stageNames.length;
    stageNames.push(name);
    for (const move of stageMoves) {
      if (!alreadyApplied) state.applyMove(move);
      moves.push(move);
      tagged.push({ move, stage: stageIndex });
    }
  };

  const centerMoves: MoveN[] = [];
  const applyCenterMoves = (list: readonly MoveN[]) => {
    for (const move of list) {
      state.applyMove(move);
      centerMoves.push(move);
    }
  };

  // 奇置换的翼棱排列无法用三循环修正。一次内层转动会翻转翼棱奇偶性而不触动
  // 中棱；中心公式对翼棱的作用也只是一个 5-循环（偶置换），而且从不移动中棱，
  // 因此奇偶性可以在还原中心之前修正——这样中心只需从修正后的状态还原一次，
  // 而不必事后再重新还原。
  if (planWings5(state).oddParity) {
    applyCenterMoves(parseMovesN('2R'));
  }
  const centers = solveCenters5(state);
  applyCenterMoves(centers.moves);
  if (planWings5(state).oddParity) {
    // 防御性兜底：万一奇偶不变量今后发生变化。
    applyCenterMoves(parseMovesN('2R'));
    const recenters = solveCenters5(state);
    applyCenterMoves(recenters.moves);
  }
  if (planWings5(state).oddParity) throw new Error('5x5 solver: wing parity could not be fixed');
  recordStage('中心块', centerMoves, true);

  const wings = solveWings5(state);
  recordStage('棱块配对', wings.moves);

  if (!wingPairingValid5(state)) throw new Error('5x5 solver: wing pairing invalid');
  const legal3 = fromFacelets(reducedFacelets5(state));
  const solution3 = finish === 'layer' ? solveLayerByLayer(legal3) : solveKociemba(legal3);
  const finishMoves: MoveN[] = solution3.moves.map((move) => ({
    face: move.face,
    slice: 'outer',
    turns: move.turns,
  }));
  recordStage(finish === 'layer' ? '层先法收尾' : '两阶段收尾', finishMoves);

  if (!state.isSolved()) throw new Error('5x5 solver finished but the cube is not solved');

  const summarize = (entries: readonly TaggedMoveN[]): Stage5Record[] => {
    const counts = new Array<number>(stageNames.length).fill(0);
    for (const entry of entries) counts[entry.stage]++;
    return stageNames
      .map((name, index) => ({ name, moves: counts[index] }))
      .filter((stage) => stage.moves > 0);
  };

  // 也尝试跨阶段边界进行化简；只有当重放能还原魔方时才采用。
  const merged = simplifyTaggedMovesN(tagged);
  const candidate = merged.map((entry) => entry.move);
  const replay = input.clone();
  replay.applyMoves(candidate);
  const useMerged = replay.isSolved();

  return {
    moves: useMerged ? candidate : moves,
    stages: summarize(useMerged ? merged : tagged),
    finish,
    elapsedMs: performance.now() - started,
  };
}
