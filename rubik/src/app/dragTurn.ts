/**
 * Drag a sticker to turn its layer.
 *
 * The left button is reserved for the cube: dragging a sticker turns a layer,
 * dragging anywhere else does nothing. The view is orbited with the right
 * button (set up in `createControls`), so the two gestures cannot fight.
 *
 * The pointerdown listener sits on `window` in the capture phase: it has to run
 * before OrbitControls' own listener on the canvas, otherwise the orbit would
 * start on the same press and the camera would swing while the layer turns.
 */
import * as THREE from 'three';
import type { CubeState, Move } from '../cube/CubeState.ts';
import type { CubeView } from '../cube/CubeView.ts';
import { matVec, type Vec3 } from '../cube/math.ts';
import { MIN_GRAB_RADIUS, resolveDragTurn } from '../cube/turnPick.ts';

const THRESHOLD_PX = 12;
const HOVER_RECHECK_PX = 6;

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
}

interface Grab {
  pointerId: number;
  startX: number;
  startY: number;
  cubieIndex: number;
  localNormal: Vec3;
  point: THREE.Vector3;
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
  const pickAt = (clientX: number, clientY: number): Grab | null => {
    const rect = element.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );

    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(view.group, true);

    for (const hit of hits) {
      const data = hit.object.userData;
      if (typeof data.cubieIndex !== 'number' || !data.localNormal) continue;
      return {
        pointerId: -1,
        startX: clientX,
        startY: clientY,
        cubieIndex: data.cubieIndex,
        localNormal: data.localNormal as Vec3,
        point: hit.point.clone(),
      };
    }
    return null;
  };

  /**
   * Screen-space drag, expressed in the plane of the grabbed face.
   *
   * The camera's right/up vectors are projected onto that plane so that "drag
   * right" means "right as seen on this face", regardless of the view angle.
   */
  const dragDirection = (current: Grab, dx: number, dy: number): Vec3 | null => {
    const cubie = state.cubies[current.cubieIndex];
    if (!cubie) return null;

    const n = matVec(cubie.rot, current.localNormal);
    const normal = new THREE.Vector3(n[0], n[1], n[2]);

    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);

    const r = right.addScaledVector(normal, -right.dot(normal));
    const u = up.addScaledVector(normal, -up.dot(normal));
    if (r.lengthSq() < 1e-6 || u.lengthSq() < 1e-6) return null;

    const d = r.normalize().multiplyScalar(dx).addScaledVector(u.normalize(), -dy);
    if (d.lengthSq() < 1e-9) return null;

    return [d.x, d.y, d.z];
  };

  /**
   * Grab point handed to the geometry solver.
   *
   * A face centre sits on the rotation axis, so a drag started there has no
   * defined rotation sense. Substitute a point the same distance out from the
   * axis in the direction of the viewer: the layer then turns as if the near
   * edge were dragged, which is what "follow my finger" means when the finger
   * is on the axis.
   */
  const solvePoint = (current: Grab): Vec3 => {
    const cubie = state.cubies[current.cubieIndex];
    if (!cubie) return [current.point.x, current.point.y, current.point.z];

    const n = matVec(cubie.rot, current.localNormal);
    const p = current.point;
    const along = p.x * n[0] + p.y * n[1] + p.z * n[2];
    const radial: Vec3 = [p.x - n[0] * along, p.y - n[1] * along, p.z - n[2] * along];
    if (Math.hypot(radial[0], radial[1], radial[2]) >= MIN_GRAB_RADIUS) {
      return [p.x, p.y, p.z];
    }

    const toCamera = new THREE.Vector3().subVectors(camera.position, p);
    const normal = new THREE.Vector3(n[0], n[1], n[2]);
    toCamera.addScaledVector(normal, -toCamera.dot(normal));
    if (toCamera.lengthSq() < 1e-6) {
      toCamera.setFromMatrixColumn(camera.matrixWorld, 1);
      toCamera.addScaledVector(normal, -toCamera.dot(normal));
    }
    if (toCamera.lengthSq() < 1e-6) return [p.x, p.y, p.z];
    toCamera.normalize().multiplyScalar(MIN_GRAB_RADIUS * 1.5);

    return [
      n[0] * along + toCamera.x,
      n[1] * along + toCamera.y,
      n[2] * along + toCamera.z,
    ];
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
    if (event.button !== 0 || !event.isPrimary || config.blocked()) return;
    if (grab) return;

    const picked = pickAt(event.clientX, event.clientY);
    if (!picked) return;

    // Claim the gesture before OrbitControls sees it.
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
      // Hover affordance, re-checked only once the pointer has moved far enough
      // to possibly change the answer.
      if (event.pointerType !== 'mouse' || config.blocked()) return;
      const moved = Math.hypot(event.clientX - lastHoverX, event.clientY - lastHoverY);
      if (moved < HOVER_RECHECK_PX) return;
      lastHoverX = event.clientX;
      lastHoverY = event.clientY;
      element.style.cursor = pickAt(event.clientX, event.clientY) ? 'grab' : '';
      return;
    }

    if (event.pointerId !== grab.pointerId) return;

    const dx = event.clientX - grab.startX;
    const dy = event.clientY - grab.startY;
    if (Math.hypot(dx, dy) < THRESHOLD_PX) return;

    const direction = dragDirection(grab, dx, dy);
    const point = solvePoint(grab);
    const resolved = direction
      ? resolveDragTurn(state, grab.cubieIndex, grab.localNormal, point, direction)
      : null;

    release();
    if (resolved) config.onMove(resolved.move);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (grab && event.pointerId === grab.pointerId) release();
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
