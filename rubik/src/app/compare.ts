/**
 * Side-by-side playback of two solutions from the same scramble.
 *
 * Two cubes live in the same scene with their own state and animator. They are
 * rendered into the left and right halves with a scissor rectangle, one visible
 * at a time, so each is seen head-on instead of at a perspective slant.
 *
 * Parameterised over the cube implementation (state / view / animator), so
 * 3x3, 4x4 and 5x5 share the same playback, progress and rendering logic.
 */
import * as THREE from 'three';
import { ORBIT_TARGET } from '../scene/camera.ts';

/** World half-width each comparison half has to show around its cube. */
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
  /** State the solution starts from. */
  from: StateT;
  moves: MoveT[];
}

export interface CompareSideProgress {
  name: string;
  detail: string;
  cursor: number;
  total: number;
  /** Current facelets, for tests: both sides must show the same start state. */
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

  /** Applies every remaining move immediately, for the "jump to end" control. */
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

  /** Writes a new speed to both sides; the turn in flight picks it up next frame. */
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
   * Draws both halves with scissor rectangles.
   *
   * `width`/`height` are in the units `renderer.setViewport` expects for the
   * current target: CSS pixels for the canvas, target pixels when `postfx`
   * renders into an offscreen HDR target.
   *
   * When rendering into a render target (the post-processing path) the half
   * rectangles go into the target's own `viewport` / `scissor` / `scissorTest`
   * fields instead of `renderer.setViewport`: three's shadow-map pass resets
   * the GL scissor state and restores the bound target's stored viewport, so
   * viewport state set only on the renderer would be lost mid-frame and the
   * second half's clear would wipe the first half.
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

    // On a portrait phone each half is very narrow. Widening the FOV just
    // enough to keep the cube inside the half avoids clipping it off-screen;
    // on desktop the required FOV is below the base value and nothing changes.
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
