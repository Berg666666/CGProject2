/**
 * Facelet string -> logical state, with a legality check.
 *
 * `CubeState.toFacelets` is the direction the solvers and the render check
 * trust; this is its inverse. Both are needed to keep the promise that the
 * facelet string is the interface between the cube and the solver.
 *
 * The cubie model itself does not forbid a single twisted corner or a single
 * flipped edge, so those three invariants are checked explicitly:
 *   - the sum of corner twists is a multiple of 3,
 *   - the sum of edge flips is even,
 *   - corner and edge permutations have the same parity.
 */
import {
  CubeState,
  FACES,
  STICKER_NORMALS,
  faceOfNormal,
  faceletIndexOf,
  type CubieState,
  type Face,
} from './CubeState.ts';
import { CORNER_DIRS, CORNER_SLOTS, EDGE_DIRS, EDGE_SLOTS } from './slots.ts';
import { matVec, vecEquals, vecKey, type Mat3, type Vec3 } from './math.ts';

export type FaceletErrorCode =
  | 'LENGTH'
  | 'UNKNOWN_COLOR'
  | 'COLOR_COUNT'
  | 'CENTER'
  | 'UNPLACEABLE'
  | 'CORNER_TWIST'
  | 'EDGE_FLIP'
  | 'PARITY';

/** Thrown when a facelet string cannot describe a legal cube state. */
export class FaceletError extends Error {
  readonly code: FaceletErrorCode;

  constructor(code: FaceletErrorCode, message: string) {
    super(message);
    this.name = 'FaceletError';
    this.code = code;
  }
}

function permutationSign(perm: readonly number[]): number {
  let inversions = 0;
  for (let i = 0; i < perm.length; i++) {
    for (let j = i + 1; j < perm.length; j++) if (perm[i] > perm[j]) inversions++;
  }
  return inversions % 2 === 0 ? 1 : -1;
}

/** The 24 rotations of the cube: signed permutation matrices with det +1. */
function buildRotations(): Mat3[] {
  const perms: [number, number, number][] = [
    [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
  ];
  const rotations: Mat3[] = [];

  for (const perm of perms) {
    const sign = permutationSign(perm);
    for (let bits = 0; bits < 8; bits++) {
      const s0 = bits & 1 ? -1 : 1;
      const s1 = bits & 2 ? -1 : 1;
      const s2 = bits & 4 ? -1 : 1;
      if (sign * s0 * s1 * s2 !== 1) continue;

      const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      m[perm[0]] = s0;
      m[3 + perm[1]] = s1;
      m[6 + perm[2]] = s2;
      rotations.push(m as unknown as Mat3);
    }
  }

  return rotations;
}

/** The 24 proper cube rotations, shared with the N x N facelet codec. */
export const ROTATIONS = buildRotations();

function degree(v: Vec3): number {
  return Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]);
}

/** Normals of the stickers a piece carries in its home slot. */
function stickerNormals(home: Vec3): Vec3[] {
  return STICKER_NORMALS.filter((n) => n[0] * home[0] + n[1] * home[1] + n[2] * home[2] === 1);
}

function indexOfVec(list: readonly Vec3[], v: Vec3): number {
  return list.findIndex((candidate) => vecEquals(candidate, v));
}

function readSticker(text: string, face: Face, pos: Vec3): Face {
  return text[FACES.indexOf(face) * 9 + faceletIndexOf(face, pos)] as Face;
}

function centreOf(face: Face): Vec3 {
  switch (face) {
    case 'U': return [0, 1, 0];
    case 'D': return [0, -1, 0];
    case 'R': return [1, 0, 0];
    case 'L': return [-1, 0, 0];
    case 'F': return [0, 0, 1];
    default: return [0, 0, -1];
  }
}

function normalise(input: string): string {
  const text = input.replace(/\s+/g, '').toUpperCase();
  if (text.length !== 54) {
    throw new FaceletError('LENGTH', `面片串应为 54 个字符，实际 ${text.length}`);
  }

  const counts = new Map<string, number>();
  for (const ch of text) {
    if (!'URFDLB'.includes(ch)) throw new FaceletError('UNKNOWN_COLOR', `出现了未知颜色 ${ch}`);
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  for (const face of FACES) {
    const count = counts.get(face) ?? 0;
    if (count !== 9) throw new FaceletError('COLOR_COUNT', `${face} 色有 ${count} 块，应为 9 块`);
  }
  for (const face of FACES) {
    const centre = readSticker(text, face, centreOf(face));
    if (centre !== face) {
      throw new FaceletError('CENTER', `${face} 面的中心块是 ${centre}，与 URFDLB 顺序不符`);
    }
  }

  return text;
}

/** Finds where `piece` sits and how it is oriented, or null if no slot fits. */
function placePiece(
  text: string,
  piece: CubieState,
  slots: readonly Vec3[],
  claimed: Set<string>,
): { slot: Vec3; rot: Mat3 } | null {
  const own = stickerNormals(piece.home);

  for (const slot of slots) {
    if (claimed.has(vecKey(slot))) continue;

    for (const rot of ROTATIONS) {
      if (!vecEquals(matVec(rot, piece.home), slot)) continue;

      let fits = true;
      for (const local of own) {
        const face = faceOfNormal(matVec(rot, local));
        if (readSticker(text, face, slot) !== faceOfNormal(local)) {
          fits = false;
          break;
        }
      }
      if (fits) return { slot, rot };
    }
  }

  return null;
}

function assertLegal(state: CubeState): void {
  const cornerPerm: number[] = [];
  const edgePerm: number[] = [];
  let twistSum = 0;
  let flipSum = 0;

  for (let slot = 0; slot < 8; slot++) {
    const pos = CORNER_SLOTS[slot];
    const piece = state.cubies.find((cubie) => vecEquals(cubie.pos, pos));
    if (!piece) throw new FaceletError('UNPLACEABLE', `角块位置 ${vecKey(pos)} 为空`);

    cornerPerm.push(indexOfVec(CORNER_SLOTS, piece.home));
    const reference = matVec(piece.rot, [0, piece.home[1] > 0 ? 1 : -1, 0]);
    const twist = indexOfVec(CORNER_DIRS[slot], reference);
    if (twist < 0) {
      throw new FaceletError('CORNER_TWIST', `角块 ${vecKey(piece.home)} 的朝向不在允许值内`);
    }
    twistSum += twist;
  }

  for (let slot = 0; slot < 12; slot++) {
    const pos = EDGE_SLOTS[slot];
    const piece = state.cubies.find((cubie) => vecEquals(cubie.pos, pos));
    if (!piece) throw new FaceletError('UNPLACEABLE', `棱块位置 ${vecKey(pos)} 为空`);

    edgePerm.push(indexOfVec(EDGE_SLOTS, piece.home));
    const reference = matVec(
      piece.rot,
      piece.home[1] !== 0 ? [0, piece.home[1] > 0 ? 1 : -1, 0] : [0, 0, piece.home[2] > 0 ? 1 : -1],
    );
    const flip = indexOfVec(EDGE_DIRS[slot], reference);
    if (flip < 0) throw new FaceletError('EDGE_FLIP', `棱块 ${vecKey(piece.home)} 的朝向不在允许值内`);
    flipSum += flip;
  }

  if (twistSum % 3 !== 0) {
    throw new FaceletError('CORNER_TWIST', '角块朝向之和不是 3 的倍数（有角块被单独扭转）');
  }
  if (flipSum % 2 !== 0) {
    throw new FaceletError('EDGE_FLIP', '棱块朝向之和是奇数（有棱块被单独翻转）');
  }

  const cornerSign = permutationSign(cornerPerm);
  const edgeSign = permutationSign(edgePerm);
  if (cornerSign !== edgeSign) {
    throw new FaceletError('PARITY', '角块与棱块的置换奇偶性不一致（交换了两个块）');
  }
}

/**
 * Rebuilds a state from a 54-character URFDLB facelet string.
 *
 * Throws with a human-readable reason when the string cannot be produced by
 * turning a real cube, which is what makes "paste a state" safe: the solvers
 * assume a legal state and would otherwise fail deep inside a search.
 */
export function fromFacelets(input: string): CubeState {
  const text = normalise(input);
  const state = new CubeState();
  const claimed = new Set<string>();

  for (const piece of state.cubies) {
    const size = degree(piece.home);
    if (size === 1) continue;

    const slots = size === 3 ? CORNER_SLOTS : EDGE_SLOTS;
    const placed = placePiece(text, piece, slots, claimed);
    if (!placed) {
      throw new FaceletError(
        'UNPLACEABLE',
        `找不到 ${vecKey(piece.home)} 这块的位置或朝向（颜色组合非法）`,
      );
    }

    piece.pos = placed.slot;
    piece.rot = placed.rot;
    claimed.add(vecKey(placed.slot));
  }

  assertLegal(state);
  return state;
}
