import * as THREE from 'three';
import { bindKeyboard } from './app/input.ts';
import { bindDragTurnN } from './app/dragTurnN.ts';
import { ComparisonN } from './app/compareN.ts';
import { randomScrambleN } from './cubeN/scrambleN.ts';
import { Solver5Client } from './app/solver5Client.ts';
import {
  Cube5State,
  formatMove5,
  parseMove5,
} from './cubeN/Cube5State.ts';
import {
  moveToTurnN,
  solvedFaceletsN,
  turnToMoveN,
  type MoveN as Move4,
  type TurnN as Turn4,
} from './cubeN/CubeNState.ts';
import { applyFaceletsN } from './cubeN/codecN.ts';
import { CubeNView } from './cubeN/CubeNView.ts';
import { TurnAnimatorN } from './cubeN/TurnAnimatorN.ts';
import { hoverSlicesN } from './cubeN/turnPickN.ts';
import {
  VIEW_PRESETS,
  CameraTween,
  ORBIT_TARGET,
  createCamera,
  createControls,
  ensureCameraFits,
  framingDistance,
} from './scene/camera.ts';
import { createDesktop } from './scene/desktop.ts';
import { createInspector, type InspectMode } from './scene/inspect.ts';
import { mountLightingPreset, setupLighting } from './scene/lighting.ts';
import { createRenderer, createScene } from './scene/renderer.ts';
import { mountStats } from './scene/stats.ts';
import { mountPanel, type PlanPhase } from './ui/panel.ts';
import { copyText } from './ui/clipboard.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#stage');
if (!canvas) throw new Error('canvas #stage not found');

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`missing element: ${selector}`);
  return element;
}

const SOLVED_FACELETS_5 = solvedFaceletsN(5);
const stateDialog = requireElement<HTMLDialogElement>('#state-dialog');
const stateForm = requireElement<HTMLFormElement>('#state-form');
const stateInput = requireElement<HTMLTextAreaElement>('#state-input');
const stateError = requireElement<HTMLParagraphElement>('#state-error');
const stateCancel = requireElement<HTMLButtonElement>('#state-cancel');
const stateHint = document.querySelector<HTMLElement>('#state-hint');
if (stateHint) {
  stateHint.textContent =
    '粘贴 150 位 URFDLB 面片串（每面 25 格，可含空格，大小写不敏感）。当前状态已填入，可直接修改或覆盖粘贴；非法串会指出原因且不会改动当前魔方。';
}
const stateDialogTitle = document.querySelector<HTMLElement>('#state-dialog-title');
if (stateDialogTitle) stateDialogTitle.textContent = '导入五阶状态';
const stateButton = document.querySelector<HTMLElement>('#btn-state');
stateButton?.setAttribute('title', '粘贴 150 位 URFDLB 面片串导入五阶状态');
stateInput.placeholder = SOLVED_FACELETS_5;

// Both finishes share the same reduction; the selector picks how the reduced
// 3x3 state is finished (layer method vs Kociemba). Default to Kociemba, which
// is the shortest finish and what plain "求解" used before.
const solverSelect = document.querySelector<HTMLSelectElement>('#solver');
const solverLabelText = solverSelect?.closest('label')?.querySelector('span');
if (solverLabelText) solverLabelText.textContent = '收尾';
if (solverSelect) {
  for (const option of Array.from(solverSelect.options)) {
    if (option.value === 'layer') option.textContent = '层先收尾';
    else if (option.value === 'kociemba') option.textContent = '两阶段收尾';
  }
  solverSelect.title = '降阶后三阶收尾的求解方法：层先法或两阶段';
  solverSelect.value = 'kociemba';
}
document.title = '五阶魔方 · 自动还原';
const brandTitle = document.querySelector<HTMLElement>('.brand h1');
if (brandTitle) brandTitle.textContent = '五阶魔方';
const brandSubtitle = document.querySelector<HTMLElement>('.brand p');
if (brandSubtitle) brandSubtitle.textContent = 'Three.js · PBR · 5×5 降阶法';
const helpNote = document.querySelector<HTMLElement>('#help4');
if (helpNote) {
  helpNote.hidden = false;
  helpNote.textContent =
    '五阶：左键拖动贴纸所在的某一行 / 列，转动对应的一层（拖动固定中心贴纸会转动该面外层）；' +
    '鼠标悬停会高亮横、纵两个候选切片；面键 Q E W A S D 默认转外层，按 1 / 2 / 3 或「层」下拉切换外层 / 内层 / 双层；' +
    '右键仍旋转视角。求解为自研降阶法（中心块 → 棱块配对 → 三阶收尾）；底部「收尾」可选层先收尾 / 两阶段收尾，按 X 可并排对比两种收尾方法。' +
    '工具卡可粘贴 150 位面片串导入状态，或复制带局面的链接。';
}

const layerModeSelect = document.querySelector<HTMLSelectElement>('#layer-mode');
type LayerMode = 'outer' | 'inner' | 'wide';
let layerMode: LayerMode = 'outer';
const layerModeLabel = document.querySelector<HTMLElement>('#layer-mode-label');
if (layerModeLabel) layerModeLabel.style.display = '';
layerModeSelect?.addEventListener('change', () => {
  setLayerMode(layerModeSelect.value as LayerMode);
  layerModeSelect.blur();
});
function setLayerMode(mode: LayerMode): void {
  if (mode !== 'outer' && mode !== 'inner' && mode !== 'wide') return;
  layerMode = mode;
  if (layerModeSelect) layerModeSelect.value = mode;
  const label = { outer: '外层', inner: '内层', wide: '双层' }[mode];
  panel.setStatus(`面键作用层：${label}`, 'idle');
}
window.addEventListener('keydown', (event) => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  const target = event.target as HTMLElement | null;
  const tag = target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const map: Record<string, LayerMode> = { '1': 'outer', '2': 'inner', '3': 'wide' };
  const mode = map[event.key];
  if (!mode) return;
  event.preventDefault();
  setLayerMode(mode);
});

const renderer = createRenderer(canvas);
const scene = createScene();
const camera = createCamera(window.innerWidth / window.innerHeight);
const controls = createControls(camera, canvas);

const rig = setupLighting(scene, renderer);
mountLightingPreset(scene, rig, renderer);
const desktop = createDesktop(scene);
const inspector = createInspector(scene, rig, desktop.group);
const frameStats = mountStats('#stats');
renderer.info.autoReset = false;

const state = new Cube5State();
const view = new CubeNView(state);
scene.add(view.group);

const animator = new TurnAnimatorN(state, view);
const history: string[] = [];

const comparison = new ComparisonN<Cube5State, Move4>(scene, view.group, (sideScene, onTurnApplied) => {
  const sideState = new Cube5State();
  const sideView = new CubeNView(sideState);
  const sideAnimator = new TurnAnimatorN(sideState, sideView);
  sideAnimator.onTurnApplied = onTurnApplied;
  sideScene.add(sideView.group);
  return { state: sideState, view: sideView, animator: sideAnimator };
});

interface PlaybackPlan {
  moves: Move4[];
  labels: string[];
  cursor: number;
  base: Cube5State;
  phases: PlanPhase[];
}

let plan: PlaybackPlan | null = null;
let playing = false;
let baseSpeed = 2;
/** 4x4 solutions are hundreds of moves; play them faster than manual turns. */
const SOLUTION_SPEED_BOOST = 6;
let solving = false;
let cancelPendingSolve: (() => void) | null = null;

const solver5 = new Solver5Client();
solver5.onReady = (stats) => {
  if (import.meta.env.DEV) {
    console.info(`[solver5] tables built in ${stats.buildMs.toFixed(0)} ms`);
  }
};
const cameraTween = new CameraTween();
controls.addEventListener('start', () => cameraTween.cancel(camera, false));

let explodeTarget = 0;

function collapseExplode(): void {
  if (view.explode === 0 && explodeTarget === 0) return;
  view.explode = 0;
  explodeTarget = 0;
  view.sync();
  panel.setExploded(false);
}

const panel = mountPanel({
  scramble: () => scramble(),
  solve: () => {
    void solve();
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
  setInspect: (mode) => inspector.apply(mode as InspectMode),
  importState: () => importFacelets(),
  share: () => {
    void shareState();
  },
  setSpeed: (speed) => {
    baseSpeed = speed;
    applySpeed();
  },
});

function toggleExplode(): void {
  if (solving || comparison.active || animator.isBusy) return;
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
  // Comparison mode owns its own animators, so the slider has to reach them.
  comparison.setSpeed(solutionSpeed());
}

function clearPlan(): void {
  plan = null;
  playing = false;
  panel.setPlan(null);
  panel.setPlaying(false);
  applySpeed();
}

function publishPlan(): void {
  if (!plan) return;
  panel.setPlan({ moves: plan.labels, cursor: plan.cursor, phases: plan.phases });
}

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

function pausePlan(): void {
  if (!playing) return;
  playing = false;
  applySpeed();
  panel.setPlaying(false);
  animator.clearQueue();
}

function togglePlay(): void {
  if (solving || comparison.active) return;
  if (!plan) {
    panel.setStatus('还没有可回放的解法：Enter 求解，R 打乱，F 复位', 'idle');
    return;
  }
  if (playing) pausePlan();
  else resumePlan();
}

function handleEscape(): void {
  if (stateDialog.open) {
    stateDialog.close();
    return;
  }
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

function cycleView(): void {
  if (comparison.active) return;
  const order = Object.keys(VIEW_PRESETS);
  const next = order[(order.indexOf(panel.getView()) + 1) % order.length];
  panel.setView(next);
}

function toggleHelp(): void {
  if (comparison.active) return;
  const visible = panel.toggleHelp();
  panel.setStatus(visible ? '快捷键已展开' : '快捷键已收起（按 ? 恢复）', 'idle');
}

animator.onTurnApplied = (turn: Turn4) => {
  if (plan) {
    plan.cursor++;
    publishPlan();
    if (playing) scheduleHash();
    else publishHash();
    return;
  }
  publishHash();
  const move = turnToMoveN(turn, 5);
  const label = formatMove5(move);
  const last = history[history.length - 1];
  if (mergingTap && move.turns === 1 && last === label) {
    history[history.length - 1] = formatMove5({ ...move, turns: 2 });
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
    panel.setStatus(plan ? `已还原 · ${plan.moves.length} 步` : '已还原', 'solved');
    return;
  }
  panel.setStatus(plan ? `第 ${plan.cursor} / ${plan.moves.length} 步` : '未还原', 'idle');
};

function seek(index: number): void {
  if (!plan || solving || comparison.active) return;
  const clamped = Math.max(0, Math.min(plan.moves.length, index));
  collapseExplode();
  animator.cancel();
  view.clearHighlight();
  playing = false;
  applySpeed();

  state.copyFrom(plan.base);
  state.applyMoves(plan.moves.slice(0, clamped));
  view.sync();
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
  animator.enqueueMoves(randomScrambleN(5));
}

function play(moves: Move4[], summary: string, phases: PlanPhase[] = []): void {
  plan = {
    moves,
    labels: moves.map(formatMove5),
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

async function solve(): Promise<void> {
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

  solving = true;
  const finish = panel.getSolver() === 'layer' ? 'layer' : 'kociemba';
  const finishLabel = finish === 'layer' ? '层先收尾' : '两阶段收尾';
  panel.setStatus(`五阶求解中（${finishLabel}）…（Esc 取消）`, 'busy');

  let cancelled = false;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    solver5.cancel();
  };
  cancelPendingSolve = cancel;

  try {
    const result = await solver5.solve(state, { finish });
    if (cancelled || state.isSolved()) return;

    const moves = result.moves.map(parseMove5);
    const phases: PlanPhase[] = result.stages.map((stage) => ({
      label: stage.name,
      length: stage.moves,
    }));
    const summary =
      `${moves.length} 步（${result.stages.map((s) => `${s.name}${s.moves}`).join('+')}）` +
      ` · ${result.elapsedMs.toFixed(0)}ms`;
    play(moves, summary, phases);
  } catch (error) {
    if (cancelled) {
      panel.setStatus(state.isSolved() ? '已还原' : '已取消求解', state.isSolved() ? 'solved' : 'idle');
    } else {
      console.error(error);
      panel.setStatus('五阶求解失败', 'busy');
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
  view.clearHighlight();
  clearPlan();
  state.reset();
  view.sync();
  publishHash();
  history.length = 0;
  panel.setMoves(history);
  panel.setStatus('已还原', 'solved');
}

/** Facelet string last written to the URL hash, so unchanged states do nothing. */
let lastHashFacelets = '';
let hashTimer: number | null = null;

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
    facelets === SOLVED_FACELETS_5 ? base : `${base}#state=${facelets}`,
  );
}

function scheduleHash(): void {
  if (hashTimer !== null) return;
  hashTimer = window.setTimeout(() => {
    hashTimer = null;
    publishHash();
  }, 200);
}

function hashState(): string | null {
  if (location.hash.length < 2) return null;
  return new URLSearchParams(location.hash.slice(1)).get('state');
}

function loadState(next: Cube5State, label: string): void {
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
    const next = new Cube5State();
    applyFaceletsN(next, 5, stateInput.value);
    closeImportDialog();
    loadState(next, '已导入状态');
  } catch (error) {
    stateError.textContent = (error as Error).message;
    stateInput.focus();
  }
}

function restoreFromHash(): void {
  const value = hashState();
  if (value === null) {
    lastHashFacelets = state.toFacelets();
    return;
  }

  try {
    const next = new Cube5State();
    applyFaceletsN(next, 5, value);
    loadState(next, '已从链接恢复状态');
  } catch (error) {
    lastHashFacelets = state.toFacelets();
    panel.setStatus(`链接中的状态非法：${(error as Error).message}`, 'busy');
  }
}

function onHashChange(): void {
  if (!canTurn()) return;
  const value = hashState();
  if (value === null) return;

  try {
    const next = new Cube5State();
    applyFaceletsN(next, 5, value);
    if (next.toFacelets() !== state.toFacelets()) loadState(next, '已从链接恢复状态');
  } catch (error) {
    panel.setStatus(`链接中的状态非法：${(error as Error).message}`, 'busy');
  }
}

async function shareState(): Promise<void> {
  if (!canTurn()) return;
  publishHash();

  const url = new URL(location.href);
  const facelets = state.toFacelets();
  url.hash = facelets === SOLVED_FACELETS_5 ? '' : `state=${facelets}`;

  const version = panel.statusVersion();
  const ok = await copyText(url.href);
  if (panel.statusVersion() !== version || state.toFacelets() !== facelets) return;
  panel.setStatus(
    ok ? '状态链接已复制' : `复制失败，请手动复制：${url.href}`,
    ok ? 'solved' : 'busy',
  );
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
  view.clearHighlight();
  clearPlan();
  history.length = 0;
  panel.setMoves(history);

  const snapshot = state.clone();

  let cancelled = false;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    solver5.cancel();
  };
  cancelPendingSolve = cancel;

  try {
    panel.setStatus('五阶对比求解中…（Esc 取消）', 'busy');
    // Same reduction (centres → wings); only the 3x3 finish differs.
    const twoPhase = await solver5.solve(snapshot, { finish: 'kociemba' });
    if (cancelled) return;
    const layer = await solver5.solve(snapshot, { finish: 'layer' });
    if (cancelled) return;

    comparison.start(
      {
        name: '降阶 + 层先收尾',
        detail: `${layer.moves.length} 步 · ${layer.elapsedMs.toFixed(0)}ms`,
        from: snapshot,
        moves: layer.moves.map(parseMove5),
      },
      {
        name: '降阶 + 两阶段收尾',
        detail: `${twoPhase.moves.length} 步 · ${twoPhase.elapsedMs.toFixed(0)}ms`,
        from: snapshot,
        moves: twoPhase.moves.map(parseMove5),
      },
      solutionSpeed(),
    );

    compareKey = '';
    compareReported = false;
    cameraTween.cancel(camera);
    widenForCompare();
    panel.setCompare(comparison.progress);
    panel.setStatus(`对比：${layer.moves.length} 步 vs ${twoPhase.moves.length} 步`, 'busy');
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
  panel.setStatus(`对比完成：${progress.left.total} 步 vs ${progress.right.total} 步`, 'solved');
}

function canTurn(): boolean {
  return !solving && !comparison.active;
}

/** Set while a double press is being completed by its second quarter turn. */
let mergingTap = false;

function turn(move: Move4, merge = false): void {
  if (!canTurn()) return;
  collapseExplode();
  view.clearHighlight();

  if (plan) {
    animator.cancel();
    clearPlan();
  }

  mergingTap = false;
  if (merge && animator.extendToHalfTurn(moveToTurnN(move, 5))) {
    panel.setStatus(`转 ${formatMove5({ ...move, turns: 2 })}`, 'busy');
    return;
  }

  mergingTap = merge;
  panel.setStatus('转动中…', 'busy');
  animator.enqueueMove(move);
}

bindDragTurnN({
  element: canvas,
  camera,
  controls,
  state,
  view,
  onMove: (move) => turn(move),
  blocked: () => !canTurn() || animator.isBusy,
  onHover: (pick) => {
    if (!pick) {
      view.clearHighlight();
      return;
    }
    const cubie = state.cubies[pick.cubieIndex];
    view.highlightSlices(cubie ? hoverSlicesN(cubie, pick.localNormal, state.max) : null);
  },
});

bindKeyboard({
  onMove: (move, merge) => turn({ face: move.face, slice: layerMode, turns: move.turns }, merge),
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
    void solve();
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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
});

const timer = new THREE.Timer();
timer.connect(document);

let revealed = false;

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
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

    if (solving || animator.isBusy) view.clearHighlight();
    view.update(delta);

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

  if (!revealed) {
    revealed = true;
    document.documentElement.classList.add('is-ready');
  }
});

panel.setStatus('已还原', 'solved');
restoreFromHash();
window.addEventListener('hashchange', onHashChange);

stateForm.addEventListener('submit', (event) => {
  event.preventDefault();
  submitImport();
});
stateCancel.addEventListener('click', closeImportDialog);
stateDialog.addEventListener('click', (event) => {
  if (event.target === stateDialog) closeImportDialog();
});

// Build the 5x5 setup tables and the 3x3 pruning tables off the main thread so
// the first solve only waits for the search itself.
window.setTimeout(() => solver5.warmUp(), 800);

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__cube5 = {
    THREE,
    state,
    view,
    animator,
    camera,
    controls,
    renderer,
    scene,
    inspector,
    comparison,
    startCompare: () => startCompare(),
    exitCompare: () => exitCompare(),
    finishCompare: () => finishCompare(),
    startSolve: () => solve(),
    applyMovesNow: (text: string) => {
      animator.cancel();
      clearPlan();
      state.applyMoves(text.trim().split(/\s+/).filter(Boolean).map(parseMove5));
      view.sync();
      history.length = 0;
      panel.setMoves(history);
      const solved = state.isSolved();
      panel.setStatus(solved ? '已还原' : '未还原', solved ? 'solved' : 'idle');
    },
    seek: (index: number) => seek(index),
    checkRender: async () => {
      const { checkRenderedFacesN } = await import('../research/renderCheckN.ts');
      return checkRenderedFacesN(renderer, scene, state);
    },
  };

  // `?size=5&check` verifies that every rendered sticker matches the logical
  // facelets, over the solved cube and a batch of random scrambles.
  const params = new URLSearchParams(location.search);
  if (params.has('check')) {
    void (async () => {
      const [{ checkRenderedFacesN }, { checkDesktopShadow, checkBakedAo, checkHighlightVisible }] =
        await Promise.all([
          import('../research/renderCheckN.ts'),
          import('../research/renderCheck.ts'),
        ]);
      let total = 0;
      for (let i = 0; i < 4; i++) {
        const moves = i === 0 ? [] : randomScrambleN(5);
        const baseline = new Cube5State();
        baseline.applyMoves(moves);
        state.copyFrom(baseline);
        view.sync();
        const faces = checkRenderedFacesN(renderer, scene, state);
        const bad = faces.reduce((sum, face) => sum + face.mismatches, 0);
        total += bad;
        console.log(`[5x5 check] #${i} → ${bad === 0 ? 'ok' : `${bad} mismatch`}`);
      }
      state.reset();
      view.sync();

      // Hovering a 5x5 sticker lights the two perpendicular slices a drag can
      // choose between: 25 + 25 pieces minus their 5-piece intersection.
      const highlight = checkHighlightVisible(
        renderer,
        scene,
        view,
        () => view.highlightSlices([{ axis: 1, layer: 4 }, { axis: 0, layer: 4 }]),
        45,
      );
      if (!highlight.ok) total++;
      console.log(
        `[5x5 check] 悬停高亮 → ${highlight.ok ? 'ok' : 'invisible'}` +
          `（${highlight.changedPixels} px 变化，${highlight.litPieces} 块）`,
      );

      const ao = checkBakedAo(renderer, scene, 98);
      if (!ao.ok) total++;
      console.log(
        `[5x5 check] 烘焙 AO → ${ao.ok ? 'ok' : 'no effect'}` +
          `（${ao.darkenedPixels} px 变暗，最大 ${ao.maxDarkening.toFixed(0)}/255，${ao.bodies} 块）`,
      );

      const shadow = checkDesktopShadow(renderer, scene, 'cube5');
      if (!shadow.ok) total++;
      console.log(
        `[5x5 check] 桌面投影 → ${shadow.ok ? 'ok' : 'missing'}` +
          `（${shadow.shadowPixels}/${shadow.deskPixels} 暗 ${shadow.maxDrop.toFixed(0)}/255，` +
          `半影 ${(shadow.penumbraShare * 100).toFixed(0)}%）`,
      );

      state.reset();
      view.sync();
      panel.setStatus(total === 0 ? '5×5 渲染自检通过' : `5×5 渲染自检 ${total} 处不一致`, total === 0 ? 'solved' : 'busy');
    })();
  }
}
