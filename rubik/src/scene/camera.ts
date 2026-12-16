import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/** Orbit centre. Kept slightly below the cube so the model clears the dock. */
export const ORBIT_TARGET = new THREE.Vector3(0, -0.42, 0);

const CAMERA_FOV = 40;
const BASE_POSITION = new THREE.Vector3(5.0, 4.25, 6.35);
const BASE_OFFSET = BASE_POSITION.clone().sub(ORBIT_TARGET);
const BASE_DISTANCE = BASE_OFFSET.length();
const BASE_DIRECTION = BASE_OFFSET.clone().normalize();

/** Half-width of world space that has to stay visible around the cube. */
const FIT_HALF_WIDTH = 2.35;

/** Distance that keeps the cube inside a narrow portrait viewport. */
export function framingDistance(aspect: number): number {
  const tanHalfV = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
  return FIT_HALF_WIDTH / (tanHalfV * Math.max(aspect, 0.05));
}

export function createCamera(aspect: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, aspect, 0.1, 120);
  const distance = Math.max(BASE_DISTANCE, framingDistance(aspect));
  camera.position.copy(ORBIT_TARGET).addScaledVector(BASE_DIRECTION, distance);
  return camera;
}

/**
 * Largest distance OrbitControls may reach.
 *
 * Usually the plain 18-unit limit, but on very narrow viewports the distance
 * needed to frame the cube horizontally exceeds it; clamping there would clip
 * the cube no matter what `ensureCameraFits` does, so the limit follows the
 * framing requirement instead of fighting it.
 */
export function maxOrbitDistance(aspect: number): number {
  return Math.max(18, framingDistance(aspect));
}

/**
 * Pulls the camera back if the viewport became too narrow to frame the cube
 * horizontally. Never zooms in, so the user's current distance is preserved
 * unless it would clip the model.
 */
export function ensureCameraFits(camera: THREE.PerspectiveCamera, aspect: number): void {
  const offset = camera.position.clone().sub(ORBIT_TARGET);
  const distance = offset.length();
  const needed = framingDistance(aspect);
  if (distance >= needed) return;
  camera.position.copy(ORBIT_TARGET).addScaledVector(offset.normalize(), needed);
}

/** Distances from the orbit centre for the preset views. */
export const VIEW_PRESETS: Record<string, { label: string; offset: [number, number, number] }> = {
  iso: { label: '等轴', offset: [5.0, 4.67, 6.35] },
  front: { label: '正面', offset: [0.35, 0.95, 8.55] },
  top: { label: '俯视', offset: [0.45, 8.3, 2.25] },
};

/**
 * Smoothly moves the camera to a preset. OrbitControls keeps ownership of the
 * camera during the tween (it recomputes from the current position), so the
 * position has to be written every frame rather than handed over.
 */
export class CameraTween {
  private from = new THREE.Vector3();
  private to = new THREE.Vector3();
  private elapsed = 0;
  private duration = 0;

  get active(): boolean {
    return this.duration > 0;
  }

  start(camera: THREE.PerspectiveCamera, target: THREE.Vector3, ms = 700): void {
    this.from.copy(camera.position);
    this.to.copy(target);
    this.elapsed = 0;
    this.duration = ms;
    if (ms <= 0) {
      camera.position.copy(target);
      this.duration = 0;
    }
  }

  update(camera: THREE.PerspectiveCamera, deltaSeconds: number): void {
    if (!this.active) return;

    this.elapsed += deltaSeconds * 1000;
    const t = Math.min(1, this.elapsed / this.duration);
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    camera.position.lerpVectors(this.from, this.to, eased);

    if (t >= 1) this.duration = 0;
  }

  /**
   * Stops the tween. By default it snaps to the destination (something else is
   * taking over, e.g. a compare-mode widen); pass `snap = false` when the user
   * interrupts the move themselves, so their drag starts from the current view.
   */
  cancel(camera: THREE.PerspectiveCamera, snap = true): void {
    if (snap && this.active) camera.position.copy(this.to);
    this.duration = 0;
  }

  get destination(): THREE.Vector3 {
    return this.to;
  }
}

export function createControls(camera: THREE.PerspectiveCamera, element: HTMLElement): OrbitControls {
  const controls = new OrbitControls(camera, element);

  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.rotateSpeed = 0.85;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 5;
  // Wide enough for portrait framing (320 px wide) and compare-mode zoom-out,
  // and raised further when an ultra-narrow viewport needs more distance.
  controls.maxDistance = maxOrbitDistance(camera.aspect);
  controls.minPolarAngle = 0.18;
  controls.maxPolarAngle = Math.PI - 0.18;

  // The left button belongs to the cube: dragging a sticker turns a layer. The
  // view is orbited with the right button instead, so the two gestures never
  // compete for the same input.
  controls.mouseButtons = {
    LEFT: null,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.ROTATE,
  };

  // OrbitControls already suppresses the context menu while it is enabled, but
  // it disables itself during a layer drag; keep the menu suppressed anyway.
  element.addEventListener('contextmenu', (event) => event.preventDefault());

  // Bias the orbit centre below the cube so the model sits above the dock
  // instead of hiding behind it.
  controls.target.copy(ORBIT_TARGET);
  controls.update();

  return controls;
}
