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
import { createCamera, createControls, CameraTween, ORBIT_TARGET, VIEW_PRESETS } from './scene/camera.ts';
import { createInspector, type InspectMode } from './scene/inspect.ts';
import { createDesktop } from './scene/desktop.ts';
import { setupLighting } from './scene/lighting.ts';
import { createRenderer, createScene } from './scene/renderer.ts';
import { mountStats } from './scene/stats.ts';
import { mountPanel, type PlanPhase } from './ui/panel.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#stage');
if (!canvas) throw new Error('canvas #stage not found');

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
/** Set while a worker solve is in flight, so input cannot race it. */
let solving = false;

const comparison = new Comparison(scene, view.group);
const cameraTween = new CameraTween();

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
  reset: () => reset(),
  explode: () => toggleExplode(),
  setView: (preset) => applyViewPreset(preset),
  seek: (index) => seek(index),
  playPause: () => togglePlay(),
  step: (delta) => stepPlan(delta),
  setInspect: (mode) => inspector.apply(mode as InspectMode),
  importState: () => importFacelets(),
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

  const target = ORBIT_TARGET.clone().add(
    new THREE.Vector3(entry.offset[0], entry.offset[1], entry.offset[2]),
  );
  cameraTween.start(camera, target);
}

/** Solutions play faster than manual turns, otherwise 130 moves drag on. */
function applySpeed(): void {
  animator.speed = baseSpeed * (playing ? 3 : 1);
  // Comparison mode owns its own animators, so the slider has to reach them
  // too — otherwise moving it mid-comparison changes nothing.
  comparison.setSpeed(baseSpeed);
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
    return;
  }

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
  panel.setStatus('两阶段搜索中…', 'busy');

  const snapshot = FastCube.from(state);

  try {
    const result = await twoPhase.solve(snapshot);

    if (state.isSolved()) return;

    // Report post-merge counts so the two numbers add up to the total.
    const split = result.split;
    const detail = result.truncated ? ' · 预算耗尽' : '';
    play(
      result.moves.map(toMove),
      `${result.length} 步（${split}+${result.length - split}）· ${result.searchMs.toFixed(0)}ms${detail}`,
      twoPhasePhases(split, result.length),
    );
  } catch (error) {
    console.error(error);
    panel.setStatus('两阶段求解失败', 'busy');
  } finally {
    solving = false;
  }
}

const NOTATION = /^([URFDLB])(2'?|'?)$/;

/** Parses the worker's notation back into moves. */
function toMove(label: string): Move {
  const match = NOTATION.exec(label);
  if (!match) throw new Error(`bad move from worker: ${label}`);
  const suffix = match[2];
  return {
    face: match[1] as Move['face'],
    turns: suffix.startsWith('2') ? 2 : suffix === "'" ? 3 : 1,
  };
}

function reset(): void {
  if (!canTurn()) return;
  collapseExplode();
  animator.cancel();
  clearPlan();
  state.reset();
  view.sync();
  history.length = 0;
  panel.setMoves(history);
  panel.setStatus('已还原', 'solved');
}

/** Loads a state from a pasted URFDLB facelet string. */
function importFacelets(): void {
  if (!canTurn()) return;

  const text = window.prompt('粘贴 54 位面片串（URFDLB 顺序，可含空格）');
  if (!text) return;

  try {
    const next = fromFacelets(text);
    collapseExplode();
    animator.cancel();
    clearPlan();
    history.length = 0;
    panel.setMoves(history);
    state.copyFrom(next);
    view.sync();

    const solved = state.isSolved();
    panel.setStatus(solved ? '已还原' : '已导入状态', solved ? 'solved' : 'idle');
  } catch (error) {
    panel.setStatus(`状态非法：${(error as Error).message}`, 'busy');
  }
}

/** Last cursor pair pushed to the overlay, so the DOM is only touched on change. */
let compareKey = '';
/** Set once the comparison has been reported, so the status is not rewritten every frame. */
let compareReported = false;
/** Camera position before comparison widened the view. */
let savedCameraPosition: THREE.Vector3 | null = null;

/**
 * Splitting the screen halves the horizontal field of view, so the same camera
 * distance makes each cube look twice as large. Pull back to compensate.
 */
function widenForCompare(): void {
  savedCameraPosition = camera.position.clone();
  const offset = camera.position.clone().sub(controls.target).multiplyScalar(1.5);
  camera.position.copy(controls.target).add(offset);
  controls.update();
}

function restoreAfterCompare(): void {
  if (!savedCameraPosition) return;
  camera.position.copy(savedCameraPosition);
  savedCameraPosition = null;
  controls.update();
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

  try {
    const layerStarted = performance.now();
    const layer = solveLayerByLayer(snapshot);
    const layerMs = performance.now() - layerStarted;

    panel.setStatus('两阶段搜索中…', 'busy');
    const twoPhaseSolution = await twoPhase.solve(FastCube.from(snapshot));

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
        moves: twoPhaseSolution.moves.map(toMove),
      },
      baseSpeed,
    );

    compareKey = '';
    compareReported = false;
    widenForCompare();
    panel.setCompare(comparison.progress);
    panel.setStatus(
      `对比：${layer.moves.length} 步 vs ${twoPhaseSolution.length} 步`,
      'busy',
    );
  } catch (error) {
    console.error(error);
    panel.setStatus('对比失败', 'busy');
  } finally {
    solving = false;
  }
}

function exitCompare(): void {
  if (!comparison.active) return;
  comparison.stop();
  panel.setCompare(null);
  compareKey = '';
  compareReported = false;
  restoreAfterCompare();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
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
  };

  /**
   * Plays both solutions to the end at high speed and asserts that each side
   * ends solved. Catches mistakes in the second cube's wiring (wrong snapshot,
   * wrong animator, wrong move list) that a visual check would miss.
   */
  async function checkCompare(): Promise<{ left: string; right: string }> {
    const snapshot = state.clone();
    const layer = solveLayerByLayer(snapshot);
    const twoPhaseSolution = await twoPhase.solve(FastCube.from(snapshot));

    comparison.start(
      { name: '层先法', detail: '', from: snapshot, moves: layer.moves },
      { name: '两阶段', detail: '', from: snapshot, moves: twoPhaseSolution.moves.map(toMove) },
      500,
    );

    // Drive the animators directly instead of waiting on frames: the result
    // must not depend on the tab's frame rate.
    let guard = 0;
    while (!comparison.finished && guard++ < 20_000) comparison.update(0.1);

    const progress = comparison.progress;
    comparison.stop();
    return { left: progress.left.facelets, right: progress.right.facelets };
  }

  // Open the page with ?check to assert that what is drawn always matches the
  // logical state, over the solved cube and a batch of random scrambles.
  if (new URLSearchParams(location.search).has('check')) {
    void (async () => {
      const { checkRenderedFaces, checkDesktopShadow, checkHighlightVisible } = await loadCheck();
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
      const highlight = checkHighlightVisible(renderer, scene, view, { axis: 0, layer: 1 });
      if (!highlight.ok) total++;
      results.push(
        `悬停高亮 → ${highlight.ok ? 'ok' : 'invisible'}（${highlight.changedPixels} px 变化，${highlight.litPieces} 块）`,
      );
      console.log(results[results.length - 1]);

      // Comparison mode: both sides must reach the solved state.
      state.applyMoves(randomScramble());
      view.sync();
      const compared = await checkCompare();
      const compareOk = compared.left === SOLVED_FACELETS && compared.right === SOLVED_FACELETS;
      if (!compareOk) total++;
      results.push(`对比模式 → ${compareOk ? 'ok' : 'not solved'}`);
      console.log(results[results.length - 1]);

      // The floating cube must actually leave a shadow on the desk. This is the
      // only check that would catch a light moved onto the camera's side, where
      // the shadow hides behind the cube and disappears with no error at all.
      const shadow = checkDesktopShadow(renderer, scene);
      if (!shadow.ok) total++;
      results.push(
        `桌面投影 → ${shadow.ok ? 'ok' : 'missing'}（${shadow.shadowPixels}/${shadow.deskPixels} 暗 ${shadow.maxDrop.toFixed(0)}/255）`,
      );
      console.log(results[results.length - 1]);

      state.reset();
      view.sync();
      panel.setStatus(total === 0 ? '自检通过' : `自检失败 ${total}`, total === 0 ? 'solved' : 'busy');
    })();
  }
}
