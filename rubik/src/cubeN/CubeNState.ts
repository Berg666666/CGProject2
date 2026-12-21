/**
 * N x N 魔方的逻辑状态（N >= 4）。
 *
 * 坐标采用步距为 2 的整数网格：
 * 每个小块中心位于 {-(N-1), -(N-3), ..., N-1}^3 之一，
 * 并且只保留外壳上的块。朝向用 3x3 整数带符号置换矩阵表示，
 * 与 3x3 和 4x4 模型完全一致，因此一次转动就是一次矩阵乘法，
 * 绝不会累积浮点漂移。
 *
 * 转动记号沿用 4x4 记法：外层 `R`、相邻内层 `2R`（深度 2）
 * 以及宽层 `Rw`（外层 + 深度 2）。5x5 中面心保持固定，因为
 * 没有任何允许的层会经过中间层。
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

/** 层选择器：外层、相邻内层（深度 2），或两者同时转动。 */
export type SliceN = 'outer' | 'inner' | 'wide';

/** 一次转动，从 `face` 外侧看始终为顺时针。 */
export interface MoveN {
  face: Face;
  slice: SliceN;
  turns: 1 | 2 | 3;
}

/** 动画器使用的底层单层旋转。 */
export interface TurnN {
  axis: 0 | 1 | 2;
  /** 该面位于坐标轴的哪一侧：U/R/F 为 +1，D/L/B 为 -1。 */
  side: 1 | -1;
  /** 被转动层的坐标值，例如 [4] 或 [4, 2]。 */
  layers: readonly number[];
  turns: number;
}

export interface CubieStateN {
  readonly home: Vec3;
  pos: Vec3;
  rot: Mat3;
}

/** 每个面的轴与侧；与 3x3 模型使用的映射相同。 */
export const FACE_AXIS_N: Record<Face, { axis: 0 | 1 | 2; side: 1 | -1 }> = {
  U: { axis: 1, side: 1 },
  D: { axis: 1, side: -1 },
  R: { axis: 0, side: 1 },
  L: { axis: 0, side: -1 },
  F: { axis: 2, side: 1 },
  B: { axis: 2, side: -1 },
};

export function maxCoordOf(n: number): number {
  return n - 1;
}

export function moveToTurnN(move: MoveN, n: number): TurnN {
  const { axis, side } = FACE_AXIS_N[move.face];
  const max = n - 1;
  const outer = side * max;
  const inner = side * (max - 2);
  const layers = move.slice === 'outer' ? [outer] : move.slice === 'inner' ? [inner] : [outer, inner];
  return { axis, side, layers, turns: move.turns };
}

export function turnToMoveN(turn: TurnN, n: number): MoveN {
  const mod = ((Math.trunc(turn.turns) % 4) + 4) % 4;
  if (mod === 0) throw new Error('turn has no quarter turns');
  let face: Face | null = null;
  for (const candidate of FACES) {
    const info = FACE_AXIS_N[candidate];
    if (info.axis === turn.axis && info.side === turn.side) {
      face = candidate;
      break;
    }
  }
  if (!face) throw new Error(`no face for turn ${JSON.stringify(turn)}`);

  const max = n - 1;
  const outer = turn.side * max;
  const inner = turn.side * (max - 2);
  const hasOuter = turn.layers.includes(outer);
  const hasInner = turn.layers.includes(inner);
  const slice: SliceN = hasOuter && hasInner ? 'wide' : hasOuter ? 'outer' : 'inner';
  return { face, slice, turns: mod as 1 | 2 | 3 };
}

export function turnAngleDegreesN(turn: TurnN): number {
  const quarterTurns = (((turn.turns + 1) % 4) + 4) % 4 - 1;
  return -90 * quarterTurns * turn.side;
}

export function formatMoveN(move: MoveN): string {
  const suffix = move.turns === 2 ? '2' : move.turns === 3 ? "'" : '';
  if (move.slice === 'outer') return move.face + suffix;
  if (move.slice === 'inner') return `2${move.face}${suffix}`;
  return `${move.face}w${suffix}`;
}

export function formatMovesN(moves: readonly MoveN[]): string {
  return moves.map(formatMoveN).join(' ');
}

const MOVE_PATTERN = /^(2?[URFDLB])(w?)(2|')?$/;

export function parseMoveN(token: string): MoveN {
  const match = MOVE_PATTERN.exec(token);
  if (!match) throw new Error(`invalid move: ${token}`);
  const head = match[1];
  const wide = match[2] === 'w';
  const suffix = match[3];

  let slice: SliceN;
  let face: Face;
  if (head.startsWith('2')) {
    if (wide) throw new Error(`invalid move: ${token}`);
    slice = 'inner';
    face = head[1] as Face;
  } else {
    slice = wide ? 'wide' : 'outer';
    face = head[0] as Face;
  }
  const turns: 1 | 2 | 3 = suffix === '2' ? 2 : suffix === "'" ? 3 : 1;
  return { face, slice, turns };
}

export function parseMovesN(text: string): MoveN[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  return tokens.map(parseMoveN);
}

/** 小块在初始槽位中的各贴纸法线。 */
export function homeNormalsN(home: Vec3, n: number): Vec3[] {
  const max = n - 1;
  return STICKER_NORMALS.filter(
    (normal) => normal[0] * home[0] + normal[1] * home[1] + normal[2] * home[2] === max,
  );
}

/** 展开后的面布局：左上角面片原点以及向右、向下的轴。 */
export function faceLayoutN(n: number): Record<Face, { origin: Vec3; u: Vec3; v: Vec3 }> {
  const m = maxCoordOf(n);
  return {
    U: { origin: [-m, m, -m], u: [1, 0, 0], v: [0, 0, 1] },
    R: { origin: [m, m, m], u: [0, 0, -1], v: [0, -1, 0] },
    F: { origin: [-m, m, m], u: [1, 0, 0], v: [0, -1, 0] },
    D: { origin: [-m, -m, m], u: [1, 0, 0], v: [0, 0, -1] },
    L: { origin: [-m, m, -m], u: [0, 0, 1], v: [0, -1, 0] },
    B: { origin: [m, m, -m], u: [-1, 0, 0], v: [0, -1, 0] },
  };
}

export function faceletIndexOfN(face: Face, pos: Vec3, n: number): number {
  const { origin, u, v } = faceLayoutN(n)[face];
  const dx = pos[0] - origin[0];
  const dy = pos[1] - origin[1];
  const dz = pos[2] - origin[2];
  const col = (dx * u[0] + dy * u[1] + dz * u[2]) / 2;
  const row = (dx * v[0] + dy * v[1] + dz * v[2]) / 2;
  return row * n + col;
}

export function solvedFaceletsN(n: number): string {
  return FACES.map((face) => face.repeat(n * n)).join('');
}

export function shellPositions(n: number): Vec3[] {
  const max = n - 1;
  const out: Vec3[] = [];
  for (let x = -max; x <= max; x += 2) {
    for (let y = -max; y <= max; y += 2) {
      for (let z = -max; z <= max; z += 2) {
        if (Math.abs(x) !== max && Math.abs(y) !== max && Math.abs(z) !== max) continue;
        out.push([x, y, z]);
      }
    }
  }
  return out;
}

export class CubeNState {
  readonly n: number;
  readonly max: number;
  readonly cubies: CubieStateN[] = [];

  constructor(n: number) {
    if (!Number.isInteger(n) || n < 4) throw new Error(`unsupported cube size: ${n}`);
    this.n = n;
    this.max = n - 1;
    for (const home of shellPositions(n)) {
      this.cubies.push({ home, pos: home, rot: IDENTITY });
    }
  }

  applyTurn(turn: TurnN): void {
    const { axis, side, layers, turns } = turn;
    const rotation = axisRotation(axis, -turns * side);
    for (const cubie of this.cubies) {
      if (!layers.includes(cubie.pos[axis])) continue;
      cubie.pos = matVec(rotation, cubie.pos);
      cubie.rot = matMul(rotation, cubie.rot);
    }
  }

  applyMove(move: MoveN): void {
    this.applyTurn(moveToTurnN(move, this.n));
  }

  applyMoves(moves: readonly MoveN[]): void {
    for (const move of moves) this.applyMove(move);
  }

  reset(): void {
    for (const cubie of this.cubies) {
      cubie.pos = cubie.home;
      cubie.rot = IDENTITY;
    }
  }

  /** 面片字符串（6 x n^2，顺序 URFDLB）。 */
  toFacelets(): string {
    const facelets: string[] = new Array(6 * this.n * this.n).fill('?');

    for (const cubie of this.cubies) {
      for (let f = 0; f < FACES.length; f++) {
        const face = FACES[f];
        const outward = FACE_NORMAL[face];
        if (
          cubie.pos[0] * outward[0] +
            cubie.pos[1] * outward[1] +
            cubie.pos[2] * outward[2] !==
          this.max
        ) {
          continue;
        }
        const sticker = homeNormalsN(cubie.home, this.n).find((normal) =>
          vecEquals(matVec(cubie.rot, normal), outward),
        );
        if (!sticker) continue;
        facelets[f * this.n * this.n + faceletIndexOfN(face, cubie.pos, this.n)] = faceOfNormal(sticker);
      }
    }

    return facelets.join('');
  }

  isSolved(): boolean {
    return this.toFacelets() === solvedFaceletsN(this.n);
  }

  clone(): CubeNState {
    const copy = new CubeNState(this.n);
    copy.copyFrom(this);
    return copy;
  }

  copyFrom(other: CubeNState): void {
    if (other.n !== this.n) throw new Error('cube size mismatch');
    for (let i = 0; i < this.cubies.length; i++) {
      this.cubies[i].pos = other.cubies[i].pos;
      this.cubies[i].rot = other.cubies[i].rot;
    }
  }

  indexOfHome(home: Vec3): number {
    for (let i = 0; i < this.cubies.length; i++) {
      if (vecEquals(this.cubies[i].home, home)) return i;
    }
    return -1;
  }

  toSnapshot(): { pos: number[]; rot: number[] } {
    const pos: number[] = [];
    const rot: number[] = [];
    for (const cubie of this.cubies) {
      pos.push(cubie.pos[0], cubie.pos[1], cubie.pos[2]);
      rot.push(...cubie.rot);
    }
    return { pos, rot };
  }

  static fromSnapshot(n: number, snapshot: { pos: number[]; rot: number[] }): CubeNState {
    const state = new CubeNState(n);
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
