/**
 * Geometry of the 20 movable pieces, in Kociemba's slot order.
 *
 * The tables live here rather than inside the solver because they describe the
 * cube, not the algorithm: the compact search state, the facelet codec and the
 * legality check all have to agree on which stickers belong to which slot.
 */
import type { Vec3 } from './math.ts';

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
export const CORNER_DIRS: readonly Vec3[][] = [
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

export const EDGE_DIRS: readonly Vec3[][] = [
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
