import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/** 轨道中心。略低于立方体，使模型不会被底部工具栏遮挡。 */
export const ORBIT_TARGET = new THREE.Vector3(0, -0.42, 0);

const CAMERA_FOV = 40;                                        // 45 度视角
const BASE_POSITION = new THREE.Vector3(5.0, 4.25, 6.35);     // 预设视角
const BASE_OFFSET = BASE_POSITION.clone().sub(ORBIT_TARGET);  // 相对轨道中心的偏移
const BASE_DISTANCE = BASE_OFFSET.length();                   // 相对轨道中心的距离
const BASE_DIRECTION = BASE_OFFSET.clone().normalize();       // 相对轨道中心的朝向

/** 立方体周围必须保持可见的世界空间半宽。 */
const FIT_HALF_WIDTH = 2.35;

/** 使立方体保持在窄竖屏视口内的相机距离。 */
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
 * OrbitControls 可达到的最大距离。
 *
 * 通常是固定的 18 单位上限，但在极窄视口下，水平方向框住立方体所需的距离会超过它；
 * 若强行钳制，无论 `ensureCameraFits` 怎么做立方体都会被裁剪，因此该上限改为跟随取景需求，而不是与之对抗。
 */
export function maxOrbitDistance(aspect: number): number {
  return Math.max(18, framingDistance(aspect));
}

/**
 * 如果视口变得过窄、无法水平框住立方体，则将相机后拉。绝不会拉近，因此除非会裁剪模型，否则保留用户当前的距离。
 */
export function ensureCameraFits(camera: THREE.PerspectiveCamera, aspect: number): void {
  const offset = camera.position.clone().sub(ORBIT_TARGET);
  const distance = offset.length();
  const needed = framingDistance(aspect);
  if (distance >= needed) return;
  camera.position.copy(ORBIT_TARGET).addScaledVector(offset.normalize(), needed);
}

/** 预设视角相对轨道中心的偏移距离。 */
export const VIEW_PRESETS: Record<string, { label: string; offset: [number, number, number] }> = {
  iso: { label: '等轴', offset: [5.0, 4.67, 6.35] },
  front: { label: '正面', offset: [0.35, 0.95, 8.55] },
  top: { label: '俯视', offset: [0.45, 8.3, 2.25] },
};

/**
 * 平滑地将相机移动到预设位置。补间期间 OrbitControls 仍掌控相机（它会从当前位置重新计算），
 * 因此每帧都需要直接写入位置，而不是把控制权交出去。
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
   * 停止补间。默认直接跳到目标位置（此时有别的逻辑接管，例如对比模式下的拉远）；
   * 当用户自己打断移动时传入 `snap = false`，这样他们的拖拽会从当前视角开始。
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
  // 足以满足竖屏取景（320 px 宽）和对比模式拉远；当极窄视口需要更远距离时会
  // 进一步提高。
  controls.maxDistance = maxOrbitDistance(camera.aspect);
  controls.minPolarAngle = 0.18;
  controls.maxPolarAngle = Math.PI - 0.18;

  // 左键留给立方体：拖拽贴纸会转动一层。视角改用右键旋转，这样两种手势永远
  // 不会争抢同一输入。
  controls.mouseButtons = {
    LEFT: null,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.ROTATE,
  };

  // OrbitControls 启用时本就会屏蔽右键菜单，但它在层拖拽期间会禁用自身；
  // 因此无论如何都保持菜单屏蔽。
  element.addEventListener('contextmenu', (event) => event.preventDefault());

  // 将轨道中心偏置到立方体下方，使模型位于底部工具栏上方，而不是藏在它后面。
  controls.target.copy(ORBIT_TARGET);
  controls.update();

  return controls;
}
