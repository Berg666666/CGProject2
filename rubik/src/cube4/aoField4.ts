/**
 * Baked ambient-occlusion field for the 4x4 cube — aliases over the generic
 * N x N field in `cubeN/aoFieldN.ts` (n = 4). Kept free of three.js so the
 * numeric range and symmetry mapping can be asserted in Node.
 */
import type { Vec3 } from '../cube/math.ts';
import {
  AO_RAYS,
  canonicalHomeN,
  canonicalTransformN,
  createAoFieldN,
  evaluateAoN,
} from '../cubeN/aoFieldN.ts';
import { PITCH_4 } from './Cube4State.ts';

export const AO4_RAYS = AO_RAYS;
export const canonicalTransform4 = canonicalTransformN;

export type PieceKind4 = 'corner' | 'wing' | 'center';

/** Canonical home of each kind, in pitch units. */
export const CANONICAL_HOME4: Record<PieceKind4, Vec3> = {
  corner: canonicalHomeN([3, 3, 3]),
  wing: canonicalHomeN([3, 3, 1]),
  center: canonicalHomeN([3, 1, 1]),
};

export function pieceKindOf4(home: Vec3): PieceKind4 {
  const count =
    (Math.abs(home[0]) === 3 ? 1 : 0) +
    (Math.abs(home[1]) === 3 ? 1 : 0) +
    (Math.abs(home[2]) === 3 ? 1 : 0);
  return count === 3 ? 'corner' : count === 2 ? 'wing' : 'center';
}

/** Cosine-weighted hemisphere visibility at a canonical home + local offset. */
export function evaluateAoAt4(
  home: Vec3,
  local: Vec3,
  normal: Vec3,
  rays: number = AO4_RAYS,
): number {
  return evaluateAoN(4, home, local, normal, rays);
}

const field = createAoFieldN(4);

/**
 * AO for a view-space vertex `local` with piece-local `normal` on a piece
 * whose logical home slot is `home`.
 */
export function aoAt4(home: Vec3, localView: Vec3, normal: Vec3): number {
  return field.aoAt(home, localView, normal, PITCH_4);
}