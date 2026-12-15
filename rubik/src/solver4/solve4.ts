/**
 * Complete 4x4 solver: reduction to 3x3, parity repair, then the existing 3x3
 * solver.
 *
 * Stages:
 *   1. centres      — 3-cycle commutators (see `centerSolver.ts`)
 *   2. wing pairing — centre-safe 3-cycles on wings (see `wingSolver.ts`)
 *   3. parity       — OLL/PLL algorithms only when the reduced state needs them
 *   4. 3x3 finish   — the 3x3 Kociemba solver on the reduced facelets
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

/** How the reduced 3x3 state is finished: near-optimal Kociemba or human-style layer by layer. */
export type Finish4 = 'kociemba' | 'layer';

export interface Solve4Options {
  finish?: Finish4;
}

export interface Solve4Result {
  moves: Move4[];
  stages: Stage4Record[];
  /** Whether each parity case had to be repaired. */
  ollParity: boolean;
  pllParity: boolean;
  finish: Finish4;
  elapsedMs: number;
}

/**
 * Samples the 4x4 facelets at the 3x3 grid positions:
 *   3x3 corners → 4x4 corners; 3x3 edge cells → a wing cell of that edge;
 *   3x3 centre → a 4x4 centre (all four centres of a face have the same colour
 *   once centres are solved).
 * With centres solved and wings paired, both wings of an edge show the same
 * colour on each face, so sampling either one gives the reduced 3x3 sticker.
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

  // 1. centres
  const centerSolution = solveCenters4(state);
  pushStage('中心块', centerSolution.moves);

  // 2. wings
  const wingSolution = solveWings4(state);
  pushStage('棱块配对', wingSolution.moves);

  // 3. parity repair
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

  // 4. 3x3 finish: Kociemba (near-optimal) or the human-style layer method.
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

  // Simplify across stage boundaries too (`R R'` at a junction cancels). The
  // merged sequence is only used if a replay from the original state solves it.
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
