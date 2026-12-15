/**
 * Drag-to-slice geometry for the 4x4 cube — thin aliases over the generic
 * N x N implementation in `cubeN/turnPickN.ts` (n = 4).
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