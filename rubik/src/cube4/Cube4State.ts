/**
 * 4x4 cube model — the generic N x N implementation specialised to n = 4.
 *
 * The 4x4 model, view, animator and turn picking were the first layered-cube
 * implementation; their logic lives in `cubeN/` so 4x4 and 5x5 share one
 * implementation. This module keeps the 4x4 names used by the 4x4 solver,
 * view and self-checks (a lockstep test in `research/verify4.ts` pins them
 * to `CubeNState(4)`).
 */
import type { Vec3 } from '../cube/math.ts';
import {
  CubeNState,
  faceLayoutN,
  formatMoveN,
  formatMovesN,
  homeNormalsN,
  moveToTurnN,
  parseMoveN,
  parseMovesN,
  solvedFaceletsN,
  turnToMoveN,
  type CubieStateN,
  type MoveN,
  type SliceN,
  type TurnN,
} from '../cubeN/CubeNState.ts';

export const MAX_COORD = 3;

/** Rendered spacing of one cubie in view units (matches the 3x3 bounding box). */
export const PITCH_4 = 1.48 / 1.98;

export type Slice4 = SliceN;
export type Move4 = MoveN;
export type Turn4 = TurnN;
export type CubieState4 = CubieStateN;

export function moveToTurn4(move: Move4): Turn4 {
  return moveToTurnN(move, 4);
}

export function turnToMove4(turn: Turn4): Move4 {
  return turnToMoveN(turn, 4);
}

export function formatMove4(move: Move4): string {
  return formatMoveN(move);
}

export function formatMoves4(moves: readonly Move4[]): string {
  return formatMovesN(moves);
}

export function parseMove4(token: string): Move4 {
  return parseMoveN(token);
}

export function parseMoves4(text: string): Move4[] {
  return parseMovesN(text);
}

export function homeNormals4(home: Vec3): Vec3[] {
  return homeNormalsN(home, 4);
}

export const FACE_LAYOUT4 = faceLayoutN(4);

export const SOLVED_FACELETS_4 = solvedFaceletsN(4);

/** Logical state of a 4x4 cube (56 shell pieces on a pitch-2 grid). */
export class Cube4State extends CubeNState {
  constructor() {
    super(4);
  }

  override clone(): Cube4State {
    const copy = new Cube4State();
    copy.copyFrom(this);
    return copy;
  }

  static fromSnapshot4(snapshot: { pos: number[]; rot: number[] }): Cube4State {
    const base = CubeNState.fromSnapshot(4, snapshot);
    const out = new Cube4State();
    out.copyFrom(base);
    return out;
  }
}