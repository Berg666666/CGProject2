/**
 * Shared wiring for the N x N reduction modes (4x4 and 5x5).
 *
 * Both sizes use the same UI copy pattern, layer-mode selector, worker client
 * protocol, two-finish solver flow and dev render check; only the cube classes
 * and solver client are size-specific and are injected by `main4.ts` / `main5.ts`.
 */
import * as THREE from 'three';
import {
  createCubeApp,
  type BaseMove,
  type CubeApp,
  type CubeAppConfig,
  type HoverPick,
  type ShellAnimator,
  type ShellComparison,
  type ShellState,
  type ShellView,
  type SolverHooks,
} from './cubeShell.ts';
import type { PlanPhase, SolverKind } from '../ui/panel.ts';

type SliceMode = 'outer' | 'inner' | 'wide';

export interface NativeSolveResult {
  moves: string[];
  stages: { name: string; moves: number }[];
  elapsedMs: number;
  ollParity?: boolean;
  pllParity?: boolean;
}

export interface NativeSolverClient<S, R extends NativeSolveResult> {
  onReady: ((stats: { buildMs: number }) => void) | null;
  warmUp(): void;
  cancel(): void;
  solve(state: S, options: { finish: SolverKind }): Promise<R>;
}

export interface NativeSpec<
  S extends ShellState<S, M>,
  M extends BaseMove,
  T,
  V extends ShellView,
  A extends ShellAnimator<M, T>,
  R extends NativeSolveResult,
> {
  n: 4 | 5;
  helpNote: string;
  solvedFacelets: string;
  createState(): S;
  createView(state: S): V;
  createAnimator(state: S, view: V): A;
  createComparison(scene: THREE.Scene, primary: THREE.Object3D): ShellComparison<S, M>;
  decodeFacelets(text: string): S;
  parseMove(token: string): M;
  formatMove(move: M): string;
  moveToTurn(move: M): T;
  turnToMove(turn: T): M;
  keyboardMove(move: BaseMove, slice: SliceMode): M;
  scrambleMoves(): M[];
  hover(app: CubeApp<S, M, T, V, A>, pick: HoverPick | null): void;
  bindDrag(
    app: CubeApp<S, M, T, V, A>,
    onHover: (pick: HoverPick | null) => void,
  ): void;
  solver: NativeSolverClient<S, R>;
  highlightForCheck(view: V): void;
  highlightPieces: number;
  aoBodies: number;
}

export function createNativeCubeApp<
  S extends ShellState<S, M>,
  M extends BaseMove,
  T,
  V extends ShellView,
  A extends ShellAnimator<M, T>,
  R extends NativeSolveResult,
>(spec: NativeSpec<S, M, T, V, A, R>): void {
  const n = spec.n;
  const nName = n === 4 ? '四阶' : '五阶';
  const cubeTag = `${n}×${n}`;
  const faceletsPerFace = n * n;
  const totalFacelets = faceletsPerFace * 6;
  let layerMode: SliceMode = 'outer';

  const solverHooks: SolverHooks<S, M> = {
    busyStatus(solver) {
      const finishLabel = solver === 'layer' ? '层先收尾' : '两阶段收尾';
      return `${nName}求解中（${finishLabel}）…（Esc 取消）`;
    },
    async solve(state, ctx) {
      const result = await spec.solver.solve(state, { finish: ctx.solver });
      if (ctx.cancelled() || state.isSolved()) return null;

      const moves = result.moves.map(spec.parseMove);
      const phases: PlanPhase[] = result.stages.map((stage) => ({
        label: stage.name,
        length: stage.moves,
      }));
      const parity = [result.ollParity ? 'OLL' : '', result.pllParity ? 'PLL' : '']
        .filter(Boolean)
        .join('+');
      const summary =
        `${moves.length} 步（${result.stages.map((s) => `${s.name}${s.moves}`).join('+')}）` +
        ` · ${result.elapsedMs.toFixed(0)}ms` +
        (parity ? ` · 奇偶 ${parity}` : '');
      return { moves, summary, phases };
    },
    cancel: () => spec.solver.cancel(),
    failStatus: () => `${nName}求解失败`,
    compareBusyStatus: `${nName}对比求解中…（Esc 取消）`,
    async solveCompare(snapshot, ctx) {
      // Same reduction (centres → wings); only the 3x3 finish differs.
      const twoPhase = await spec.solver.solve(snapshot, { finish: 'kociemba' });
      if (ctx.cancelled()) return null;
      const layer = await spec.solver.solve(snapshot, { finish: 'layer' });
      if (ctx.cancelled()) return null;

      return {
        left: {
          name: '降阶 + 层先收尾',
          detail: `${layer.moves.length} 步 · ${layer.elapsedMs.toFixed(0)}ms`,
          from: snapshot,
          moves: layer.moves.map(spec.parseMove),
        },
        right: {
          name: '降阶 + 两阶段收尾',
          detail: `${twoPhase.moves.length} 步 · ${twoPhase.elapsedMs.toFixed(0)}ms`,
          from: snapshot,
          moves: twoPhase.moves.map(spec.parseMove),
        },
        status: `对比：${layer.moves.length} 步 vs ${twoPhase.moves.length} 步`,
      };
    },
    compareFailStatus: '对比失败',
    warmUp: () => spec.solver.warmUp(),
  };

  const config: CubeAppConfig<S, M, T, V, A> = {
    solutionSpeedBoost: n === 4 ? 5 : 6,
    solvedFacelets: spec.solvedFacelets,
    createState: () => spec.createState(),
    createView: (state) => spec.createView(state),
    createAnimator: (state, view) => spec.createAnimator(state, view),
    createComparison: (scene, primary) => spec.createComparison(scene, primary),
    decodeFacelets: (text) => spec.decodeFacelets(text),
    scrambleMoves: () => spec.scrambleMoves(),
    formatMove: (move) => spec.formatMove(move),
    withTurns: (move, turns) => ({ ...move, turns }),
    moveToTurn: (move) => spec.moveToTurn(move),
    turnToMove: (turn) => spec.turnToMove(turn),
    keyboardMove: (move) => spec.keyboardMove(move, layerMode),
    hover: (app, pick) => spec.hover(app, pick),
    bindDrag: (app, onHover) => spec.bindDrag(app, onHover),
    solver: solverHooks,
    warmUpDelay: 800,

    setupUi(app) {
      const stateHint = document.querySelector<HTMLElement>('#state-hint');
      if (stateHint) {
        stateHint.textContent =
          `粘贴 ${totalFacelets} 位 URFDLB 面片串（每面 ${faceletsPerFace} 格，可含空格，大小写不敏感）。` +
          '当前状态已填入，可直接修改或覆盖粘贴；非法串会指出原因且不会改动当前魔方。';
      }
      const stateDialogTitle = document.querySelector<HTMLElement>('#state-dialog-title');
      if (stateDialogTitle) stateDialogTitle.textContent = `导入${nName}状态`;
      const stateButton = document.querySelector<HTMLElement>('#btn-state');
      stateButton?.setAttribute('title', `粘贴 ${totalFacelets} 位 URFDLB 面片串导入${nName}状态`);
      const stateInput = document.querySelector<HTMLTextAreaElement>('#state-input');
      if (stateInput) stateInput.placeholder = spec.solvedFacelets;

      // Both finishes share the same reduction; the selector picks how the
      // reduced 3x3 state is finished (layer method vs Kociemba). Default to
      // Kociemba, which is the shortest finish and what plain "求解" used before.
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

      document.title = `${nName}魔方 · 自动还原`;
      const brandTitle = document.querySelector<HTMLElement>('.brand h1');
      if (brandTitle) brandTitle.textContent = `${nName}魔方`;
      const brandSubtitle = document.querySelector<HTMLElement>('.brand p');
      if (brandSubtitle) brandSubtitle.textContent = `Three.js · PBR · ${cubeTag} 降阶法`;
      const helpNote = document.querySelector<HTMLElement>('#help4');
      if (helpNote) {
        helpNote.hidden = false;
        helpNote.textContent = spec.helpNote;
      }

      const layerModeSelect = document.querySelector<HTMLSelectElement>('#layer-mode');
      const layerModeLabel = document.querySelector<HTMLElement>('#layer-mode-label');
      if (layerModeLabel) layerModeLabel.style.display = '';
      layerModeSelect?.addEventListener('change', () => {
        setLayerMode(layerModeSelect.value as SliceMode);
        layerModeSelect.blur();
      });
      function setLayerMode(mode: SliceMode): void {
        if (mode !== 'outer' && mode !== 'inner' && mode !== 'wide') return;
        layerMode = mode;
        if (layerModeSelect) layerModeSelect.value = mode;
        const label = { outer: '外层', inner: '内层', wide: '双层' }[mode];
        app.panel.setStatus(`面键作用层：${label}`, 'idle');
      }
      window.addEventListener('keydown', (event) => {
        if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
        if (!app.canTurn()) return;
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
        const map: Record<string, SliceMode> = { '1': 'outer', '2': 'inner', '3': 'wide' };
        const mode = map[event.key];
        if (!mode) return;
        event.preventDefault();
        setLayerMode(mode);
      });
    },

    afterInit(app) {
      if (!import.meta.env.DEV) return;

      const parseText = (text: string): M[] =>
        text.trim().split(/\s+/).filter(Boolean).map(spec.parseMove);
      const checkFaces = async (): Promise<{ mismatches: number }[]> => {
        const { checkRenderedFacesFor } = await import('../dev/checks.ts');
        return checkRenderedFacesFor(n, app.renderer, app.scene, app.state);
      };

      (window as unknown as Record<string, unknown>)[`__cube${n}`] = {
        THREE,
        state: app.state,
        view: app.view,
        animator: app.animator,
        camera: app.camera,
        controls: app.controls,
        renderer: app.renderer,
        scene: app.scene,
        inspector: app.inspector,
        postfx: app.postfx,
        comparison: app.comparison,
        startCompare: () => app.startCompare(),
        exitCompare: () => app.exitCompare(),
        finishCompare: () => app.finishCompare(),
        startSolve: () => app.requestSolve(),
        applyMovesNow: (text: string) => app.applyMovesNow(parseText(text)),
        seek: (index: number) => app.seek(index),
        checkRender: checkFaces,
      };

      // `?size=4&check` / `?size=5&check` verifies that every rendered sticker
      // matches the logical facelets, over the solved cube and a batch of randoms.
      const params = new URLSearchParams(location.search);
      if (params.has('check')) {
        void (async () => {
          const { checkDesktopShadow, checkBakedAo, checkHighlightVisible, checkPostFx, checkCompareSplit } =
            await import('../../research/renderCheck.ts');
          let total = 0;
          for (let i = 0; i < 4; i++) {
            const moves = i === 0 ? [] : spec.scrambleMoves();
            const baseline = spec.createState();
            baseline.applyMoves(moves);
            app.state.copyFrom(baseline);
            app.view.sync();
            const faces = await checkFaces();
            const bad = faces.reduce((sum, face) => sum + face.mismatches, 0);
            total += bad;
            console.log(`[${cubeTag} check] #${i} → ${bad === 0 ? 'ok' : `${bad} mismatch`}`);
          }
          app.state.reset();
          app.view.sync();

          // Hovering a sticker lights the two perpendicular slices a drag can
          // choose between: N + N pieces minus their N-piece intersection.
          const highlight = checkHighlightVisible(
            app.renderer,
            app.scene,
            app.view,
            () => spec.highlightForCheck(app.view),
            spec.highlightPieces,
          );
          if (!highlight.ok) total++;
          console.log(
            `[${cubeTag} check] 悬停高亮 → ${highlight.ok ? 'ok' : 'invisible'}` +
              `（${highlight.changedPixels} px 变化，${highlight.litPieces} 块）`,
          );

          const ao = checkBakedAo(app.renderer, app.scene, spec.aoBodies);
          if (!ao.ok) total++;
          console.log(
            `[${cubeTag} check] 烘焙 AO → ${ao.ok ? 'ok' : 'no effect'}` +
              `（${ao.darkenedPixels} px 变暗，最大 ${ao.maxDarkening.toFixed(0)}/255，${ao.bodies} 块）`,
          );

          const shadow = checkDesktopShadow(app.renderer, app.scene, `cube${n}`);
          if (!shadow.ok) total++;
          console.log(
            `[${cubeTag} check] 桌面投影 → ${shadow.ok ? 'ok' : 'missing'}` +
              `（${shadow.shadowPixels}/${shadow.deskPixels} 暗 ${shadow.maxDrop.toFixed(0)}/255，` +
              `半影 ${(shadow.penumbraShare * 100).toFixed(0)}%）`,
          );

          const post = checkPostFx(app.renderer, app.scene, app.postfx);
          if (!post.ok) total++;
          console.log(
            `[${cubeTag} check] 后处理 → ${post.ok ? 'ok' : 'no effect'}` +
              `（Bloom +${post.bloomBrightened} px，AO 压暗 ${post.aoDarkened} px / 最大 ` +
              `${post.aoMaxDarkening.toFixed(0)}/255，FXAA ${post.fxaaChanged} px，桌面反射 +${post.reflectionBrightened} px）`,
          );

          // Both halves of the comparison split must reach the HDR composite
          // path even with shadows refreshing (the shadow pass resets the GL
          // scissor state; the split has to live on the render target).
          const splitState = app.state.clone();
          app.comparison.start(
            { name: '左', detail: '', from: splitState, moves: [] },
            { name: '右', detail: '', from: splitState.clone(), moves: [] },
            1,
          );
          const split = checkCompareSplit(app.renderer, app.postfx, (r, cam, w, h) =>
            app.comparison.render(r, cam, w, h),
          );
          app.comparison.stop();
          if (!split.ok) total++;
          console.log(
            `[${cubeTag} check] 对比分屏 → ${split.ok ? 'ok' : 'failed'}` +
              `（左右贴纸像素 ${split.leftStickerPixels} / ${split.rightStickerPixels}）`,
          );

          app.state.reset();
          app.view.sync();
          app.panel.setStatus(
            total === 0 ? `${cubeTag} 渲染自检通过` : `${cubeTag} 渲染自检 ${total} 处不一致`,
            total === 0 ? 'solved' : 'busy',
          );
        })();
      }
    },
  };

  createCubeApp(config);
}
