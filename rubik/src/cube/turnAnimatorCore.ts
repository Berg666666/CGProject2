import * as THREE from 'three';

const BASE_DURATION_MS = 190;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export interface AnimatorCubie {
  readonly pos: readonly [number, number, number];
}

export interface AnimatorState<TurnT, CubieT extends AnimatorCubie> {
  readonly cubies: readonly CubieT[];
  applyTurn(turn: TurnT): void;
}

export interface AnimatorView<CubieT> {
  sync(): void;
  objectFor(cubie: CubieT): THREE.Object3D;
}

export interface TurnAnimatorHooks<TurnT extends { turns: number; axis: 0 | 1 | 2 }, MoveT, CubieT> {
  moveToTurn(move: MoveT): TurnT;
  angleDegrees(turn: TurnT): number;
  inLayer(turn: TurnT, cubie: CubieT): boolean;
  sameLayer(a: TurnT, b: TurnT): boolean;
  withTurns(turn: TurnT, turns: 1 | 2 | 3): TurnT;
}

interface Target {
  object: THREE.Object3D;
  startPosition: THREE.Vector3;
  startQuaternion: THREE.Quaternion;
}

interface ActiveTurn<TurnT> {
  turn: TurnT;
  axis: THREE.Vector3;
  /** Angle the motion interpolates from, in radians; non-zero after an upgrade. */
  angleFrom: number;
  /** Angle it interpolates to, in radians. */
  angleTo: number;
  elapsed: number;
  /** Base duration at 1x; `speed` is applied when progress is evaluated. */
  duration: number;
  targets: Target[];
}

/**
 * Shared playback engine for the 3x3 and N x N animators.
 *
 * Each cubie of the turning layer is rotated around the world axis directly;
 * when the animation ends the logical state is updated and the view snaps onto
 * integer coordinates, so no drift can survive a turn. Size-specific layer
 * membership and angle conventions are injected through `hooks`.
 */
export class TurnAnimatorCore<
  TurnT extends { turns: number; axis: 0 | 1 | 2 },
  MoveT,
  CubieT extends AnimatorCubie,
  StateT extends AnimatorState<TurnT, CubieT>,
  ViewT extends AnimatorView<CubieT>,
> {
  private readonly state: StateT;
  private readonly view: ViewT;
  private readonly hooks: TurnAnimatorHooks<TurnT, MoveT, CubieT>;

  private readonly queue: { turn: TurnT; duration: number }[] = [];
  private active: ActiveTurn<TurnT> | null = null;

  /** Playback speed multiplier, applied when a turn starts. */
  speed = 1;

  onTurnApplied: ((turn: TurnT) => void) | null = null;
  onIdle: (() => void) | null = null;

  constructor(state: StateT, view: ViewT, hooks: TurnAnimatorHooks<TurnT, MoveT, CubieT>) {
    this.state = state;
    this.view = view;
    this.hooks = hooks;
  }

  get isBusy(): boolean {
    return this.active !== null || this.queue.length > 0;
  }

  enqueue(turn: TurnT, options: { instant?: boolean } = {}): void {
    const quarterTurns = Math.abs(turn.turns);
    const duration = options.instant ? 0 : BASE_DURATION_MS * (quarterTurns === 2 ? 1.45 : 1);
    this.queue.push({ turn, duration });
  }

  enqueueMove(move: MoveT, options: { instant?: boolean } = {}): void {
    this.enqueue(this.hooks.moveToTurn(move), options);
  }

  enqueueMoves(moves: readonly MoveT[], options: { instant?: boolean } = {}): void {
    for (const move of moves) this.enqueueMove(move, options);
  }

  /** Drops everything that has not started yet. */
  clearQueue(): void {
    this.queue.length = 0;
  }

  /** Aborts the current animation and resets visuals from the logical state. */
  cancel(): void {
    this.queue.length = 0;
    this.active = null;
    this.view.sync();
  }

  update(deltaSeconds: number): void {
    if (!this.active) this.startNext();
    if (!this.active) return;

    const active = this.active;
    active.elapsed += deltaSeconds * 1000;

    // Scale at read time, not when the turn starts: dragging the speed slider
    // then changes the turn already in flight instead of only the next one.
    const duration = active.duration / Math.max(this.speed, 0.01);
    const progress = duration <= 0 ? 1 : Math.min(1, active.elapsed / duration);
    const eased = easeInOutCubic(progress);
    const angle = active.angleFrom + (active.angleTo - active.angleFrom) * eased;
    const rotation = new THREE.Quaternion().setFromAxisAngle(active.axis, angle);

    for (const target of active.targets) {
      target.object.position.copy(target.startPosition).applyQuaternion(rotation);
      target.object.quaternion.copy(rotation).multiply(target.startQuaternion);
    }

    if (progress < 1) return;

    this.state.applyTurn(active.turn);
    this.view.sync();
    this.active = null;
    this.onTurnApplied?.(active.turn);

    if (this.queue.length === 0) this.onIdle?.();
  }

  /**
   * Extends the quarter turn in flight (or the next queued one) into a half
   * turn, so pressing a face twice reads as a single 180° move.
   *
   * The motion continues from the angle already reached instead of restarting,
   * so the piece on screen never jumps back. Only an unstarted or quarter-turn
   * animation of the same layer qualifies; anything else returns false and the
   * caller simply enqueues another quarter turn.
   */
  extendToHalfTurn(turn: TurnT): boolean {
    const active = this.active;
    if (active && this.hooks.sameLayer(active.turn, turn)) {
      if (active.turn.turns !== 1) return false;

      const duration = active.duration / Math.max(this.speed, 0.01);
      const progress = duration <= 0 ? 1 : Math.min(1, active.elapsed / duration);
      const eased = easeInOutCubic(progress);
      const reached = active.angleFrom + (active.angleTo - active.angleFrom) * eased;

      const extended = this.hooks.withTurns(turn, 2);
      active.turn = extended;
      active.angleFrom = reached;
      active.angleTo = THREE.MathUtils.degToRad(this.hooks.angleDegrees(extended));
      active.elapsed = 0;
      active.duration = BASE_DURATION_MS * 1.45;
      return true;
    }

    // Nothing running yet: the turn is still sitting in the queue.
    const last = this.queue[this.queue.length - 1];
    if (!last) return false;
    if (!this.hooks.sameLayer(last.turn, turn)) return false;
    if (last.turn.turns !== 1) return false;

    last.turn = this.hooks.withTurns(turn, 2);
    last.duration = BASE_DURATION_MS * 1.45;
    return true;
  }

  private startNext(): void {
    const next = this.queue.shift();
    if (!next) return;

    const { turn } = next;
    const axis = new THREE.Vector3(
      turn.axis === 0 ? 1 : 0,
      turn.axis === 1 ? 1 : 0,
      turn.axis === 2 ? 1 : 0,
    );

    const targets: Target[] = [];
    const { cubies } = this.state;
    for (let i = 0; i < cubies.length; i++) {
      const cubie = cubies[i];
      if (!this.hooks.inLayer(turn, cubie)) continue;
      const object = this.view.objectFor(cubie);
      targets.push({
        object,
        startPosition: object.position.clone(),
        startQuaternion: object.quaternion.clone(),
      });
    }

    this.active = {
      turn,
      axis,
      angleFrom: 0,
      angleTo: THREE.MathUtils.degToRad(this.hooks.angleDegrees(turn)),
      elapsed: 0,
      duration: next.duration,
      targets,
    };
  }
}
