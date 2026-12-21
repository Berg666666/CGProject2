/**
 * 小块在其 home 槽位处的环境光遮蔽（AO）场。
 *
 * 魔方的 26 个小块都是单位晶格上相同的圆角方盒，因此遮挡某个表面点的
 * 几何完全由小块类型（角块 / 棱块 / 中心块）以及该点在小块自身坐标系中的
 * 位置决定：无论魔方如何打乱，每个小块相对于自身贴纸和主体面的邻居模式
 * 始终相同。这正是该场可以*烘焙*的原因：三个规范小块（(1,1,1) 处的角块、
 * (1,1,0) 处的棱块、(0,1,0) 处的中心块）即可通过魔方的符号/置换对称性
 * 覆盖全部 26 个小块。
 *
 * 该场通过对其他 25 个圆角方盒进行余弦加权半球光线投射来计算（对精确
 * 圆角方盒 SDF 做球体追踪）。只有主体表面会明显被遮蔽——相邻小块之间的
 * 凹槽在缝隙底部会降到约 0.1——而贴纸位于周围主体顶面上方 0.04 处，
 * 保持在约 1.0。
 *
 * 保持不依赖 three.js，以便 `research/verify.ts` 能在 Node 中断言对称映射
 * 和数值范围。
 */
import type { Vec3 } from './math.ts';
import {
  AO_RAYS as AO_RAYS_N,
  CUBIE_HALFN,
  CUBIE_ROUNDN,
  evaluateAoN,
} from '../cubeN/aoFieldN.ts';

/** 必须与 `cube/Cubie.ts` 中的主体几何一致：边长 0.96，圆角半径 0.1。 */
export const CUBIE_HALF = CUBIE_HALFN;
export const CUBIE_ROUND = CUBIE_ROUNDN;

export type PieceKind = 'corner' | 'edge' | 'center';

/** 每类小块规范化到的 home 槽位。 */
export const CANONICAL_HOME: Record<PieceKind, Vec3> = {
  corner: [1, 1, 1],
  edge: [1, 1, 0],
  center: [0, 1, 0],
};

export function pieceKindOf(home: Vec3): PieceKind {
  const count = (home[0] !== 0 ? 1 : 0) + (home[1] !== 0 ? 1 : 0) + (home[2] !== 0 ? 1 : 0);
  return count === 3 ? 'corner' : count === 2 ? 'edge' : 'center';
}

/** 将 `home` 映射到 `CANONICAL_HOME[kind]` 的带符号置换。 */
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
    // 把两个非零轴放到 x 和 y，零轴放到 z。
    if (x !== 0 && y !== 0) return (v) => [v[0] * sx, v[1] * sy, v[2] * sz];
    if (x !== 0 && z !== 0) return (v) => [v[0] * sx, v[2] * sz, v[1] * sy];
    return (v) => [v[1] * sy, v[2] * sz, v[0] * sx];
  }

  // 中心块：把贴纸轴放到 y。
  if (y !== 0) return (v) => [v[0], v[1] * sy, v[2]];
  if (x !== 0) return (v) => [v[1], v[0] * sx, v[2]];
  return (v) => [v[0], v[2] * sz, v[1]];
}

/** 每个采样点的余弦加权半球光线数量（与 N x N 场共用）。 */
export const AO_RAYS = AO_RAYS_N;

/**
 * 在 (home + local) 处、围绕 `normal` 的余弦加权半球可见度。
 *
 * 委托给通用 N x N 场，其中 n = 3（pitch 1 = 3×3 晶格）。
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

/** 将规范坐标系中的顶点位置/法向量打包为一个小整数键。 */
function pack3(v: Vec3, scale: number, offset: number): number {
  const x = Math.round(v[0] * scale) + offset;
  const y = Math.round(v[1] * scale) + offset;
  const z = Math.round(v[2] * scale) + offset;
  return (x * 4096 + y) * 4096 + z;
}

/**
 * 计算 `kind` 的规范坐标系中给定点的 AO，并按位置缓存。
 *
 * 圆角方盒几何具有镜像对称性，因此一个点的 AO 只取决于其规范位置和法向量；
 * 这把 26 个小块压缩成了三个烘焙场，每个场只有几百个唯一点位置。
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

/** 位于 `home` 的小块上、坐标为 `local` 且带有小块局部法向量 `normal` 的顶点的 AO。 */
export function aoAt(home: Vec3, local: Vec3, normal: Vec3): number {
  const kind = pieceKindOf(home);
  const toCanonical = canonicalTransform(home);
  const localC = toCanonical(local);
  const normalC = toCanonical(normal);
  return sampleCanonicalAo(kind, localC, normalC);
}

/** 清除缓存场（仅供测试）。 */
export function resetAoCache(): void {
  for (const kind of ['corner', 'edge', 'center'] as const) canonicalCache[kind].clear();
}
