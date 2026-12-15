import * as THREE from 'three';
import type { CubeNView } from './CubeNView.ts';
import {
  moveToTurnN,
  turnAngleDegreesN,
  type CubeNState,
  type MoveN,
  type TurnN,
} from './CubeNState.ts';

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
  turn: TurnN;
  axis: THREE.Vector3;
  angleFrom: number;
  angleTo: number;
  elapsed: number;
  duration: number;
  targets: Target[];
}

/** Plays N x N slice rotations one at a time; same contract as `TurnAnimator`. */
export class TurnAnimatorN {
  private readonly state: CubeNState;
  private readonly view: CubeNView;

  private readonly queue: { turn: TurnN; duration: number }[] = [];
  private active: ActiveTurn | null = null;

  speed = 1;
  onTurnApplied: ((turn: TurnN) => void) | null = null;
  onIdle: (() => void) | null = null;

  constructor(state: CubeNState, view: CubeNView) {
    this.state = state;
    this.view = view;
  }

  get isBusy(): boolean {
    return this.active !== null || this.queue.length > 0;
  }

  enqueue(turn: TurnN, options: { instant?: boolean } = {}): void {
    const quarterTurns = Math.abs(turn.turns);
    const duration = options.instant ? 0 : BASE_DURATION_MS * (quarterTurns === 2 ? 1.45 : 1);
    this.queue.push({ turn, duration });
  }

  enqueueMove(move: MoveN, options: { instant?: boolean } = {}): void {
    this.enqueue(moveToTurnN(move, this.state.n), options);
  }

  enqueueMoves(moves: readonly MoveN[], options: { instant?: boolean } = {}): void {
    for (const move of moves) this.enqueueMove(move, options);
  }

  clearQueue(): void {
    this.queue.length = 0;
  }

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

  /** Extends the quarter turn in flight (or next queued one) into a half turn. */
  extendToHalfTurn(turn: TurnN): boolean {
    const sameLayers = (a: TurnN) =>
      a.axis === turn.axis &&
      a.layers.length === turn.layers.length &&
      a.layers.every((layer, i) => layer === turn.layers[i]);

    const active = this.active;
    if (active && active.turn.axis === turn.axis && sameLayers(active.turn)) {
      if (active.turn.turns !== 1) return false;
      const duration = active.duration / Math.max(this.speed, 0.01);
      const progress = duration <= 0 ? 1 : Math.min(1, active.elapsed / duration);
      const eased = easeInOutCubic(progress);
      const reached = active.angleFrom + (active.angleTo - active.angleFrom) * eased;

      const extended: TurnN = { ...active.turn, turns: 2 };
      active.turn = extended;
      active.angleFrom = reached;
      active.angleTo = THREE.MathUtils.degToRad(turnAngleDegreesN(extended));
      active.elapsed = 0;
      active.duration = BASE_DURATION_MS * 1.45;
      return true;
    }

    const last = this.queue[this.queue.length - 1];
    if (!last) return false;
    if (last.turn.axis !== turn.axis || !sameLayers(last.turn)) return false;
    if (last.turn.turns !== 1) return false;
    last.turn = { ...last.turn, turns: 2 };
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
    const layers = new Set(turn.layers);

    const targets: Target[] = [];
    const { cubies } = this.state;
    for (let i = 0; i < cubies.length; i++) {
      const cubie = cubies[i];
      if (!layers.has(cubie.pos[turn.axis])) continue;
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
      angleTo: THREE.MathUtils.degToRad(turnAngleDegreesN(turn)),
      elapsed: 0,
      duration: next.duration,
      targets,
    };
  }
}
