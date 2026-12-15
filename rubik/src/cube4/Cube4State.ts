/**
 * Logical state of a 4x4 cube.
 *
 * Coordinates are integer grid steps with pitch 2: every cubie centre sits at
 * one of {-3, -1, 1, 3}^3, and the eight hidden interior positions (all
 * coordinates ±1) are omitted. Orientations are integer 3x3 signed permutation
 * matrices, exactly like the 3x3 model, so a turn is a matrix multiply and
 * never accumulates floating point drift.
 */
import {
  FACES,
  FACE_NORMAL,
  STICKER_NORMALS,
  faceOfNormal,
  type Face,
} from '../cube/CubeState.ts';
import {
  IDENTITY,
  axisRotation,
  matMul,
  matVec,
  vecEquals,
  type Mat3,
  type Vec3,
} from '../cube/math.ts';

export const MAX_COORD = 3;

/** Rendered spacing of one cubie in view units (matches the 3x3 bounding box). */
export const PITCH_4 = 1.48 / 1.98;

/** Slice selector for a 4x4 move: outer layer, adjacent inner slice, or both. */
export type Slice4 = 'outer' | 'inner' | 'wide';

/** A 4x4 move, always clockwise as seen from outside `face`. */
export interface Move4 {
  face: Face;
  slice: Slice4;
  turns: 1 | 2 | 3;
}

/** Low-level slice rotation used by the animator. */
export interface Turn4 {
  axis: 0 | 1 | 2;
  /** Which side of the axis the face lies on: +1 for U/R/F, -1 for D/L/B. */
  side: 1 | -1;
  /** Coordinate values of the turned layers, e.g. [3] or [3, 1]. */
  layers: readonly number[];
  turns: number;
}

export interface CubieState4 {
  readonly home: Vec3;
  pos: Vec3;
  rot: Mat3;
}

/** Axis and side of each face; the same mapping the 3x3 model uses. */
export const FACE_AXIS4: Record<Face, { axis: 0 | 1 | 2; side: 1 | -1 }> = {
  U: { axis: 1, side: 1 },
  D: { axis: 1, side: -1 },
  R: { axis: 0, side: 1 },
  L: { axis: 0, side: -1 },
  F: { axis: 2, side: 1 },
  B: { axis: 2, side: -1 },
};

export function moveToTurn4(move: Move4): Turn4 {
  const { axis, side } = FACE_AXIS4[move.face];
  const outer = side * MAX_COORD;
  const inner = side * (MAX_COORD - 2);
  const layers =
    move.slice === 'outer' ? [outer] : move.slice === 'inner' ? [inner] : [outer, inner];
  return { axis, side, layers, turns: move.turns };
}

export function turnToMove4(turn: Turn4): Move4 {
  const mod = ((Math.trunc(turn.turns) % 4) + 4) % 4;
  if (mod === 0) throw new Error('turn has no quarter turns');
  let face: Face | null = null;
  for (const candidate of FACES) {
    const info = FACE_AXIS4[candidate];
    if (info.axis === turn.axis && info.side === turn.side) {
      face = candidate;
      break;
    }
  }
  if (!face) throw new Error(`no face for turn ${JSON.stringify(turn)}`);

  const outer = turn.side * MAX_COORD;
  const inner = turn.side * (MAX_COORD - 2);
  const hasOuter = turn.layers.includes(outer);
  const hasInner = turn.layers.includes(inner);
  const slice: Slice4 = hasOuter && hasInner ? 'wide' : hasOuter ? 'outer' : 'inner';
  return { face, slice, turns: mod as 1 | 2 | 3 };
}

/**
 * Angle in degrees for a turn, interpolating the short way (kind 3, i.e. 270°
 * clockwise, is -1 quarter turn so counterclockwise moves animate 90°).
 */
export function turnAngleDegrees4(turn: Turn4): number {
  const quarterTurns = (((turn.turns + 1) % 4) + 4) % 4 - 1;
  return -90 * quarterTurns * turn.side;
}

export function formatMove4(move: Move4): string {
  const suffix = move.turns === 2 ? '2' : move.turns === 3 ? "'" : '';
  if (move.slice === 'outer') return move.face + suffix;
  if (move.slice === 'inner') return `2${move.face}${suffix}`;
  return `${move.face}w${suffix}`;
}

export function formatMoves4(moves: readonly Move4[]): string {
  return moves.map(formatMove4).join(' ');
}

const MOVE4_PATTERN = /^(2?[URFDLB])(w?)(2'?|'?)$/;

export function parseMove4(token: string): Move4 {
  const match = MOVE4_PATTERN.exec(token);
  if (!match) throw new Error(`invalid 4x4 move: ${token}`);
  const head = match[1];
  const wide = match[2] === 'w';
  const suffix = match[3];

  let slice: Slice4;
  let face: Face;
  if (head.startsWith('2')) {
    if (wide) throw new Error(`invalid 4x4 move: ${token}`);
    slice = 'inner';
    face = head[1] as Face;
  } else {
    slice = wide ? 'wide' : 'outer';
    face = head[0] as Face;
  }
  const turns: 1 | 2 | 3 = suffix.startsWith('2') ? 2 : suffix === "'" ? 3 : 1;
  return { face, slice, turns };
}

export function parseMoves4(text: string): Move4[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  return tokens.map(parseMove4);
}

/** The sticker normals of a cubie in its home slot. */
export function homeNormals4(home: Vec3): Vec3[] {
  return STICKER_NORMALS.filter(
    (n) => n[0] * home[0] + n[1] * home[1] + n[2] * home[2] === MAX_COORD,
  );
}

/** Unfolded 4x4 face layout: top-left facelet and the right/down axes. */
export const FACE_LAYOUT4: Record<Face, { origin: Vec3; u: Vec3; v: Vec3 }> = {
  U: { origin: [-3, 3, -3], u: [1, 0, 0], v: [0, 0, 1] },
  R: { origin: [3, 3, 3], u: [0, 0, -1], v: [0, -1, 0] },
  F: { origin: [-3, 3, 3], u: [1, 0, 0], v: [0, -1, 0] },
  D: { origin: [-3, -3, 3], u: [1, 0, 0], v: [0, 0, -1] },
  L: { origin: [-3, 3, -3], u: [0, 0, 1], v: [0, -1, 0] },
  B: { origin: [3, 3, -3], u: [-1, 0, 0], v: [0, -1, 0] },
};

const PITCH = 2;

export function faceletIndexOf4(face: Face, pos: Vec3): number {
  const { origin, u, v } = FACE_LAYOUT4[face];
  const dx = pos[0] - origin[0];
  const dy = pos[1] - origin[1];
  const dz = pos[2] - origin[2];
  const col = (dx * u[0] + dy * u[1] + dz * u[2]) / PITCH;
  const row = (dx * v[0] + dy * v[1] + dz * v[2]) / PITCH;
  return row * 4 + col;
}

export const SOLVED_FACELETS_4 = FACES.map((face) => face.repeat(16)).join('');

function hasOuterCoordinate(v: Vec3): boolean {
  return Math.abs(v[0]) === MAX_COORD || Math.abs(v[1]) === MAX_COORD || Math.abs(v[2]) === MAX_COORD;
}

/** Number of faces the piece touches: 1 centre, 2 wing, 3 corner. */
export function pieceKind4(cubie: CubieState4): 0 | 1 | 2 | 3 {
  const count =
    (Math.abs(cubie.home[0]) === MAX_COORD ? 1 : 0) +
    (Math.abs(cubie.home[1]) === MAX_COORD ? 1 : 0) +
    (Math.abs(cubie.home[2]) === MAX_COORD ? 1 : 0);
  return count as 0 | 1 | 2 | 3;
}

export class Cube4State {
  readonly cubies: CubieState4[] = [];

  constructor() {
    for (let x = -MAX_COORD; x <= MAX_COORD; x += PITCH) {
      for (let y = -MAX_COORD; y <= MAX_COORD; y += PITCH) {
        for (let z = -MAX_COORD; z <= MAX_COORD; z += PITCH) {
          const home: Vec3 = [x, y, z];
          if (!hasOuterCoordinate(home)) continue;
          this.cubies.push({ home, pos: home, rot: IDENTITY });
        }
      }
    }
  }

  applyTurn(turn: Turn4): void {
    const { axis, side, layers, turns } = turn;
    const rotation = axisRotation(axis, -turns * side);
    for (const cubie of this.cubies) {
      if (!layers.includes(cubie.pos[axis])) continue;
      cubie.pos = matVec(rotation, cubie.pos);
      cubie.rot = matMul(rotation, cubie.rot);
    }
  }

  applyMove(move: Move4): void {
    this.applyTurn(moveToTurn4(move));
  }

  applyMoves(moves: readonly Move4[]): void {
    for (const move of moves) this.applyMove(move);
  }

  reset(): void {
    for (const cubie of this.cubies) {
      cubie.pos = cubie.home;
      cubie.rot = IDENTITY;
    }
  }

  /** Facelet string (6 × 16, URFDLB). */
  toFacelets(): string {
    const facelets: string[] = new Array(96).fill('?');

    for (const cubie of this.cubies) {
      for (let f = 0; f < FACES.length; f++) {
        const face = FACES[f];
        const outward = FACE_NORMAL[face];
        if (cubie.pos[0] * outward[0] + cubie.pos[1] * outward[1] + cubie.pos[2] * outward[2] !== MAX_COORD) {
          continue;
        }
        const sticker = homeNormals4(cubie.home).find((n) => vecEquals(matVec(cubie.rot, n), outward));
        if (!sticker) continue;
        facelets[f * 16 + faceletIndexOf4(face, cubie.pos)] = faceOfNormal(sticker);
      }
    }

    return facelets.join('');
  }

  isSolved(): boolean {
    return this.toFacelets() === SOLVED_FACELETS_4;
  }

  clone(): Cube4State {
    const copy = new Cube4State();
    copy.copyFrom(this);
    return copy;
  }

  copyFrom(other: Cube4State): void {
    for (let i = 0; i < this.cubies.length; i++) {
      this.cubies[i].pos = other.cubies[i].pos;
      this.cubies[i].rot = other.cubies[i].rot;
    }
  }

  /** Index of the cubie whose home is `home`, or -1. */
  indexOfHome(home: Vec3): number {
    for (let i = 0; i < this.cubies.length; i++) {
      if (vecEquals(this.cubies[i].home, home)) return i;
    }
    return -1;
  }

  /** Flattened cubie state, small enough to cross a worker boundary. */
  toSnapshot(): { pos: number[]; rot: number[] } {
    const pos: number[] = [];
    const rot: number[] = [];
    for (const cubie of this.cubies) {
      pos.push(cubie.pos[0], cubie.pos[1], cubie.pos[2]);
      rot.push(...cubie.rot);
    }
    return { pos, rot };
  }

  static fromSnapshot(snapshot: { pos: number[]; rot: number[] }): Cube4State {
    const state = new Cube4State();
    for (let i = 0; i < state.cubies.length; i++) {
      const p = i * 3;
      const r = i * 9;
      state.cubies[i].pos = [snapshot.pos[p], snapshot.pos[p + 1], snapshot.pos[p + 2]];
      state.cubies[i].rot = [
        snapshot.rot[r], snapshot.rot[r + 1], snapshot.rot[r + 2],
        snapshot.rot[r + 3], snapshot.rot[r + 4], snapshot.rot[r + 5],
        snapshot.rot[r + 6], snapshot.rot[r + 7], snapshot.rot[r + 8],
      ];
    }
    return state;
  }
}
