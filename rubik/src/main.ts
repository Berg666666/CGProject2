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
  // Handy during development and when writing the report: the numbers come
  // from the same build the search will use.
  if (import.meta.env.DEV) {
    console.info(
      `[two-phase] ${(stats.bytes / 1e6).toFixed(1)} MB, ${stats.buildMs.toFixed(0)} ms`,
      stats.diameters,
    );
  }
};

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

        // Report post-merge counts so the two numbers add up to the total.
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

      // Both halves must survive the post-processing path with shadows
      // refreshing: rendering into the HDR target can otherwise lose the
      // first half while the compare state still looks correct.
      const { checkCompareSplit } = await loadCheck();
      const split = checkCompareSplit(app.renderer, app.postfx, (r, cam, w, h) =>
        comparison.render(r, cam, w, h),
      );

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
        splitLeftPixels: split.leftStickerPixels,
        splitRightPixels: split.rightStickerPixels,
        splitOk: split.ok,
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

      const first = app.requestSolve('kociemba');
      // `requestSolve` registers its canceller before its first await.
      app.handleEscape();
      await first;

      const cancelledStatus = document.querySelector('#status')?.textContent ?? '';
      const cancelledOk =
        cancelledStatus.includes('已取消求解') && app.canTurn() && state.toFacelets() === before;
      if (!cancelledOk) return { ok: false, cancelledStatus, reSolveStatus: '' };

      // The cancelled worker was terminated; this call must create a new one,
      // rebuild the tables and still produce a solution.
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
      /** Hover cue, exposed so a headless check can assert the layer it lights. */
      highlightLayer: (layer: { axis: 0 | 1 | 2; layer: 1 | -1 } | null) => view.highlightLayer(layer),
      applyMovesNow: (text: string) => app.applyMovesNow(parseMoves(text)),
      checkRender: async () => (await loadCheck()).checkRenderedFaces(app.renderer, app.scene, state),
      checkCompare: () => checkCompare(),
      checkSolveCancel: () => checkSolveCancel(),
    };

    // Open the page with ?check to assert that what is drawn always matches the
    // logical state, over the solved cube and a batch of random scrambles.
    if (new URLSearchParams(location.search).has('check')) {
      void (async () => {
        const { checkRenderedFaces, checkDesktopShadow, checkHighlightVisible, checkBakedAo, checkPostFx } =
          await loadCheck();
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

          const faces = checkRenderedFaces(app.renderer, app.scene, state);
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
        const highlight = checkHighlightVisible(app.renderer, app.scene, view, () =>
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
        const ao = checkBakedAo(app.renderer, app.scene);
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
          compared.skippedRight === SOLVED_FACELETS &&
          compared.splitOk;
        if (!compareOk) total++;
        results.push(
          `对比模式 → ${compareOk ? 'ok' : 'failed'}` +
            `（左右贴纸像素 ${compared.splitLeftPixels} / ${compared.splitRightPixels}）`,
        );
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