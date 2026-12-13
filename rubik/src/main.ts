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
  parseMoves,
  turnToMove,
  type Move,
  type Turn,
} from './cube/CubeState.ts';
import { CubeView } from './cube/CubeView.ts';
import { TurnAnimator } from './cube/TurnAnimator.ts';
import { FastCube } from './solver/fastCube.ts';
import { solveLayerByLayer } from './solver/beginner.ts';
import { createCamera, createControls, CameraTween, ORBIT_TARGET, VIEW_PRESETS } from './scene/camera.ts';
import { addShadowCatcher, setupLighting } from './scene/lighting.ts';
import { createRenderer, createScene } from './scene/renderer.ts';
import { mountPanel } from './ui/panel.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#stage');
if (!canvas) throw new Error('canvas #stage not found');

const renderer = createRenderer(canvas);
const scene = createScene();
const camera = createCamera(window.innerWidth / window.innerHeight);
const controls = createControls(camera, canvas);

setupLighting(scene, renderer);
addShadowCatcher(scene);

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
}

let plan: PlaybackPlan | null = null;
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

const panel = mountPanel({
  scramble: () => scramble(),
  solve: () => solve(),
  compare: () => startCompare(),
  reset: () => reset(),
  explode: () => toggleExplode(),
  setView: (preset) => applyViewPreset(preset),
  seek: (index) => seek(index),
  setSpeed: (speed) => {
    baseSpeed = speed;
    applySpeed();
  },
});

function toggleExplode(): void {
  if (solving || comparison.active) return;
  if (animator.isBusy || plan) return;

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
  animator.speed = baseSpeed * (plan ? 3 : 1);
}

function clearPlan(): void {
  plan = null;
  panel.setPlan(null);
  applySpeed();
}

animator.onTurnApplied = (turn: Turn) => {
  if (plan) {
    plan.cursor++;
    panel.setPlan({ moves: plan.labels, cursor: plan.cursor });
    return;
  }

  history.push(formatMove(turnToMove(turn)));
  panel.setMoves(history);
};

animator.onIdle = () => {
  const solved = state.isSolved();
  if (solved) clearPlan();
  panel.setStatus(solved ? '已还原' : '未还原', solved ? 'solved' : 'idle');
};

/** Rebuilds the cube at move `index` of the active plan, without animating. */
function seek(index: number): void {
  if (!plan || solving || comparison.active) return;

  const clamped = Math.max(0, Math.min(plan.moves.length, index));
  collapseExplode();
  animator.cancel();
  state.copyFrom(plan.base);
  state.applyMoves(plan.moves.slice(0, clamped));
  view.sync();

  plan.cursor = clamped;
  panel.setPlan({ moves: plan.labels, cursor: plan.cursor });

  const solved = state.isSolved();
  panel.setStatus(
    solved ? '已还原' : `第 ${clamped} / ${plan.moves.length} 步`,
    solved ? 'solved' : 'idle',
  );
}

function scramble(): void {
  if (solving) return;
  collapseExplode();
  animator.cancel();
  clearPlan();
  history.length = 0;
  panel.setMoves(history);
  panel.setStatus('打乱中…', 'busy');
  animator.enqueueMoves(randomScramble());
}

/** Shared tail of both solvers: turn a move list into the replay plan. */
function play(moves: Move[], summary: string): void {
  plan = {
    moves,
    labels: moves.map(formatMove),
    cursor: 0,
    base: state.clone(),
  };
  panel.setPlan({ moves: plan.labels, cursor: 0 });
  applySpeed();
  panel.setStatus(summary, 'busy');
  animator.enqueueMoves(moves);
}

function solve(): void {
  if (solving) return;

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
  play(solution.moves, `${solution.moves.length} 步（${stageSummary}）· ${elapsed.toFixed(0)}ms`);
}

async function solveTwoPhase(): Promise<void> {
  solving = true;
  panel.setStatus('两阶段搜索中…', 'busy');

  const snapshot = FastCube.from(state);

  try {
    const result = await twoPhase.solve(snapshot);

    if (state.isSolved()) return;

    play(
      result.moves.map(toMove),
      `${result.length} 步（${result.phase1}+${result.phase2}）· ${result.searchMs.toFixed(0)}ms`,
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
  if (solving) return;
  collapseExplode();
  animator.cancel();
  clearPlan();
  state.reset();
  view.sync();
  history.length = 0;
  panel.setMoves(history);
  panel.setStatus('已还原', 'solved');
}

/** Last cursor pair pushed to the overlay, so the DOM is only touched on change. */
let compareKey = '';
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
  restoreAfterCompare();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}

/** Shared guard for anything that turns the cube. */
function canTurn(): boolean {
  return !solving && !comparison.active;
}

function turn(move: Move): void {
  if (!canTurn()) return;
  collapseExplode();
  clearPlan();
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
});

bindKeyboard({
  onMove: (move) => turn(move),
  onScramble: () => {
    if (comparison.active) {
      exitCompare();
      panel.setStatus(state.isSolved() ? '已还原' : '未还原', state.isSolved() ? 'solved' : 'idle');
    }
    scramble();
  },
  onSolve: () => {
    if (comparison.active) return;
    solve();
  },
  onCompare: () => {
    void startCompare();
  },
  onExplode: () => toggleExplode(),
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && comparison.active) {
    exitCompare();
    panel.setStatus(state.isSolved() ? '已还原' : '未还原', state.isSolved() ? 'solved' : 'idle');
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
});

const timer = new THREE.Timer();
timer.connect(document);

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  const delta = Math.min(timer.getDelta(), 0.05);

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

    if (comparison.finished) {
      panel.setStatus(
        `对比完成：${progress.left.total} 步 vs ${progress.right.total} 步`,
        'solved',
      );
    }
    return;
  }

  animator.update(delta);
  cameraTween.update(camera, delta);

  // Explode is eased in the render loop rather than inside the view, so the
  // view stays a pure mirror of the logical state.
  if (!animator.isBusy && view.explode !== explodeTarget) {
    const next = view.explode + (explodeTarget - view.explode) * Math.min(1, delta * 5.5);
    view.explode = Math.abs(next - explodeTarget) < 0.003 ? explodeTarget : next;
    view.sync();
  }

  controls.update();
  renderer.render(scene, camera);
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
    startCompare: () => startCompare(),
    exitCompare: () => exitCompare(),
    seek: (index: number) => seek(index),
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
      const { checkRenderedFaces } = await loadCheck();
      const results: string[] = [];
      let total = 0;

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

      // Comparison mode: both sides must reach the solved state.
      state.applyMoves(randomScramble());
      view.sync();
      const compared = await checkCompare();
      const compareOk = compared.left === SOLVED_FACELETS && compared.right === SOLVED_FACELETS;
      if (!compareOk) total++;
      results.push(`对比模式 → ${compareOk ? 'ok' : 'not solved'}`);
      console.log(results[results.length - 1]);

      state.reset();
      view.sync();
      panel.setStatus(total === 0 ? '自检通过' : `自检失败 ${total}`, total === 0 ? 'solved' : 'busy');
    })();
  }
}
