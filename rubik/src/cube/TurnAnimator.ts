import * as THREE from 'three';
import type { CubeView } from './CubeView.ts';
import { moveToTurn, turnAngleDegrees, type CubeState, type Move, type Turn } from './CubeState.ts';

const BASE_DURATION_MS = 190;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

interface Target {
  object: THREE.Object3D;
  startPosition: THREE.Vector3;
  startQuaternion: THREE.Quaternion;
}

interface ActiveTurn {
  turn: Turn;
  axis: THREE.Vector3;
  angle: number;
  elapsed: number;
  duration: number;
  targets: Target[];
}

/**
 * Plays slice rotations one at a time.
 *
 * Each cubie of the turning layer is rotated around the world axis directly;
 * when the animation ends the logical state is updated and the view snaps onto
 * integer coordinates, so no drift can survive a turn.
 */
export class TurnAnimator {
  private readonly state: CubeState;
  private readonly view: CubeView;

  private readonly queue: { turn: Turn; duration: number }[] = [];
  private active: ActiveTurn | null = null;

  /** Playback speed multiplier, applied when a turn starts. */
  speed = 1;

  onTurnApplied: ((turn: Turn) => void) | null = null;
  onIdle: (() => void) | null = null;

  constructor(state: CubeState, view: CubeView) {
    this.state = state;
    this.view = view;
  }

  get isBusy(): boolean {
    return this.active !== null || this.queue.length > 0;
  }

  get pending(): number {
    return this.queue.length + (this.active ? 1 : 0);
  }

  enqueue(turn: Turn, options: { instant?: boolean } = {}): void {
    const quarterTurns = Math.abs(turn.turns);
    const duration = options.instant ? 0 : BASE_DURATION_MS * (quarterTurns === 2 ? 1.45 : 1);
    this.queue.push({ turn, duration });
  }

  enqueueMove(move: Move, options: { instant?: boolean } = {}): void {
    this.enqueue(moveToTurn(move), options);
  }

  enqueueMoves(moves: readonly Move[], options: { instant?: boolean } = {}): void {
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

    const progress = active.duration <= 0 ? 1 : Math.min(1, active.elapsed / active.duration);
    const eased = easeInOutCubic(progress);
    const rotation = new THREE.Quaternion().setFromAxisAngle(active.axis, active.angle * eased);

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
      if (cubie.pos[turn.axis] !== turn.layer) continue;
      const object = this.view.objectFor(cubie);
      targets.push({
        object,
        startPosition: object.position.clone(),
        startQuaternion: object.quaternion.clone(),
      });
    }

    const duration = next.duration / Math.max(this.speed, 0.01);
    this.active = {
      turn,
      axis,
      angle: THREE.MathUtils.degToRad(turnAngleDegrees(turn)),
      elapsed: 0,
      duration,
      targets,
    };
  }
}
