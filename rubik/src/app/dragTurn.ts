/**
 * Drag a sticker to turn its layer.
 *
 * The left button is reserved for the cube: dragging a sticker turns a layer,
 * dragging anywhere else does nothing. The view is orbited with the right
 * button (set up in `createControls`), so the two gestures cannot fight.
 *
 * Three rules keep the gesture predictable:
 *
 *   - The nearest surface wins. Whatever the ray hits first (sticker *or*
 *     plastic body) decides the piece; the ray is never allowed to travel
 *     through the cube and land on a sticker on the far side, and a grab on a
 *     black seam still turns the face it sits on.
 *   - The drag direction is the pointer's motion in the sticker's own plane,
 *     obtained by intersecting the pointer ray with that plane. Projecting the
 *     camera axes instead skews the direction whenever the face is seen at a
 *     steep angle, which is exactly where a wrong clockwise/counter-clockwise
 *     answer is most noticeable.
 *   - A sample only fires once the tangential component is decisive. The
 *     gesture stays alive while the sign is still noise, so both directions
 *     resolve instead of one of them silently doing nothing.
 *   - Where the geometry has no answer at all (a grab on the rotation axis, or
 *     a drag that runs straight out along the radius) the sign is read from the
 *     screen instead, in a basis fixed at grab time, so dragging back inverts
 *     the turn rather than repeating it.
 *
 * The pointerdown listener sits on `window` in the capture phase: it has to run
 * before OrbitControls' own listener on the canvas, otherwise the orbit would
 * start on the same press and the camera would swing while the layer turns.
 */
import * as THREE from 'three';
import type { CubeState, Move } from '../cube/CubeState.ts';
import { EXPLODE_SPREAD, type CubeView } from '../cube/CubeView.ts';
import { matVec, type Vec3 } from '../cube/math.ts';
import {
  classifyDragSign,
  facePlaneBasis,
  isOnAxis,
  nearestSticker,
  resolveCentreGrab,
  resolveDragTurn,
} from '../cube/turnPick.ts';

const THRESHOLD_PX = 12;
const HOVER_RECHECK_PX = 6;
/** A 12 px sample this oblique is mostly radial: wait for a clearer one. */
const DECISIVE_ALIGNMENT = 0.45;

export interface DragTurnConfig {
  element: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  /** OrbitControls only needs its `enabled` flag, so it is not imported here. */
  controls: { enabled: boolean };
  state: CubeState;
  view: CubeView;
  onMove: (move: Move) => void;
  /** True while a solution is playing or the solver is busy. */
  blocked: () => boolean;
  /**
   * Sticker under the pointer (or null when the ray misses the cube), used for
   * the hover cue. Only fires for mouse pointers and never while blocked.
   */
  onHover?: (pick: { cubieIndex: number; localNormal: Vec3 } | null) => void;
}

interface Grab {
  pointerId: number;
  /** Touch pointers need a larger slop so a tap does not become a turn. */
  thresholdPx: number;
  startX: number;
  startY: number;
  cubieIndex: number;
  localNormal: Vec3;
  point: THREE.Vector3;
  /**
   * Pixel projections of the face-plane axes (`toward` the camera and its
   * companion), fixed at grab time. Only used when the grab lands on the
   * rotation axis, where the geometry cannot decide a direction.
   */
  screenBasis: { toward: [number, number]; side: [number, number] } | null;
}

export function bindDragTurn(config: DragTurnConfig): () => void {
  const { element, camera, state, view } = config;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  let grab: Grab | null = null;
  let controlsWereEnabled = true;
  let lastHoverX = Number.NaN;
  let lastHoverY = Number.NaN;

  /** Grabbed sticker under the pointer, or null when the ray misses the cube. */
  type Picked = Omit<Grab, 'pointerId' | 'thresholdPx'>;

  const pickAt = (clientX: number, clientY: number): Picked | null => {
    const rect = element.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );

    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(view.group, true);

    // Nearest surface wins. Walking further down this list would let the ray
    // pass through the cube and grab a sticker on the far side, which is how a
    // seam on the U face used to turn the B layer.
    const nearest = hits[0];
    if (!nearest) return null;

    const index = nearest.object.userData.cubieIndex;
    if (typeof index !== 'number') return null;

    const cubie = state.cubies[index];
    if (!cubie) return null;

    const explodeScale = 1 + view.explode * EXPLODE_SPREAD;
    const visualCenter: Vec3 = [
      cubie.pos[0] * explodeScale,
      cubie.pos[1] * explodeScale,
      cubie.pos[2] * explodeScale,
    ];
    const localNormal =
      (nearest.object.userData.localNormal as Vec3 | undefined) ??
      nearestSticker(
        cubie,
        [nearest.point.x, nearest.point.y, nearest.point.z],
        [raycaster.ray.direction.x, raycaster.ray.direction.y, raycaster.ray.direction.z],
        visualCenter,
      );
    if (!localNormal) return null;

    const point = nearest.point.clone();
    const world = matVec(cubie.rot, localNormal);
    const cameraUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const basis = facePlaneBasis(world, [
      camera.position.x - point.x,
      camera.position.y - point.y,
      camera.position.z - point.z,
    ], [cameraUp.x, cameraUp.y, cameraUp.z]);

    return {
      startX: clientX,
      startY: clientY,
      cubieIndex: index,
      localNormal,
      point,
      screenBasis: basis
        ? {
            toward: projectAxis(point, basis.toward),
            side: projectAxis(point, basis.side),
          }
        : null,
    };
  };

  /**
   * Pixel displacement produced by moving one unit along a world axis, so a
   * drag can be compared against the face's own axes in a basis that does not
   * change while the drag grows.
   */
  const projectAxis = (origin: THREE.Vector3, axis: Vec3): [number, number] => {
    const rect = element.getBoundingClientRect();
    const from = origin.clone().project(camera);
    const to = origin
      .clone()
      .addScaledVector(new THREE.Vector3(axis[0], axis[1], axis[2]), 0.5)
      .project(camera);

    return [
      (to.x - from.x) * rect.width * 0.5,
      -(to.y - from.y) * rect.height * 0.5,
    ];
  };

  /** World normal of the grabbed sticker, recomputed against the live state. */
  const grabNormal = (current: Grab): Vec3 | null => {
    const cubie = state.cubies[current.cubieIndex];
    if (!cubie) return null;
    return matVec(cubie.rot, current.localNormal);
  };

  /**
   * Pointer motion expressed in the plane of the grabbed sticker.
   *
   * The pointer ray is intersected with that plane, so the result is the exact
   * world displacement of the finger over the surface. Projecting the camera's
   * right/up vectors instead (the previous approach) skews the angle between
   * them on an oblique face, which flips or blurs the clockwise/counter
   * clockwise decision precisely where it matters most.
   */
  const dragDirection = (current: Grab, clientX: number, clientY: number): Vec3 | null => {
    const n = grabNormal(current);
    if (!n) return null;

    const rect = element.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);

    const ray = raycaster.ray;
    const facing = ray.direction.dot(new THREE.Vector3(n[0], n[1], n[2]));
    // Nearly edge-on: the intersection races off to infinity and the direction
    // is meaningless. Wait for a sample the user can actually see.
    if (Math.abs(facing) < 1e-3) return null;

    const toPlane = new THREE.Vector3(n[0], n[1], n[2]).dot(
      new THREE.Vector3().subVectors(current.point, ray.origin),
    );
    const distance = toPlane / facing;
    if (!Number.isFinite(distance) || distance <= 0) return null;

    const moved = ray.origin.clone().addScaledVector(ray.direction, distance).sub(current.point);
    if (moved.lengthSq() < 1e-9) return null;

    return [moved.x, moved.y, moved.z];
  };

  /** Centre / fallback path: the screen decides, the sticker names the layer. */
  const screenMove = (current: Grab, clientX: number, clientY: number): Move | null => {
    if (!current.screenBasis) return null;
    const cubie = state.cubies[current.cubieIndex];
    if (!cubie) return null;

    const sign = classifyDragSign(
      [clientX - current.startX, clientY - current.startY],
      current.screenBasis.toward,
      current.screenBasis.side,
    );
    return resolveCentreGrab(cubie.rot, current.localNormal, sign)?.move ?? null;
  };

  /**
   * Turns the gesture so far into a move, or null while the sign is still
   * undecided. `decisive` demands a clear tangential component; the release
   * path passes false so a long, mostly radial drag still commits.
   */
  const tryResolve = (
    current: Grab,
    clientX: number,
    clientY: number,
    decisive: boolean,
  ): Move | null => {
    const n = grabNormal(current);
    if (!n) return null;

    const hit: Vec3 = [current.point.x, current.point.y, current.point.z];

    // A centre sticker sits on the rotation axis; no rotation about it moves
    // the grabbed point, so the geometry has no answer and the screen decides.
    if (isOnAxis(n, hit)) return screenMove(current, clientX, clientY);

    const direction = dragDirection(current, clientX, clientY);
    if (!direction) return null;

    const resolved = resolveDragTurn(state, current.cubieIndex, current.localNormal, hit, direction);
    if (!resolved) {
      // The drag is (nearly) radial for this face, so the geometry cannot pick
      // a direction anywhere, not just at the centre. Fall back to the screen
      // reading rather than dropping the gesture: that is what keeps the
      // reverse drag from silently doing nothing.
      return screenMove(current, clientX, clientY);
    }

    if (decisive) {
      const distance = Math.hypot(clientX - current.startX, clientY - current.startY);
      if (Math.abs(resolved.alignment) < DECISIVE_ALIGNMENT && distance < current.thresholdPx * 2.5) {
        return null;
      }
    }

    return resolved.move;
  };

  const release = () => {
    if (!grab) return;
    if (element.hasPointerCapture(grab.pointerId)) element.releasePointerCapture(grab.pointerId);
    grab = null;
    config.controls.enabled = controlsWereEnabled;
    element.style.cursor = '';
  };

  const onPointerDown = (event: PointerEvent) => {
    // Only presses that start on the canvas itself can turn a layer; clicks on
    // the HUD and other buttons are left alone.
    if (event.target !== element) return;

    // A second finger means "pinch / orbit": drop the layer grab without
    // turning so the pointerdown reaches OrbitControls and two-finger gestures
    // are not blocked by a disabled control.
    if (event.pointerType === 'touch' && grab && event.pointerId !== grab.pointerId) {
      release();
      return;
    }

    // Touching the cube hands the keyboard back: a select or the speed slider
    // keeps focus after being used, and a focused control silently swallows
    // every shortcut (Space, arrows, letters).
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();

    if (event.button !== 0 || !event.isPrimary || config.blocked()) return;
    if (grab) return;

    const picked = pickAt(event.clientX, event.clientY);
    if (!picked) return;

    // Claim the gesture before OrbitControls sees it.
    event.stopPropagation();

    grab = {
      ...picked,
      pointerId: event.pointerId,
      thresholdPx: event.pointerType === 'touch' ? 18 : THRESHOLD_PX,
    };
    controlsWereEnabled = config.controls.enabled;
    config.controls.enabled = false;
    element.setPointerCapture(event.pointerId);
    element.style.cursor = 'grabbing';
    event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!grab) {
      // Hover affordance, re-checked only once the pointer has moved far enough
      // to possibly change the answer.
      if (event.pointerType !== 'mouse' || config.blocked()) {
        config.onHover?.(null);
        return;
      }
      const moved = Math.hypot(event.clientX - lastHoverX, event.clientY - lastHoverY);
      if (moved < HOVER_RECHECK_PX) return;
      lastHoverX = event.clientX;
      lastHoverY = event.clientY;
      const picked = pickAt(event.clientX, event.clientY);
      element.style.cursor = picked ? 'grab' : '';
      config.onHover?.(
        picked ? { cubieIndex: picked.cubieIndex, localNormal: picked.localNormal } : null,
      );
      return;
    }

    if (event.pointerId !== grab.pointerId) return;

    const distance = Math.hypot(event.clientX - grab.startX, event.clientY - grab.startY);
    if (distance < grab.thresholdPx) return;

    const move = tryResolve(grab, event.clientX, event.clientY, true);
    if (!move) return;

    release();
    config.onMove(move);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!grab || event.pointerId !== grab.pointerId) return;

    // The pointer stopped moving before the sign became decisive (a slow,
    // mostly radial drag). Commit whatever the final position says instead of
    // dropping the gesture: that is what makes both directions reachable.
    const distance = Math.hypot(event.clientX - grab.startX, event.clientY - grab.startY);
    const move = distance >= grab.thresholdPx ? tryResolve(grab, event.clientX, event.clientY, false) : null;

    release();
    if (move) config.onMove(move);
  };

  /** A cancelled pointer (system gesture, lost capture) must not commit a turn. */
  const onPointerCancel = (event: PointerEvent) => {
    if (!grab || event.pointerId !== grab.pointerId) return;
    release();
  };

  const onPointerLeave = () => {
    if (!grab) element.style.cursor = '';
    config.onHover?.(null);
  };

  window.addEventListener('pointerdown', onPointerDown, true);
  element.addEventListener('pointermove', onPointerMove);
  element.addEventListener('pointerup', onPointerUp);
  element.addEventListener('pointercancel', onPointerCancel);
  element.addEventListener('pointerleave', onPointerLeave);

  return () => {
    release();
    window.removeEventListener('pointerdown', onPointerDown, true);
    element.removeEventListener('pointermove', onPointerMove);
    element.removeEventListener('pointerup', onPointerUp);
    element.removeEventListener('pointercancel', onPointerCancel);
    element.removeEventListener('pointerleave', onPointerLeave);
  };
}
