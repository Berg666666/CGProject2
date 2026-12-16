/**
 * Drag-to-slice geometry for an N x N cube.
 *
 * Mirrors the 4x4 rules: the drag direction picks which in-plane axis to turn,
 * and the layer coordinate of the grabbed cubie picks the slice. The same
 * world-normal / in-plane-axis derivation drives hover highlighting.
 */
import { FACES, FACE_NORMAL, type Face } from '../cube/CubeState.ts';
import { homeNormalsN, type CubieStateN, type CubeNState, type MoveN, type SliceN } from './CubeNState.ts';
import { matVec, type Vec3 } from '../cube/math.ts';

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function faceForAxisSideN(axis: 0 | 1 | 2, side: 1 | -1): Face {
  for (const face of FACES) {
    const n = FACE_NORMAL[face];
    if (n[axis] === side) return face;
  }
  throw new Error(`no face for axis ${axis} side ${side}`);
}

/** Sticker of `cubie` nearest to a body hit (seams and rounded bevels). */
export function nearestStickerN(
  n: number,
  cubie: CubieStateN,
  localPoint: Vec3,
  rayDir: Vec3,
  halfExtent: number,
): Vec3 | null {
  let best: Vec3 | null = null;
  let bestScore = Infinity;

  for (const normal of homeNormalsN(cubie.home, n)) {
    const world = matVec(cubie.rot, normal);
    const facing = -(world[0] * rayDir[0] + world[1] * rayDir[1] + world[2] * rayDir[2]);
    if (facing <= 0.05) continue;

    const offset = Math.abs(dot(localPoint, normal) - halfExtent);
    const score = offset - facing * halfExtent * 0.04;
    if (score < bestScore) {
      bestScore = score;
      best = normal;
    }
  }

  return best;
}

export interface SliceTurnN {
  move: MoveN;
  axis: 0 | 1 | 2;
  layer: number;
  alignment: number;
}

export interface SliceHighlightN {
  axis: 0 | 1 | 2;
  layer: number;
}

function normalAxisOf(normal: Vec3): 0 | 1 | 2 {
  let normalAxis: 0 | 1 | 2 = 0;
  if (Math.abs(normal[1]) > Math.abs(normal[normalAxis])) normalAxis = 1;
  if (Math.abs(normal[2]) > Math.abs(normal[normalAxis])) normalAxis = 2;
  return normalAxis;
}

function inPlaneAxes(normalAxis: 0 | 1 | 2): [0 | 1 | 2, 0 | 1 | 2] {
  const inPlane = ([0, 1, 2] as (0 | 1 | 2)[]).filter((a) => a !== normalAxis);
  return [inPlane[0], inPlane[1]];
}

/** True for the fixed face-centre piece of an odd cube. */
export function isFixedCenterN(cubie: CubieStateN, max: number): boolean {
  let outer = 0;
  for (let i = 0; i < 3; i++) {
    const abs = Math.abs(cubie.pos[i]);
    if (abs === max) outer++;
    else if (abs !== 0) return false;
  }
  return outer === 1;
}

/**
 * The slices a hovered sticker can turn by dragging.
 *
 * Ordinary pieces can turn either of two perpendicular slices. A fixed face
 * centre on an odd cube has no slice through it (the middle layer is not a
 * legal single-slice drag), so dragging it turns the outer face instead; the
 * hover cue lights that face layer.
 */
export function hoverSlicesN(
  cubie: CubieStateN,
  localNormal: Vec3,
  max: number,
): SliceHighlightN[] {
  const normal = matVec(cubie.rot, localNormal);
  const normalAxis = normalAxisOf(normal);
  if (isFixedCenterN(cubie, max)) {
    return [{ axis: normalAxis, layer: Math.sign(normal[normalAxis]) * max }];
  }
  const [e0, e1] = inPlaneAxes(normalAxis);
  // The middle layer of an odd cube (layer 0) moves the fixed face centres and
  // is not a legal single-slice drag (`resolveSliceTurnN` refuses it), so it
  // must not be offered as a hover cue either.
  return [
    { axis: e1, layer: cubie.pos[e1] },
    { axis: e0, layer: cubie.pos[e0] },
  ].filter((slice) => slice.layer !== 0);
}

/**
 * Resolves a drag into a single-layer move on an N x N cube.
 *
 * Only layers deeper than the fixed centre are eligible: on odd cubes the
 * middle layer (coordinate 0) would move the fixed face centres, so it is not
 * a legal single-slice drag.
 */
export function resolveSliceTurnN(
  state: CubeNState,
  cubieIndex: number,
  localNormal: Vec3,
  hitPoint: Vec3,
  dragDir: Vec3,
): SliceTurnN | null {
  const cubie = state.cubies[cubieIndex];
  if (!cubie) return null;

  const normal = matVec(cubie.rot, localNormal);
  const normalAxis = normalAxisOf(normal);
  const [e0, e1] = inPlaneAxes(normalAxis);

  const d0 = Math.abs(dragDir[e0]);
  const d1 = Math.abs(dragDir[e1]);
  if (d0 < 1e-9 && d1 < 1e-9) return null;

  const axis: 0 | 1 | 2 = d0 >= d1 ? e1 : e0;
  const layer = cubie.pos[axis];
  if (layer === 0) return null;
  const max = state.max;
  const abs = Math.abs(layer);
  if (abs > max || (max - abs) % 2 !== 0) return null;
  const side: 1 | -1 = layer > 0 ? 1 : -1;

  const axisVec: Vec3 = [axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0];
  const velocity = cross(axisVec, hitPoint);
  const speed = Math.hypot(velocity[0], velocity[1], velocity[2]);
  if (speed < 1e-6) return null;

  const alignment = dot(velocity, dragDir) / speed;
  if (Math.abs(alignment) < 0.1) return null;

  const positive = alignment > 0;
  let turns: 1 | 3;
  if (side === 1) turns = positive ? 3 : 1;
  else turns = positive ? 1 : 3;

  const face = faceForAxisSideN(axis, side);
  const slice: SliceN = abs === max ? 'outer' : 'inner';
  return { move: { face, slice, turns }, axis, layer, alignment };
}
