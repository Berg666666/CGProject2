/**
 * Side-by-side playback of two solutions from the same scramble.
 *
 * Two cubes live in the same scene with their own state and animator. They are
 * rendered into the left and right halves with a scissor rectangle, one visible
 * at a time, so each is seen head-on instead of at a perspective slant.
 */
import * as THREE from 'three';
import { CubeState, type Move } from '../cube/CubeState.ts';
import { CubeView } from '../cube/CubeView.ts';
import { TurnAnimator } from '../cube/TurnAnimator.ts';
import { ORBIT_TARGET } from '../scene/camera.ts';

/** World half-width each comparison half has to show around its cube. */
const COMPARE_HALF_WIDTH = 2.35;

export interface SidePlan {
  name: string;
  detail: string;
  /** State the solution starts from. */
  from: CubeState;
  moves: Move[];
}

export interface SideProgress {
  name: string;
  detail: string;
  cursor: number;
  total: number;
  /** Current facelets, for tests: both sides must show the same start state. */
  facelets: string;
}

class Side {
  readonly state = new CubeState();
  readonly view: CubeView;
  readonly animator: TurnAnimator;

  name = '';
  detail = '';
  moves: Move[] = [];
  cursor = 0;

  constructor(scene: THREE.Scene) {
    this.view = new CubeView(this.state);
    this.animator = new TurnAnimator(this.state, this.view);
    this.view.group.visible = false;
    scene.add(this.view.group);

    this.animator.onTurnApplied = () => {
      this.cursor++;
    };
  }

  prepare(plan: SidePlan, speed: number): void {
    this.animator.cancel();
    this.state.copyFrom(plan.from);
    this.view.sync();

    this.name = plan.name;
    this.detail = plan.detail;
    this.moves = plan.moves;
    this.cursor = 0;

    this.animator.speed = speed;
    this.view.group.visible = true;
    this.animator.enqueueMoves(plan.moves);
  }

  get progress(): SideProgress {
    return {
      name: this.name,
      detail: this.detail,
      cursor: this.cursor,
      total: this.moves.length,
      facelets: this.state.toFacelets(),
    };
  }

  get done(): boolean {
    return this.cursor >= this.moves.length && !this.animator.isBusy;
  }

  /** Applies every remaining move immediately, for the "jump to end" control. */
  skipToEnd(): void {
    if (this.cursor >= this.moves.length && !this.animator.isBusy) return;
    this.animator.cancel();
    this.state.applyMoves(this.moves.slice(this.cursor));
    this.cursor = this.moves.length;
    this.view.sync();
  }
}

export class Comparison {
  private readonly scene: THREE.Scene;
  private readonly primary: THREE.Object3D;
  private readonly left: Side;
  private readonly right: Side;
  private running = false;

  constructor(scene: THREE.Scene, primary: THREE.Object3D) {
    this.scene = scene;
    this.primary = primary;
    this.left = new Side(scene);
    this.right = new Side(scene);
  }

  get active(): boolean {
    return this.running;
  }

  start(leftPlan: SidePlan, rightPlan: SidePlan, speed: number): void {
    this.primary.visible = false;
    this.left.prepare(leftPlan, speed);
    this.right.prepare(rightPlan, speed);
    this.running = true;
  }

  stop(): void {
    this.running = false;
    this.left.animator.cancel();
    this.right.animator.cancel();
    this.left.view.group.visible = false;
    this.right.view.group.visible = false;
    this.primary.visible = true;
  }

  get progress(): { left: SideProgress; right: SideProgress } {
    return { left: this.left.progress, right: this.right.progress };
  }

  /**
   * Applies a new speed to both sides without restarting them.
   *
   * Each side already scales its own animator by the multiplier, so this only
   * writes the value; the turn in flight picks it up on its next frame.
   */
  setSpeed(speed: number): void {
    this.left.animator.speed = speed;
    this.right.animator.speed = speed;
  }

  get finished(): boolean {
    return this.left.done && this.right.done;
  }

  /** Skips both sides to the solved state without waiting for the remaining replay. */
  skipToEnd(): void {
    if (!this.running) return;
    this.left.skipToEnd();
    this.right.skipToEnd();
  }

  update(delta: number): void {
    if (!this.running) return;
    this.left.animator.update(delta);
    this.right.animator.update(delta);
  }

  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    if (!this.running) return;

    const width = renderer.domElement.clientWidth;
    const height = renderer.domElement.clientHeight;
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

    renderer.setScissorTest(true);

    renderer.setViewport(0, 0, half, height);
    renderer.setScissor(0, 0, half, height);
    this.left.view.group.visible = true;
    this.right.view.group.visible = false;
    renderer.render(this.scene, camera);

    renderer.setViewport(half, 0, width - half, height);
    renderer.setScissor(half, 0, width - half, height);
    this.left.view.group.visible = false;
    this.right.view.group.visible = true;
    renderer.render(this.scene, camera);

    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);

    camera.aspect = aspect;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}
