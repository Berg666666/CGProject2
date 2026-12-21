/**
 * 4x4 魔方的拖拽转层几何计算——是 `cubeN/turnPickN.ts` 中通用
 * N x N 实现（n = 4）的薄别名封装。
 */
import type { Vec3 } from '../cube/math.ts';
import {
  hoverSlicesN,
  nearestStickerN,
  resolveSliceTurnN,
  type SliceHighlightN,
  type SliceTurnN,
} from '../cubeN/turnPickN.ts';
import type { CubieState4, Cube4State } from './Cube4State.ts';

export type SliceTurn4 = SliceTurnN;
export type SliceHighlight4 = SliceHighlightN;

export function nearestSticker4(
  cubie: CubieState4,
  localPoint: Vec3,
  rayDir: Vec3,
  halfExtent: number,
): Vec3 | null {
  return nearestStickerN(4, cubie, localPoint, rayDir, halfExtent);
}

export function hoverSlices4(cubie: CubieState4, localNormal: Vec3): SliceHighlight4[] {
  return hoverSlicesN(cubie, localNormal, 3);
}

export function resolveSliceTurn4(
  state: Cube4State,
  cubieIndex: number,
  localNormal: Vec3,
  hitPoint: Vec3,
  dragDir: Vec3,
): SliceTurn4 | null {
  return resolveSliceTurnN(state, cubieIndex, localNormal, hitPoint, dragDir);
}