/**
 * Baked ambient-occlusion field for a 4x4 cubie in its home slot.
 *
 * The 56 pieces are identical rounded boxes on a 4x4 lattice. Work in "pitch
 * units" (one cubie spacing = 1), which makes the geometry identical to the
 * 3x3 field: half extent 0.48, corner radius 0.1. The lattice cells are then
 * ±0.5 and ±1.5 instead of {-1, 0, 1}.
 *
 * A signed permutation that sorts the home coordinates by magnitude maps every
 * one of the three piece types onto one canonical slot (corner, wing, centre),
 * so the 56 cubies collapse to three baked fields just like the 3x3.
 *
 * Kept free of three.js so it can be asserted in Node by `research/verify4.ts`.
 */
import type { Vec3 } from '../cube/math.ts';
import { PITCH_4 } from './Cube4State.ts';

export const CUBIE_HALF4 = 0.48;
export const CUBIE_ROUND4 = 0.1;
const INNER = CUBIE_HALF4 - CUBIE_ROUND4;

/** Home positions of the 56 pieces in pitch units. */
const SOLVED_CELLS: readonly Vec3[] = (() => {
  const cells: Vec3[] = [];
  for (const x of [-3, -1, 1, 3]) {
    for (const y of [-3, -1, 1, 3]) {
      for (const z of [-3, -1, 1, 3]) {
        if (Math.abs(x) !== 3 && Math.abs(y) !== 3 && Math.abs(z) !== 3) continue;
        cells.push([x / 2, y / 2, z / 2]);
      }
    }
  }
  return cells;
})();

export type PieceKind4 = 'corner' | 'wing' | 'center';

/** Canonical home of each kind, in pitch units. */
export const CANONICAL_HOME4: Record<PieceKind4, Vec3> = {
  corner: [1.5, 1.5, 1.5],
  wing: [1.5, 1.5, 0.5],
  center: [1.5, 0.5, 0.5],
};

export function pieceKindOf4(home: Vec3): PieceKind4 {
  const count =
    (Math.abs(home[0]) === 3 ? 1 : 0) +
    (Math.abs(home[1]) === 3 ? 1 : 0) +
    (Math.abs(home[2]) === 3 ? 1 : 0);
  return count === 3 ? 'corner' : count === 2 ? 'wing' : 'center';
}

/** Signed permutation mapping `home` (logical coords) onto its canonical slot. */
export function canonicalTransform4(home: Vec3): (v: Vec3) => Vec3 {
  const order = [0, 1, 2].sort((a, b) => Math.abs(home[b]) - Math.abs(home[a])) as [
    0 | 1 | 2,
    0 | 1 | 2,
    0 | 1 | 2,
  ];
  const s0 = Math.sign(home[order[0]]);
  const s1 = Math.sign(home[order[1]]);
  const s2 = Math.sign(home[order[2]]);
  return (v) => [v[order[0]] * s0, v[order[1]] * s1, v[order[2]] * s2];
}

function sdfCell(px: number, py: number, pz: number, cell: Vec3): number {
  const qx = Math.abs(px - cell[0]) - INNER;
  const qy = Math.abs(py - cell[1]) - INNER;
  const qz = Math.abs(pz - cell[2]) - INNER;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  const oz = qz > 0 ? qz : 0;
  const outside = Math.sqrt(ox * ox + oy * oy + oz * oz);
  const inside = Math.min(Math.max(qx, qy, qz), 0);
  return outside + inside - CUBIE_ROUND4;
}

function occluded(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  home: Vec3,
): boolean {
  let t = 0.003;
  for (let step = 0; step < 16; step++) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;

    let nearest = Infinity;
    for (let i = 0; i < SOLVED_CELLS.length; i++) {
      const cell = SOLVED_CELLS[i];
      if (cell[0] === home[0] && cell[1] === home[1] && cell[2] === home[2]) continue;
      const d = sdfCell(px, py, pz, cell);
      if (d < 0.001) return true;
      if (d < nearest) nearest = d;
    }

    t += Math.max(nearest, 0.004);
    if (t > 2.4) return false;
  }
  return false;
}

export const AO4_RAYS = 32;
const GOLDEN_ANGLE = 2.399963229728653;

/** Cosine-weighted hemisphere visibility at a canonical home + local offset. */
export function evaluateAoAt4(
  home: Vec3,
  local: Vec3,
  normal: Vec3,
  rays: number = AO4_RAYS,
): number {
  const px = home[0] + local[0];
  const py = home[1] + local[1];
  const pz = home[2] + local[2];

  const up: Vec3 = Math.abs(normal[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  const tRaw: Vec3 = [
    normal[1] * up[2] - normal[2] * up[1],
    normal[2] * up[0] - normal[0] * up[2],
    normal[0] * up[1] - normal[1] * up[0],
  ];
  const tLength = Math.hypot(tRaw[0], tRaw[1], tRaw[2]) || 1;
  const tx = tRaw[0] / tLength;
  const ty = tRaw[1] / tLength;
  const tz = tRaw[2] / tLength;
  const bx = normal[1] * tz - normal[2] * ty;
  const by = normal[2] * tx - normal[0] * tz;
  const bz = normal[0] * ty - normal[1] * tx;

  const ox = px + normal[0] * 0.002;
  const oy = py + normal[1] * 0.002;
  const oz = pz + normal[2] * 0.002;

  let visible = 0;
  for (let i = 0; i < rays; i++) {
    const u = (i + 0.5) / rays;
    const phi = i * GOLDEN_ANGLE;
    const r = Math.sqrt(u);
    const lx = r * Math.cos(phi);
    const ly = r * Math.sin(phi);
    const lz = Math.sqrt(Math.max(0, 1 - u));

    const dx = tx * lx + bx * ly + normal[0] * lz;
    const dy = ty * lx + by * ly + normal[1] * lz;
    const dz = tz * lx + bz * ly + normal[2] * lz;

    if (!occluded(ox, oy, oz, dx, dy, dz, home)) visible++;
  }
  return visible / rays;
}

type CanonicalCache = Map<number, Map<number, number>>;
const canonicalCache: Record<PieceKind4, CanonicalCache> = {
  corner: new Map(),
  wing: new Map(),
  center: new Map(),
};

function pack3(v: Vec3, scale: number, offset: number): number {
  const x = Math.round(v[0] * scale) + offset;
  const y = Math.round(v[1] * scale) + offset;
  const z = Math.round(v[2] * scale) + offset;
  return (x * 4096 + y) * 4096 + z;
}

/** AO for a point in the canonical frame of `kind`, cached by position. */
export function sampleCanonicalAo4(kind: PieceKind4, local: Vec3, normal: Vec3): number {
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

  const value = evaluateAoAt4(CANONICAL_HOME4[kind], local, normal);
  byNormal.set(normalKey, value);
  return value;
}

/**
 * AO for a view-space vertex `local` with piece-local `normal` on a piece
 * whose logical home slot is `home`.
 */
export function aoAt4(home: Vec3, localView: Vec3, normal: Vec3): number {
  const kind = pieceKindOf4(home);
  const toCanonical = canonicalTransform4(home);
  const localPitch: Vec3 = [
    localView[0] / PITCH_4,
    localView[1] / PITCH_4,
    localView[2] / PITCH_4,
  ];
  const localC = toCanonical(localPitch);
  const normalC = toCanonical(normal);
  return sampleCanonicalAo4(kind, localC, normalC);
}

/** Clears the memoised field (tests only). */
export function resetAoCache4(): void {
  for (const kind of ['corner', 'wing', 'center'] as const) canonicalCache[kind].clear();
}
