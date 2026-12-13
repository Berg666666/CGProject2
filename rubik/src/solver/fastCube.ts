/**
 * Compact cube state for search: permutation + orientation arrays.
 *
 * Four 8- and 12-byte typed arrays replace the per-piece objects of
 * `CubeState`, and a move becomes 40 array reads instead of 26 matrix
 * multiplications. The move tables are derived from `CubeState` itself, so the
 * solver and the renderer can never disagree about what a move does.
 */
import { CubeState, FACES, faceOfNormal, type Face, type Move } from '../cube/CubeState.ts';
import { matVec, type Vec3 } from '../cube/math.ts';

export const CORNER_SLOTS: readonly Vec3[] = [
  [1, 1, 1], // URF
  [-1, 1, 1], // UFL
  [-1, 1, -1], // ULB
  [1, 1, -1], // UBR
  [1, -1, 1], // DFR
  [-1, -1, 1], // DLF
  [-1, -1, -1], // DBL
  [1, -1, -1], // DRB
];

/** Facelet directions of each corner slot, in the order used for orientation. */
const CORNER_DIRS: readonly Vec3[][] = [
  [[0, 1, 0], [1, 0, 0], [0, 0, 1]], // URF: U R F
  [[0, 1, 0], [0, 0, 1], [-1, 0, 0]], // UFL: U F L
  [[0, 1, 0], [-1, 0, 0], [0, 0, -1]], // ULB: U L B
  [[0, 1, 0], [0, 0, -1], [1, 0, 0]], // UBR: U B R
  [[0, -1, 0], [0, 0, 1], [1, 0, 0]], // DFR: D F R
  [[0, -1, 0], [-1, 0, 0], [0, 0, 1]], // DLF: D L F
  [[0, -1, 0], [0, 0, -1], [-1, 0, 0]], // DBL: D B L
  [[0, -1, 0], [1, 0, 0], [0, 0, -1]], // DRB: D R B
];

export const EDGE_SLOTS: readonly Vec3[] = [
  [1, 1, 0], // UR
  [0, 1, 1], // UF
  [-1, 1, 0], // UL
  [0, 1, -1], // UB
  [1, -1, 0], // DR
  [0, -1, 1], // DF
  [-1, -1, 0], // DL
  [0, -1, -1], // DB
  [1, 0, 1], // FR
  [-1, 0, 1], // FL
  [-1, 0, -1], // BL
  [1, 0, -1], // BR
];

const EDGE_DIRS: readonly Vec3[][] = [
  [[0, 1, 0], [1, 0, 0]], // UR: U R
  [[0, 1, 0], [0, 0, 1]], // UF: U F
  [[0, 1, 0], [-1, 0, 0]], // UL: U L
  [[0, 1, 0], [0, 0, -1]], // UB: U B
  [[0, -1, 0], [1, 0, 0]], // DR: D R
  [[0, -1, 0], [0, 0, 1]], // DF: D F
  [[0, -1, 0], [-1, 0, 0]], // DL: D L
  [[0, -1, 0], [0, 0, -1]], // DB: D B
  [[0, 0, 1], [1, 0, 0]], // FR: F R
  [[0, 0, 1], [-1, 0, 0]], // FL: F L
  [[0, 0, -1], [-1, 0, 0]], // BL: B L
  [[0, 0, -1], [1, 0, 0]], // BR: B R
];

/** All 18 outer face moves, ordered face-major then turns. */
export const MOVE_LIST: readonly Move[] = FACES.flatMap((face) =>
  ([1, 2, 3] as const).map((turns) => ({ face, turns })),
);

export function moveIndex(face: Face, turns: 1 | 2 | 3): number {
  return FACES.indexOf(face) * 3 + (turns - 1);
}

interface Tables {
  cpMove: Uint8Array[]; // [move][dest] -> source slot
  coAdd: Uint8Array[]; // [move][dest] -> twist added
  epMove: Uint8Array[];
  eoAdd: Uint8Array[];
}

export type MoveTables = Tables;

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

/** Reference sticker: the U/D one, or the F/B one for the middle-slice edges. */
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
 * Raw per-move tables, derived from `CubeState`.
 *
 * `cpMove[m][dst]` is the slot the corner now in `dst` came from, `coAdd[m][dst]`
 * the twist it picked up; the edge tables are the same shape.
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

  /** Encodes the logical state. */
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

  /** Colour showing on face `dir` (0 or 1) of the edge in `slot`. */
  edgeColorAt(slot: number, dir: 0 | 1): Face {
    const colors = EDGE_PIECE_COLORS[this.ep[slot]];
    return this.eo[slot] === 0 ? colors[dir] : colors[1 - dir];
  }

  /** Colour showing on face `dir` (0..2) of the corner in `slot`. */
  cornerColorAt(slot: number, dir: 0 | 1 | 2): Face {
    const colors = CORNER_PIECE_COLORS[this.cp[slot]];
    const shift = this.co[slot];
    return colors[(dir - shift + 3) % 3];
  }

  /** Slot currently occupied by edge piece `piece`. */
  edgeSlot(piece: number): number {
    for (let i = 0; i < 12; i++) if (this.ep[i] === piece) return i;
    return -1;
  }

  /** Slot currently occupied by corner piece `piece`. */
  cornerSlot(piece: number): number {
    for (let i = 0; i < 8; i++) if (this.cp[i] === piece) return i;
    return -1;
  }

  /** Plain arrays, so the state can cross a worker boundary. */
  toArrays(): { cp: number[]; co: number[]; ep: number[]; eo: number[] } {
    return {
      cp: Array.from(this.cp),
      co: Array.from(this.co),
      ep: Array.from(this.ep),
      eo: Array.from(this.eo),
    };
  }
}

/** Rebuilds a search state from arrays produced by `toArrays`. */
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

/** Colours carried by each edge piece, in the slot-dir order. */
export const EDGE_PIECE_COLORS: readonly (readonly [Face, Face])[] = EDGE_DIRS.map(
  (dirs) => [faceOfNormal(dirs[0]), faceOfNormal(dirs[1])] as const,
);

/** Colours carried by each corner piece, in the slot-dir order. */
export const CORNER_PIECE_COLORS: readonly (readonly [Face, Face, Face])[] = CORNER_DIRS.map(
  (dirs) => [faceOfNormal(dirs[0]), faceOfNormal(dirs[1]), faceOfNormal(dirs[2])] as const,
);

/** Inverse move index table. */
export const INVERSE_MOVE: readonly number[] = MOVE_LIST.map((move) =>
  moveIndex(move.face, (4 - move.turns) as 1 | 2 | 3),
);