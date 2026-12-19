/**
 * Shared application shell for every cube size (3x3, 4x4, 5x5).
 *
 * The scene, panel, playback state machine (plan / cursor / pause / seek /
 * speed), URL-hash sharing, facelet import dialog, comparison-mode camera
 * handling, keyboard binding and render loop are identical across sizes. Only
 * the cube model, the solver and the size-specific UI copy differ, so they are
 * injected through `CubeAppConfig` and this module owns everything else.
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
  /** Busy text shown before the solve starts, or null when it is synchronous. */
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
  /** Solution playback is faster than manual turning, in proportion to length. */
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
  /** Customises titles, labels and size-specific key handlers after the panel exists. */
  setupUi?(app: CubeApp<S, M, T, V, A>): void;
  solver: SolverHooks<S, M>;
  warmUpDelay?: number;
  /** Runs after the initial hash restore; used for dev hooks and render checks. */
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

  // Comparison mode renders the scene twice per frame and the shadow pass
  // renders it again; with the default auto-reset `info.render.calls` would
  // only describe the last of those passes. Reset by hand once per frame.
  renderer.info.autoReset = false;
  // The shadow map only depends on geometry and the light, not on the camera,
  // so re-rendering it every idle frame wastes a full pass over every caster.
  // It is refreshed whenever the cube syncs, during animations and while the
  // comparison is running instead.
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
  // Every view mutation goes through `sync`; marking the shadow map dirty here
  // covers turns, seeks, imports, resets and the dev render checks alike.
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
    /** State the plan starts from, so the cursor can be moved backwards. */
    base: S;
    /** Stage boundaries, used to colour and label the timeline. */
    phases: PlanPhase[];
  }

  let plan: PlaybackPlan | null = null;
  /** True while the animator is playing `plan` on its own. */
  let playing = false;
  let baseSpeed = 2;
  /** Set while a worker solve is in flight, so input cannot race it. */
  let solving = false;
  /** Clears the solver request in flight; set while solving so Esc can cancel it. */
  let cancelPendingSolve: (() => void) | null = null;

  const comparison = config.createComparison(scene, view.group);
  const cameraTween = new CameraTween();

  // A preset tween must yield the moment the user grabs the camera, otherwise
  // the next frame would overwrite their drag with the interpolated position.
  controls.addEventListener('start', () => cameraTween.cancel(camera, false));

  /** 0 = closed, 1 = separated; the loop eases the view towards this. */
  let explodeTarget = 0;

  /** Last cursor pair pushed to the overlay, so the DOM is only touched on change. */
  let compareKey = '';
  /** Set once the comparison has been reported, so the status is not rewritten every frame. */
  let compareReported = false;

  /**
   * How far comparison pulls the camera back. Splitting the screen halves the
   * horizontal field of view, so the same camera distance makes each cube look
   * twice as large.
   */
  const COMPARE_ZOOM_OUT = 1.5;

  /** Ratio actually applied by `widenForCompare`, so exit can undo that ratio. */
  let compareZoom = 1;

  /** Pending throttled hash write, cancelled by an immediate publish. */
  let hashTimer: number | null = null;

  /** Set while a double press is being completed by its second quarter turn. */
  let mergingTap = false;

  function solutionSpeed(): number {
    return baseSpeed * config.solutionSpeedBoost;
  }

  function applySpeed(): void {
    animator.speed = playing ? solutionSpeed() : baseSpeed;
    // Comparison mode owns its own animators, so the slider has to reach them
    // too — otherwise moving it mid-comparison changes nothing.
    comparison.setSpeed(solutionSpeed());
  }

  function clearPlan(): void {
    plan = null;
    playing = false;
    panel.setPlan(null);
    panel.setPlaying(false);
    applySpeed();
  }

  /** Pushes the current cursor to the timeline without rebuilding the chips. */
  function publishPlan(): void {
    if (!plan) return;
    panel.setPlan({ moves: plan.labels, cursor: plan.cursor, phases: plan.phases });
  }

  /** Continues the plan from its cursor, restarting from the top at the end. */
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

  /** Stops after the quarter turn in flight, so the cursor stays exact. */
  function pausePlan(): void {
    if (!playing) return;
    playing = false;
    applySpeed();
    panel.setPlaying(false);
    animator.clearQueue();
    publishHash();
  }

  /**
   * Space: play / pause only. Scrambling moved to `R` so the most-used key is a
   * single deliberate press rather than a side effect of "nothing to play yet".
   * Comparison mode owns playback while it runs, so Space is left alone there and
   * Escape is the single way out.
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

  /** Escape: the one "back out" key. Never destructive. */
  function handleEscape(): void {
    if (stateDialog.open) {
      stateDialog.close();
      return;
    }

    // A worker solve is the one state with no visible "pause": cancel it so the
    // cube is usable again instead of being locked until the search finishes.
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

  /** Cycles iso -> front -> top, so the camera can be driven without the mouse. */
  function cycleView(): void {
    if (comparison.active) return;

    const order = Object.keys(VIEW_PRESETS);
    const next = order[(order.indexOf(panel.getView()) + 1) % order.length];
    panel.setView(next);
  }

  function toggleHelp(): void {
    // Comparison mode hides the card with CSS, so toggling there would look like
    // a dead key and would leave the card hidden after the comparison ends.
    if (comparison.active) return;

    const visible = panel.toggleHelp();
    panel.setStatus(visible ? '快捷键已展开' : '快捷键已收起（按 ? 恢复）', 'idle');
  }

  function onTurnApplied(turn: T): void {
    const wasPlaying = playing;
    if (plan) {
      plan.cursor++;
      publishPlan();
      // A running solution would call replaceState on every step; throttle it
      // while playing and publish the exact state as soon as playback pauses or
      // ends (seek and manual turns already publish synchronously).
      if (wasPlaying) scheduleHash();
      else publishHash();
      return;
    }

    publishHash();

    const move = config.turnToMove(turn);
    const label = config.formatMove(move);
    const last = history[history.length - 1];

    // Two presses of one face within the double-press window are one 180° turn.
    // The animator merges them when the first is still running; when it has
    // already finished the result is identical either way, so the history still
    // shows the single move the user asked for.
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
      // Keep the step count on screen: the solution summary is otherwise lost
      // the moment playback ends, which is exactly when it is most useful.
      panel.setStatus(plan ? `已还原 · ${plan.moves.length} 步` : '已还原', 'solved');
      return;
    }

    // The plan stays on screen after it ends so the timeline can still be
    // scrubbed; report the cursor rather than a bare "not solved".
    panel.setStatus(plan ? `第 ${plan.cursor} / ${plan.moves.length} 步` : '未还原', 'idle');
  }

  /** Rebuilds the cube at move `index` of the active plan, without animating. */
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

  /** Shared tail of every solver: turn a move list into the replay plan. */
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
   * Mirrors the cube into the URL hash (`#state=<facelets>`), or clears it when
   * the cube is solved so a plain visit keeps a clean address. `replaceState`
   * never adds a history entry, so playback cannot flood the back button.
   */
  function publishHash(): void {
    if (hashTimer !== null) {
      window.clearTimeout(hashTimer);
      hashTimer = null;
    }

    const facelets = state.toFacelets();
    const base = `${location.pathname}${location.search}`;
    const target = facelets === config.solvedFacelets ? base : `${base}#state=${facelets}`;
    // Compare with the address bar rather than a cached copy: an invalid hash
    // that was rejected at boot (or edited by hand) must still be cleared by
    // the next publish, even when the cube itself did not change.
    if (`${base}${location.hash}` === target) return;
    window.history.replaceState(null, '', target);
  }

  /** Coalesces hash writes during playback to a few per second instead of one per move. */
  function scheduleHash(): void {
    if (hashTimer !== null) return;
    hashTimer = window.setTimeout(() => {
      hashTimer = null;
      publishHash();
    }, 200);
  }

  /** The facelet string carried by the URL hash, or null when there is none. */
  function hashState(): string | null {
    if (location.hash.length < 2) return null;
    return new URLSearchParams(location.hash.slice(1)).get('state');
  }

  /**
   * Replaces the cube with a validated state and drops any replay or explode.
   * Shared by the paste box, the URL hash and its `hashchange` handler, so all
   * three reset the timeline and the history the same way.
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

  /** Opens the in-page facelet import dialog, seeded with the current state. */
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

  // The dialog is a plain form: Enter inside the textarea inserts a newline (the
  // global shortcut handler ignores text fields), and Import validates before
  // closing so an illegal string keeps the user in the dialog with the reason.
  stateForm.addEventListener('submit', (event) => {
    event.preventDefault();
    submitImport();
  });
  stateCancel.addEventListener('click', closeImportDialog);
  stateDialog.addEventListener('click', (event) => {
    if (event.target === stateDialog) closeImportDialog();
  });

  /**
   * Restores a cube shared through `#state=<facelets>`. An absent hash is
   * normal; an invalid one leaves the cube untouched and says why instead of
   * guessing.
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

  /** A pasted `#state=…` in the same tab fires `hashchange` without reloading. */
  function onHashChange(): void {
    if (!canTurn()) return;
    const value = hashState();
    if (value === null) {
      // Removing the hash in the same tab means "no shared state": go back to
      // the solved cube so the address and the picture stay in sync. Any other
      // hash payload is not a shared state either, so drop it as well.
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

  /** Copies a link that reopens the page with the current state. */
  function shareState(): void {
    if (!canTurn()) return;
    publishHash();

    // A solved cube is the default address, so it needs no `#state=` suffix.
    const url = new URL(location.href);
    const facelets = state.toFacelets();
    url.hash = facelets === config.solvedFacelets ? '' : `state=${facelets}`;

    // The clipboard write is async and can resolve after the user has moved on
    // (scrambled, reset, started a solve). Reporting then would overwrite that
    // newer status with a stale "copied" message, so only write the result if
    // neither the status nor the cube changed while the write was in flight.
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
    // Never pull past the orbit limit: a clamped enter would otherwise leave the
    // exit with a different distance than the user started with.
    const target = Math.min(distance * COMPARE_ZOOM_OUT, controls.maxDistance);
    compareZoom = distance > 0 ? target / distance : 1;
    camera.position.copy(controls.target).addScaledVector(offset, compareZoom);
    controls.update();
  }

  /**
   * Undoes the widen on the *current* view instead of snapping back to the saved
   * position, so orbiting or zooming during the comparison survives the exit.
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
    // The main cube is about to be hidden, so its hover cue has to go with it.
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
    // The shadow map is refreshed on demand; without this the main cube
    // would keep the map rendered for the comparison cubes.
    renderer.shadowMap.needsUpdate = true;
    view.clearHighlight();
    panel.setCompare(null);
    compareKey = '';
    compareReported = false;
    restoreAfterCompare();
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  }

  /** Jumps both comparison cubes to their solved state without waiting out the replay. */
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

  /** Shared guard for anything that turns the cube. */
  function canTurn(): boolean {
    return !solving && !comparison.active;
  }

  /** Exploding offsets every piece radially, so a turn would rotate about the
   *  wrong centre. Collapse first whenever the cube is about to move. */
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
   * @param merge true when this press is the second half of a double press on the
   *   same face, so it should complete one 180° turn instead of adding a quarter.
   */
  function turn(move: M, merge = false): void {
    if (!canTurn()) return;
    collapseExplode();
    view.clearHighlight();

    // A manual turn means "I take over". Cancelling drops the rest of the queued
    // solution; without it the remaining moves keep playing behind the input for
    // seconds while the status sits on "转动中…". Only done when a plan exists,
    // so two quick key presses still queue two turns.
    if (plan) {
      animator.cancel();
      clearPlan();
    }

    mergingTap = false;

    if (merge && animator.extendToHalfTurn(config.moveToTurn(move))) {
      panel.setStatus(`转 ${config.formatMove(config.withTurns(move, 2))}`, 'busy');
      return;
    }

    // The merge may still apply to the history entry even when the first turn has
    // already finished animating (see `onTurnApplied`).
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
      // The decomposition terms are exact only without post-processing; the
      // `no-post` entry keeps the full lighting but bypasses it for comparison.
      postfx.setBypass((mode as InspectMode) !== 'normal');
      // Some modes change what is rendered into the shadow pass (or restore a
      // light that casts); refresh the on-demand map so it can never be stale.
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
    // Re-read the device pixel ratio too: moving the window to another monitor
    // or zooming the page changes it, and a stale value renders either blurry
    // or needlessly expensive. `apply` keeps the adaptive cap intact.
    quality.apply();
    postfx.syncSize();
  });

  const timer = new THREE.Timer();
  timer.connect(document);

  let revealed = false;

  const renderFrame = (timestamp: number) => {
    timer.update(timestamp);
    // The raw delta feeds the stats HUD; the simulation clamps it so a long tab
    // switch cannot teleport an animation.
    const rawDelta = timer.getDelta();
    const delta = Math.min(rawDelta, 0.05);
    postfx.syncSize();

    if (comparison.active) {
      comparison.update(delta);
      controls.update();
      // The comparison cubes are separate views; refresh the shadow map while
      // they are moving so their shadows track the turns.
      renderer.shadowMap.needsUpdate = true;
      // Each half is drawn with its own cube visible, so the whole-frame AO
      // prepass and desktop reflection do not apply here; bloom + FXAA still do.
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

      // A hover cue only tells the truth while a gesture can act on it; playback,
      // a solve or a comparison would leave the rim promising a turn that the
      // next press will not perform.
      if (solving || animator.isBusy) view.clearHighlight();
      view.update(delta);

      // Explode is eased in the render loop rather than inside the view, so the
      // view stays a pure mirror of the logical state.
      if (!animator.isBusy && view.explode !== explodeTarget) {
        if (prefersReducedMotion()) {
          view.explode = explodeTarget;
        } else {
          const next = view.explode + (explodeTarget - view.explode) * Math.min(1, delta * 5.5);
          view.explode = Math.abs(next - explodeTarget) < 0.003 ? explodeTarget : next;
        }
        view.sync();
      }

      // TurnAnimator moves the meshes directly between sync points, so the
      // shadow map has to refresh every frame while a turn is in flight.
      if (animator.isBusy) renderer.shadowMap.needsUpdate = true;

      controls.update();
      postfx.render(camera, (r, cam) => r.render(scene, cam));
    }

    const { calls, triangles } = renderer.info.render;
    frameStats.sample(rawDelta, calls, triangles);
    renderer.info.reset();
    quality.sample(rawDelta);

    // Reveal only after a frame has actually been rendered, so the fade-in never
    // exposes an empty canvas or a half-populated HUD.
    if (!revealed) {
      revealed = true;
      document.documentElement.classList.add('is-ready');
    }
  };

  renderer.setAnimationLoop(renderFrame);

  // Losing the GPU context (driver reset, tab eviction) stops the animation
  // loop; without these handlers the page would stay frozen on a black canvas.
  // Three.js re-initialises its GL state on restore, and the next frame's
  // shadow refresh brings the scene back.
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
  // A `#state=<facelets>` in the address restores that cube instead of the
  // solved one; an invalid string reports why and leaves the cube alone.
  restoreFromHash();
  window.addEventListener('hashchange', onHashChange);

  // Build solver tables in the background so the first solve feels instant.
  if (config.solver.warmUp) {
    const warmUp = config.solver.warmUp;
    window.setTimeout(() => warmUp(), config.warmUpDelay ?? 800);
  }

  config.afterInit?.(app);

  return app;
}
