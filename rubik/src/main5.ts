import { bindDragTurnN } from './app/dragTurnN.ts';
import { ComparisonN } from './app/compareN.ts';
import { createNativeCubeApp } from './app/nativeMode.ts';
import { Solver5Client } from './app/solver5Client.ts';
import { randomScrambleN } from './cubeN/scrambleN.ts';
import { Cube5State, formatMove5, parseMove5 } from './cubeN/Cube5State.ts';
import {
  moveToTurnN,
  solvedFaceletsN,
  turnToMoveN,
  type MoveN,
  type TurnN,
} from './cubeN/CubeNState.ts';
import { applyFaceletsN } from './cubeN/codecN.ts';
import { CubeNView } from './cubeN/CubeNView.ts';
import { TurnAnimatorN } from './cubeN/TurnAnimatorN.ts';
import { hoverSlicesN } from './cubeN/turnPickN.ts';

const solver5 = new Solver5Client();
solver5.onReady = (stats) => {
  if (import.meta.env.DEV) {
    console.info(`[solver5] tables built in ${stats.buildMs.toFixed(0)} ms`);
  }
};

createNativeCubeApp<Cube5State, MoveN, TurnN, CubeNView, TurnAnimatorN, Awaited<ReturnType<Solver5Client['solve']>>>({
  n: 5,
  helpNote:
    '五阶：左键拖动贴纸所在的某一行 / 列，转动对应的一层（拖动固定中心贴纸会转动该面外层）；' +
    '鼠标悬停会高亮横、纵两个候选切片；面键 Q E W A S D 默认转外层，按 1 / 2 / 3 或「层」下拉切换外层 / 内层 / 双层；' +
    '右键仍旋转视角。求解为自研降阶法（中心块 → 棱块配对 → 三阶收尾）；底部「收尾」可选层先收尾 / 两阶段收尾，按 X 可并排对比两种收尾方法。' +
    '工具卡可粘贴 150 位面片串导入状态，或复制带局面的链接。',
  solvedFacelets: solvedFaceletsN(5),
  createState: () => new Cube5State(),
  createView: (state) => new CubeNView(state),
  createAnimator: (state, view) => new TurnAnimatorN(state, view),
  createComparison: (scene, primary) =>
    new ComparisonN<Cube5State, MoveN>(scene, primary, (sideScene, onTurnApplied) => {
      const sideState = new Cube5State();
      const sideView = new CubeNView(sideState);
      const sideAnimator = new TurnAnimatorN(sideState, sideView);
      sideAnimator.onTurnApplied = onTurnApplied;
      sideScene.add(sideView.group);
      return { state: sideState, view: sideView, animator: sideAnimator };
    }),
  decodeFacelets: (text) => {
    const next = new Cube5State();
    applyFaceletsN(next, 5, text);
    return next;
  },
  parseMove: parseMove5,
  formatMove: formatMove5,
  moveToTurn: (move) => moveToTurnN(move, 5),
  turnToMove: (turn) => turnToMoveN(turn, 5),
  keyboardMove: (move, slice) => ({ face: move.face, slice, turns: move.turns }),
  scrambleMoves: () => randomScrambleN(5),
  hover: (app, pick) => {
    if (!pick) {
      app.view.clearHighlight();
      return;
    }
    const cubie = app.state.cubies[pick.cubieIndex];
    app.view.highlightSlices(cubie ? hoverSlicesN(cubie, pick.localNormal, app.state.max) : null);
  },
  bindDrag: (app, onHover) => {
    bindDragTurnN({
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
  solver: solver5,
  checkRender: async (renderer, scene, state) =>
    (await import('../research/renderCheckN.ts')).checkRenderedFacesN(renderer, scene, state),
  highlightForCheck: (view) => view.highlightSlices([{ axis: 1, layer: 4 }, { axis: 0, layer: 4 }]),
  highlightPieces: 45,
  aoBodies: 98,
});