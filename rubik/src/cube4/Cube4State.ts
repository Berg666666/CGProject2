/**
 * 4x4 魔方模型——特化到 n = 4 的通用 N x N 实现。
 *
 * 4x4 的模型、视图、动画器和转层拾取是最早的分层魔方实现；
 * 它们的逻辑现在位于 `cubeN/` 中，使 4x4 与 5x5 共用同一套实现。
 * 本模块保留 4x4 求解器、视图和自检所使用的 4x4 名称
 * （`research/verify4.ts` 中的同步一致性测试会校验它们
 * 与 `CubeNState(4)` 保持一致）。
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

/** 单个小块在视图单位下的渲染间距（与 3x3 包围盒一致）。 */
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

/** 4x4 魔方的逻辑状态（步距为 2 的网格上共 56 个外壳块）。 */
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