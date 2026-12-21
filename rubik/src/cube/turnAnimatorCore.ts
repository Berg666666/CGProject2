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
  /** 运动插值的起始角度（弧度）；升级为半圈后不为零。 */
  angleFrom: number;
  /** 运动插值的目标角度（弧度）。 */
  angleTo: number;
  elapsed: number;
  /** 1 倍速下的基础时长；计算进度时再应用 `speed`。 */
  duration: number;
  targets: Target[];
}

/**
 * 3x3 与 N x N 动画器共用的播放引擎。
 *
 * 转动层中的每个小块都直接绕世界坐标轴旋转；
 * 动画结束时更新逻辑状态，并让视图吸附回整数坐标，
 * 因此任何漂移都不会在一次转动后残留。与尺寸相关的层归属判定
 * 和角度约定通过 `hooks` 注入。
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

  /** 播放速度倍率，在转动开始时生效。 */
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

  /** 丢弃所有尚未开始的转动。 */
  clearQueue(): void {
    this.queue.length = 0;
  }

  /** 中止当前动画，并按逻辑状态重置画面。 */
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

    // 在读取时缩放时长，而不是在转动开始时：这样拖动速度滑块会立即改变
    // 正在进行的转动，而不只是下一次转动。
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
   * 把正在进行的四分之一转（或队列中的下一转）延长为半转，
   * 这样连按两次同一面看起来就像一次 180° 转动。
   *
   * 运动从已经到达的角度继续，而不是重新开始，
   * 因此屏幕上的块不会跳回原位。只有同一层尚未开始或仍为四分之一转的
   * 动画符合条件；其他情况返回 false，调用方只需再入队一次
   * 四分之一转即可。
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

    // 当前没有正在运行的动画：该转动仍在队列中等待。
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
