import {
  IDENTITY,
  axisRotation,
  isIdentity,
  matMul,
  matVec,
  vecEquals,
  vecKey,
  type Mat3,
  type Vec3,
} from './math.ts';

export type Face = 'U' | 'D' | 'L' | 'R' | 'F' | 'B';

/** Axis and layer sign that identify which slice a face turn rotates. */
export const FACE_AXIS: Record<Face, { axis: 0 | 1 | 2; layer: 1 | -1 }> = {
  U: { axis: 1, layer: 1 },
  D: { axis: 1, layer: -1 },
  R: { axis: 0, layer: 1 },
  L: { axis: 0, layer: -1 },
  F: { axis: 2, layer: 1 },
  B: { axis: 2, layer: -1 },
};

/** Outward normal of each face. */
export const FACE_NORMAL: Record<Face, Vec3> = {
  U: [0, 1, 0],
  D: [0, -1, 0],
  R: [1, 0, 0],
  L: [-1, 0, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
};

export const FACES: readonly Face[] = ['U', 'R', 'F', 'D', 'L', 'B'];

/** A face turn: `turns` quarter turns clockwise as seen from outside the face. */
export interface Move {
  face: Face;
  turns: 1 | 2 | 3;
}

/** Low level description of a slice rotation, used by the animation layer. */
export interface Turn {
  axis: 0 | 1 | 2;
  layer: 1 | -1;
  turns: number;
}

export function moveToTurn(move: Move): Turn {
  const { axis, layer } = FACE_AXIS[move.face];
  return { axis, layer, turns: move.turns };
}

export function turnToMove(turn: Turn): Move {
  const turns = ((turn.turns % 4) + 4) % 4;
  if (turns === 0) throw new Error('turn has no quarter turns');
  for (const face of FACES) {
    const info = FACE_AXIS[face];
    if (info.axis === turn.axis && info.layer === turn.layer) {
      return { face, turns: turns as 1 | 2 | 3 };
    }
  }
  throw new Error(`no face for turn ${JSON.stringify(turn)}`);
}

/**
 * Sign that converts a clockwise-from-outside quarter turn into a rotation
 * about the *positive* axis:
 *   angle = -90° * quarterTurns * layer
 * Positive-axis faces (U/R/F) turn negatively, negative-axis faces the reverse.
 *
 * A counterclockwise move is stored as three clockwise quarter turns (`turns === 3`),
 * but the animation must travel the short way: 270° clockwise would spin the other
 * way round, so three quarter turns map to -1.
 */
export function turnAngleDegrees(turn: Turn): number {
  const quarterTurns = (((turn.turns + 1) % 4) + 4) % 4 - 1;
  return -90 * quarterTurns * turn.layer;
}

export function formatMove(move: Move): string {
  return move.face + (move.turns === 2 ? '2' : move.turns === 3 ? "'" : '');
}

export function formatMoves(moves: readonly Move[]): string {
  return moves.map(formatMove).join(' ');
}

const MOVE_PATTERN = /^([URFDLB])(2'?|'?)$/;

/** Parses one move token such as `R`, `F2` or `U'`. */
export function parseMove(token: string): Move {
  const match = MOVE_PATTERN.exec(token);
  if (!match) throw new Error(`invalid move: ${token}`);
  const face = match[1] as Face;
  const suffix = match[2];
  const turns: 1 | 2 | 3 = suffix.startsWith('2') ? 2 : suffix === "'" ? 3 : 1;
  return { face, turns };
}

export function parseMoves(text: string): Move[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  return tokens.map(parseMove);
}

/**
 * One physical piece of the cube. `home` is where it sits on a solved cube,
 * `pos` where it is now, and `rot` how it is oriented relative to home.
 */
export interface CubieState {
  readonly home: Vec3;
  pos: Vec3;
  rot: Mat3;
}

/** Sticker normals in the piece's local (home) frame. */
export const STICKER_NORMALS: readonly Vec3[] = [
  [0, 1, 0],
  [0, -1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
];

const FACES_BY_INDEX: readonly Face[] = ['U', 'R', 'F', 'D', 'L', 'B'];

export function faceOfNormal(normal: Vec3): Face {
  for (const face of FACES_BY_INDEX) {
    if (vecEquals(FACE_NORMAL[face], normal)) return face;
  }
  throw new Error(`no face for normal ${vecKey(normal)}`);
}

/**
 * Colour showing on `worldDir` of this piece, or undefined if it has no
 * sticker facing that way. This is the only orientation query the solvers
 * need, so orientation is never encoded separately.
 */
export function stickerColor(cubie: CubieState, worldDir: Vec3): Face | undefined {
  for (const normal of STICKER_NORMALS) {
    if (vecEquals(matVec(cubie.rot, normal), worldDir)) return faceOfNormal(normal);
  }
  return undefined;
}

/** Colours this piece carries, in its solved position. */
export function homeColors(cubie: CubieState): Face[] {
  const colors: Face[] = [];
  for (const normal of STICKER_NORMALS) {
    if (normal[0] * cubie.home[0] + normal[1] * cubie.home[1] + normal[2] * cubie.home[2] !== 1) continue;
    colors.push(faceOfNormal(normal));
  }
  return colors;
}


function homeFaceOf(normal: Vec3): Face {
  for (const face of FACES) {
    if (vecEquals(FACE_NORMAL[face], normal)) return face;
  }
  throw new Error(`no face for normal ${vecKey(normal)}`);
}

/**
 * Layout of the 9 facelets of each face when the cube is unfolded:
 * `origin` is the top-left facelet, `u` points right, `v` points down.
 */
export const FACE_LAYOUT: Record<Face, { origin: Vec3; u: Vec3; v: Vec3 }> = {
  U: { origin: [-1, 1, -1], u: [1, 0, 0], v: [0, 0, 1] },
  R: { origin: [1, 1, 1], u: [0, 0, -1], v: [0, -1, 0] },
  F: { origin: [-1, 1, 1], u: [1, 0, 0], v: [0, -1, 0] },
  D: { origin: [-1, -1, 1], u: [1, 0, 0], v: [0, 0, -1] },
  L: { origin: [-1, 1, -1], u: [0, 0, 1], v: [0, -1, 0] },
  B: { origin: [1, 1, -1], u: [-1, 0, 0], v: [0, -1, 0] },
};

/** Index of the sticker at `pos` within `face`, in reading order (0..8). */
export function faceletIndexOf(face: Face, pos: Vec3): number {
  const { origin, u, v } = FACE_LAYOUT[face];
  const d: Vec3 = [pos[0] - origin[0], pos[1] - origin[1], pos[2] - origin[2]];
  const col = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
  const row = d[0] * v[0] + d[1] * v[1] + d[2] * v[2];
  return row * 3 + col;
}

export const SOLVED_FACELETS =
  'UUUUUUUUU' + 'RRRRRRRRR' + 'FFFFFFFFF' + 'DDDDDDDDD' + 'LLLLLLLLL' + 'BBBBBBBBB';

export class CubeState {
  readonly cubies: CubieState[] = [];

  constructor() {
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
          if (x === 0 && y === 0 && z === 0) continue;
          const home: Vec3 = [x, y, z];
          this.cubies.push({ home, pos: home, rot: IDENTITY });
        }
      }
    }
  }

  /** Applies a slice rotation to the logical state. */
  applyTurn(turn: Turn): void {
    const { axis, layer, turns } = turn;
    const rotation = axisRotation(axis, -turns * layer);
    for (const cubie of this.cubies) {
      if (cubie.pos[axis] !== layer) continue;
      cubie.pos = matVec(rotation, cubie.pos);
      cubie.rot = matMul(rotation, cubie.rot);
    }
  }

  applyMove(move: Move): void {
    this.applyTurn(moveToTurn(move));
  }

  applyMoves(moves: readonly Move[]): void {
    for (const move of moves) this.applyMove(move);
  }

  reset(): void {
    for (const cubie of this.cubies) {
      cubie.pos = cubie.home;
      cubie.rot = IDENTITY;
    }
  }

  /**
   * A cube is solved when every corner and edge sits in its home slot with the
   * identity orientation. Centres are excluded: a centre rotated about its own
   * axis shows the same single colour, so it is indistinguishable from solved.
   */
  isSolved(): boolean {
    for (const cubie of this.cubies) {
      const [x, y, z] = cubie.pos;
      const isCenter = Math.abs(x) + Math.abs(y) + Math.abs(z) === 1;
      if (isCenter) continue;
      if (!vecEquals(cubie.pos, cubie.home) || !isIdentity(cubie.rot)) return false;
    }
    return true;
  }

  /** Facelet string in URFDLB order, ready for a solver. */
  toFacelets(): string {
    const facelets: string[] = new Array(54).fill('?');

    for (const cubie of this.cubies) {
      for (let f = 0; f < FACES.length; f++) {
        const face = FACES[f];
        const outward = FACE_NORMAL[face];
        // The piece sits on this face only if it touches that boundary.
        if (cubie.pos[0] * outward[0] + cubie.pos[1] * outward[1] + cubie.pos[2] * outward[2] !== 1) {
          continue;
        }
        const sticker = STICKER_NORMALS.find((n) => vecEquals(matVec(cubie.rot, n), outward));
        if (!sticker) continue;
        facelets[f * 9 + faceletIndexOf(face, cubie.pos)] = homeFaceOf(sticker);
      }
    }

    return facelets.join('');
  }

  clone(): CubeState {
    const copy = new CubeState();
    copy.copyFrom(this);
    return copy;
  }

  /** Copies state without allocating, so searches can reuse a scratch cube. */
  copyFrom(other: CubeState): void {
    for (let i = 0; i < this.cubies.length; i++) {
      this.cubies[i].pos = other.cubies[i].pos;
      this.cubies[i].rot = other.cubies[i].rot;
    }
  }
}
