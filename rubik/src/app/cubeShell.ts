/**
 * 所有魔方尺寸（3x3、4x4、5x5）共用的应用外壳。
 *
 * 场景、面板、回放状态机（plan / cursor / pause / seek / speed）、URL hash
 * 分享、面片导入对话框、对比模式相机处理、键盘绑定和渲染循环在各种尺寸下
 * 都相同。只有魔方模型、求解器和尺寸专属 UI 文案不同，因此它们通过
 * `CubeAppConfig` 注入，其余一切由本模块负责。
 */
import * as THREE from 'three';
import type { Face } from '../cube/CubeState.ts';
import type { Vec3 } from '../cube/math.ts';
import { bindKeyboard } from './input.ts';
import {
  VIEW_PRESETS,
  CameraTween,
  ORBIT_TARGET,
  createCamera,
  createControls,
  ensureCameraFits,
  framingDistance,
  maxOrbitDistance,
} from '../scene/camera.ts';
import { DESKTOP_Y, createDesktop } from '../scene/desktop.ts';
import { createInspector, type InspectMode } from '../scene/inspect.ts';
import { mountLightingPreset, setupLighting } from '../scene/lighting.ts';
import { PlanarReflection } from '../scene/planarReflection.ts';
import { PostFx, parsePostSettings } from '../scene/postfx.ts';
import { createRenderer, createScene } from '../scene/renderer.ts';
import { mountStats } from '../scene/stats.ts';
import { prefersReducedMotion } from '../scene/motion.ts';
import { AdaptivePixelRatio } from '../scene/quality.ts';
import {
  mountPanel,
  type Panel,
  type PlanPhase,
  type SolverKind,
  type StatusTone,
} from '../ui/panel.ts';
import { copyText } from '../ui/clipboard.ts';

export interface BaseMove {
  face: Face;
  turns: 1 | 2 | 3;
}

export interface ShellState<S, M> {
  clone(): S;
  copyFrom(other: S): void;
  reset(): void;
  applyMoves(moves: readonly M[]): void;
  isSolved(): boolean;
  toFacelets(): string;
}

export interface ShellView {
  readonly group: THREE.Group;
  explode: number;
  sync(): void;
  clearHighlight(): void;
  highlightAmounts(): { cubieIndex: number; amount: number }[];
  update(deltaSeconds: number): void;
}

export interface ShellAnimator<M, T> {
  speed: number;
  readonly isBusy: boolean;
  onTurnApplied: ((turn: T) => void) | null;
  onIdle: (() => void) | null;
  enqueueMove(move: M): void;
  enqueueMoves(moves: readonly M[]): void;
  clearQueue(): void;
  cancel(): void;
  extendToHalfTurn(turn: T): boolean;
  update(deltaSeconds: number): void;
}

export interface CompareSidePlan<S, M> {
  name: string;
  detail: string;
  from: S;
  moves: M[];
}

export interface CompareProgressRow {
  name: string;
  detail: string;
  cursor: number;
  total: number;
  facelets: string;
}

export interface CompareProgress {
  left: CompareProgressRow;
  right: CompareProgressRow;
}

export interface ShellComparison<S, M> {
  readonly active: boolean;
  start(left: CompareSidePlan<S, M>, right: CompareSidePlan<S, M>, speed: number): void;
  stop(): void;
  readonly progress: CompareProgress;
  setSpeed(speed: number): void;
  readonly finished: boolean;
  skipToEnd(): void;
  update(deltaSeconds: number): void;
  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, width?: number, height?: number): void;
}

export interface HoverPick {
  cubieIndex: number;
  localNormal: Vec3;
}

export interface SolveContext {
  readonly solver: SolverKind;
  cancelled(): boolean;
}

export interface SolveOutcome<M> {
  moves: M[];
  summary: string;
  phases: PlanPhase[];
}

export interface CompareOutcome<S, M> {
  left: CompareSidePlan<S, M>;
  right: CompareSidePlan<S, M>;
  status: string;
}

export interface SolverHooks<S, M> {
  /** 求解开始前显示的忙碌文案；同步求解时为 null。 */
  busyStatus(solver: SolverKind): string | null;
  solve(
    state: S,
    ctx: SolveContext,
  ): SolveOutcome<M> | Promise<SolveOutcome<M> | null> | null;
  cancel(): void;
  failStatus(solver: SolverKind): string;
  compareBusyStatus: string;
  solveCompare(snapshot: S, ctx: SolveContext): Promise<CompareOutcome<S, M> | null>;
  compareFailStatus: string;
  warmUp?(): void;
}

export interface CubeAppConfig<
  S extends ShellState<S, M>,
  M extends BaseMove,
  T,
  V extends ShellView,
  A extends ShellAnimator<M, T>,
> {
  /** 解法回放比手动转动更快，加速倍数与步骤长度成比例。 */
  solutionSpeedBoost: number;
  solvedFacelets: string;
  createState(): S;
  createView(state: S): V;
  createAnimator(state: S, view: V): A;
  createComparison(scene: THREE.Scene, primary: THREE.Object3D): ShellComparison<S, M>;
  decodeFacelets(text: string): S;
  scrambleMoves(): M[];
  formatMove(move: M): string;
  withTurns(move: M, turns: 1 | 2 | 3): M;
  moveToTurn(move: M): T;
  turnToMove(turn: T): M;
  keyboardMove(move: BaseMove): M;
  hover(app: CubeApp<S, M, T, V, A>, pick: HoverPick | null): void;
  bindDrag(
    app: CubeApp<S, M, T, V, A>,
    onHover: (pick: HoverPick | null) => void,
  ): void;
  /** 面板创建后自定义标题、标签和尺寸专属按键处理器。 */
  setupUi?(app: CubeApp<S, M, T, V, A>): void;
  solver: SolverHooks<S, M>;
  warmUpDelay?: number;
  /** 在初始 hash 恢复后运行；用于开发钩子和渲染检查。 */
  afterInit?(app: CubeApp<S, M, T, V, A>): void;
}

export interface CubeApp<
  S extends ShellState<S, M>,
  M extends BaseMove,
  T,
  V extends ShellView,
  A extends ShellAnimator<M, T>,
> {
  readonly canvas: HTMLCanvasElement;
  readonly state: S;
  readonly view: V;
  readonly animator: A;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: ReturnType<typeof createControls>;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly inspector: ReturnType<typeof createInspector>;
  readonly postfx: PostFx;
  readonly comparison: ShellComparison<S, M>;
  readonly panel: Panel;
  isSolving(): boolean;
  canTurn(): boolean;
  setStatus(text: string, tone?: StatusTone): void;
  turn(move: M, merge?: boolean): void;
  applyMovesNow(moves: readonly M[]): void;
  seek(index: number): void;
  clearPlan(): void;
  handleEscape(): void;
  startCompare(): Promise<void>;
  exitCompare(): void;
  finishCompare(): void;
  requestSolve(solver?: SolverKind): Promise<void>;
}

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`missing element: ${selector}`);
  return element;
}

export function createCubeApp<
  S extends ShellState<S, M>,
  M extends BaseMove,
  T,
  V extends ShellView,
  A extends ShellAnimator<M, T>,
>(config: CubeAppConfig<S, M, T, V, A>): CubeApp<S, M, T, V, A> {
  const canvas = document.querySelector<HTMLCanvasElement>('#stage');
  if (!canvas) throw new Error('canvas #stage not found');

  const stateDialog = requireElement<HTMLDialogElement>('#state-dialog');
  const stateForm = requireElement<HTMLFormElement>('#state-form');
  const stateInput = requireElement<HTMLTextAreaElement>('#state-input');
  const stateError = requireElement<HTMLParagraphElement>('#state-error');
  const stateCancel = requireElement<HTMLButtonElement>('#state-cancel');

  const renderer = createRenderer(canvas);
  const scene = createScene();
  const camera = createCamera(window.innerWidth / window.innerHeight);
  const controls = createControls(camera, canvas);

  const rig = setupLighting(scene, renderer);
  mountLightingPreset(scene, rig, renderer);
  const desktop = createDesktop(scene);
  const postSettings = parsePostSettings(location.search);
  const reflection = new PlanarReflection(
    renderer,
    scene,
    desktop,
    DESKTOP_Y,
    postSettings.enabled && postSettings.reflection,
  );
  const postfx = new PostFx(renderer, scene, reflection, postSettings);
  const inspector = createInspector(scene, rig, desktop.group);
  const frameStats = mountStats('#stats');

  // 对比模式每帧渲染场景两次，阴影通道还会再渲染一次；使用默认的自动重置时，
  // `info.render.calls` 只会描述最后一次通道。每帧手动重置一次。
  renderer.info.autoReset = false;
  // 阴影贴图只依赖几何体和光源，不依赖相机，因此每个空闲帧都重新渲染会
  // 白白对所有投射者多跑一整遍。改为在魔方同步、动画期间以及对比运行期间
  // 按需刷新。
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const params = new URLSearchParams(location.search);
  const quality = new AdaptivePixelRatio(
    renderer,
    !params.has('check') && params.get('quality') !== 'off',
    () => postfx.relieve(),
  );

  const state = config.createState();
  const view = config.createView(state);
  scene.add(view.group);
  // 所有视图变更都经过 `sync`；在这里将阴影贴图标记为脏，
  // 可同时覆盖转动、跳转、导入、重置和开发用渲染检查。
  const syncView = view.sync.bind(view);
  view.sync = () => {
    syncView();
    renderer.shadowMap.needsUpdate = true;
  };

  const animator = config.createAnimator(state, view);
  const history: string[] = [];

  interface PlaybackPlan {
    moves: M[];
    labels: string[];
    cursor: number;
    /** 回放计划开始时的状态，以便游标向后移动。 */
    base: S;
    /** 阶段边界，用于给时间线着色和加标签。 */
    phases: PlanPhase[];
  }

  let plan: PlaybackPlan | null = null;
  /** 动画器正在自行播放 `plan` 时为 true。 */
  let playing = false;
  let baseSpeed = 2;
  /** Worker 求解进行中时设置，防止输入与求解产生竞争。 */
  let solving = false;
  /** 取消进行中的求解请求；求解时设置，使 Esc 可以取消。 */
  let cancelPendingSolve: (() => void) | null = null;

  const comparison = config.createComparison(scene, view.group);
  const cameraTween = new CameraTween();

  // 用户抓住相机时，预设补间必须立即让出，否则下一帧会用插值位置
  // 覆盖用户的拖动。
  controls.addEventListener('start', () => cameraTween.cancel(camera, false));

  /** 0 = 合拢，1 = 分离；渲染循环会让视图朝此目标缓动。 */
  let explodeTarget = 0;

  /** 上次推送给覆盖层的游标对，仅在变化时操作 DOM。 */
  let compareKey = '';
  /** 对比结果上报后设置，避免每帧重写状态。 */
  let compareReported = false;

  /**
   * 对比模式将相机拉远多少。分屏使水平视野减半，因此相同的相机距离
   * 会让每个魔方看起来放大一倍。
   */
  const COMPARE_ZOOM_OUT = 1.5;

  /** `widenForCompare` 实际应用的倍率，退出时可据此反向恢复。 */
  let compareZoom = 1;

  /** 待执行的节流 hash 写入；立即发布时会取消。 */
  let hashTimer: number | null = null;

  /** 双击由第二个四分之一转完成期间设置。 */
  let mergingTap = false;

  function solutionSpeed(): number {
    return baseSpeed * config.solutionSpeedBoost;
  }

  function applySpeed(): void {
    animator.speed = playing ? solutionSpeed() : baseSpeed;
    // 对比模式拥有自己的动画器，因此滑块也必须作用于它们——
    // 否则在对比过程中移动滑块不会有任何效果。
    comparison.setSpeed(solutionSpeed());
  }

  function clearPlan(): void {
    plan = null;
    playing = false;
    panel.setPlan(null);
    panel.setPlaying(false);
    applySpeed();
  }

  /** 将当前游标推送到时间线，而不重建步骤标签。 */
  function publishPlan(): void {
    if (!plan) return;
    panel.setPlan({ moves: plan.labels, cursor: plan.cursor, phases: plan.phases });
  }

  /** 从游标继续播放计划，到达末尾时从头开始。 */
  function resumePlan(): void {
    if (!plan) return;

    if (plan.cursor >= plan.moves.length) seek(0);
    if (!plan) return;

    const remaining = plan.moves.slice(plan.cursor);
    if (remaining.length === 0) return;

    collapseExplode();
    animator.cancel();
    playing = true;
    applySpeed();
    panel.setPlaying(true);
    panel.setStatus(`回放 ${remaining.length} 步`, 'busy');
    animator.enqueueMoves(remaining);
  }

  /** 在当前四分之一转结束后停止，使游标保持精确。 */
  function pausePlan(): void {
    if (!playing) return;
    playing = false;
    applySpeed();
    panel.setPlaying(false);
    animator.clearQueue();
    publishHash();
  }

  /**
   * 空格：仅播放 / 暂停。打乱移至 `R`，使最常用的按键是一次明确的主动按键，
   * 而不是“暂时没有可播放内容”的副产品。对比模式运行期间由其自行管理播放，
   * 因此那里不响应空格，Esc 是唯一退出方式。
   */
  function togglePlay(): void {
    if (solving || comparison.active) return;

    if (!plan) {
      panel.setStatus('还没有可回放的解法：Enter 求解，R 打乱，F 复位', 'idle');
      return;
    }

    if (playing) pausePlan();
    else resumePlan();
  }

  /** Esc：唯一的“退出/返回”键，绝不执行破坏性操作。 */
  function handleEscape(): void {
    if (stateDialog.open) {
      stateDialog.close();
      return;
    }

    // Worker 求解是唯一没有可见“暂停”的状态：取消它，让魔方重新可用，
    // 而不是一直锁定到搜索结束。
    if (solving) {
      cancelPendingSolve?.();
      return;
    }

    if (comparison.active) {
      exitCompare();
      panel.setStatus(state.isSolved() ? '已还原' : '未还原', state.isSolved() ? 'solved' : 'idle');
      return;
    }

    if (playing) {
      pausePlan();
      panel.setStatus(plan ? `已暂停 · ${plan.cursor} / ${plan.moves.length}` : '已暂停', 'idle');
    }
  }

  function seekEdge(edge: 'start' | 'end'): void {
    if (!plan) {
      panel.setStatus('还没有可回放的解法：Enter 求解，R 打乱', 'idle');
      return;
    }
    seek(edge === 'start' ? 0 : plan.moves.length);
  }

  /** 在 iso -> front -> top 之间循环，无需鼠标即可切换相机。 */
  function cycleView(): void {
    if (comparison.active) return;

    const order = Object.keys(VIEW_PRESETS);
    const next = order[(order.indexOf(panel.getView()) + 1) % order.length];
    panel.setView(next);
  }

  function toggleHelp(): void {
    // 对比模式用 CSS 隐藏该卡片，所以此时切换看起来会像死键，
    // 而且对比结束后卡片还会保持隐藏。
    if (comparison.active) return;

    const visible = panel.toggleHelp();
    panel.setStatus(visible ? '快捷键已展开' : '快捷键已收起（按 ? 恢复）', 'idle');
  }

  function onTurnApplied(turn: T): void {
    const wasPlaying = playing;
    if (plan) {
      plan.cursor++;
      publishPlan();
      // 正在播放的解法若每步都调用 replaceState 会过于频繁；播放时节流，
      // 并在暂停或结束时立即发布精确状态（跳转和手动转动已经同步发布）。
      if (wasPlaying) scheduleHash();
      else publishHash();
      return;
    }

    publishHash();

    const move = config.turnToMove(turn);
    const label = config.formatMove(move);
    const last = history[history.length - 1];

    // 在双击时间窗内对同一面按两次视为一次 180° 转动。
    // 若第一次仍在播放，动画器会合并；若已结束，结果无论如何都相同，
    // 因此历史仍显示用户请求的单次转动。
    if (mergingTap && move.turns === 1 && last === label) {
      history[history.length - 1] = config.formatMove(config.withTurns(move, 2));
    } else {
      history.push(label);
    }
    mergingTap = false;
    panel.setMoves(history);
  }

  function onIdle(): void {
    playing = false;
    applySpeed();
    panel.setPlaying(false);
    publishHash();

    const solved = state.isSolved();
    if (solved) {
      // 把步数保留在屏幕上：否则解法摘要会在回放结束的瞬间丢失，
      // 而这恰恰是它最有用的时刻。
      panel.setStatus(plan ? `已还原 · ${plan.moves.length} 步` : '已还原', 'solved');
      return;
    }

    // 计划结束后仍保留在屏幕上，以便继续拖动时间线；
    // 显示游标而不是单纯的“未还原”。
    panel.setStatus(plan ? `第 ${plan.cursor} / ${plan.moves.length} 步` : '未还原', 'idle');
  }

  /** 不播放动画，重建有效计划中第 `index` 步时的魔方。 */
  function seek(index: number): void {
    if (!plan || solving || comparison.active) return;

    const clamped = Math.max(0, Math.min(plan.moves.length, index));
    collapseExplode();
    animator.cancel();
    playing = false;
    applySpeed();

    state.copyFrom(plan.base);
    state.applyMoves(plan.moves.slice(0, clamped));
    view.sync();
    view.clearHighlight();
    publishHash();

    plan.cursor = clamped;
    publishPlan();
    panel.setPlaying(false);

    const solved = state.isSolved();
    panel.setStatus(
      solved ? '已还原' : `第 ${clamped} / ${plan.moves.length} 步`,
      solved ? 'solved' : 'idle',
    );
  }

  function stepPlan(delta: number): void {
    if (!plan) return;
    seek(plan.cursor + delta);
  }

  function scramble(): void {
    if (!canTurn()) return;
    collapseExplode();
    animator.cancel();
    view.clearHighlight();
    clearPlan();
    history.length = 0;
    panel.setMoves(history);
    panel.setStatus('打乱中…', 'busy');
    animator.enqueueMoves(config.scrambleMoves());
  }

  /** 所有求解器的公共收尾：把转动列表转换为回放计划。 */
  function play(moves: M[], summary: string, phases: PlanPhase[] = []): void {
    plan = {
      moves,
      labels: moves.map(config.formatMove),
      cursor: 0,
      base: state.clone(),
      phases,
    };
    playing = true;
    applySpeed();
    panel.setPlan({ moves: plan.labels, cursor: 0, phases });
    panel.setPlaying(true);
    panel.setStatus(summary, 'busy');
    animator.enqueueMoves(moves);
  }

  async function requestSolve(solverOverride?: SolverKind): Promise<void> {
    if (!canTurn()) return;

    collapseExplode();
    animator.cancel();
    view.clearHighlight();
    clearPlan();
    history.length = 0;
    panel.setMoves(history);

    if (state.isSolved()) {
      panel.setStatus('已还原', 'solved');
      return;
    }

    const solverKind: SolverKind = solverOverride ?? (panel.getSolver() === 'layer' ? 'layer' : 'kociemba');
    solving = true;
    const busy = config.solver.busyStatus(solverKind);
    if (busy) panel.setStatus(busy, 'busy');

    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      config.solver.cancel();
    };
    cancelPendingSolve = cancel;

    try {
      const ctx: SolveContext = { solver: solverKind, cancelled: () => cancelled };
      const outcome = await config.solver.solve(state, ctx);
      if (cancelled) {
        const solved = state.isSolved();
        panel.setStatus(solved ? '已还原' : '已取消求解', solved ? 'solved' : 'idle');
        return;
      }
      if (!outcome || state.isSolved()) return;
      play(outcome.moves, outcome.summary, outcome.phases);
    } catch (error) {
      if (cancelled) {
        const solved = state.isSolved();
        panel.setStatus(solved ? '已还原' : '已取消求解', solved ? 'solved' : 'idle');
      } else {
        console.error(error);
        panel.setStatus(config.solver.failStatus(solverKind), 'busy');
      }
    } finally {
      if (cancelPendingSolve === cancel) cancelPendingSolve = null;
      solving = false;
    }
  }

  function reset(): void {
    if (!canTurn()) return;
    collapseExplode();
    animator.cancel();
    clearPlan();
    state.reset();
    view.sync();
    view.clearHighlight();
    publishHash();
    history.length = 0;
    panel.setMoves(history);
    panel.setStatus('已还原', 'solved');
  }

  /**
   * 将魔方镜像到 URL hash（`#state=<facelets>`），还原时清空它，使普通访问
   * 保持干净地址。`replaceState` 从不新增历史记录，因此播放不会灌满后退按钮。
   */
  function publishHash(): void {
    if (hashTimer !== null) {
      window.clearTimeout(hashTimer);
      hashTimer = null;
    }

    const facelets = state.toFacelets();
    const base = `${location.pathname}${location.search}`;
    const target = facelets === config.solvedFacelets ? base : `${base}#state=${facelets}`;
    // 与地址栏而非缓存副本比较：启动时被拒绝（或被手动编辑）的非法 hash
    // 仍必须在下次发布时被清除，即使魔方本身没有变化。
    if (`${base}${location.hash}` === target) return;
    window.history.replaceState(null, '', target);
  }

  /** 将播放期间的 hash 写入合并为每秒几次，而不是每步一次。 */
  function scheduleHash(): void {
    if (hashTimer !== null) return;
    hashTimer = window.setTimeout(() => {
      hashTimer = null;
      publishHash();
    }, 200);
  }

  /** URL hash 携带的面片字符串，没有时为 null。 */
  function hashState(): string | null {
    if (location.hash.length < 2) return null;
    return new URLSearchParams(location.hash.slice(1)).get('state');
  }

  /**
   * 用经过校验的状态替换魔方，并放弃所有回放或爆炸状态。
   * 粘贴框、URL hash 及其 `hashchange` 处理器共用此逻辑，因此三者会以
   * 相同方式重置时间线和历史。
   */
  function loadState(next: S, label: string): void {
    collapseExplode();
    animator.cancel();
    view.clearHighlight();
    clearPlan();
    history.length = 0;
    panel.setMoves(history);
    state.copyFrom(next);
    view.sync();
    publishHash();

    const solved = state.isSolved();
    panel.setStatus(solved ? '已还原' : label, solved ? 'solved' : 'idle');
  }

  /** 打开页面内的面片导入对话框，预填当前状态。 */
  function importFacelets(): void {
    if (!canTurn()) return;

    stateInput.value = state.toFacelets();
    stateError.textContent = '';
    stateDialog.showModal();
    stateInput.focus();
    stateInput.select();
  }

  function closeImportDialog(): void {
    if (stateDialog.open) stateDialog.close();
  }

  function submitImport(): void {
    try {
      const next = config.decodeFacelets(stateInput.value);
      closeImportDialog();
      loadState(next, '已导入状态');
    } catch (error) {
      stateError.textContent = (error as Error).message;
      stateInput.focus();
    }
  }

  // 对话框就是普通表单：在 textarea 中按 Enter 会插入换行（全局快捷键处理器
  // 会忽略文本输入框），而导入会在关闭前校验，因此非法字符串会让用户留在
  // 对话框中并看到原因。
  stateForm.addEventListener('submit', (event) => {
    event.preventDefault();
    submitImport();
  });
  stateCancel.addEventListener('click', closeImportDialog);
  stateDialog.addEventListener('click', (event) => {
    if (event.target === stateDialog) closeImportDialog();
  });

  /**
   * 恢复通过 `#state=<facelets>` 分享的魔方。没有 hash 属正常情况；
   * 非法 hash 不会改动魔方，而是说明原因，而不是猜测。
   */
  function restoreFromHash(): void {
    const value = hashState();
    if (value === null) return;

    try {
      loadState(config.decodeFacelets(value), '已从链接恢复状态');
    } catch (error) {
      panel.setStatus(`链接中的状态非法：${(error as Error).message}`, 'busy');
    }
  }

  /** 在同一标签页粘贴 `#state=…` 时会触发 `hashchange`，无需重新加载。 */
  function onHashChange(): void {
    if (!canTurn()) return;
    const value = hashState();
    if (value === null) {
      // 在同一标签页移除 hash 表示“没有分享状态”：回到还原状态，
      // 使地址与画面保持同步。其他 hash 载荷也不是分享状态，因此同样丢弃。
      if (!state.isSolved()) loadState(config.createState(), '已还原');
      else publishHash();
      return;
    }

    try {
      const next = config.decodeFacelets(value);
      if (next.toFacelets() !== state.toFacelets()) loadState(next, '已从链接恢复状态');
      else publishHash();
    } catch (error) {
      panel.setStatus(`链接中的状态非法：${(error as Error).message}`, 'busy');
    }
  }

  /** 复制一个重新打开页面时恢复当前状态的链接。 */
  function shareState(): void {
    if (!canTurn()) return;
    publishHash();

    // 还原的魔方对应默认地址，因此无需 `#state=` 后缀。
    const url = new URL(location.href);
    const facelets = state.toFacelets();
    url.hash = facelets === config.solvedFacelets ? '' : `state=${facelets}`;

    // 剪贴板写入是异步的，可能在用户继续操作（打乱、重置、开始求解）后才完成。
    // 此时报告结果会用过期的“已复制”消息覆盖更新的状态，因此仅当写入期间
    // 状态和魔方都未变化时才写入结果。
    const version = panel.statusVersion();
    void copyText(url.href).then((ok) => {
      if (panel.statusVersion() !== version || state.toFacelets() !== facelets) return;
      panel.setStatus(
        ok ? '状态链接已复制' : `复制失败，请手动复制：${url.href}`,
        ok ? 'solved' : 'busy',
      );
    });
  }

  function widenForCompare(): void {
    const offset = camera.position.clone().sub(controls.target);
    const distance = offset.length();
    // 绝不拉远超过轨道限制：否则进入时被钳制会在退出后留下
    // 与用户开始时不同的距离。
    const target = Math.min(distance * COMPARE_ZOOM_OUT, controls.maxDistance);
    compareZoom = distance > 0 ? target / distance : 1;
    camera.position.copy(controls.target).addScaledVector(offset, compareZoom);
    controls.update();
  }

  /**
   * 在*当前*视图上反向恢复拉远，而不是跳回保存的位置，
   * 使对比期间的旋转或缩放能在退出后保留。
   */
  function restoreAfterCompare(): void {
    const offset = camera.position.clone().sub(controls.target);
    camera.position.copy(controls.target).addScaledVector(offset, 1 / compareZoom);
    controls.update();
    compareZoom = 1;
  }

  async function startCompare(): Promise<void> {
    if (solving) return;

    if (comparison.active) {
      exitCompare();
      panel.setStatus(state.isSolved() ? '已还原' : '未还原', state.isSolved() ? 'solved' : 'idle');
      return;
    }

    if (state.isSolved()) {
      panel.setStatus('已还原', 'solved');
      return;
    }

    solving = true;
    collapseExplode();
    animator.cancel();
    // 主魔方即将隐藏，因此其悬停提示也必须清除。
    view.clearHighlight();
    clearPlan();
    history.length = 0;
    panel.setMoves(history);

    const snapshot = state.clone();

    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      config.solver.cancel();
    };
    cancelPendingSolve = cancel;

    try {
      panel.setStatus(config.solver.compareBusyStatus, 'busy');
      const ctx: SolveContext = { solver: 'kociemba', cancelled: () => cancelled };
      const outcome = await config.solver.solveCompare(snapshot, ctx);
      if (cancelled) {
        const solved = state.isSolved();
        panel.setStatus(solved ? '已还原' : '已取消求解', solved ? 'solved' : 'idle');
        return;
      }
      if (!outcome) return;

      comparison.start(outcome.left, outcome.right, solutionSpeed());

      compareKey = '';
      compareReported = false;
      cameraTween.cancel(camera);
      widenForCompare();
      panel.setCompare(comparison.progress);
      panel.setStatus(outcome.status, 'busy');
    } catch (error) {
      if (cancelled) {
        const solved = state.isSolved();
        panel.setStatus(solved ? '已还原' : '已取消求解', solved ? 'solved' : 'idle');
      } else {
        console.error(error);
        panel.setStatus(config.solver.compareFailStatus, 'busy');
      }
    } finally {
      if (cancelPendingSolve === cancel) cancelPendingSolve = null;
      solving = false;
    }
  }

  function exitCompare(): void {
    if (!comparison.active) return;
    comparison.stop();
    // 阴影贴图按需刷新；若没有这一步，主魔方会继续保留
    // 为对比魔方渲染的贴图。
    renderer.shadowMap.needsUpdate = true;
    view.clearHighlight();
    panel.setCompare(null);
    compareKey = '';
    compareReported = false;
    restoreAfterCompare();
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  }

  /** 无需等待回放结束，直接将两个对比魔方跳到还原状态。 */
  function finishCompare(): void {
    if (!comparison.active) return;
    comparison.skipToEnd();
    const progress = comparison.progress;
    compareKey = `${progress.left.cursor}/${progress.right.cursor}`;
    compareReported = true;
    panel.setCompare(progress);
    panel.setStatus(
      `对比完成：${progress.left.total} 步 vs ${progress.right.total} 步`,
      'solved',
    );
  }

  /** 所有会转动魔方的操作的公共守卫。 */
  function canTurn(): boolean {
    return !solving && !comparison.active;
  }

  /** 爆炸效果会把每块沿径向偏移，此时转动会绕错误的中心旋转。
   *  魔方即将移动时先合拢。 */
  function collapseExplode(): void {
    if (view.explode === 0 && explodeTarget === 0) return;
    view.explode = 0;
    explodeTarget = 0;
    view.sync();
    panel.setExploded(false);
  }

  function toggleExplode(): void {
    if (solving || comparison.active) return;
    if (animator.isBusy) return;

    explodeTarget = explodeTarget > 0.5 ? 0 : 1;
    panel.setExploded(explodeTarget > 0.5);
  }

  function applyViewPreset(preset: string): void {
    if (comparison.active) return;

    const entry = VIEW_PRESETS[preset];
    if (!entry) return;

    const offset = new THREE.Vector3(entry.offset[0], entry.offset[1], entry.offset[2]);
    const minDistance = framingDistance(camera.aspect);
    const distance = offset.length();
    if (distance < minDistance) offset.multiplyScalar(minDistance / distance);
    const target = ORBIT_TARGET.clone().add(offset);
    cameraTween.start(camera, target, prefersReducedMotion() ? 0 : 700);
  }

  /**
   * @param merge 当本次按键是同一面双击的后半部分时为 true，
   *   此时应完成一次 180° 转动，而不是再追加一个四分之一转。
   */
  function turn(move: M, merge = false): void {
    if (!canTurn()) return;
    collapseExplode();
    view.clearHighlight();

    // 手动转动意味着“由我接管”。取消会丢弃队列中剩余的解法；
    // 否则剩余步骤会在输入后继续播放数秒，而状态仍停在“转动中…”。
    // 仅在存在计划时执行，因此快速按两次键仍会排队两次转动。
    if (plan) {
      animator.cancel();
      clearPlan();
    }

    mergingTap = false;

    if (merge && animator.extendToHalfTurn(config.moveToTurn(move))) {
      panel.setStatus(`转 ${config.formatMove(config.withTurns(move, 2))}`, 'busy');
      return;
    }

    // 即使第一次转动已经播放完毕，合并仍可能作用于历史记录项
    // （见 `onTurnApplied`）。
    mergingTap = merge;
    panel.setStatus('转动中…', 'busy');
    animator.enqueueMove(move);
  }

  function applyMovesNow(moves: readonly M[]): void {
    collapseExplode();
    animator.cancel();
    clearPlan();
    view.clearHighlight();
    state.applyMoves(moves);
    view.sync();
    publishHash();
    history.length = 0;
    panel.setMoves(history);
    const solved = state.isSolved();
    panel.setStatus(solved ? '已还原' : '未还原', solved ? 'solved' : 'idle');
  }

  animator.onTurnApplied = onTurnApplied;
  animator.onIdle = onIdle;

  const panel = mountPanel({
    scramble: () => scramble(),
    solve: () => {
      void requestSolve();
    },
    compare: () => {
      void startCompare();
    },
    finishCompare: () => finishCompare(),
    reset: () => reset(),
    explode: () => toggleExplode(),
    setView: (preset) => applyViewPreset(preset),
    seek: (index) => seek(index),
    playPause: () => togglePlay(),
    step: (delta) => stepPlan(delta),
    setInspect: (mode) => {
      inspector.apply(mode as InspectMode);
      // 分解项仅在没有后处理时精确；`no-post` 项保留完整光照，
      // 但为对比而绕过它。
      postfx.setBypass((mode as InspectMode) !== 'normal');
      // 某些模式会改变渲染进阴影通道的内容（或恢复投射阴影的光源）；
      // 刷新按需阴影贴图，确保它永远不会过期。
      renderer.shadowMap.needsUpdate = true;
    },
    importState: () => importFacelets(),
    share: () => shareState(),
    setSpeed: (speed) => {
      baseSpeed = speed;
      applySpeed();
    },
  });

  const app: CubeApp<S, M, T, V, A> = {
    canvas,
    state,
    view,
    animator,
    camera,
    controls,
    renderer,
    scene,
    inspector,
    postfx,
    comparison,
    panel,
    isSolving: () => solving,
    canTurn: () => canTurn(),
    setStatus: (text, tone) => panel.setStatus(text, tone),
    turn: (move, merge) => turn(move, merge),
    applyMovesNow,
    seek,
    clearPlan,
    handleEscape,
    startCompare,
    exitCompare,
    finishCompare,
    requestSolve,
  };

  config.setupUi?.(app);
  config.bindDrag(app, (pick) => config.hover(app, pick));

  bindKeyboard({
    onMove: (move, merge) => turn(config.keyboardMove(move), merge),
    onPlayPause: () => togglePlay(),
    onScramble: () => scramble(),
    onReset: () => reset(),
    onStep: (delta) => stepPlan(delta),
    onSeekEdge: (edge) => seekEdge(edge),
    onSpeed: (delta) => panel.nudgeSpeed(delta),
    onCycleView: () => cycleView(),
    onToggleHelp: () => toggleHelp(),
    onEscape: () => handleEscape(),
    onSolve: () => {
      if (comparison.active) return;
      void requestSolve();
    },
    onCompare: () => {
      void startCompare();
    },
    onExplode: () => toggleExplode(),
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    controls.maxDistance = maxOrbitDistance(camera.aspect);
    ensureCameraFits(camera, camera.aspect);
    camera.updateProjectionMatrix();
    // 同时重新读取设备像素比：把窗口移到另一个显示器或缩放页面都会改变它，
    // 过期值会导致画面模糊或不必要地昂贵。`apply` 会保留自适应上限。
    quality.apply();
    postfx.syncSize();
  });

  const timer = new THREE.Timer();
  timer.connect(document);

  let revealed = false;

  const renderFrame = (timestamp: number) => {
    timer.update(timestamp);
    // 原始 delta 提供给统计 HUD；模拟会钳制它，
    // 使长时间切换标签页不能瞬移动画。
    const rawDelta = timer.getDelta();
    const delta = Math.min(rawDelta, 0.05);
    postfx.syncSize();

    if (comparison.active) {
      comparison.update(delta);
      controls.update();
      // 对比魔方是独立的视图；它们移动时刷新阴影贴图，
      // 使阴影跟随转动。
      renderer.shadowMap.needsUpdate = true;
      // 每个半屏渲染时只显示各自的魔方，因此整帧 AO 预通道和桌面反射
      // 不适用于这里；bloom + FXAA 仍然适用。
      postfx.render(
        camera,
        (r, cam, width, height) => comparison.render(r, cam, width, height),
        { overrides: { ao: false, reflection: false } },
      );
      const progress = comparison.progress;
      const key = `${progress.left.cursor}/${progress.right.cursor}`;
      if (key !== compareKey) {
        compareKey = key;
        panel.setCompare(progress);
      }

      if (comparison.finished && !compareReported) {
        compareReported = true;
        panel.setStatus(
          `对比完成：${progress.left.total} 步 vs ${progress.right.total} 步`,
          'solved',
        );
      }
    } else {
      animator.update(delta);
      cameraTween.update(camera, delta);

      // 悬停提示只在手势能够对其生效时才真实；回放、求解或对比会让边缘提示
      // 承诺下一次按键不会执行的转动。
      if (solving || animator.isBusy) view.clearHighlight();
      view.update(delta);

      // 爆炸在渲染循环中缓动，而不是在视图内部，
      // 因此视图始终是逻辑状态的纯粹镜像。
      if (!animator.isBusy && view.explode !== explodeTarget) {
        if (prefersReducedMotion()) {
          view.explode = explodeTarget;
        } else {
          const next = view.explode + (explodeTarget - view.explode) * Math.min(1, delta * 5.5);
          view.explode = Math.abs(next - explodeTarget) < 0.003 ? explodeTarget : next;
        }
        view.sync();
      }

      // TurnAnimator 在同步点之间直接移动网格，
      // 因此转动进行期间阴影贴图必须每帧刷新。
      if (animator.isBusy) renderer.shadowMap.needsUpdate = true;

      controls.update();
      postfx.render(camera, (r, cam) => r.render(scene, cam));
    }

    const { calls, triangles } = renderer.info.render;
    frameStats.sample(rawDelta, calls, triangles);
    renderer.info.reset();
    quality.sample(rawDelta);

    // 仅在真正渲染完一帧后显示，确保淡入不会露出空画布
    // 或尚未填充完的 HUD。
    if (!revealed) {
      revealed = true;
      document.documentElement.classList.add('is-ready');
    }
  };

  renderer.setAnimationLoop(renderFrame);

  // GPU 上下文丢失（驱动重置、标签页被回收）会停止动画循环；
  // 没有这些处理器，页面会一直冻结在黑画布上。three.js 会在恢复时
  // 重新初始化 GL 状态，下一帧的阴影刷新会使场景恢复。
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    renderer.setAnimationLoop(null);
    panel.setStatus('WebGL 上下文丢失，正在尝试恢复…', 'busy');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    renderer.shadowMap.needsUpdate = true;
    renderer.setAnimationLoop(renderFrame);
    const solved = state.isSolved();
    panel.setStatus(solved ? '渲染已恢复 · 已还原' : '渲染已恢复', solved ? 'solved' : 'idle');
  });

  panel.setStatus('已还原', 'solved');
  // 地址中的 `#state=<facelets>` 会恢复该魔方而不是还原状态；
  // 非法字符串会说明原因并保持魔方不变。
  restoreFromHash();
  window.addEventListener('hashchange', onHashChange);

  // 在后台构建求解器表，使第一次求解感觉即时。
  if (config.solver.warmUp) {
    const warmUp = config.solver.warmUp;
    window.setTimeout(() => warmUp(), config.warmUpDelay ?? 800);
  }

  config.afterInit?.(app);

  return app;
}
