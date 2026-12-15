/**
 * Drag-to-slice geometry for the 4x4 cube.
 *
 * Unlike the 3x3 (where dragging a face always turns that face about its
 * normal), a 4x4 has two perpendicular slice directions through every sticker.
 * The drag direction picks which axis to turn: dragging mainly along one
 * in-plane axis rotates about the *other* in-plane axis, and the layer is the
 * slice containing the grabbed cubie along that rotation axis. This is the
 * natural "drag a row / column" gesture: on the F face, dragging horizontally
 * turns the horizontal layer at the grabbed height (U, D or an inner slice),
 * and dragging vertically turns a vertical slice (R, L or an inner slice).
 */
import { FACES, FACE_NORMAL, type Face } from '../cube/CubeState.ts';
import type { Cube4State, Move4, Slice4 } from './Cube4State.ts';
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

export function faceForAxisSide(axis: 0 | 1 | 2, side: 1 | -1): Face {
  for (const face of FACES) {
    const n = FACE_NORMAL[face];
    if (n[axis] === side) return face;
  }
  throw new Error(`no face for axis ${axis} side ${side}`);
}

export interface SliceTurn4 {
  move: Move4;
  axis: 0 | 1 | 2;
  layer: number;
  /** Cosine between drag and the velocity a positive rotation would give. */
  alignment: number;
}

/**
 * @param hitPoint grabbed point in world space
 * @param dragDir  drag displacement in world space, in the stickered face plane
 */
export function resolveSliceTurn4(
  state: Cube4State,
  cubieIndex: number,
  localNormal: Vec3,
  hitPoint: Vec3,
  dragDir: Vec3,
): SliceTurn4 | null {
  const cubie = state.cubies[cubieIndex];
  if (!cubie) return null;

  const normal = matVec(cubie.rot, localNormal);
  let normalAxis: 0 | 1 | 2 = 0;
  if (Math.abs(normal[1]) > Math.abs(normal[normalAxis])) normalAxis = 1;
  if (Math.abs(normal[2]) > Math.abs(normal[normalAxis])) normalAxis = 2;

  const inPlane: (0 | 1 | 2)[] = ([0, 1, 2] as (0 | 1 | 2)[]).filter((a) => a !== normalAxis);
  const [e0, e1] = inPlane;

  // Drag mostly along e0 -> rotate about e1; drag mostly along e1 -> rotate
  // about e0. The rotation axis is always one of the two world axes in the
  // face plane.
  const d0 = Math.abs(dragDir[e0]);
  const d1 = Math.abs(dragDir[e1]);
  if (d0 < 1e-9 && d1 < 1e-9) return null;

  const axis: 0 | 1 | 2 = d0 >= d1 ? e1 : e0;
  const layer = cubie.pos[axis];
  if (Math.abs(layer) !== 3 && Math.abs(layer) !== 1) return null;
  const side: 1 | -1 = layer > 0 ? 1 : -1;

  const axisVec: Vec3 = [axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0];
  const velocity = cross(axisVec, hitPoint);
  const speed = Math.hypot(velocity[0], velocity[1], velocity[2]);
  if (speed < 1e-6) return null;

  const alignment = dot(velocity, dragDir) / speed;
  if (Math.abs(alignment) < 0.1) return null;

  // Positive rotation about +axis: turns are clockwise as seen from the face
  // on the layer's side. A positive-side face turns clockwise with a negative
  // rotation about +axis, and a negative-side face with a positive rotation.
  const positive = alignment > 0;
  let turns: 1 | 3;
  if (side === 1) turns = positive ? 3 : 1;
  else turns = positive ? 1 : 3;

  const face = faceForAxisSide(axis, side);
  const slice: Slice4 = Math.abs(layer) === 3 ? 'outer' : 'inner';
  return { move: { face, slice, turns }, axis, layer, alignment };
}
