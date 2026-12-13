/**
 * Integer-exact 3D math for cube state.
 *
 * Cubie positions live on the grid {-1, 0, 1}^3 and orientations are 3x3
 * orthonormal matrices whose entries are always -1, 0 or 1. Keeping both
 * integral means a turn can never accumulate floating point drift.
 */

export type Vec3 = readonly [number, number, number];
export type Mat3 = readonly [
  number, number, number,
  number, number, number,
  number, number, number,
];

/** Row-major identity matrix. */
export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Matrix product `a * b`. */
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

/** Matrix-vector product `m * v`. */
export function matVec(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function vecEquals(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export function vecAdd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function vecScale(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

/** Compact string key, handy for maps and debugging. */
export function vecKey(v: Vec3): string {
  return `${v[0]},${v[1]},${v[2]}`;
}

/**
 * Right-handed rotation about the positive `axis` by `quarterTurns` * 90°.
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
