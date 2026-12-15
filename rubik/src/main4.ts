import { bindDragTurn4 } from './app/dragTurn4.ts';
import { ComparisonN } from './app/compareN.ts';
import { createNativeCubeApp } from './app/nativeMode.ts';
import { Solver4Client } from './app/solver4Client.ts';
import {
  Cube4State,
  SOLVED_FACELETS_4,
  formatMove4,
  moveToTurn4,
  parseMove4,
  turnToMove4,
  type Move4,
  type Turn4,
} from './cube4/Cube4State.ts';
import { applyFaceletsN } from './cubeN/codecN.ts';
import { Cube4View } from './cube4/Cube4View.ts';
import { TurnAnimator4 } from './cube4/TurnAnimator4.ts';
import { hoverSlices4 } from './cube4/turnPick4.ts';
import { randomScramble4 } from './app/scramble4.ts';

const solver4 = new Solver4Client();
solver4.onReady = (stats) => {
  if (import.meta.env.DEV) {
    console.info(`[solver4] tables built in ${stats.buildMs.toFixed(0)} ms`);
  }
};

createNativeCubeApp<Cube4State, Move4, Turn4, Cube4View, TurnAnimator4, Awaited<ReturnType<Solver4Client['solve']>>>({
  n: 4,
  helpNote:
    '四阶：左键拖动贴纸所在的某一行 / 列，转动对应的一层（拖动内层贴纸可转内层）；' +
    '鼠标悬停在贴纸上会高亮横、纵两个候选切片；面键 Q E W A S D 默认转外层，' +
    '按 1 / 2 / 3 或「层」下拉切换外层 / 内层 / 双层；右键仍旋转视角。' +
    '求解为自研降阶法（中心块 → 棱块配对 → 三阶收尾）；底部「收尾」可选层先收尾 / 两阶段收尾，按 X 可并排对比两种收尾方法。' +
    '工具卡可粘贴 96 位面片串导入状态，或复制带局面的链接。',
  solvedFacelets: SOLVED_FACELETS_4,
  createState: () => new Cube4State(),
  createView: (state) => new Cube4View(state),
  createAnimator: (state, view) => new TurnAnimator4(state, view),
  createComparison: (scene, primary) =>
    new ComparisonN<Cube4State, Move4>(scene, primary, (sideScene, onTurnApplied) => {
      const sideState = new Cube4State();
      const sideView = new Cube4View(sideState);
      const sideAnimator = new TurnAnimator4(sideState, sideView);
      sideAnimator.onTurnApplied = onTurnApplied;
      sideScene.add(sideView.group);
      return { state: sideState, view: sideView, animator: sideAnimator };
    }),
  decodeFacelets: (text) => {
    const next = new Cube4State();
    applyFaceletsN(next, 4, text);
    return next;
  },
  parseMove: parseMove4,
  formatMove: formatMove4,
  moveToTurn: moveToTurn4,
  turnToMove: turnToMove4,
  keyboardMove: (move, slice) => ({ face: move.face, slice, turns: move.turns }),
  scrambleMoves: () => randomScramble4(),
  hover: (app, pick) => {
    if (!pick) {
      app.view.clearHighlight();
      return;
    }
    const cubie = app.state.cubies[pick.cubieIndex];
    app.view.highlightSlices(cubie ? hoverSlices4(cubie, pick.localNormal) : null);
  },
  bindDrag: (app, onHover) => {
    bindDragTurn4({
      element: app.canvas,
      camera: app.camera,
      controls: app.controls,
      state: app.state,
      view: app.view,
      onMove: (move) => app.turn(move),
      blocked: () => !app.canTurn() || app.animator.isBusy,
      onHover,
    });
  },
  solver: solver4,
  checkRender: async (renderer, scene, state) =>
    (await import('../research/renderCheck4.ts')).checkRenderedFaces4(renderer, scene, state),
  highlightForCheck: (view) => view.highlightSlices([{ axis: 1, layer: 3 }, { axis: 0, layer: 3 }]),
  highlightPieces: 28,
  aoBodies: 56,
});