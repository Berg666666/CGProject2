import './style.css';
import * as THREE from 'three';
import { bindKeyboard } from './app/input.ts';
import { bindDragTurn } from './app/dragTurn.ts';
import { Comparison } from './app/compare.ts';
import { randomScramble } from './app/scramble.ts';
import { TwoPhaseClient } from './app/twoPhaseClient.ts';
import {
  CubeState,
  SOLVED_FACELETS,
  formatMove,
  formatMoves,
  moveToTurn,
  parseMove,
  parseMoves,
  turnToMove,
  type Move,
  type Turn,
} from './cube/CubeState.ts';
import { CubeView } from './cube/CubeView.ts';
import { fromFacelets } from './cube/codec.ts';
import { layerOfSticker } from './cube/turnPick.ts';
import { TurnAnimator } from './cube/TurnAnimator.ts';
import { FastCube } from './solver/fastCube.ts';
import { solveLayerByLayer } from './solver/beginner.ts';
import {
  createCamera,
  createControls,
  ensureCameraFits,
  framingDistance,
  CameraTween,
  ORBIT_TARGET,
  VIEW_PRESETS,
} from './scene/camera.ts';
import { createInspector, type InspectMode } from './scene/inspect.ts';
import { createDesktop } from './scene/desktop.ts';
import { setupLighting } from './scene/lighting.ts';
import { createRenderer, createScene } from './scene/renderer.ts';
import { mountStats } from './scene/stats.ts';
import { mountPanel, type PlanPhase } from './ui/panel.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#stage');
if (!canvas) throw new Error('canvas #stage not found');

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`missing element: ${selector}`);
  return element;
}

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
const desktop = createDesktop(scene);
const inspector = createInspector(scene, rig, desktop.group);
const frameStats = mountStats('#stats');

// Comparison mode renders the scene twice per frame and the shadow pass renders
// it again; with the default auto-reset `info.render.calls` would only describe
// the last of those passes. Reset by hand once per frame instead.
renderer.info.autoReset = false;

const state = new CubeState();
const view = new CubeView(state);
scene.add(view.group);

const animator = new TurnAnimator(state, view);

/** Moves performed since the last reset, shown in the bottom bar. */
const history: string[] = [];

/** Active solution being played back, if any. */
interface PlaybackPlan {
  moves: Move[];
  labels: string[];
  cursor: number;
  /** State the plan starts from, so the cursor can be moved backwards. */
  base: CubeState;
  /** Stage boundaries, used to colour and label the timeline. */
  phases: PlanPhase[];
}

let plan: PlaybackPlan | null = null;
/** True while the animator is playing `plan` on its own. */
let playing = false;
let baseSpeed = 2;
/** Solutions play faster than manual turns, otherwise 130 moves drag on. */
const SOLUTION_SPEED_BOOST = 3;
/** Set while a worker solve is in flight, so input cannot race it. */
let solving = false;
/** Clears the worker request in flight; set while solving so Esc can cancel it. */
let cancelPendingSolve: (() => void) | null = null;

const comparison = new Comparison(scene, view.group);
const cameraTween = new CameraTween();

// A preset tween must yield the moment the user grabs the camera, otherwise
// the next frame would overwrite their drag with the interpolated position.
controls.addEventListener('start', () => cameraTween.cancel(camera, false));

/** 0 = closed, 1 = separated; the loop eases the view towards this. */
let explodeTarget = 0;

/** Exploding offsets every piece radially, so a turn would rotate about the
 *  wrong centre. Collapse first whenever the cube is about to move. */
function collapseExplode(): void {
  if (view.explode === 0 && explodeTarget === 0) return;
  view.explode = 0;
  explodeTarget = 0;
  view.sync();
  panel.setExploded(false);
}

const twoPhase = new TwoPhaseClient();
twoPhase.onProgress = (label, fraction) => {
  if (!solving) return;
  panel.setStatus(`构建剪枝表 ${label} ${Math.round(fraction * 100)}%`, 'busy');
};
twoPhase.onReady = (stats) => {
  // Handy during development and when writing the report: the numbers come
  // from the same build the search will use.
  if (import.meta.env.DEV) {
    console.info(
      `[two-phase] ${(stats.bytes / 1e6).toFixed(1)} MB, ${stats.buildMs.toFixed(0)} ms`,
      stats.diameters,
    );
  }
};

const panel = mountPanel({
  scramble: () => scramble(),
  solve: () => solve(),
  compare: () => startCompare(),
  finishCompare: () => finishCompare(),
  reset: () => reset(),
  explode: () => toggleExplode(),
  setView: (preset) => applyViewPreset(preset),
  seek: (index) => seek(index),
  playPause: () => togglePlay(),
  step: (delta) => stepPlan(delta),
  setInspect: (mode) => inspector.apply(mode as InspectMode),
  importState: () => importFacelets(),
  share: () => shareState(),
  setSpeed: (speed) => {
    baseSpeed = speed;
    applySpeed();
  },
});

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
  cameraTween.start(camera, target);
}

function solutionSpeed(): number {
  return baseSpeed * SOLUTION_SPEED_BOOST;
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

/** Stage boundaries of the layer method, one entry per non-empty stage. */
function stagesOf(solution: { stages: { name: string; moves: number }[] }): PlanPhase[] {
  return solution.stages
    .filter((stage) => stage.moves > 0)
    .map((stage) => ({ label: stage.name, length: stage.moves }));
}

/** Phase 1 drives the cube into G1; phase 2 finishes inside it. */
function twoPhasePhases(split: number, total: number): PlanPhase[] {
  const boundary = Math.max(0, Math.min(split, total));
  const phases: PlanPhase[] = [];
  if (boundary > 0) phases.push({ label: '进入 G1', length: boundary });
  if (total > boundary) phases.push({ label: 'G1 内收尾', length: total - boundary });
  return phases;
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

animator.onTurnApplied = (turn: Turn) => {
  if (plan) {
    plan.cursor++;
    publishPlan();
    // A running solution would call replaceState on every step; throttle it
    // while playing and publish the exact state as soon as playback pauses or
    // ends (seek and manual turns already publish synchronously).
    if (playing) scheduleHash();
    else publishHash();
    return;
  }

  publishHash();

  const move = turnToMove(turn);
  const label = formatMove(move);
  const last = history[history.length - 1];

  // Two presses of one face within the double-press window are one 180° turn.
  // The animator merges them when the first is still running; when it has
  // already finished the result is identical either way, so the history still
  // shows the single move the user asked for.
  if (mergingTap && move.turns === 1 && last === label) {
    history[history.length - 1] = formatMove({ face: move.face, turns: 2 });
  } else {
    history.push(label);
  }
  mergingTap = false;
  panel.setMoves(history);
};

animator.onIdle = () => {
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
};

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
  animator.enqueueMoves(randomScramble());
}

/** Shared tail of both solvers: turn a move list into the replay plan. */
function play(moves: Move[], summary: string, phases: PlanPhase[] = []): void {
  plan = {
    moves,
    labels: moves.map(formatMove),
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

function solve(): void {
  // `canTurn` is the single gate for commands that rebuild the cube: while a
  // comparison is running the main cube is hidden, so solving it instead would
  // drive a state machine the user cannot see.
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

  if (panel.getSolver() === 'kociemba') {
    void solveTwoPhase();
    return;
  }

  const started = performance.now();
  let solution;
  try {
    solution = solveLayerByLayer(state);
  } catch (error) {
    console.error(error);
    panel.setStatus('求解失败', 'busy');
    return;
  }
  const elapsed = performance.now() - started;

  const stageSummary = solution.stages
    .filter((stage) => stage.moves > 0)
    .map((stage) => stage.moves)
    .join('+');
  play(
    solution.moves,
    `${solution.moves.length} 步（${stageSummary}）· ${elapsed.toFixed(0)}ms`,
    stagesOf(solution),
  );
}

async function solveTwoPhase(): Promise<void> {
  solving = true;
  panel.setStatus('两阶段搜索中…（Esc 取消）', 'busy');

  const snapshot = FastCube.from(state);

  let cancelled = false;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    twoPhase.cancel();
  };
  cancelPendingSolve = cancel;

  try {
    const result = await twoPhase.solve(snapshot);

    if (cancelled || state.isSolved()) return;

    // Report post-merge counts so the two numbers add up to the total.
    const split = result.split;
    const detail = result.truncated ? ' · 预算耗尽' : '';
    play(
      result.moves.map(parseMove),
      `${result.length} 步（${split}+${result.length - split}）· ${result.searchMs.toFixed(0)}ms${detail}`,
      twoPhasePhases(split, result.length),
    );
  } catch (error) {
    if (cancelled) {
      const solved = state.isSolved();
      panel.setStatus(solved ? '已还原' : '已取消求解', solved ? 'solved' : 'idle');
    } else {
      console.error(error);
      panel.setStatus('两阶段求解失败', 'busy');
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

/** Facelet string last written to the URL hash, so unchanged states do nothing. */
let lastHashFacelets = '';
/** Pending throttled hash write, cancelled by an immediate publish. */
let hashTimer: number | null = null;

/**
 * Mirrors the cube into the URL hash (`#state=<54 位>`), or clears it when the
 * cube is solved so a plain visit keeps a clean address. `replaceState` never
 * adds a history entry, so playback cannot flood the back button.
 */
function publishHash(): void {
  if (hashTimer !== null) {
    window.clearTimeout(hashTimer);
    hashTimer = null;
  }

  const facelets = state.toFacelets();
  if (facelets === lastHashFacelets) return;
  lastHashFacelets = facelets;
  const base = `${location.pathname}${location.search}`;
  window.history.replaceState(
    null,
    '',
    facelets === SOLVED_FACELETS ? base : `${base}#state=${facelets}`,
  );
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
function loadState(next: CubeState, label: string): void {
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
    const next = fromFacelets(stateInput.value);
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
 * Restores a cube shared through `#state=<54 位>`. An absent hash is normal;
 * an invalid one leaves the cube untouched and says why instead of guessing.
 */
function restoreFromHash(): void {
  const value = hashState();
  if (value === null) {
    lastHashFacelets = state.toFacelets();
    return;
  }

  try {
    loadState(fromFacelets(value), '已从链接恢复状态');
  } catch (error) {
    lastHashFacelets = state.toFacelets();
    panel.setStatus(`链接中的状态非法：${(error as Error).message}`, 'busy');
  }
}

/** A pasted `#state=…` in the same tab fires `hashchange` without reloading. */
function onHashChange(): void {
  if (!canTurn()) return;
  const value = hashState();
  if (value === null) return;

  try {
    const next = fromFacelets(value);
    if (next.toFacelets() !== state.toFacelets()) loadState(next, '已从链接恢复状态');
  } catch (error) {
    panel.setStatus(`链接中的状态非法：${(error as Error).message}`, 'busy');
  }
}

/** Clipboard write with a selection fallback for contexts without the async API. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission denied or insecure context: fall through to the legacy path.
  }

  try {
    const scratch = document.createElement('textarea');
    scratch.value = text;
    scratch.setAttribute('readonly', '');
    scratch.style.position = 'fixed';
    scratch.style.opacity = '0';
    document.body.appendChild(scratch);
    scratch.select();
    const ok = document.execCommand('copy');
    scratch.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Copies a link that reopens the page with the current state. */
function shareState(): void {
  if (!canTurn()) return;
  publishHash();

  // A solved cube is the default address, so it needs no `#state=` suffix.
  const url = new URL(location.href);
  const facelets = state.toFacelets();
  url.hash = facelets === SOLVED_FACELETS ? '' : `state=${facelets}`;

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
    twoPhase.cancel();
  };
  cancelPendingSolve = cancel;

  try {
    const layerStarted = performance.now();
    const layer = solveLayerByLayer(snapshot);
    const layerMs = performance.now() - layerStarted;

    panel.setStatus('两阶段搜索中…（Esc 取消）', 'busy');
    const twoPhaseSolution = await twoPhase.solve(FastCube.from(snapshot));
    if (cancelled) return;

    comparison.start(
      {
        name: '层先法',
        detail: `${layer.moves.length} 步 · ${layerMs.toFixed(0)}ms`,
        from: snapshot,
        moves: layer.moves,
      },
      {
        name: '两阶段',
        detail: `${twoPhaseSolution.length} 步 · ${twoPhaseSolution.searchMs.toFixed(0)}ms`,
        from: snapshot,
        moves: twoPhaseSolution.moves.map(parseMove),
      },
      solutionSpeed(),
    );

    compareKey = '';
    compareReported = false;
    cameraTween.cancel(camera);
    widenForCompare();
    panel.setCompare(comparison.progress);
    panel.setStatus(
      `对比：${layer.moves.length} 步 vs ${twoPhaseSolution.length} 步`,
      'busy',
    );
  } catch (error) {
    if (cancelled) {
      const solved = state.isSolved();
      panel.setStatus(solved ? '已还原' : '已取消求解', solved ? 'solved' : 'idle');
    } else {
      console.error(error);
      panel.setStatus('对比失败', 'busy');
    }
  } finally {
    if (cancelPendingSolve === cancel) cancelPendingSolve = null;
    solving = false;
  }
}

function exitCompare(): void {
  if (!comparison.active) return;
  comparison.stop();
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

/** Set while a double press is being completed by its second quarter turn. */
let mergingTap = false;

/**
 * @param merge true when this press is the second half of a double press on the
 *   same face, so it should complete one 180° turn instead of adding a quarter.
 */
function turn(move: Move, merge = false): void {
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

  if (merge && animator.extendToHalfTurn(moveToTurn(move))) {
    panel.setStatus(`转 ${formatMove({ face: move.face, turns: 2 })}`, 'busy');
    return;
  }

  // The merge may still apply to the history entry even when the first turn has
  // already finished animating (see `onTurnApplied`).
  mergingTap = merge;
  panel.setStatus('转动中…', 'busy');
  animator.enqueueMove(move);
}

bindDragTurn({
  element: canvas,
  camera,
  controls,
  state,
  view,
  onMove: (move) => turn(move),
  blocked: () => !canTurn() || animator.isBusy,
  // Hovering promises a layer; the cue has to name the same layer a drag would
  // turn, so both go through `layerOfSticker`.
  onHover: (pick) => {
    if (!pick) {
      view.clearHighlight();
      return;
    }
    const cubie = state.cubies[pick.cubieIndex];
    view.highlightLayer(cubie ? layerOfSticker(cubie.rot, pick.localNormal) : null);
  },
});

bindKeyboard({
  onMove: (move, merge) => turn(move, merge),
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
    solve();
  },
  onCompare: () => {
    void startCompare();
  },
  onExplode: () => toggleExplode(),
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  ensureCameraFits(camera, camera.aspect);
  camera.updateProjectionMatrix();
  // Re-read the pixel ratio too: moving the window to another monitor or
  // zooming the page changes it, and a stale value renders either blurry or
  // needlessly expensive.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
});

const timer = new THREE.Timer();
timer.connect(document);

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  // The raw delta feeds the stats HUD; the simulation clamps it so a long tab
  // switch cannot teleport an animation.
  const rawDelta = timer.getDelta();
  const delta = Math.min(rawDelta, 0.05);

  if (comparison.active) {
    comparison.update(delta);
    controls.update();
    comparison.render(renderer, camera);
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
      const next = view.explode + (explodeTarget - view.explode) * Math.min(1, delta * 5.5);
      view.explode = Math.abs(next - explodeTarget) < 0.003 ? explodeTarget : next;
      view.sync();
    }

    controls.update();
    renderer.render(scene, camera);
  }

  const { calls, triangles } = renderer.info.render;
  frameStats.sample(rawDelta, calls, triangles);
  renderer.info.reset();
});

panel.setStatus('已还原', 'solved');
// A `#state=<54 位>` in the address restores that cube instead of the solved
// one; an invalid string reports why and leaves the cube alone.
restoreFromHash();
window.addEventListener('hashchange', onHashChange);
document.body.classList.add('is-ready');

// Build the pruning tables in the background so the first solve feels instant.
window.setTimeout(() => twoPhase.warmUp(), 1200);

if (import.meta.env.DEV) {
  const loadCheck = () => import('../research/renderCheck.ts');
  // Verification hook: lets a headless self-check read the logical state and
  // drive the camera, which a pixel test needs in order to compare renders.
  (window as unknown as Record<string, unknown>).__cube = {
    THREE,
    state,
    view,
    animator,
    camera,
    controls,
    renderer,
    scene,
    comparison,
    inspector,
    fromFacelets,
    startCompare: () => startCompare(),
    exitCompare: () => exitCompare(),
    finishCompare: () => finishCompare(),
    seek: (index: number) => seek(index),
    /** Hover cue, exposed so a headless check can assert the layer it lights. */
    highlightLayer: (layer: { axis: 0 | 1 | 2; layer: 1 | -1 } | null) => view.highlightLayer(layer),
    applyMovesNow: (text: string) => {
      animator.cancel();
      clearPlan();
      state.applyMoves(parseMoves(text));
      view.sync();
      history.length = 0;
      panel.setMoves(history);
      const solved = state.isSolved();
      panel.setStatus(solved ? '已还原' : '未还原', solved ? 'solved' : 'idle');
    },
    checkRender: async () => (await loadCheck()).checkRenderedFaces(renderer, scene, state),
    checkCompare: () => checkCompare(),
    checkSolveCancel: () => checkSolveCancel(),
  };

  /**
   * Plays both solutions to the end at high speed and asserts that each side
   * ends solved. Catches mistakes in the second cube's wiring (wrong snapshot,
   * wrong animator, wrong move list) that a visual check would miss.
   */
  async function checkCompare(): Promise<{
    left: string;
    right: string;
    skippedLeft: string;
    skippedRight: string;
  }> {
    const snapshot = state.clone();
    const layer = solveLayerByLayer(snapshot);
    const twoPhaseSolution = await twoPhase.solve(FastCube.from(snapshot));
    const plans = [
      { name: '层先法', detail: '', from: snapshot, moves: layer.moves },
      { name: '两阶段', detail: '', from: snapshot, moves: twoPhaseSolution.moves.map(parseMove) },
    ];

    comparison.start(plans[0], plans[1], 500);

    // Drive the animators directly instead of waiting on frames: the result
    // must not depend on the tab's frame rate.
    let guard = 0;
    while (!comparison.finished && guard++ < 20_000) comparison.update(0.1);

    const progress = comparison.progress;
    comparison.stop();

    // Jump-to-end must also work from the middle of an active turn.
    comparison.start(plans[0], plans[1], 1);
    comparison.update(0.05);
    comparison.skipToEnd();
    const skipped = comparison.progress;
    comparison.stop();

    return {
      left: progress.left.facelets,
      right: progress.right.facelets,
      skippedLeft: skipped.left.facelets,
      skippedRight: skipped.right.facelets,
    };
  }

  /**
   * Cancels an in-flight two-phase solve the same way Escape does, then starts
   * a fresh solve and requires it to finish. This covers the worker teardown /
   * table rebuild path without relying on wall-clock timing.
   */
  async function checkSolveCancel(): Promise<{ ok: boolean; cancelledStatus: string; reSolveStatus: string }> {
    state.reset();
    state.applyMoves(randomScramble());
    view.sync();
    const before = state.toFacelets();

    const first = solveTwoPhase();
    // `solveTwoPhase` registers its canceller before its first await.
    handleEscape();
    await first;

    const cancelledStatus = document.querySelector('#status')?.textContent ?? '';
    const cancelledOk =
      cancelledStatus.includes('已取消求解') && !solving && state.toFacelets() === before;
    if (!cancelledOk) return { ok: false, cancelledStatus, reSolveStatus: '' };

    // The cancelled worker was terminated; this call must create a new one,
    // rebuild the tables and still produce a solution.
    await solveTwoPhase();
    const reSolveStatus = document.querySelector('#status')?.textContent ?? '';
    const resolvedOk = reSolveStatus.includes('步') && !solving && /^\d+$/.test(reSolveStatus.trim()[0] ?? '');

    animator.cancel();
    clearPlan();
    state.reset();
    view.sync();
    return { ok: resolvedOk, cancelledStatus, reSolveStatus };
  }

  // Open the page with ?check to assert that what is drawn always matches the
  // logical state, over the solved cube and a batch of random scrambles.
  if (new URLSearchParams(location.search).has('check')) {
    void (async () => {
      const { checkRenderedFaces, checkDesktopShadow, checkHighlightVisible, checkBakedAo } = await loadCheck();
      const results: string[] = [];
      let total = 0;

      // The colour check compares pixel hues against the logical state, so a
      // rim left over from a hover would read as a wrong sticker colour.
      view.clearHighlight();

      for (let i = 0; i < 6; i++) {
        const moves = i === 0 ? [] : randomScramble();
        const label = i === 0 ? '已还原' : formatMoves(moves);
        state.reset();
        state.applyMoves(moves);
        view.sync();

        const faces = checkRenderedFaces(renderer, scene, state);
        const bad = faces.reduce((sum, face) => sum + face.mismatches, 0);
        total += bad;
        results.push(`${label} → ${bad === 0 ? 'ok' : `${bad} mismatch`}`);
      }

      state.reset();
      view.sync();
      results.forEach((line) => console.log(line));

      // The hover rim lives in injected GLSL: it can fail to compile (three
      // logs and drops it) or compile but never leave zero. Both are invisible
      // in code review, so the check renders the same frame twice.
      const highlight = checkHighlightVisible(renderer, scene, view, () =>
        view.highlightLayer({ axis: 0, layer: 1 }),
      );
      if (!highlight.ok) total++;
      results.push(
        `悬停高亮 → ${highlight.ok ? 'ok' : 'invisible'}（${highlight.changedPixels} px 变化，${highlight.litPieces} 块）`,
      );
      console.log(results[results.length - 1]);

      // Baked AO is read in injected GLSL too: flattening the attribute to 1
      // must make the frame measurably lighter, or the bake never reaches the
      // lighting model.
      const ao = checkBakedAo(renderer, scene);
      if (!ao.ok) total++;
      results.push(
        `烘焙 AO → ${ao.ok ? 'ok' : 'no effect'}（${ao.darkenedPixels} px 变暗，最大 ${ao.maxDarkening.toFixed(0)}/255，${ao.bodies} 块）`,
      );
      console.log(results[results.length - 1]);

      // Comparison mode: both sides must reach the solved state.
      state.applyMoves(randomScramble());
      view.sync();
      const compared = await checkCompare();
      const compareOk =
        compared.left === SOLVED_FACELETS &&
        compared.right === SOLVED_FACELETS &&
        compared.skippedLeft === SOLVED_FACELETS &&
        compared.skippedRight === SOLVED_FACELETS;
      if (!compareOk) total++;
      results.push(`对比模式 → ${compareOk ? 'ok' : 'not solved'}`);
      console.log(results[results.length - 1]);

      // Escape-cancel must terminate the worker and leave the app usable; the
      // next solve has to rebuild the pruning tables and finish normally.
      const cancelCheck = await checkSolveCancel();
      if (!cancelCheck.ok) total++;
      results.push(
        `求解取消与重建 → ${cancelCheck.ok ? 'ok' : 'failed'}（${cancelCheck.cancelledStatus} → ${cancelCheck.reSolveStatus}）`,
      );
      console.log(results[results.length - 1]);

      // The floating cube must actually leave a shadow on the desk, and the
      // shadow must be contact-hardened (a measurable penumbra band). This is
      // the only check that would catch a light moved onto the camera's side
      // (the shadow hides behind the cube) or a PCSS patch that stopped
      // compiling and silently fell back to a hard edge.
      const shadow = checkDesktopShadow(renderer, scene);
      if (!shadow.ok) total++;
      results.push(
        `桌面投影 → ${shadow.ok ? 'ok' : 'missing'}（${shadow.shadowPixels}/${shadow.deskPixels} 暗 ${shadow.maxDrop.toFixed(0)}/255，半影 ${(shadow.penumbraShare * 100).toFixed(0)}%）`,
      );
      console.log(results[results.length - 1]);

      state.reset();
      view.sync();
      panel.setStatus(total === 0 ? '自检通过' : `自检失败 ${total}`, total === 0 ? 'solved' : 'busy');
    })();
  }
}
