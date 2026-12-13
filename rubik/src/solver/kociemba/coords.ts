/**
 * Coordinates for the two-phase algorithm.
 *
 * A cube is compressed into six integers. Phase 1 needs only the first three
 * (orientation of corners and edges, plus which slots the middle-slice edges
 * occupy); phase 2 works entirely inside the subgroup
 * G1 = <U, D, R2, L2, F2, B2> and needs the other three.
 */
import { FastCube, moveTables } from '../fastCube.ts';

export const N_TWIST = 2187; // 3^7
export const N_FLIP = 2048; // 2^11
export const N_SLICE = 495; // C(12,4)
export const N_CORNER_PERM = 40320; // 8!
export const N_EDGE_PERM = 40320; // 8!
export const N_SLICE_PERM = 24; // 4!

export const N_MOVES = 18;
export const N_MOVES_P2 = 10;

/**
 * Move indices that stay inside G1: U, U2, U', D, D2, D', R2, L2, F2, B2.
 * `moveIndex()` in fastCube.ts orders moves face-major, matching this.
 */
export const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16] as const;

/** Axis of each face in FACES order (U R F D L B): y, x, z, y, x, z. */
export const FACE_AXIS_OF = [0, 1, 2, 0, 1, 2] as const;

/** Face index of a move. */
export function moveFace(move: number): number {
  return (move / 3) | 0;
}

/**
 * Skips redundant sequences: two turns of one face, and both orders of a pair
 * of turns on the same axis (U D and D U would be the same two moves).
 */
export function moveAllowed(move: number, lastFace: number): boolean {
  if (lastFace < 0) return true;
  const face = moveFace(move);
  if (face === lastFace) return false;
  return !(FACE_AXIS_OF[face] === FACE_AXIS_OF[lastFace] && face < lastFace);
}

const BINOM: number[][] = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [1];
  for (let k = 1; k <= 4; k++) {
    BINOM[n][k] = n < k ? 0 : (BINOM[n - 1]?.[k - 1] ?? 0) + BINOM[n - 1][k];
  }
}

const FACTORIAL = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// ---------------------------------------------------------------- twist / flip

/** `co[0..6]` in base 3; the eighth corner twist is fixed by the other seven. */
export function encodeTwist(co: ArrayLike<number>): number {
  let value = 0;
  for (let i = 6; i >= 0; i--) value = value * 3 + co[i];
  return value;
}

export function decodeTwist(twist: number, out: Uint8Array): void {
  let value = twist;
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    const digit = value % 3;
    out[i] = digit;
    sum += digit;
    value = (value / 3) | 0;
  }
  out[7] = (3 - (sum % 3)) % 3;
}

/** `eo[0..10]` in base 2. */
export function encodeFlip(eo: ArrayLike<number>): number {
  let value = 0;
  for (let i = 10; i >= 0; i--) value = (value << 1) | eo[i];
  return value;
}

export function decodeFlip(flip: number, out: Uint8Array): void {
  let value = flip;
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const bit = value & 1;
    out[i] = bit;
    sum += bit;
    value >>= 1;
  }
  out[11] = sum & 1;
}

// -------------------------------------------------------------------- slice

/** Combinadic rank of the four slots holding middle-slice edges. */
export function encodeSlicePositions(positions: readonly number[]): number {
  const sorted = [...positions].sort((a, b) => a - b);
  return (
    BINOM[sorted[0]][1] + BINOM[sorted[1]][2] + BINOM[sorted[2]][3] + BINOM[sorted[3]][4]
  );
}

export function decodeSlicePositions(slice: number, out: number[]): void {
  let rest = slice;
  for (let i = 3; i >= 0; i--) {
    let p = i === 3 ? 11 : out[i + 1] - 1;
    while (BINOM[p][i + 1] > rest) p--;
    out[i] = p;
    rest -= BINOM[p][i + 1];
  }
}

/** Which slots hold a middle-slice edge (pieces 8..11). */
export function slicePositionsOf(ep: ArrayLike<number>): number[] {
  const positions: number[] = [];
  for (let slot = 0; slot < 12; slot++) {
    if (ep[slot] >= 8) positions.push(slot);
  }
  return positions;
}

export function encodeSlice(ep: ArrayLike<number>): number {
  return encodeSlicePositions(slicePositionsOf(ep));
}

/** Solved slice coordinate: the four slice edges on their own slots. */
export const SLICE_SOLVED = encodeSlicePositions([8, 9, 10, 11]);

// ------------------------------------------------------------- permutations

export function permRank(perm: ArrayLike<number>, size: number): number {
  let rank = 0;
  for (let i = 0; i < size; i++) {
    let smaller = 0;
    for (let j = i + 1; j < size; j++) if (perm[j] < perm[i]) smaller++;
    rank += smaller * FACTORIAL[size - 1 - i];
  }
  return rank;
}

export function permUnrank(rank: number, size: number, out: Uint8Array): void {
  const available: number[] = [];
  for (let i = 0; i < size; i++) available.push(i);

  let rest = rank;
  for (let i = 0; i < size; i++) {
    const fact = FACTORIAL[size - 1 - i];
    const pick = (rest / fact) | 0;
    rest -= pick * fact;
    out[i] = available[pick];
    available.splice(pick, 1);
  }
}

/** Permutation of the four slice edges among the four slice slots. */
export function slicePermRank(ep: ArrayLike<number>): number {
  return permRank([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
}

// --------------------------------------------------------------- move tables

export interface CoordTables {
  twist: Uint16Array; // N_TWIST * 18
  flip: Uint16Array; // N_FLIP * 18
  slice: Uint16Array; // N_SLICE * 18
  cornerPerm: Uint16Array; // N_CORNER_PERM * 10
  edgePerm: Uint16Array; // N_EDGE_PERM * 10
  slicePerm: Uint8Array; // N_SLICE_PERM * 10
}

let coordTables: CoordTables | null = null;

export function buildCoordTables(): CoordTables {
  if (coordTables) return coordTables;

  const raw = moveTables();

  const twist = new Uint16Array(N_TWIST * N_MOVES);
  const flip = new Uint16Array(N_FLIP * N_MOVES);
  const slice = new Uint16Array(N_SLICE * N_MOVES);
  const cornerPerm = new Uint16Array(N_CORNER_PERM * N_MOVES_P2);
  const edgePerm = new Uint16Array(N_EDGE_PERM * N_MOVES_P2);
  const slicePerm = new Uint8Array(N_SLICE_PERM * N_MOVES_P2);

  const co = new Uint8Array(8);
  const eo = new Uint8Array(12);
  const positions = [0, 0, 0, 0];
  const perm = new Uint8Array(8);
  const permOut = new Uint8Array(8);

  // Twist: the update only reads corner orientations, so a canonical
  // reconstruction is enough to derive the transition.
  for (let t = 0; t < N_TWIST; t++) {
    decodeTwist(t, co);
    for (let m = 0; m < N_MOVES; m++) {
      const cpm = raw.cpMove[m];
      const coa = raw.coAdd[m];
      let value = 0;
      for (let i = 6; i >= 0; i--) {
        const digit = (co[cpm[i]] + coa[i]) % 3;
        value = value * 3 + digit;
      }
      twist[t * N_MOVES + m] = value;
    }
  }

  for (let f = 0; f < N_FLIP; f++) {
    decodeFlip(f, eo);
    for (let m = 0; m < N_MOVES; m++) {
      const epm = raw.epMove[m];
      const eoa = raw.eoAdd[m];
      let value = 0;
      for (let i = 10; i >= 0; i--) {
        const bit = (eo[epm[i]] + eoa[i]) % 2;
        value = (value << 1) | bit;
      }
      flip[f * N_MOVES + m] = value;
    }
  }

  const inSlice = new Uint8Array(12);
  const after = [0, 0, 0, 0];
  for (let s = 0; s < N_SLICE; s++) {
    decodeSlicePositions(s, positions);
    inSlice.fill(0);
    for (const p of positions) inSlice[p] = 1;

    for (let m = 0; m < N_MOVES; m++) {
      const epm = raw.epMove[m];
      let count = 0;
      for (let dest = 0; dest < 12; dest++) {
        if (inSlice[epm[dest]]) after[count++] = dest;
      }
      slice[s * N_MOVES + m] = encodeSlicePositions(after);
    }
  }

  // Phase-2 permutation coordinates only ever move with G1 moves.
  for (let p = 0; p < N_CORNER_PERM; p++) {
    permUnrank(p, 8, perm);
    for (let i = 0; i < N_MOVES_P2; i++) {
      const cpm = raw.cpMove[PHASE2_MOVES[i]];
      for (let dest = 0; dest < 8; dest++) permOut[dest] = perm[cpm[dest]];
      cornerPerm[p * N_MOVES_P2 + i] = permRank(permOut, 8);
    }
  }

  for (let p = 0; p < N_EDGE_PERM; p++) {
    permUnrank(p, 8, perm);
    for (let i = 0; i < N_MOVES_P2; i++) {
      const epm = raw.epMove[PHASE2_MOVES[i]];
      for (let dest = 0; dest < 8; dest++) permOut[dest] = perm[epm[dest]];
      edgePerm[p * N_MOVES_P2 + i] = permRank(permOut, 8);
    }
  }

  const small = new Uint8Array(4);
  const smallOut = new Uint8Array(4);
  for (let p = 0; p < N_SLICE_PERM; p++) {
    permUnrank(p, 4, small);
    for (let i = 0; i < N_MOVES_P2; i++) {
      const epm = raw.epMove[PHASE2_MOVES[i]];
      for (let dest = 0; dest < 4; dest++) smallOut[dest] = small[epm[8 + dest] - 8];
      slicePerm[p * N_MOVES_P2 + i] = permRank(smallOut, 4);
    }
  }

  coordTables = { twist, flip, slice, cornerPerm, edgePerm, slicePerm };
  return coordTables;
}

/** All six coordinates of a state. Only the first three are valid outside G1. */
export interface Coords {
  twist: number;
  flip: number;
  slice: number;
  cornerPerm: number;
  edgePerm: number;
  slicePerm: number;
}

export function coordsOf(cube: FastCube): Coords {
  return {
    twist: encodeTwist(cube.co),
    flip: encodeFlip(cube.eo),
    slice: encodeSlice(cube.ep),
    cornerPerm: permRank(cube.cp, 8),
    edgePerm: permRank(cube.ep.subarray(0, 8), 8),
    slicePerm: slicePermRank(cube.ep),
  };
}

export function isInG1(coords: Coords): boolean {
  return coords.twist === 0 && coords.flip === 0 && coords.slice === SLICE_SOLVED;
}
