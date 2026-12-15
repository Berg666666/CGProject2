/**
 * Drag-to-slice pointer binding for the 4x4 cube.
 *
 * Left-dragging a sticker picks a row/column slice from the drag direction
 * (see `cube4/turnPick4.ts`); right-dragging still orbits the camera because
 * OrbitControls' left button is disabled. The pointerdown listener sits on
 * `window` in the capture phase, matching the 3x3 binding, so OrbitControls
 * never sees a press that starts on the cube.
 */
import * as THREE from 'three';
import type { Cube4State, Move4 } from '../cube4/Cube4State.ts';
import type { Cube4View } from '../cube4/Cube4View.ts';
import { homeNormals4 } from '../cube4/Cube4State.ts';
import { resolveSliceTurn4 } from '../cube4/turnPick4.ts';
import { matVec, type Vec3 } from '../cube/math.ts';

const THRESHOLD_PX = 12;
const DECISIVE_AXIS_RATIO = 0.22;

export interface DragTurn4Config {
  element: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  controls: { enabled: boolean };
  state: Cube4State;
  view: Cube4View;
  onMove: (move: Move4) => void;
  blocked: () => boolean;
}

interface Grab {
  pointerId: number;
  startX: number;
  startY: number;
  cubieIndex: number;
  localNormal: Vec3;
  point: THREE.Vector3;
  /** World normal of the grabbed face, cached for ray-plane intersection. */
  normal: Vec3;
}

export function bindDragTurn4(config: DragTurn4Config): () => void {
  const { element, camera, state, view } = config;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  let grab: Grab | null = null;
  let controlsWereEnabled = true;
  let lastHoverX = Number.NaN;
  let lastHoverY = Number.NaN;

  const visibleNormalForBody = (
    cubie: Cube4State['cubies'][number],
    rayDir: Vec3,
  ): Vec3 | null => {
    let best: Vec3 | null = null;
    let bestDot = -Infinity;
    for (const n of homeNormals4(cubie.home)) {
      const world = matVec(cubie.rot, n);
      const facing = -(world[0] * rayDir[0] + world[1] * rayDir[1] + world[2] * rayDir[2]);
      if (facing > bestDot) {
        bestDot = facing;
        best = n;
      }
    }
    return bestDot > 0.05 ? best : null;
  };

  const pickAt = (clientX: number, clientY: number): Grab | null => {
    const rect = element.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(view.group, true);
    const nearest = hits[0];
    if (!nearest) return null;

    const index = nearest.object.userData.cubieIndex;
    if (typeof index !== 'number') return null;
    const cubie = state.cubies[index];
    if (!cubie) return null;

    const rayDir: Vec3 = [
      raycaster.ray.direction.x,
      raycaster.ray.direction.y,
      raycaster.ray.direction.z,
    ];
    const localNormal =
      (nearest.object.userData.localNormal as Vec3 | undefined) ??
      visibleNormalForBody(cubie, rayDir);
    if (!localNormal) return null;

    const normal = matVec(cubie.rot, localNormal);
    const point = nearest.point.clone();
    return {
      pointerId: -1,
      startX: clientX,
      startY: clientY,
      cubieIndex: index,
      localNormal,
      point,
      normal,
    };
  };

  /** Drag displacement in world space, intersected with the grabbed face plane. */
  const dragDirection = (current: Grab, clientX: number, clientY: number): Vec3 | null => {
    const rect = element.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    const ray = raycaster.ray;
    const normalVec = new THREE.Vector3(current.normal[0], current.normal[1], current.normal[2]);
    const facing = ray.direction.dot(normalVec);
    if (Math.abs(facing) < 1e-3) return null;
    const toPlane = normalVec.dot(new THREE.Vector3().subVectors(current.point, ray.origin));
    const distance = toPlane / facing;
    if (!Number.isFinite(distance) || distance <= 0) return null;
    const moved = ray.origin.clone().addScaledVector(ray.direction, distance).sub(current.point);
    if (moved.lengthSq() < 1e-9) return null;
    return [moved.x, moved.y, moved.z];
  };

  const tryResolve = (current: Grab, clientX: number, clientY: number, decisive: boolean): Move4 | null => {
    const dir = dragDirection(current, clientX, clientY);
    if (!dir) return null;

    if (decisive) {
      // A diagonal drag is ambiguous about which in-plane axis to turn; wait
      // for a clearer sample instead of flickering between two slices.
      const normalAxis = Math.abs(current.normal[0]) > 0.5 ? 0 : Math.abs(current.normal[1]) > 0.5 ? 1 : 2;
      const inPlane = ([0, 1, 2] as const).filter((a) => a !== normalAxis);
      const a = Math.abs(dir[inPlane[0]]);
      const b = Math.abs(dir[inPlane[1]]);
      const sum = a + b;
      const dominance = sum > 1e-9 ? Math.abs(a - b) / sum : 0;
      if (dominance < DECISIVE_AXIS_RATIO) return null;
    }

    const hit: Vec3 = [current.point.x, current.point.y, current.point.z];
    return resolveSliceTurn4(state, current.cubieIndex, current.localNormal, hit, dir)?.move ?? null;
  };

  const release = () => {
    if (!grab) return;
    if (element.hasPointerCapture(grab.pointerId)) element.releasePointerCapture(grab.pointerId);
    grab = null;
    config.controls.enabled = controlsWereEnabled;
    element.style.cursor = '';
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.target !== element) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (event.button !== 0 || !event.isPrimary || config.blocked()) return;
    if (grab) return;

    const picked = pickAt(event.clientX, event.clientY);
    if (!picked) return;

    event.stopPropagation();
    grab = { ...picked, pointerId: event.pointerId };
    controlsWereEnabled = config.controls.enabled;
    config.controls.enabled = false;
    element.setPointerCapture(event.pointerId);
    element.style.cursor = 'grabbing';
    event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!grab) {
      if (event.pointerType !== 'mouse' || config.blocked()) return;
      const moved = Math.hypot(event.clientX - lastHoverX, event.clientY - lastHoverY);
      if (moved < 6) return;
      lastHoverX = event.clientX;
      lastHoverY = event.clientY;
      const picked = pickAt(event.clientX, event.clientY);
      element.style.cursor = picked ? 'grab' : '';
      return;
    }
    if (event.pointerId !== grab.pointerId) return;

    const distance = Math.hypot(event.clientX - grab.startX, event.clientY - grab.startY);
    if (distance < THRESHOLD_PX) return;

    const move = tryResolve(grab, event.clientX, event.clientY, true);
    if (!move) return;

    release();
    config.onMove(move);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!grab || event.pointerId !== grab.pointerId) return;
    const distance = Math.hypot(event.clientX - grab.startX, event.clientY - grab.startY);
    const move =
      distance >= THRESHOLD_PX
        ? tryResolve(grab, event.clientX, event.clientY, false)
        : null;
    release();
    if (move) config.onMove(move);
  };

  const onPointerLeave = () => {
    if (!grab) element.style.cursor = '';
  };

  window.addEventListener('pointerdown', onPointerDown, true);
  element.addEventListener('pointermove', onPointerMove);
  element.addEventListener('pointerup', onPointerUp);
  element.addEventListener('pointercancel', onPointerUp);
  element.addEventListener('pointerleave', onPointerLeave);

  return () => {
    release();
    window.removeEventListener('pointerdown', onPointerDown, true);
    element.removeEventListener('pointermove', onPointerMove);
    element.removeEventListener('pointerup', onPointerUp);
    element.removeEventListener('pointercancel', onPointerUp);
    element.removeEventListener('pointerleave', onPointerLeave);
  };
}
