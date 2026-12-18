/**
 * Complete 5x5 solver: centres (T then X) → wing pairing → 3x3 Kociemba finish.
 *
 * 5x5 is an odd cube with fixed face centres and midges, so the reduced 3x3
 * state formed by corners, midges and face centres is always legal; no OLL/PLL
 * parity repair is needed.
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

/** How the reduced 3x3 state is finished: near-optimal Kociemba or human-style layer by layer. */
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

/** Samples corners, midges and fixed face centres as a 3x3 URFDLB string. */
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

  // An odd wing permutation cannot be fixed by 3-cycles. A single inner-slice
  // turn flips wing parity and leaves midges untouched; the centre macros also
  // act on wings only by a 5-cycle (even) and never move midges, so the parity
  // can be corrected *before* the centres are solved — they then need to be
  // solved once from the resulting state instead of being re-solved after.
  if (planWings5(state).oddParity) {
    applyCenterMoves(parseMovesN('2R'));
  }
  const centers = solveCenters5(state);
  applyCenterMoves(centers.moves);
  if (planWings5(state).oddParity) {
    // Defensive fallback if the parity invariant ever changes.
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

  // Try simplifying across stage boundaries too; only use it if replay solves.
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
