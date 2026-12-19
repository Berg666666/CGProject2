/**
 * Turning a drag on a sticker into a face turn.
 *
 * Pure geometry, kept free of DOM and three.js so it can be tested in Node.
 *
 * Dragging a sticker always turns the layer that sticker belongs to, so the
 * rotation axis is the sticker's outward normal `n`; the drag only decides
 * which way. Using `n` (rather than `n x drag`) is also what stops a drag from
 * silently selecting a layer the user did not grab.
 */
import {
  FACE_AXIS,
  FACES,
  STICKER_NORMALS,
  type CubeState,
  type CubieState,
  type Face,
  type Move,
} from './CubeState.ts';
import { matVec, type Mat3, type Vec3 } from './math.ts';

export interface DragTurn {
  move: Move;
  axis: 0 | 1 | 2;
  layer: 1 | -1;
  /** Unit drag direction on the face, in world space. */
  direction: Vec3;
  /**
   * Signed cosine between the drag and the motion a positive (counter
   * clockwise, seen from outside) turn gives the grabbed point. Near zero the
   * drag is radial and the turn direction is not trustworthy; the caller uses
   * this to wait for a more decisive sample instead of firing on noise.
   */
  alignment: number;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize(v: Vec3): Vec3 | null {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (length < 1e-9) return null;
  return [v[0] / length, v[1] / length, v[2] / length];
}

export function faceForLayer(axis: 0 | 1 | 2, layer: 1 | -1): Face | null {
  for (const face of FACES) {
    const info = FACE_AXIS[face];
    if (info.axis === axis && info.layer === layer) return face;
  }
  return null;
}

/** Axis and side of the slice a sticker belongs to. */
export interface StickerLayer {
  axis: 0 | 1 | 2;
  layer: 1 | -1;
}

/**
 * The layer whose rotation would move a sticker, from the sticker's world
 * normal alone (the drag direction plays no part).
 *
 * Hover highlighting and `resolveDragTurn` both come through here, so the layer
 * the cursor promises is by construction the layer a drag will turn.
 */
export function layerOfSticker(rot: Mat3, localNormal: Vec3): StickerLayer | null {
  const normal = matVec(rot, localNormal);

  let axis: 0 | 1 | 2 = 0;
  for (let i = 1; i < 3; i++) {
    if (Math.abs(normal[i]) > Math.abs(normal[axis])) axis = i as 0 | 1 | 2;
  }

  const value = normal[axis];
  if (Math.abs(value) < 0.5) return null;
  return { axis, layer: value > 0 ? 1 : -1 };
}

/**
 * Minimum in-plane distance from the rotation axis for the drag sign to be
 * trustworthy.
 *
 * A face centre lies exactly on the rotation axis, so a point there has zero
 * velocity under any rotation about that axis and the sign would be pure noise.
 * `effectiveGrabPoint` substitutes a nearby point in that case.
 */
export const MIN_GRAB_RADIUS = 0.3;

/** Half the edge length of one piece; a hit on the body lands this far out. */
const PIECE_HALF = 0.5;

/**
 * Sticker of `cubie` that the pointer is actually on, for hits on the plastic
 * body (the black seams and the rounded bevel between two stickers).
 *
 * The piece's own frame is used so "nearest face" means the face the surface
 * point lies on, not the face that happens to point at the camera: a seam on
 * the U face between two pieces must resolve to U even though F or R may face
 * the lens more squarely. Visibility is still required, so a body hit never
 * selects a sticker on the far side of the piece.
 */
export function nearestSticker(
  cubie: CubieState,
  hitPoint: Vec3,
  rayDir: Vec3,
  center: Vec3 = cubie.pos,
): Vec3 | null {
  // World -> piece frame; `rot` is orthonormal, so the inverse is its transpose.
  // `center` is where the piece is drawn (the exploded view moves it away from
  // its logical slot), so the offset must be measured from the visual centre.
  const rel: Vec3 = [
    hitPoint[0] - center[0],
    hitPoint[1] - center[1],
    hitPoint[2] - center[2],
  ];
  const local: Vec3 = [
    cubie.rot[0] * rel[0] + cubie.rot[3] * rel[1] + cubie.rot[6] * rel[2],
    cubie.rot[1] * rel[0] + cubie.rot[4] * rel[1] + cubie.rot[7] * rel[2],
    cubie.rot[2] * rel[0] + cubie.rot[5] * rel[1] + cubie.rot[8] * rel[2],
  ];

  let best: Vec3 | null = null;
  let bestScore = Infinity;

  for (const normal of STICKER_NORMALS) {
    // Only faces where this piece carries a sticker at all.
    if (dot(normal, cubie.home) !== 1) continue;

    const facing = -dot(matVec(cubie.rot, normal), rayDir);
    if (facing <= 0.05) continue;

    // Distance of the surface point from this sticker's plane. Both negative
    // and positive miss the plane equally, hence the absolute value.
    const offset = Math.abs(dot(local, normal) - PIECE_HALF);
    const score = offset - facing * 0.02;
    if (score < bestScore) {
      bestScore = score;
      best = normal;
    }
  }

  return best;
}

/**
 * Point handed to `resolveDragTurn` for the sign test.
 *
 * A face centre lies on the rotation axis, where the turn sign is undefined, so
 * `dragTurn` handles those grabs separately with `classifyDragSign` and
 * `resolveCentreGrab` instead of pretending the geometry can answer.
 */

/** True when the grab point sits on the rotation axis (a centre sticker). */
export function isOnAxis(normal: Vec3, point: Vec3): boolean {
  const along = dot(point, normal);
  const radial: Vec3 = [
    point[0] - normal[0] * along,
    point[1] - normal[1] * along,
    point[2] - normal[2] * along,
  ];
  return Math.hypot(radial[0], radial[1], radial[2]) < MIN_GRAB_RADIUS;
}

/**
 * Two orthonormal axes of the face plane, used to read a centre grab.
 *
 * `toward` points at the camera (projected into the plane) and `side` is its
 * companion, which lands on screen-right for the faces one normally sees.
 * Returns null only if neither the camera direction nor the camera's up vector
 * has a usable component in the plane.
 */
export function facePlaneBasis(
  normal: Vec3,
  toCamera: Vec3,
  cameraUp: Vec3,
): { toward: Vec3; side: Vec3 } | null {
  const inPlane = (v: Vec3): Vec3 | null =>
    normalize([
      v[0] - normal[0] * dot(v, normal),
      v[1] - normal[1] * dot(v, normal),
      v[2] - normal[2] * dot(v, normal),
    ]);

  const toward = inPlane(toCamera) ?? inPlane(cameraUp);
  if (!toward) return null;

  const side = normalize(cross(normal, toward));
  if (!side) return null;

  return { toward, side };
}

/**
 * Turn sign for a grab on the rotation axis, read from the drag in screen
 * space.
 *
 * The two arguments are the *pixel* projections of `toward` and `side`, so the
 * comparison happens in a basis fixed at the moment of the grab. That matters:
 * mapping the pointer through the projective transform instead makes the world
 * direction rotate as the drag gets longer, which flips the answer for the same
 * gesture at different drag lengths (observed on the R face).
 *
 * Whichever axis the drag moves along more decides the sign; opposite drags
 * therefore always get opposite signs.
 */
export function classifyDragSign(
  drag: readonly [number, number],
  towardScreen: readonly [number, number],
  sideScreen: readonly [number, number],
): 1 | -1 {
  const along = (axis: readonly [number, number]): number => {
    const lengthSq = axis[0] * axis[0] + axis[1] * axis[1];
    // Under roughly a pixel per unit the axis is too foreshortened to read.
    if (lengthSq < 1) return 0;
    return (drag[0] * axis[0] + drag[1] * axis[1]) / lengthSq;
  };

  const toward = along(towardScreen);
  const side = along(sideScreen);
  const value = Math.abs(toward) >= Math.abs(side) ? toward : side;
  return value >= 0 ? 1 : -1;
}

/** The turn a centre grab produces, given a sign read from the screen. */
export interface CentreTurn {
  move: Move;
  axis: 0 | 1 | 2;
  layer: 1 | -1;
  sign: 1 | -1;
}

/**
 * Builds the move for a grab on the rotation axis.
 *
 * The layer comes from the sticker normal exactly as for any other grab; only
 * the direction is taken from the screen. A positive sign is the same branch
 * `resolveDragTurn` calls positive (counter clockwise seen from outside), so
 * centre and edge grabs stay on one convention.
 */
export function resolveCentreGrab(
  rot: Mat3,
  localNormal: Vec3,
  sign: 1 | -1,
): CentreTurn | null {
  const normal = matVec(rot, localNormal);

  let axis: 0 | 1 | 2 = 0;
  for (let i = 1; i < 3; i++) {
    if (Math.abs(normal[i]) > Math.abs(normal[axis])) axis = i as 0 | 1 | 2;
  }
  const value = normal[axis];
  if (Math.abs(value) < 0.5) return null;

  const layer: 1 | -1 = value > 0 ? 1 : -1;
  const face = faceForLayer(axis, layer);
  if (!face) return null;

  return {
    move: { face, turns: sign > 0 ? 3 : 1 },
    axis,
    layer,
    sign,
  };
}

/**
 * @param cubieIndex index into `state.cubies` of the grabbed piece
 * @param localNormal sticker normal in the piece's own frame
 * @param hitPoint    grabbed point in world space (the cube sits at the origin)
 * @param dragDir     drag direction in world space, need not be unit length
 */
export function resolveDragTurn(
  state: CubeState,
  cubieIndex: number,
  localNormal: Vec3,
  hitPoint: Vec3,
  dragDir: Vec3,
): DragTurn | null {
  const cubie = state.cubies[cubieIndex];
  if (!cubie) return null;

  const normal = matVec(cubie.rot, localNormal);
  const direction = normalize(dragDir);
  if (!direction) return null;

  // The sticker's outward normal is axis-aligned; it names both the axis and
  // which side of that axis the layer sits on. Shared with the hover cue so
  // "the layer the cursor promises" and "the layer a drag turns" cannot drift.
  const layerInfo = layerOfSticker(cubie.rot, localNormal);
  if (!layerInfo) return null;
  const { axis, layer } = layerInfo;

  // Distance from the rotation axis (a line through the origin along `normal`).
  // Too close and the sign below would be noise, not intent.
  const along = dot(hitPoint, normal);
  const radial: Vec3 = [
    hitPoint[0] - normal[0] * along,
    hitPoint[1] - normal[1] * along,
    hitPoint[2] - normal[2] * along,
  ];
  if (Math.hypot(radial[0], radial[1], radial[2]) < MIN_GRAB_RADIUS) return null;

  // A point at `p` travels along `n x p` under a positive (counter-clockwise,
  // seen from outside) rotation about the outward normal.
  const velocity = cross(normal, hitPoint);
  const speed = Math.hypot(velocity[0], velocity[1], velocity[2]);
  if (speed < 1e-6) return null;

  // Dragging straight out from the face centre is a radius, not a direction:
  // the point cannot move that way under any rotation, so refuse instead of
  // guessing. The threshold is a ~9° cone.
  const alignment = dot(velocity, direction) / speed;
  if (Math.abs(alignment) < 0.15) return null;

  const angle = alignment > 0 ? 90 : -90;

  // Both the angle and the layer were expressed against the outward normal, so
  // `applyTurn`'s convention (-90 * turns * layer about the positive axis)
  // collapses to this.
  const turns = (((-angle / 90) % 4) + 4) % 4;
  if (turns === 0) return null;

  const face = faceForLayer(axis, layer);
  if (!face) return null;

  return {
    move: { face, turns: turns as 1 | 2 | 3 },
    axis,
    layer,
    direction,
    alignment,
  };
}
