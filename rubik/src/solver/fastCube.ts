/**
 * 用于搜索的紧凑魔方状态：置换数组 + 朝向数组。
 *
 * 四个 8 字节或 12 字节的类型化数组取代了 `CubeState` 的逐块对象，执行一步转动
 * 变成 40 次数组读取，而不是 26 次矩阵乘法。转动表直接由 `CubeState` 推导得到，
 * 因此求解器与渲染器对同一步转动的效果绝不会产生分歧。
 */
import { CubeState, FACES, faceOfNormal, type Face, type Move } from '../cube/CubeState.ts';
import { matVec, type Vec3 } from '../cube/math.ts';
import { CORNER_DIRS, CORNER_SLOTS, EDGE_DIRS, EDGE_SLOTS } from '../cube/slots.ts';

export { CORNER_SLOTS, EDGE_SLOTS } from '../cube/slots.ts';


/** 全部 18 种外层转动，按先面后转数排序。 */
export const MOVE_LIST: readonly Move[] = FACES.flatMap((face) =>
  ([1, 2, 3] as const).map((turns) => ({ face, turns })),
);

export function moveIndex(face: Face, turns: 1 | 2 | 3): number {
  return FACES.indexOf(face) * 3 + (turns - 1);
}

interface Tables {
  cpMove: Uint8Array[]; // [move][dest] -> 来源槽位
  coAdd: Uint8Array[]; // [move][dest] -> 叠加的扭转量
  epMove: Uint8Array[];
  eoAdd: Uint8Array[];
}

let tables: Tables | null = null;

const indexOfVec = (list: readonly Vec3[], v: Vec3): number => {
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c[0] === v[0] && c[1] === v[1] && c[2] === v[2]) return i;
  }
  return -1;
};

function isSame(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** 参考贴纸：U/D 面贴纸；对于中层棱块则取 F/B 面贴纸。 */
function cornerRefLocal(home: Vec3): Vec3 {
  return [0, home[1] > 0 ? 1 : -1, 0];
}

function edgeRefLocal(home: Vec3): Vec3 {
  if (home[1] !== 0) return [0, home[1] > 0 ? 1 : -1, 0];
  return [0, 0, home[2] > 0 ? 1 : -1];
}

function buildTables(): Tables {
  if (tables) return tables;

  const cpMove: Uint8Array[] = [];
  const coAdd: Uint8Array[] = [];
  const epMove: Uint8Array[] = [];
  const eoAdd: Uint8Array[] = [];

  for (const move of MOVE_LIST) {
    const state = new CubeState();
    state.applyMove(move);

    const cp = new Uint8Array(8);
    const co = new Uint8Array(8);
    const ep = new Uint8Array(12);
    const eo = new Uint8Array(12);

    for (let dst = 0; dst < 8; dst++) {
      const slot = CORNER_SLOTS[dst];
      const cubie = state.cubies.find((c) => isSame(c.pos, slot))!;
      cp[dst] = indexOfVec(CORNER_SLOTS, cubie.home);

      const ref = matVec(cubie.rot, cornerRefLocal(cubie.home));
      co[dst] = indexOfVec(CORNER_DIRS[dst], ref);
    }

    for (let dst = 0; dst < 12; dst++) {
      const slot = EDGE_SLOTS[dst];
      const cubie = state.cubies.find((c) => isSame(c.pos, slot))!;
      ep[dst] = indexOfVec(EDGE_SLOTS, cubie.home);

      const ref = matVec(cubie.rot, edgeRefLocal(cubie.home));
      eo[dst] = indexOfVec(EDGE_DIRS[dst], ref);
    }

    cpMove.push(cp);
    coAdd.push(co);
    epMove.push(ep);
    eoAdd.push(eo);
  }

  tables = { cpMove, coAdd, epMove, eoAdd };
  return tables;
}

/**
 * 原始的逐步转动表，由 `CubeState` 推导得到。
 *
 * `cpMove[m][dst]` 表示现在位于 `dst` 的角块来自哪个槽位，`coAdd[m][dst]`
 * 表示它获得的扭转量；棱块表的结构与之相同。
 */
export function moveTables(): Tables {
  return buildTables();
}

const scratchCp = new Uint8Array(8);
const scratchCo = new Uint8Array(8);
const scratchEp = new Uint8Array(12);
const scratchEo = new Uint8Array(12);

export class FastCube {
  readonly cp = new Uint8Array(8);
  readonly co = new Uint8Array(8);
  readonly ep = new Uint8Array(12);
  readonly eo = new Uint8Array(12);

  copyFrom(other: FastCube): this {
    this.cp.set(other.cp);
    this.co.set(other.co);
    this.ep.set(other.ep);
    this.eo.set(other.eo);
    return this;
  }

  clone(): FastCube {
    return new FastCube().copyFrom(this);
  }

  /** 将逻辑状态编码为紧凑形式。 */
  static from(state: CubeState): FastCube {
    const cube = new FastCube();

    for (let dst = 0; dst < 8; dst++) {
      const slot = CORNER_SLOTS[dst];
      const cubie = state.cubies.find((c) => isSame(c.pos, slot))!;
      cube.cp[dst] = indexOfVec(CORNER_SLOTS, cubie.home);
      const ref = matVec(cubie.rot, cornerRefLocal(cubie.home));
      cube.co[dst] = indexOfVec(CORNER_DIRS[dst], ref);
    }

    for (let dst = 0; dst < 12; dst++) {
      const slot = EDGE_SLOTS[dst];
      const cubie = state.cubies.find((c) => isSame(c.pos, slot))!;
      cube.ep[dst] = indexOfVec(EDGE_SLOTS, cubie.home);
      const ref = matVec(cubie.rot, edgeRefLocal(cubie.home));
      cube.eo[dst] = indexOfVec(EDGE_DIRS[dst], ref);
    }

    return cube;
  }

  applyMove(move: number): void {
    const { cpMove, coAdd, epMove, eoAdd } = buildTables();
    const cpm = cpMove[move];
    const coa = coAdd[move];
    const epm = epMove[move];
    const eoa = eoAdd[move];

    for (let i = 0; i < 8; i++) {
      const src = cpm[i];
      scratchCp[i] = this.cp[src];
      scratchCo[i] = (this.co[src] + coa[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      const src = epm[i];
      scratchEp[i] = this.ep[src];
      scratchEo[i] = (this.eo[src] + eoa[i]) % 2;
    }

    this.cp.set(scratchCp);
    this.co.set(scratchCo);
    this.ep.set(scratchEp);
    this.eo.set(scratchEo);
  }

  cornerSolved(slot: number): boolean {
    return this.cp[slot] === slot && this.co[slot] === 0;
  }

  edgeSolved(slot: number): boolean {
    return this.ep[slot] === slot && this.eo[slot] === 0;
  }

  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (!this.cornerSolved(i)) return false;
    for (let i = 0; i < 12; i++) if (!this.edgeSolved(i)) return false;
    return true;
  }

  /** `slot` 中棱块在面 `dir`（0 或 1）上显示的颜色。 */
  edgeColorAt(slot: number, dir: 0 | 1): Face {
    const colors = EDGE_PIECE_COLORS[this.ep[slot]];
    return this.eo[slot] === 0 ? colors[dir] : colors[1 - dir];
  }

  /** `slot` 中角块在面 `dir`（0..2）上显示的颜色。 */
  cornerColorAt(slot: number, dir: 0 | 1 | 2): Face {
    const colors = CORNER_PIECE_COLORS[this.cp[slot]];
    const shift = this.co[slot];
    return colors[(dir - shift + 3) % 3];
  }

  /** 棱块 `piece` 当前占据的槽位。 */
  edgeSlot(piece: number): number {
    for (let i = 0; i < 12; i++) if (this.ep[i] === piece) return i;
    return -1;
  }

  /** 角块 `piece` 当前占据的槽位。 */
  cornerSlot(piece: number): number {
    for (let i = 0; i < 8; i++) if (this.cp[i] === piece) return i;
    return -1;
  }

  /** 使用普通数组，以便状态能够跨越 worker 边界传递。 */
  toArrays(): { cp: number[]; co: number[]; ep: number[]; eo: number[] } {
    return {
      cp: Array.from(this.cp),
      co: Array.from(this.co),
      ep: Array.from(this.ep),
      eo: Array.from(this.eo),
    };
  }
}

/** 从 `toArrays` 生成的数组重建搜索状态。 */
export function fastFromArrays(data: {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}): FastCube {
  const cube = new FastCube();
  cube.cp.set(data.cp);
  cube.co.set(data.co);
  cube.ep.set(data.ep);
  cube.eo.set(data.eo);
  return cube;
}

/** 每个棱块携带的颜色，按槽位方向顺序排列。 */
export const EDGE_PIECE_COLORS: readonly (readonly [Face, Face])[] = EDGE_DIRS.map(
  (dirs) => [faceOfNormal(dirs[0]), faceOfNormal(dirs[1])] as const,
);

/** 每个角块携带的颜色，按槽位方向顺序排列。 */
export const CORNER_PIECE_COLORS: readonly (readonly [Face, Face, Face])[] = CORNER_DIRS.map(
  (dirs) => [faceOfNormal(dirs[0]), faceOfNormal(dirs[1]), faceOfNormal(dirs[2])] as const,
);

/** 逆转动索引表。 */
export const INVERSE_MOVE: readonly number[] = MOVE_LIST.map((move) =>
  moveIndex(move.face, (4 - move.turns) as 1 | 2 | 3),
);