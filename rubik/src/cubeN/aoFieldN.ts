/**
 * N x N 魔方的烘焙环境光遮蔽（AO）场。
 *
 * 外壳小块是位于步距为 1 的格点上的圆角盒体。
 * 以步距为单位计算时，局部几何对任意 N 都相同；
 * 只有相邻格子的集合与规范块形状（排序后的绝对值坐标）
 * 依赖于 N。每个块都通过带符号置换映射到其规范初始位置，
 * 因此形状相同的块共享同一份记忆化的 AO 场。
 *
 * 此文件不依赖 three.js，以便在 Node 中校验数值范围
 * 和对称映射。
 */
import type { Vec3 } from '../cube/math.ts';

export const CUBIE_HALFN = 0.48;
export const CUBIE_ROUNDN = 0.1;
const INNER = CUBIE_HALFN - CUBIE_ROUNDN;

const GOLDEN_ANGLE = 2.399963229728653;
export const AO_RAYS = 32;

export interface AoFieldN {
  /** 返回逻辑初始位置为 `home` 的块上，视图空间顶点 `localView` 处的 AO。 */
  aoAt(home: Vec3, localView: Vec3, normal: Vec3, pitch: number): number;
  /** 逻辑初始位置对应的规范初始位置（以步距为单位）。 */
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

/** 将 `home` 映射到按大小排序的规范初始位置的带符号置换。 */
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

/** 逻辑初始位置对应的规范初始位置（以步距为单位）。 */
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

    // 沿射线方向相邻格子的距离最多 2.4 个单位；跳过更远的格子。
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
 * 在规范初始位置 + 局部偏移处计算的余弦加权半球可见度，
 * 用于一次性查询（不做记忆化）。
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
