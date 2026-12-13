import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export function createCamera(aspect: number): THREE.PerspectiveCamera {  const camera = new THREE.PerspectiveCamera(40, aspect, 0.1, 120);
  camera.position.set(5.0, 4.25, 6.35);
  return camera;
}

/** Orbit centre. Kept slightly below the cube so the model clears the dock. */
export const ORBIT_TARGET = new THREE.Vector3(0, -0.42, 0);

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
  }

  update(camera: THREE.PerspectiveCamera, deltaSeconds: number): void {
    if (!this.active) return;

    this.elapsed += deltaSeconds * 1000;
    const t = Math.min(1, this.elapsed / this.duration);
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    camera.position.lerpVectors(this.from, this.to, eased);

    if (t >= 1) this.duration = 0;
  }

  /** Snaps when something else takes over, e.g. a compare-mode widen. */
  cancel(camera: THREE.PerspectiveCamera): void {
    if (this.active) camera.position.copy(this.to);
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
  controls.maxDistance = 16;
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
