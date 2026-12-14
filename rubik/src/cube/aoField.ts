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

/** Must match the body geometry in `cube/Cubie.ts`: size 0.96, radius 0.1. */
export const CUBIE_HALF = 0.48;
export const CUBIE_ROUND = 0.1;

const INNER = CUBIE_HALF - CUBIE_ROUND;

/** Positions of the 26 pieces of the solved cube (the core is empty). */
const SOLVED_CELLS: readonly Vec3[] = (() => {
  const cells: Vec3[] = [];
  for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) {
      for (let z = -1; z <= 1; z++) {
        if (x === 0 && y === 0 && z === 0) continue;
        cells.push([x, y, z]);
      }
    }
  }
  return cells;
})();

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

/** Signed distance to a rounded box of half extent 0.48 and radius 0.1. */
function sdfCell(px: number, py: number, pz: number, cell: Vec3): number {
  const qx = Math.abs(px - cell[0]) - INNER;
  const qy = Math.abs(py - cell[1]) - INNER;
  const qz = Math.abs(pz - cell[2]) - INNER;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  const oz = qz > 0 ? qz : 0;
  const outside = Math.sqrt(ox * ox + oy * oy + oz * oz);
  const inside = Math.min(Math.max(qx, qy, qz), 0);
  return outside + inside - CUBIE_ROUND;
}

/** Sphere-traces a ray against every cubie except `home`; true when it hits. */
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

/** Number of cosine-weighted hemisphere rays per sample. */
export const AO_RAYS = 32;

const GOLDEN_ANGLE = 2.399963229728653;

/**
 * Cosine-weighted hemisphere visibility at (home + local), around `normal`.
 *
 * Directions are a deterministic golden-angle spiral in the hemisphere: the
 * bake is reproducible and has no stochastic noise to smooth away.
 */
export function evaluateAoAt(home: Vec3, local: Vec3, normal: Vec3, rays: number = AO_RAYS): number {
  const px = home[0] + local[0];
  const py = home[1] + local[1];
  const pz = home[2] + local[2];

  // Orthonormal tangent basis around the normal.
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

  const value = evaluateAoAt(CANONICAL_HOME[kind], local, normal);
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
