/**
 * Drag-to-slice pointer binding for N x N cubes.
 *
 * Mirrors `dragTurn4` and adds the 3x3-style screen fallback for a fixed face
 * centre on an odd cube: such a grab turns the outer face rather than a slice
 * through the middle layer.
 */
import * as THREE from 'three';
import type { CubeNState, MoveN } from '../cubeN/CubeNState.ts';
import type { CubeNView } from '../cubeN/CubeNView.ts';
import { cubieHalfForN, viewPositionN } from '../cubeN/CubieN.ts';
import {
  isFixedCenterN,
  nearestStickerN,
  resolveSliceTurnN,
} from '../cubeN/turnPickN.ts';
import {
  classifyDragSign,
  facePlaneBasis,
  resolveCentreGrab,
} from '../cube/turnPick.ts';
import { matVec, type Vec3 } from '../cube/math.ts';

const THRESHOLD_PX = 12;
const HOVER_RECHECK_PX = 6;
const DECISIVE_AXIS_RATIO = 0.22;

export interface DragTurnNConfig {
  element: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  controls: { enabled: boolean };
  state: CubeNState;
  view: CubeNView;
  onMove: (move: MoveN) => void;
  blocked: () => boolean;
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
  normal: Vec3;
  screenBasis: { toward: [number, number]; side: [number, number] } | null;
}

export function bindDragTurnN(config: DragTurnNConfig): () => void {
  const { element, camera, state, view } = config;
  const n = state.n;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  let grab: Grab | null = null;
  let controlsWereEnabled = true;
  let lastHoverX = Number.NaN;
  let lastHoverY = Number.NaN;

  const projectAxis = (origin: THREE.Vector3, axis: Vec3): [number, number] => {
    const rect = element.getBoundingClientRect();
    const from = origin.clone().project(camera);
    const to = origin
      .clone()
      .addScaledVector(new THREE.Vector3(axis[0], axis[1], axis[2]), 0.5)
      .project(camera);
    return [(to.x - from.x) * rect.width * 0.5, -(to.y - from.y) * rect.height * 0.5];
  };

  type Picked = Omit<Grab, 'pointerId' | 'thresholdPx'>;

  const pickAt = (clientX: number, clientY: number): Picked | null => {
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
    let localNormal = nearest.object.userData.localNormal as Vec3 | undefined;
    if (!localNormal) {
      const origin = viewPositionN(cubie.pos, n, view.explode);
      const rel: Vec3 = [
        nearest.point.x - origin.x,
        nearest.point.y - origin.y,
        nearest.point.z - origin.z,
      ];
      const localPoint: Vec3 = [
        cubie.rot[0] * rel[0] + cubie.rot[3] * rel[1] + cubie.rot[6] * rel[2],
        cubie.rot[1] * rel[0] + cubie.rot[4] * rel[1] + cubie.rot[7] * rel[2],
        cubie.rot[2] * rel[0] + cubie.rot[5] * rel[1] + cubie.rot[8] * rel[2],
      ];
      localNormal = nearestStickerN(n, cubie, localPoint, rayDir, cubieHalfForN(n)) ?? undefined;
    }
    if (!localNormal) return null;

    const normal = matVec(cubie.rot, localNormal);
    const point = nearest.point.clone();
    const cameraUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const basis = facePlaneBasis(
      normal,
      [camera.position.x - point.x, camera.position.y - point.y, camera.position.z - point.z],
      [cameraUp.x, cameraUp.y, cameraUp.z],
    );

    return {
      startX: clientX,
      startY: clientY,
      cubieIndex: index,
      localNormal,
      point,
      normal,
      screenBasis: basis
        ? { toward: projectAxis(point, basis.toward), side: projectAxis(point, basis.side) }
        : null,
    };
  };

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

  const centreMove = (current: Grab, clientX: number, clientY: number): MoveN | null => {
    const cubie = state.cubies[current.cubieIndex];
    if (!cubie || !current.screenBasis) return null;
    const sign = classifyDragSign(
      [clientX - current.startX, clientY - current.startY],
      current.screenBasis.toward,
      current.screenBasis.side,
    );
    const resolved = resolveCentreGrab(cubie.rot, current.localNormal, sign);
    if (!resolved) return null;
    return { face: resolved.move.face, slice: 'outer', turns: resolved.move.turns };
  };

  const tryResolve = (
    current: Grab,
    clientX: number,
    clientY: number,
    decisive: boolean,
  ): MoveN | null => {
    const cubie = state.cubies[current.cubieIndex];
    if (!cubie) return null;
    if (isFixedCenterN(cubie, state.max)) return centreMove(current, clientX, clientY);

    const dir = dragDirection(current, clientX, clientY);
    if (!dir) return null;

    if (decisive) {
      const normalAxis = Math.abs(current.normal[0]) > 0.5 ? 0 : Math.abs(current.normal[1]) > 0.5 ? 1 : 2;
      const inPlane = ([0, 1, 2] as const).filter((a) => a !== normalAxis);
      const a = Math.abs(dir[inPlane[0]]);
      const b = Math.abs(dir[inPlane[1]]);
      const sum = a + b;
      const dominance = sum > 1e-9 ? Math.abs(a - b) / sum : 0;
      if (dominance < DECISIVE_AXIS_RATIO) return null;
    }

    const hit: Vec3 = [current.point.x, current.point.y, current.point.z];
    return resolveSliceTurnN(state, current.cubieIndex, current.localNormal, hit, dir)?.move ?? null;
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
    if (event.pointerType === 'touch' && grab && event.pointerId !== grab.pointerId) {
      release();
      return;
    }
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (event.button !== 0 || !event.isPrimary || config.blocked()) return;
    if (grab) return;

    const picked = pickAt(event.clientX, event.clientY);
    if (!picked) return;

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
    const distance = Math.hypot(event.clientX - grab.startX, event.clientY - grab.startY);
    const move =
      distance >= grab.thresholdPx
        ? tryResolve(grab, event.clientX, event.clientY, false)
        : null;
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
