/**
 * Ambient-occlusion field for a cubie in its home slot.
 *
 * The cube's 26 pieces are identical rounded boxes on a unit lattice, so the
 * geometry that occludes a surface point is fully described by the piece type
 * (corner / edge / centre) and the point's position in the piece's own frame:
 * every piece always has the same neighbour pattern relative to its own stickers
 * and body faces, no matter how the cube is scrambled. That is what makes the
 * field *bakeable*: three canonical pieces (corner at (1,1,1), edge at (1,1,0),
 * centre at (0,1,0)) cover all 26 cubies through the cube's sign/permutation
 * symmetries.
 *
 * The field is computed by cosine-weighted hemisphere ray casting against the
 * other 25 rounded boxes (sphere tracing an exact rounded-box SDF). Only body
 * surfaces end up meaningfully occluded — the grooves between neighbouring
 * cubies drop to ~0.1 at the bottom of the seam — while stickers sit 0.04
 * above the surrounding body top and stay at ~1.0.
 *
 * Kept free of three.js so the symmetry mapping and the numeric range can be
 * asserted in Node by `research/verify.ts`.
 */
import type { Vec3 } from './math.ts';
import {
  AO_RAYS as AO_RAYS_N,
  CUBIE_HALFN,
  CUBIE_ROUNDN,
  evaluateAoN,
} from '../cubeN/aoFieldN.ts';

/** Must match the body geometry in `cube/Cubie.ts`: size 0.96, radius 0.1. */
export const CUBIE_HALF = CUBIE_HALFN;
export const CUBIE_ROUND = CUBIE_ROUNDN;

export type PieceKind = 'corner' | 'edge' | 'center';

/** The home slot each kind of piece is canonicalised to. */
export const CANONICAL_HOME: Record<PieceKind, Vec3> = {
  corner: [1, 1, 1],
  edge: [1, 1, 0],
  center: [0, 1, 0],
};

export function pieceKindOf(home: Vec3): PieceKind {
  const count = (home[0] !== 0 ? 1 : 0) + (home[1] !== 0 ? 1 : 0) + (home[2] !== 0 ? 1 : 0);
  return count === 3 ? 'corner' : count === 2 ? 'edge' : 'center';
}

/** Signed permutation that maps `home` onto `CANONICAL_HOME[kind]`. */
export function canonicalTransform(home: Vec3): (v: Vec3) => Vec3 {
  const [x, y, z] = home;
  const sx = x === 0 ? 1 : Math.sign(x);
  const sy = y === 0 ? 1 : Math.sign(y);
  const sz = z === 0 ? 1 : Math.sign(z);

  const kind = pieceKindOf(home);
  if (kind === 'corner') {
    return (v) => [v[0] * sx, v[1] * sy, v[2] * sz];
  }

  if (kind === 'edge') {
    // Put the two non-zero axes on x and y, the zero axis on z.
    if (x !== 0 && y !== 0) return (v) => [v[0] * sx, v[1] * sy, v[2] * sz];
    if (x !== 0 && z !== 0) return (v) => [v[0] * sx, v[2] * sz, v[1] * sy];
    return (v) => [v[1] * sy, v[2] * sz, v[0] * sx];
  }

  // Centre: put the sticker axis on y.
  if (y !== 0) return (v) => [v[0], v[1] * sy, v[2]];
  if (x !== 0) return (v) => [v[1], v[0] * sx, v[2]];
  return (v) => [v[0], v[2] * sz, v[1]];
}

/** Number of cosine-weighted hemisphere rays per sample (shared with the N x N field). */
export const AO_RAYS = AO_RAYS_N;

/**
 * Cosine-weighted hemisphere visibility at (home + local), around `normal`.
 *
 * Delegates to the generic N x N field with n = 3 (pitch 1 = the 3x3 lattice).
 */
export function evaluateAoAt(home: Vec3, local: Vec3, normal: Vec3, rays: number = AO_RAYS): number {
  return evaluateAoN(3, home, local, normal, rays);
}

type CanonicalCache = Map<number, Map<number, number>>;
const canonicalCache: Record<PieceKind, CanonicalCache> = {
  corner: new Map(),
  edge: new Map(),
  center: new Map(),
};

/** Packs a canonical vertex position/normal into a small integer key. */
function pack3(v: Vec3, scale: number, offset: number): number {
  const x = Math.round(v[0] * scale) + offset;
  const y = Math.round(v[1] * scale) + offset;
  const z = Math.round(v[2] * scale) + offset;
  return (x * 4096 + y) * 4096 + z;
}

/**
 * AO for a point given in the canonical frame of `kind`, cached by position.
 *
 * The rounded-box geometry is mirror-symmetric, so a point's AO depends only
 * on its canonical position and normal; that collapses the 26 pieces down to
 * three baked fields of a few hundred unique vertex positions each.
 */
export function sampleCanonicalAo(kind: PieceKind, local: Vec3, normal: Vec3): number {
  const cache = canonicalCache[kind];
  const localKey = pack3(local, 1000, 1024);
  let byNormal = cache.get(localKey);
  if (!byNormal) {
    byNormal = new Map();
    cache.set(localKey, byNormal);
  }

  const normalKey = pack3(normal, 100, 128);
  const cached = byNormal.get(normalKey);
  if (cached !== undefined) return cached;

  const value = evaluateAoN(3, CANONICAL_HOME[kind], local, normal);
  byNormal.set(normalKey, value);
  return value;
}

/** AO of a vertex at `local` with piece-local `normal` on a piece at `home`. */
export function aoAt(home: Vec3, local: Vec3, normal: Vec3): number {
  const kind = pieceKindOf(home);
  const toCanonical = canonicalTransform(home);
  const localC = toCanonical(local);
  const normalC = toCanonical(normal);
  return sampleCanonicalAo(kind, localC, normalC);
}

/** Clears the memoised field (tests only). */
export function resetAoCache(): void {
  for (const kind of ['corner', 'edge', 'center'] as const) canonicalCache[kind].clear();
}
