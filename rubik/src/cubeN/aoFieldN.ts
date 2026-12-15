/**
 * Baked ambient-occlusion field for an N x N cube.
 *
 * The shell pieces are rounded boxes on a pitch-1 lattice. Working in pitch
 * units, the local geometry is identical for every N; only the set of
 * neighbouring cells and the canonical piece shapes (sorted absolute
 * coordinates) depend on N. Every piece is mapped by a signed permutation onto
 * its canonical home, so pieces of the same shape share one memoised field.
 *
 * Kept free of three.js so the numeric range and symmetry mapping can be
 * asserted in Node.
 */
import type { Vec3 } from '../cube/math.ts';

export const CUBIE_HALFN = 0.48;
export const CUBIE_ROUNDN = 0.1;
const INNER = CUBIE_HALFN - CUBIE_ROUNDN;

const GOLDEN_ANGLE = 2.399963229728653;
export const AO_RAYS = 32;

export interface AoFieldN {
  /** AO for a view-space vertex `localView` on a piece with logical `home`. */
  aoAt(home: Vec3, localView: Vec3, normal: Vec3, pitch: number): number;
  /** Canonical home of a logical home position, in pitch units. */
  canonicalHome(home: Vec3): Vec3;
  reset(): void;
}

function shellCells(n: number): Vec3[] {
  const max = n - 1;
  const cells: Vec3[] = [];
  for (let x = -max; x <= max; x += 2) {
    for (let y = -max; y <= max; y += 2) {
      for (let z = -max; z <= max; z += 2) {
        if (Math.abs(x) !== max && Math.abs(y) !== max && Math.abs(z) !== max) continue;
        cells.push([x / 2, y / 2, z / 2]);
      }
    }
  }
  return cells;
}

/** Signed permutation mapping `home` onto the sorted canonical home. */
export function canonicalTransformN(home: Vec3): (v: Vec3) => Vec3 {
  const order = [0, 1, 2].sort((a, b) => Math.abs(home[b]) - Math.abs(home[a])) as [
    0 | 1 | 2,
    0 | 1 | 2,
    0 | 1 | 2,
  ];
  const s0 = Math.sign(home[order[0]]) || 1;
  const s1 = Math.sign(home[order[1]]) || 1;
  const s2 = Math.sign(home[order[2]]) || 1;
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
  return outside + inside - CUBIE_ROUNDN;
}

function pack3(v: Vec3, scale: number, offset: number): number {
  const x = Math.round(v[0] * scale) + offset;
  const y = Math.round(v[1] * scale) + offset;
  const z = Math.round(v[2] * scale) + offset;
  return (x * 4096 + y) * 4096 + z;
}

/** Canonical home (in pitch units) of a logical home position. */
export function canonicalHomeN(home: Vec3): Vec3 {
  const half = [Math.abs(home[0]) / 2, Math.abs(home[1]) / 2, Math.abs(home[2]) / 2];
  return half.sort((a, b) => b - a) as unknown as Vec3;
}

function occluded(
  cells: readonly Vec3[],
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

    // Neighbours are at most 2.4 units away along a ray; skip far cells.
    let nearest = Infinity;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (cell[0] === home[0] && cell[1] === home[1] && cell[2] === home[2]) continue;
      const cdx = px - cell[0];
      const cdy = py - cell[1];
      const cdz = pz - cell[2];
      const far = cdx * cdx + cdy * cdy + cdz * cdz;
      if (far > 3.2 * 3.2) continue;
      const d = sdfCell(px, py, pz, cell);
      if (d < 0.001) return true;
      if (d < nearest) nearest = d;
    }

    t += Math.max(nearest, 0.004);
    if (t > 2.4) return false;
  }
  return false;
}

function evaluateWithCells(
  cells: readonly Vec3[],
  home: Vec3,
  local: Vec3,
  normal: Vec3,
  rays: number,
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

    if (!occluded(cells, ox, oy, oz, dx, dy, dz, home)) visible++;
  }
  return visible / rays;
}

/**
 * Cosine-weighted hemisphere visibility at a canonical home + local offset,
 * for a one-off query (no memoisation).
 */
export function evaluateAoN(
  n: number,
  home: Vec3,
  local: Vec3,
  normal: Vec3,
  rays: number = AO_RAYS,
): number {
  return evaluateWithCells(shellCells(n), home, local, normal, rays);
}

export function createAoFieldN(n: number): AoFieldN {
  const cells = shellCells(n);
  const cache = new Map<number, Map<number, Map<number, number>>>();

  const sample = (home: Vec3, local: Vec3, normal: Vec3): number => {
    const ch = canonicalHomeN(home);
    const homeKey = pack3(ch, 10, 64);
    let byPos = cache.get(homeKey);
    if (!byPos) {
      byPos = new Map();
      cache.set(homeKey, byPos);
    }
    const localKey = pack3(local, 1000, 1024);
    let byNormal = byPos.get(localKey);
    if (!byNormal) {
      byNormal = new Map();
      byPos.set(localKey, byNormal);
    }
    const normalKey = pack3(normal, 100, 128);
    const cached = byNormal.get(normalKey);
    if (cached !== undefined) return cached;

    const value = evaluateWithCells(cells, ch, local, normal, AO_RAYS);
    byNormal.set(normalKey, value);
    return value;
  };

  return {
    canonicalHome: canonicalHomeN,
    reset() {
      cache.clear();
    },
    aoAt(home, localView, normal, pitch) {
      const toCanonical = canonicalTransformN(home);
      const localPitch: Vec3 = [
        localView[0] / pitch,
        localView[1] / pitch,
        localView[2] / pitch,
      ];
      return sample(home, toCanonical(localPitch), toCanonical(normal));
    },
  };
}
