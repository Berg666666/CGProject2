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
import { FACE_AXIS, FACES, type CubeState, type Face, type Move } from './CubeState.ts';
import { matVec, type Vec3 } from './math.ts';

export interface DragTurn {
  move: Move;
  axis: 0 | 1 | 2;
  layer: 1 | -1;
  /** Unit drag direction on the face, in world space. */
  direction: Vec3;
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

/**
 * Minimum in-plane distance from the rotation axis for the drag sign to be
 * trustworthy.
 *
 * A face centre lies exactly on the rotation axis, so a point there has zero
 * velocity under any rotation about that axis and the sign would be pure noise.
 * The caller is expected to substitute a nearby point (see `dragTurn.ts`).
 */
export const MIN_GRAB_RADIUS = 0.3;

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
  // which side of that axis the layer sits on.
  let axis: 0 | 1 | 2 = 0;
  for (let i = 1; i < 3; i++) {
    if (Math.abs(normal[i]) > Math.abs(normal[axis])) axis = i as 0 | 1 | 2;
  }
  const sign = normal[axis];
  if (Math.abs(sign) < 0.5) return null;

  const layer: 1 | -1 = sign > 0 ? 1 : -1;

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
  };
}
