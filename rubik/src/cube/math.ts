/**
 * 魔方状态的整数精确三维数学。
 *
 * 小块位置位于网格 {-1, 0, 1}^3 上，朝向为 3x3 正交矩阵，
 * 元素始终是 -1 或 0 或 1。两者都保持整数意味着转动永远不会累积浮点漂移。
 */

export type Vec3 = readonly [number, number, number];
export type Mat3 = readonly [
  number, number, number,
  number, number, number,
  number, number, number,
];

/** 行主序单位矩阵。 */
export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** 矩阵乘积 `a * b`。 */
export function matMul(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],

    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],

    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

/** 矩阵-向量乘积 `m * v`。 */
export function matVec(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

/** 矩阵相等 `a = b`。 */
export function vecEquals(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** 紧凑字符串键，便于作为映射键和调试。 */
export function vecKey(v: Vec3): string {
  return `${v[0]},${v[1]},${v[2]}`;
}

/**
 * 绕正 `axis` 做右手旋转 `quarterTurns` * 90 度。
 */
export function axisRotation(axis: 0 | 1 | 2, quarterTurns: number): Mat3 {
  const t = ((quarterTurns % 4) + 4) % 4;
  if (t === 0) return IDENTITY;

  const c = t === 1 ? 0 : t === 2 ? -1 : 0;
  const s = t === 1 ? 1 : t === 2 ? 0 : -1;

  if (axis === 0) return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 1) return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

export function isIdentity(m: Mat3): boolean {
  for (let i = 0; i < 9; i++) if (m[i] !== IDENTITY[i]) return false;
  return true;
}
