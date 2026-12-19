/**
 * Facelet string -> logical state for N x N cubes (N >= 4).
 *
 * The 3x3 codec can rely on every piece (corner/edge) having a unique colour
 * pair, and on all 20 pieces moving in one group. On larger cubes centres and
 * wings with the same colour pair repeat, so a piece is matched by testing all
 * 24 proper cube rotations: the home vector must land on the slot and every
 * sticker of the piece must agree with the facelet under that rotation. This
 * also rejects impossible orientations automatically (a single twisted corner
 * or a flipped wing simply has no proper rotation that fits).
 *
 * Legality checks performed here:
 *   - total length is 6 * n^2 and every colour appears exactly n^2 times;
 *   - odd cubes keep their fixed centres (5x5 center facelet must match);
 *   - every piece can be placed with a proper rotation;
 *   - the sum of corner twists is a multiple of 3.
 *
 * Unlike the 3x3, corner/wing permutation parity is not checked: on 4x4 and
 * 5x5 a swap of two same-coloured wings or centres is invisible in facelets,
 * so parity constraints disappear at the facelet level (OLL/PLL parity states
 * are legal and are handled by the reduction solvers).
 */
import { FACES, faceOfNormal } from '../cube/CubeState.ts';
import { ROTATIONS } from '../cube/codec.ts';
import { CORNER_DIRS, CORNER_SLOTS } from '../cube/slots.ts';
import {
  IDENTITY,
  matVec,
  vecEquals,
  vecKey,
  type Mat3,
  type Vec3,
} from '../cube/math.ts';
import { faceLayoutN, homeNormalsN, shellPositions } from './CubeNState.ts';

export type FaceletErrorCodeN =
  | 'LENGTH'
  | 'UNKNOWN_COLOR'
  | 'COLOR_COUNT'
  | 'CENTER'
  | 'UNPLACEABLE'
  | 'CORNER_TWIST';

/** Thrown when a facelet string cannot describe a legal N x N state. */
export class FaceletErrorN extends Error {
  readonly code: FaceletErrorCodeN;

  constructor(code: FaceletErrorCodeN, message: string) {
    super(message);
    this.name = 'FaceletErrorN';
    this.code = code;
  }
}

export interface CubiePlacementN {
  home: Vec3;
  pos: Vec3;
  rot: Mat3;
}

function normalise(n: number, input: string): string {
  const perFace = n * n;
  const expected = 6 * perFace;
  const text = input.replace(/\s+/g, '').toUpperCase();
  if (text.length !== expected) {
    throw new FaceletErrorN('LENGTH', `面片串应为 ${expected} 个字符（每面 ${perFace} 格），实际 ${text.length}`);
  }

  const counts = new Map<string, number>();
  for (const ch of text) {
    if (!'URFDLB'.includes(ch)) throw new FaceletErrorN('UNKNOWN_COLOR', `出现了未知颜色 ${ch}`);
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  for (const face of FACES) {
    const count = counts.get(face) ?? 0;
    if (count !== perFace) {
      throw new FaceletErrorN('COLOR_COUNT', `${face} 色有 ${count} 块，应为 ${perFace} 块`);
    }
  }

  // Odd cubes have a fixed centre on every face that no allowed slice moves.
  if (n % 2 === 1) {
    const mid = n >> 1;
    for (let f = 0; f < FACES.length; f++) {
      const center = text[f * perFace + mid * n + mid];
      if (center !== FACES[f]) {
        throw new FaceletErrorN('CENTER', `${FACES[f]} 面的中心块是 ${center}，与 URFDLB 顺序不符`);
      }
    }
  }

  return text;
}

function cornerTwistSum(placements: readonly CubiePlacementN[], n: number): number {
  const max = n - 1;
  let sum = 0;

  for (const cubie of placements) {
    const normals = homeNormalsN(cubie.home, n);
    if (normals.length !== 3) continue;

    let slotIndex = -1;
    for (let i = 0; i < CORNER_SLOTS.length; i++) {
      const slot = CORNER_SLOTS[i];
      if (
        cubie.pos[0] === slot[0] * max &&
        cubie.pos[1] === slot[1] * max &&
        cubie.pos[2] === slot[2] * max
      ) {
        slotIndex = i;
        break;
      }
    }
    if (slotIndex < 0) return -1;

    const udLocal = normals.find((normal) => normal[1] !== 0);
    if (!udLocal) return -1;
    const udWorld = matVec(cubie.rot, udLocal);
    const twist = CORNER_DIRS[slotIndex].findIndex((dir) => vecEquals(dir, udWorld));
    if (twist < 0) return -1;
    sum += twist;
  }

  return sum % 3;
}

/** Decodes a facelet string into piece placements, validating legality first. */
export function decodeFaceletsN(n: number, input: string): CubiePlacementN[] {
  const text = normalise(n, input);
  const perFace = n * n;
  const layout = faceLayoutN(n);

  const read = (face: (typeof FACES)[number], pos: Vec3): string => {
    const { origin, u, v } = layout[face];
    const dx = pos[0] - origin[0];
    const dy = pos[1] - origin[1];
    const dz = pos[2] - origin[2];
    const col = (dx * u[0] + dy * u[1] + dz * u[2]) / 2;
    const row = (dx * v[0] + dy * v[1] + dz * v[2]) / 2;
    return text[FACES.indexOf(face) * perFace + row * n + col];
  };

  const placements: CubiePlacementN[] = shellPositions(n).map((home) => ({
    home,
    pos: home,
    rot: IDENTITY,
  }));
  const claimed = new Set<string>();

  for (const placement of placements) {
    const normals = homeNormalsN(placement.home, n);
    let placed = false;

    for (const rot of ROTATIONS) {
      const slot = matVec(rot, placement.home);
      const key = vecKey(slot);
      if (claimed.has(key)) continue;

      let fits = true;
      for (const normal of normals) {
        const outward = matVec(rot, normal);
        const face = faceOfNormal(outward);
        if (read(face, slot) !== faceOfNormal(normal)) {
          fits = false;
          break;
        }
      }
      if (!fits) continue;

      placement.pos = slot;
      placement.rot = rot;
      claimed.add(key);
      placed = true;
      break;
    }

    if (!placed) {
      throw new FaceletErrorN(
        'UNPLACEABLE',
        `找不到 ${vecKey(placement.home)} 这块的位置或朝向（颜色组合非法）`,
      );
    }
  }

  const twist = cornerTwistSum(placements, n);
  if (twist < 0) {
    throw new FaceletErrorN('CORNER_TWIST', '角块朝向不在允许值内');
  }
  if (twist !== 0) {
    throw new FaceletErrorN('CORNER_TWIST', '角块朝向之和不是 3 的倍数（有角块被单独扭转）');
  }

  return placements;
}

/**
 * Validates `input` and writes the decoded pieces into `state`.
 * On error the target state is left untouched.
 */
export function applyFaceletsN<T extends { cubies: { home: Vec3; pos: Vec3; rot: Mat3 }[] }>(
  state: T,
  n: number,
  input: string,
): T {
  const placements = decodeFaceletsN(n, input);
  const byHome = new Map(placements.map((piece) => [vecKey(piece.home), piece]));
  if (state.cubies.length !== placements.length) {
    throw new FaceletErrorN('UNPLACEABLE', '状态模型与阶数不匹配');
  }

  const updates = state.cubies.map((cubie) => {
    const piece = byHome.get(vecKey(cubie.home));
    if (!piece) throw new FaceletErrorN('UNPLACEABLE', '状态模型与阶数不匹配');
    return piece;
  });
  for (let i = 0; i < state.cubies.length; i++) {
    state.cubies[i].pos = updates[i].pos;
    state.cubies[i].rot = updates[i].rot;
  }

  return state;
}
