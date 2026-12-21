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

/** 用于确定某个面转动旋转哪一层的轴与层符号。 */
export const FACE_AXIS: Record<Face, { axis: 0 | 1 | 2; layer: 1 | -1 }> = {
  U: { axis: 1, layer: 1 },
  D: { axis: 1, layer: -1 },
  R: { axis: 0, layer: 1 },
  L: { axis: 0, layer: -1 },
  F: { axis: 2, layer: 1 },
  B: { axis: 2, layer: -1 },
};

/** 各面的朝外法向量。 */
export const FACE_NORMAL: Record<Face, Vec3> = {
  U: [0, 1, 0],
  D: [0, -1, 0],
  R: [1, 0, 0],
  L: [-1, 0, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
};

export const FACES: readonly Face[] = ['U', 'R', 'F', 'D', 'L', 'B'];

/** 一次面转动：从该面外侧看，顺时针转动 `turns` 个四分之一圈。 */
export interface Move {
  face: Face;
  turns: 1 | 2 | 3;
}

/** 层旋转的底层描述，供动画层使用。 */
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
 * 把“从外侧看顺时针”的四分之一圈转动转换为绕*正*轴旋转所需的符号：
 *   angle = -90° * quarterTurns * layer
 * 正轴面（U/R/F）取负方向转动，负轴面则相反。
 *
 * 逆时针转动存储为三个顺时针四分之一圈（`turns === 3`），
 * 但动画必须走较短的方向：顺时针 270° 会绕另一方向转，因此
 * 三个四分之一圈映射为 -1。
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

const MOVE_PATTERN = /^([URFDLB])(2|')?$/;

/** 解析单个转动记号，例如 `R`、`F2` 或 `U'`。 */
export function parseMove(token: string): Move {
  const match = MOVE_PATTERN.exec(token);
  if (!match) throw new Error(`invalid move: ${token}`);
  const face = match[1] as Face;
  const suffix = match[2];
  const turns: 1 | 2 | 3 = suffix === '2' ? 2 : suffix === "'" ? 3 : 1;
  return { face, turns };
}

export function parseMoves(text: string): Move[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  return tokens.map(parseMove);
}

/**
 * 魔方的一个实体小块。`home` 是它在已复原魔方上的位置，`pos` 是它当前的位置，
 * `rot` 是它相对于 `home` 的朝向。
 */
export interface CubieState {
  readonly home: Vec3;
  pos: Vec3;
  rot: Mat3;
}

/** 小块局部（home）坐标系中的贴纸法向量。 */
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

function homeFaceOf(normal: Vec3): Face {
  for (const face of FACES) {
    if (vecEquals(FACE_NORMAL[face], normal)) return face;
  }
  throw new Error(`no face for normal ${vecKey(normal)}`);
}

/**
 * 魔方展开时每个面 9 个面片的布局：`origin` 是左上角面片，`u` 指向右，
 * `v` 指向下。
 */
export const FACE_LAYOUT: Record<Face, { origin: Vec3; u: Vec3; v: Vec3 }> = {
  U: { origin: [-1, 1, -1], u: [1, 0, 0], v: [0, 0, 1] },
  R: { origin: [1, 1, 1], u: [0, 0, -1], v: [0, -1, 0] },
  F: { origin: [-1, 1, 1], u: [1, 0, 0], v: [0, -1, 0] },
  D: { origin: [-1, -1, 1], u: [1, 0, 0], v: [0, 0, -1] },
  L: { origin: [-1, 1, -1], u: [0, 0, 1], v: [0, -1, 0] },
  B: { origin: [1, 1, -1], u: [-1, 0, 0], v: [0, -1, 0] },
};

/** `face` 面内位于 `pos` 的贴纸按阅读顺序（0..8）的索引。 */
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

  /** 对逻辑状态施加一次层旋转。 */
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
   * 当每个角块和棱块都位于 home 槽位且朝向为单位旋转时，魔方即已复原。
   * 中心块不计入：中心块绕自身轴旋转后仍显示同一种颜色，因此与已复原无法区分。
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

  /** 按 URFDLB 顺序排列的面片串，可直接交给求解器。 */
  toFacelets(): string {
    const facelets: string[] = new Array(54).fill('?');

    for (const cubie of this.cubies) {
      for (let f = 0; f < FACES.length; f++) {
        const face = FACES[f];
        const outward = FACE_NORMAL[face];
        // 只有当小块接触该边界时，它才位于这个面上。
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

  /** 复制状态而不进行内存分配，以便搜索复用临时魔方。 */
  copyFrom(other: CubeState): void {
    for (let i = 0; i < this.cubies.length; i++) {
      this.cubies[i].pos = other.cubies[i].pos;
      this.cubies[i].rot = other.cubies[i].rot;
    }
  }
}
