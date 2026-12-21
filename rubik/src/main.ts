import * as THREE from 'three';
import { bindDragTurn } from './app/dragTurn.ts';
import { Comparison } from './app/compare.ts';
import { createCubeApp } from './app/cubeShell.ts';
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
import type { PlanPhase } from './ui/panel.ts';

const twoPhase = new TwoPhaseClient();
twoPhase.onProgress = (label, fraction) => {
  if (!app.isSolving()) return;
  app.setStatus(`构建剪枝表 ${label} ${Math.round(fraction * 100)}%`, 'busy');
};
twoPhase.onReady = (stats) => {
  // 开发时和撰写报告时都很方便：这些数字来自搜索实际使用的同一份构建结果。
  if (import.meta.env.DEV) {
    console.info(
      `[two-phase] ${(stats.bytes / 1e6).toFixed(1)} MB, ${stats.buildMs.toFixed(0)} ms`,
      stats.diameters,
    );
  }
};

/** 层先法各阶段的边界，每个非空阶段对应一项。 */
function stagesOf(solution: { stages: { name: string; moves: number }[] }): PlanPhase[] {
  return solution.stages
    .filter((stage) => stage.moves > 0)
    .map((stage) => ({ label: stage.name, length: stage.moves }));
}

/** 阶段 1 将魔方推入 G1；阶段 2 在 G1 内完成还原。 */
function twoPhasePhases(split: number, total: number): PlanPhase[] {
  const boundary = Math.max(0, Math.min(split, total));
  const phases: PlanPhase[] = [];
  if (boundary > 0) phases.push({ label: '进入 G1', length: boundary });
  if (total > boundary) phases.push({ label: 'G1 内收尾', length: total - boundary });
  return phases;
}

const app = createCubeApp<CubeState, Move, Turn, CubeView, TurnAnimator>({
  solutionSpeedBoost: 3,
  solvedFacelets: SOLVED_FACELETS,
  createState: () => new CubeState(),
  createView: (state) => new CubeView(state),
  createAnimator: (state, view) => new TurnAnimator(state, view),
  createComparison: (scene, primary) =>
    new Comparison<CubeState, Move>(scene, primary, (sideScene, onTurnApplied) => {
      const sideState = new CubeState();
      const sideView = new CubeView(sideState);
      const sideAnimator = new TurnAnimator(sideState, sideView);
      sideAnimator.onTurnApplied = onTurnApplied;
      sideScene.add(sideView.group);
      return { state: sideState, view: sideView, animator: sideAnimator };
    }),
  decodeFacelets: (text) => fromFacelets(text),
  scrambleMoves: () => randomScramble(),
  formatMove,
  withTurns: (move, turns) => ({ ...move, turns }),
  moveToTurn,
  turnToMove,
  keyboardMove: (move) => move,
  hover: (cubeApp, pick) => {
    if (!pick) {
      cubeApp.view.clearHighlight();
      return;
    }
    const cubie = cubeApp.state.cubies[pick.cubieIndex];
    cubeApp.view.highlightLayer(cubie ? layerOfSticker(cubie.rot, pick.localNormal) : null);
  },
  bindDrag: (cubeApp, onHover) => {
    bindDragTurn({
      element: cubeApp.canvas,
      camera: cubeApp.camera,
      controls: cubeApp.controls,
      state: cubeApp.state,
      view: cubeApp.view,
      onMove: (move) => cubeApp.turn(move),
      blocked: () => !cubeApp.canTurn() || cubeApp.animator.isBusy,
      onHover,
    });
  },
  solver: {
    busyStatus: (solver) => (solver === 'kociemba' ? '两阶段搜索中…（Esc 取消）' : null),
    async solve(state, ctx) {
      if (ctx.solver === 'kociemba') {
        const snapshot = FastCube.from(state);
        const result = await twoPhase.solve(snapshot);
        if (ctx.cancelled()) return null;

        // 报告合并后的步数，使两个数字相加正好等于总步数。
        const split = result.split;
        const detail = result.truncated ? ' · 预算耗尽' : '';
        return {
          moves: result.moves.map(parseMove),
          summary: `${result.length} 步（${split}+${result.length - split}）· ${result.searchMs.toFixed(0)}ms${detail}`,
          phases: twoPhasePhases(split, result.length),
        };
      }

      const started = performance.now();
      const solution = solveLayerByLayer(state);
      const elapsed = performance.now() - started;
      const stageSummary = solution.stages
        .filter((stage) => stage.moves > 0)
        .map((stage) => stage.moves)
        .join('+');
      return {
        moves: solution.moves,
        summary: `${solution.moves.length} 步（${stageSummary}）· ${elapsed.toFixed(0)}ms`,
        phases: stagesOf(solution),
      };
    },
    cancel: () => twoPhase.cancel(),
    failStatus: (solver) => (solver === 'kociemba' ? '两阶段求解失败' : '求解失败'),
    compareBusyStatus: '两阶段搜索中…（Esc 取消）',
    async solveCompare(snapshot, ctx) {
      const layerStarted = performance.now();
      const layer = solveLayerByLayer(snapshot);
      const layerMs = performance.now() - layerStarted;

      const twoPhaseSolution = await twoPhase.solve(FastCube.from(snapshot));
      if (ctx.cancelled()) return null;

      return {
        left: {
          name: '层先法',
          detail: `${layer.moves.length} 步 · ${layerMs.toFixed(0)}ms`,
          from: snapshot,
          moves: layer.moves,
        },
        right: {
          name: '两阶段',
          detail: `${twoPhaseSolution.length} 步 · ${twoPhaseSolution.searchMs.toFixed(0)}ms`,
          from: snapshot,
          moves: twoPhaseSolution.moves.map(parseMove),
        },
        status: `对比：${layer.moves.length} 步 vs ${twoPhaseSolution.length} 步`,
      };
    },
    compareFailStatus: '对比失败',
    warmUp: () => twoPhase.warmUp(),
  },
  warmUpDelay: 1200,
  afterInit(app) {
    if (!import.meta.env.DEV) return;

    const state = app.state;
    const view = app.view;
    const comparison = app.comparison;
    const animator = app.animator;

    const loadCheck = () => import('../research/renderCheck.ts');

    async function checkCompare(): Promise<{
      left: string;
      right: string;
      skippedLeft: string;
      skippedRight: string;
      splitLeftPixels: number;
      splitRightPixels: number;
      splitOk: boolean;
    }> {
      const snapshot = state.clone();
      const layer = solveLayerByLayer(snapshot);
      const twoPhaseSolution = await twoPhase.solve(FastCube.from(snapshot));
      const plans = [
        { name: '层先法', detail: '', from: snapshot, moves: layer.moves },
        { name: '两阶段', detail: '', from: snapshot, moves: twoPhaseSolution.moves.map(parseMove) },
      ];

      comparison.start(plans[0], plans[1], 500);

      // 两半画面都必须在刷新阴影的同时完整通过后处理路径：否则渲染到 HDR
      // 目标时可能丢失前半部分，而对比状态看起来仍然正常。
      const { checkCompareSplit } = await loadCheck();
      const split = checkCompareSplit(app.renderer, app.postfx, (r, cam, w, h) =>
        comparison.render(r, cam, w, h),
      );

      // 直接驱动动画器，而不是等待逐帧推进：结果不能依赖标签页的帧率。
      let guard = 0;
      while (!comparison.finished && guard++ < 20_000) comparison.update(0.1);

      const progress = comparison.progress;
      comparison.stop();

      // 从正在进行的一次转动中途跳到结尾也必须有效。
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
        splitLeftPixels: split.leftStickerPixels,
        splitRightPixels: split.rightStickerPixels,
        splitOk: split.ok,
      };
    }

    /**
     * 用与 Escape 相同的方式取消正在进行的两阶段求解，然后重新发起一次求解并要求它
     * 完成。这样无需依赖实际耗时，就能覆盖 Worker 终止与剪枝表重建的路径。
     */
    async function checkSolveCancel(): Promise<{ ok: boolean; cancelledStatus: string; reSolveStatus: string }> {
      state.reset();
      state.applyMoves(randomScramble());
      view.sync();
      const before = state.toFacelets();

      const first = app.requestSolve('kociemba');
      // `requestSolve` 会在第一次 await 之前注册取消函数。
      app.handleEscape();
      await first;

      const cancelledStatus = document.querySelector('#status')?.textContent ?? '';
      const cancelledOk =
        cancelledStatus.includes('已取消求解') && app.canTurn() && state.toFacelets() === before;
      if (!cancelledOk) return { ok: false, cancelledStatus, reSolveStatus: '' };

      // 被取消的 Worker 已经终止；这次调用必须创建一个新的 Worker，
      // 重建剪枝表，并仍然给出解法。
      await app.requestSolve('kociemba');
      const reSolveStatus = document.querySelector('#status')?.textContent ?? '';
      const resolvedOk = reSolveStatus.includes('步') && app.canTurn() && /^\d+$/.test(reSolveStatus.trim()[0] ?? '');

      animator.cancel();
      app.clearPlan();
      state.reset();
      view.sync();
      return { ok: resolvedOk, cancelledStatus, reSolveStatus };
    }

    (window as unknown as Record<string, unknown>).__cube = {
      THREE,
      state,
      view,
      animator,
      camera: app.camera,
      controls: app.controls,
      renderer: app.renderer,
      scene: app.scene,
      comparison,
      inspector: app.inspector,
      postfx: app.postfx,
      fromFacelets,
      startCompare: () => app.startCompare(),
      exitCompare: () => app.exitCompare(),
      finishCompare: () => app.finishCompare(),
      seek: (index: number) => app.seek(index),
      /** 悬停提示，暴露出来以便无头检查断言它点亮的是哪一层。 */
      highlightLayer: (layer: { axis: 0 | 1 | 2; layer: 1 | -1 } | null) => view.highlightLayer(layer),
      applyMovesNow: (text: string) => app.applyMovesNow(parseMoves(text)),
      checkRender: async () => (await loadCheck()).checkRenderedFaces(app.renderer, app.scene, state),
      checkCompare: () => checkCompare(),
      checkSolveCancel: () => checkSolveCancel(),
    };

    // 在页面地址后加上 ?check 打开页面，可在已还原魔方和一批随机打乱上断言
    // 渲染结果始终与逻辑状态一致。
    if (new URLSearchParams(location.search).has('check')) {
      void (async () => {
        const { checkRenderedFaces, checkDesktopShadow, checkHighlightVisible, checkBakedAo, checkPostFx } =
          await loadCheck();
        const results: string[] = [];
        let total = 0;

        // 颜色检查会将像素色相与逻辑状态比较，因此悬停残留的高亮边缘
        // 会被误判为贴纸颜色错误。
        view.clearHighlight();

        for (let i = 0; i < 6; i++) {
          const moves = i === 0 ? [] : randomScramble();
          const label = i === 0 ? '已还原' : formatMoves(moves);
          state.reset();
          state.applyMoves(moves);
          view.sync();

          const faces = checkRenderedFaces(app.renderer, app.scene, state);
          const bad = faces.reduce((sum, face) => sum + face.mismatches, 0);
          total += bad;
          results.push(`${label} → ${bad === 0 ? 'ok' : `${bad} mismatch`}`);
        }

        state.reset();
        view.sync();
        results.forEach((line) => console.log(line));

        // 悬停高亮边缘位于注入的 GLSL 中：它可能编译失败（three 会记录日志并
        // 丢弃该代码），也可能编译成功却始终不归零。这两种问题在代码审查中都看
        // 不出来，因此检查会把同一帧渲染两次。
        const highlight = checkHighlightVisible(app.renderer, app.scene, view, () =>
          view.highlightLayer({ axis: 0, layer: 1 }),
        );
        if (!highlight.ok) total++;
        results.push(
          `悬停高亮 → ${highlight.ok ? 'ok' : 'invisible'}（${highlight.changedPixels} px 变化，${highlight.litPieces} 块）`,
        );
        console.log(results[results.length - 1]);

        // 烘焙 AO 同样在注入的 GLSL 中读取：把该属性强制设为 1 后，画面必须
        // 明显变亮，否则说明烘焙数据根本没有进入光照模型。
        const ao = checkBakedAo(app.renderer, app.scene);
        if (!ao.ok) total++;
        results.push(
          `烘焙 AO → ${ao.ok ? 'ok' : 'no effect'}（${ao.darkenedPixels} px 变暗，最大 ${ao.maxDarkening.toFixed(0)}/255，${ao.bodies} 块）`,
        );
        console.log(results[results.length - 1]);

        // 对比模式：左右两侧都必须到达已还原状态。
        state.applyMoves(randomScramble());
        view.sync();
        const compared = await checkCompare();
        const compareOk =
          compared.left === SOLVED_FACELETS &&
          compared.right === SOLVED_FACELETS &&
          compared.skippedLeft === SOLVED_FACELETS &&
          compared.skippedRight === SOLVED_FACELETS &&
          compared.splitOk;
        if (!compareOk) total++;
        results.push(
          `对比模式 → ${compareOk ? 'ok' : 'failed'}` +
            `（左右贴纸像素 ${compared.splitLeftPixels} / ${compared.splitRightPixels}）`,
        );
        console.log(results[results.length - 1]);

        // 按 Escape 取消必须终止 Worker 并让应用保持可用；下一次求解必须
        // 重建剪枝表并正常完成。
        const cancelCheck = await checkSolveCancel();
        if (!cancelCheck.ok) total++;
        results.push(
          `求解取消与重建 → ${cancelCheck.ok ? 'ok' : 'failed'}（${cancelCheck.cancelledStatus} → ${cancelCheck.reSolveStatus}）`,
        );
        console.log(results[results.length - 1]);

        // 悬浮的魔方必须确实在桌面上留下阴影，而且阴影必须在接触处更硬
        // （存在可测量的半影带）。只有这项检查能发现以下两类问题：灯光被移到
        // 相机一侧（阴影藏在魔方后面），或者 PCSS 补丁停止编译后悄无声息地
        // 退回硬边缘。
        const shadow = checkDesktopShadow(app.renderer, app.scene);
        if (!shadow.ok) total++;
        results.push(
          `桌面投影 → ${shadow.ok ? 'ok' : 'missing'}（${shadow.shadowPixels}/${shadow.deskPixels} 暗 ${shadow.maxDrop.toFixed(0)}/255，半影 ${(shadow.penumbraShare * 100).toFixed(0)}%）`,
        );
        console.log(results[results.length - 1]);

        const post = checkPostFx(app.renderer, app.scene, app.postfx);
        if (!post.ok) total++;
        results.push(
          `后处理 → ${post.ok ? 'ok' : 'no effect'}（Bloom +${post.bloomBrightened} px，` +
            `AO 压暗 ${post.aoDarkened} px / 最大 ${post.aoMaxDarkening.toFixed(0)}/255，` +
            `FXAA ${post.fxaaChanged} px，桌面反射 +${post.reflectionBrightened} px）`,
        );
        console.log(results[results.length - 1]);

        state.reset();
        view.sync();
        app.setStatus(total === 0 ? '自检通过' : `自检失败 ${total}`, total === 0 ? 'solved' : 'busy');
      })();
    }
  },
});