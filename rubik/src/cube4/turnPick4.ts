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
import { homeNormals4, type CubieState4, type Cube4State, type Move4, type Slice4 } from './Cube4State.ts';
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

/**
 * Sticker of `cubie` the pointer is on, for hits on the plastic body (seams
 * and rounded bevels). Mirrors the 3x3 `nearestSticker`: the point is in the
 * piece's own frame, so "nearest face" is the face the surface point lies on,
 * not the face that happens to point at the camera. Visibility is still
 * required, so a body hit never selects a sticker on the far side.
 *
 * @param localPoint hit point relative to the cubie centre, in piece-local units
 * @param rayDir     pointer ray direction in world (view) space
 * @param halfExtent half edge of the cubie body in the same local units
 */
export function nearestSticker4(
  cubie: CubieState4,
  localPoint: Vec3,
  rayDir: Vec3,
  halfExtent: number,
): Vec3 | null {
  let best: Vec3 | null = null;
  let bestScore = Infinity;

  for (const normal of homeNormals4(cubie.home)) {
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

export interface SliceTurn4 {
  move: Move4;
  axis: 0 | 1 | 2;
  layer: number;
  /** Cosine between drag and the velocity a positive rotation would give. */
  alignment: number;
}

/** One 4x4 slice: an axis and the coordinate of the layer along it. */
export interface SliceHighlight4 {
  axis: 0 | 1 | 2;
  layer: number;
}

/**
 * The two slices a drag from this sticker can turn, derived from the sticker's
 * world normal and its piece's position alone.
 *
 * Hovering happens before the user picks a drag direction, so neither of the
 * two perpendicular slices can be ruled out yet. Both are returned: dragging
 * along the first in-plane axis turns the second in-plane slice and vice
 * versa, which is exactly the pair `resolveSliceTurn4` chooses between. The
 * hover cue therefore lights only layers the next drag can actually turn.
 */
export function hoverSlices4(cubie: CubieState4, localNormal: Vec3): SliceHighlight4[] {
  const normal = matVec(cubie.rot, localNormal);
  let normalAxis: 0 | 1 | 2 = 0;
  if (Math.abs(normal[1]) > Math.abs(normal[normalAxis])) normalAxis = 1;
  if (Math.abs(normal[2]) > Math.abs(normal[normalAxis])) normalAxis = 2;

  const inPlane: (0 | 1 | 2)[] = ([0, 1, 2] as (0 | 1 | 2)[]).filter((a) => a !== normalAxis);
  const [e0, e1] = inPlane;
  return [
    { axis: e1, layer: cubie.pos[e1] },
    { axis: e0, layer: cubie.pos[e0] },
  ];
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
