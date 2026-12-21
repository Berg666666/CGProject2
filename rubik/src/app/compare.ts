/**
 * 同一打乱下两个解法的并排播放。
 *
 * 两个魔方位于同一场景中，各有自己的状态和动画器。它们通过剪裁矩形分别
 * 渲染到左半和右半，一次只显示一个，因此每个都是从正面观看，
 * 而不是带透视倾斜。
 *
 * 对魔方实现（state / view / animator）参数化，因此 3x3、4x4 和 5x5
 * 共享同一套播放、进度和渲染逻辑。
 */
import * as THREE from 'three';
import { ORBIT_TARGET } from '../scene/camera.ts';

/** 每个对比半区需在其魔方周围显示的世界半宽。 */
const COMPARE_HALF_WIDTH = 2.35;

export interface CompareStateLike<StateT, MoveT> {
  copyFrom(other: StateT): void;
  applyMoves(moves: readonly MoveT[]): void;
  toFacelets(): string;
}

export interface CompareViewLike {
  group: THREE.Object3D;
  sync(): void;
}

export interface CompareAnimatorLike<MoveT> {
  speed: number;
  readonly isBusy: boolean;
  cancel(): void;
  update(deltaSeconds: number): void;
  enqueueMoves(moves: readonly MoveT[]): void;
}

export interface CompareCubeLike<StateT extends CompareStateLike<StateT, MoveT>, MoveT> {
  state: StateT;
  view: CompareViewLike;
  animator: CompareAnimatorLike<MoveT>;
}

export type CompareCubeFactory<StateT extends CompareStateLike<StateT, MoveT>, MoveT> = (
  scene: THREE.Scene,
  onTurnApplied: () => void,
) => CompareCubeLike<StateT, MoveT>;

export interface ComparePlan<StateT, MoveT> {
  name: string;
  detail: string;
  /** 解法开始时的状态。 */
  from: StateT;
  moves: MoveT[];
}

export interface CompareSideProgress {
  name: string;
  detail: string;
  cursor: number;
  total: number;
  /** 当前 facelet 串，供测试使用：两侧必须显示相同的起始状态。 */
  facelets: string;
}

class Side<StateT extends CompareStateLike<StateT, MoveT>, MoveT> {
  readonly cube: CompareCubeLike<StateT, MoveT>;

  name = '';
  detail = '';
  moves: MoveT[] = [];
  cursor = 0;

  constructor(scene: THREE.Scene, factory: CompareCubeFactory<StateT, MoveT>) {
    this.cube = factory(scene, () => {
      this.cursor++;
    });
    this.cube.view.group.visible = false;
  }

  prepare(plan: ComparePlan<StateT, MoveT>, speed: number): void {
    this.cube.animator.cancel();
    this.cube.state.copyFrom(plan.from);
    this.cube.view.sync();

    this.name = plan.name;
    this.detail = plan.detail;
    this.moves = plan.moves;
    this.cursor = 0;

    this.cube.animator.speed = speed;
    this.cube.view.group.visible = true;
    this.cube.animator.enqueueMoves(plan.moves);
  }

  get progress(): CompareSideProgress {
    return {
      name: this.name,
      detail: this.detail,
      cursor: this.cursor,
      total: this.moves.length,
      facelets: this.cube.state.toFacelets(),
    };
  }

  get done(): boolean {
    return this.cursor >= this.moves.length && !this.cube.animator.isBusy;
  }

  /** 立即应用所有剩余转动，用于“跳到末尾”控件。 */
  skipToEnd(): void {
    if (this.cursor >= this.moves.length && !this.cube.animator.isBusy) return;
    this.cube.animator.cancel();
    this.cube.state.applyMoves(this.moves.slice(this.cursor));
    this.cursor = this.moves.length;
    this.cube.view.sync();
  }
}

export class Comparison<StateT extends CompareStateLike<StateT, MoveT>, MoveT> {
  private readonly scene: THREE.Scene;
  private readonly primary: THREE.Object3D;
  private readonly left: Side<StateT, MoveT>;
  private readonly right: Side<StateT, MoveT>;
  private running = false;

  constructor(
    scene: THREE.Scene,
    primary: THREE.Object3D,
    factory: CompareCubeFactory<StateT, MoveT>,
  ) {
    this.scene = scene;
    this.primary = primary;
    this.left = new Side(scene, factory);
    this.right = new Side(scene, factory);
  }

  get active(): boolean {
    return this.running;
  }

  start(leftPlan: ComparePlan<StateT, MoveT>, rightPlan: ComparePlan<StateT, MoveT>, speed: number): void {
    this.primary.visible = false;
    this.left.prepare(leftPlan, speed);
    this.right.prepare(rightPlan, speed);
    this.running = true;
  }

  stop(): void {
    this.running = false;
    this.left.cube.animator.cancel();
    this.right.cube.animator.cancel();
    this.left.cube.view.group.visible = false;
    this.right.cube.view.group.visible = false;
    this.primary.visible = true;
  }

  get progress(): { left: CompareSideProgress; right: CompareSideProgress } {
    return { left: this.left.progress, right: this.right.progress };
  }

  /** 向两侧写入新速度；正在进行的转动会在下一帧采用它。 */
  setSpeed(speed: number): void {
    this.left.cube.animator.speed = speed;
    this.right.cube.animator.speed = speed;
  }

  get finished(): boolean {
    return this.left.done && this.right.done;
  }

  skipToEnd(): void {
    if (!this.running) return;
    this.left.skipToEnd();
    this.right.skipToEnd();
  }

  update(delta: number): void {
    if (!this.running) return;
    this.left.cube.animator.update(delta);
    this.right.cube.animator.update(delta);
  }

  /**
   * 使用剪裁矩形绘制两半。
   *
   * `width`/`height` 使用当前目标下 `renderer.setViewport` 所期望的单位：
   * 对 canvas 是 CSS 像素，对 `postfx` 渲染到离屏 HDR 目标时是目标像素。
   *
   * 渲染到渲染目标（后处理路径）时，半区矩形写入目标自己的
   * `viewport` / `scissor` / `scissorTest` 字段，而不是 `renderer.setViewport`：
   * three.js 的阴影贴图通道会重置 GL 剪裁状态并恢复当前绑定目标保存的视口，
   * 因此只在 renderer 上设置的视口状态会在帧中途丢失，
   * 第二半的清除会擦掉第一半。
   */
  render(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    width = renderer.domElement.clientWidth,
    height = renderer.domElement.clientHeight,
  ): void {
    if (!this.running) return;

    const target = renderer.getRenderTarget();
    const savedViewport = target ? target.viewport.clone() : null;
    const savedScissor = target ? target.scissor.clone() : null;
    const savedScissorTest = target ? target.scissorTest : false;

    const half = Math.floor(width / 2);

    const aspect = camera.aspect;
    const fov = camera.fov;
    const halfAspect = half / Math.max(1, height);
    camera.aspect = halfAspect;

    // 在竖屏手机上，每个半区非常窄。只把 FOV 增大到刚好能让魔方留在半区内，
    // 可以避免它被裁到屏幕外；在桌面上所需的 FOV 低于基准值，因此不会有任何变化。
    const distance = camera.position.distanceTo(ORBIT_TARGET);
    const neededTan = COMPARE_HALF_WIDTH / Math.max(0.001, distance * halfAspect);
    const neededFov = 2 * Math.atan(neededTan) * (180 / Math.PI);
    if (neededFov > camera.fov) camera.fov = Math.min(100, neededFov);
    camera.updateProjectionMatrix();

    const drawHalf = (x: number, w: number, leftVisible: boolean): void => {
      if (target) {
        target.viewport.set(x, 0, w, height);
        target.scissor.set(x, 0, w, height);
        target.scissorTest = true;
        renderer.setRenderTarget(target);
      } else {
        renderer.setScissorTest(true);
        renderer.setViewport(x, 0, w, height);
        renderer.setScissor(x, 0, w, height);
      }
      this.left.cube.view.group.visible = leftVisible;
      this.right.cube.view.group.visible = !leftVisible;
      renderer.render(this.scene, camera);
    };

    drawHalf(0, half, true);
    drawHalf(half, width - half, false);

    if (target && savedViewport && savedScissor) {
      target.viewport.copy(savedViewport);
      target.scissor.copy(savedScissor);
      target.scissorTest = savedScissorTest;
      renderer.setRenderTarget(target);
    } else {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
    }

    camera.aspect = aspect;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}
