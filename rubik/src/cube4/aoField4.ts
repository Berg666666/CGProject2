/**
 * 4x4 魔方的烘焙环境光遮蔽（AO）场——是 `cubeN/aoFieldN.ts` 中通用
 * N x N 场（n = 4）的别名封装。此文件不依赖 three.js，以便在 Node 中
 * 校验数值范围和对称映射。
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

/** 每种块类型的规范初始位置（以步距为单位）。 */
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

/** 在规范初始位置 + 局部偏移处计算的余弦加权半球可见度。 */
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
 * 计算逻辑初始槽位为 `home` 的小块上，视图空间顶点 `local` 处（法线为
 * 块局部坐标下的 `normal`）的 AO。
 */
export function aoAt4(home: Vec3, localView: Vec3, normal: Vec3): number {
  return field.aoAt(home, localView, normal, PITCH_4);
}