import {
  CubeNState,
  formatMoveN,
  formatMovesN,
  parseMoveN,
  parseMovesN,
  type MoveN,
  type SliceN,
  type TurnN,
} from './CubeNState.ts';

export type Move5 = MoveN;
export type Turn5 = TurnN;
export type Slice5 = SliceN;
export const formatMove5 = formatMoveN;
export const formatMoves5 = formatMovesN;
export const parseMove5 = parseMoveN;
export const parseMoves5 = parseMovesN;

/** Logical state of a 5x5 cube (fixed centre caps never move). */
export class Cube5State extends CubeNState {
  constructor() {
    super(5);
  }

  override clone(): Cube5State {
    const copy = new Cube5State();
    copy.copyFrom(this);
    return copy;
  }

  static fromSnapshot5(snapshot: { pos: number[]; rot: number[] }): Cube5State {
    const base = CubeNState.fromSnapshot(5, snapshot);
    const out = new Cube5State();
    out.copyFrom(base);
    return out;
  }
}
