export interface PanelHandlers {
  scramble(): void;
  solve(): void;
  compare(): void;
  finishCompare(): void;
  reset(): void;
  explode(): void;
  setView(preset: string): void;
  setSpeed(speed: number): void;
  /** 将回放游标直接跳到 `index`，不播放动画。 */
  seek(index: number): void;
  /** 播放或暂停当前方案。 */
  playPause(): void;
  /** 将游标移动 `delta` 步，不播放动画。 */
  step(delta: number): void;
  /** 切换调试渲染模式。 */
  setInspect(mode: string): void;
  /** 请用户输入贴纸字符串并加载对应状态。 */
  importState(): void;
  /** 复制一个能以当前状态重新打开页面的链接。 */
  share(): void;
}

/** 一段连续的转动序列，用于给时间轴着色。 */
export interface PlanPhase {
  label: string;
  length: number;
}

export interface PlanView {
  moves: readonly string[];
  cursor: number;
  /** 可选的阶段边界；普通转动列表可省略。 */
  phases?: readonly PlanPhase[];
}

export type SolverKind = 'layer' | 'kociemba';

export type StatusTone = 'idle' | 'busy' | 'solved';

export interface CompareRow {
  name: string;
  detail: string;
  cursor: number;
  total: number;
}

export interface CompareView {
  left: CompareRow;
  right: CompareRow;
}

export interface Panel {
  setStatus(text: string, tone?: StatusTone): void;
  /** 每次调用 `setStatus` 都会递增的单调计数器，供过期的异步写入判断。 */
  statusVersion(): number;
  setMoves(moves: readonly string[]): void;
  /** 显示解法，`cursor` 标记即将播放的那一步。 */
  setPlan(plan: PlanView | null): void;
  /** 在播放/暂停按钮上反映当前播放状态。 */
  setPlaying(playing: boolean): void;
  getSolver(): SolverKind;
  /** 传入 null 退出对比模式。 */
  setCompare(view: CompareView | null): void;
  setExploded(on: boolean): void;
  /** 将速度滑块移动一格并应用。 */
  nudgeSpeed(direction: 1 | -1): void;
  /** 当前选中的视角预设，供键盘循环切换使用。 */
  getView(): string;
  setView(preset: string): void;
  /** 切换快捷键卡片；变为可见时返回 true。 */
  toggleHelp(): boolean;
}
const MAX_VISIBLE_MOVES = 16;

function require<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`missing element: ${selector}`);
  return element;
}

export function mountPanel(handlers: PanelHandlers): Panel {
  const status = require<HTMLElement>('#status');
  let statusStamp = 0;
  const moves = require<HTMLElement>('#moves');
  const planStrip = require<HTMLElement>('#plan');
  const planTrack = require<HTMLElement>('#plan-track');
  const planCounter = require<HTMLElement>('#plan-counter');
  const planFirst = require<HTMLButtonElement>('#plan-first');
  const planPrev = require<HTMLButtonElement>('#plan-prev');
  const planPlay = require<HTMLButtonElement>('#plan-play');
  const planNext = require<HTMLButtonElement>('#plan-next');
  const planLast = require<HTMLButtonElement>('#plan-last');
  const inspectSelect = require<HTMLSelectElement>('#inspect');
  const importButton = require<HTMLButtonElement>('#btn-state');
  const shareButton = require<HTMLButtonElement>('#btn-share');
  const solveButton = require<HTMLButtonElement>('#btn-solve');
  const scrambleButton = require<HTMLButtonElement>('#btn-scramble');
  const compareButton = require<HTMLButtonElement>('#btn-compare');
  const compareFinishButton = require<HTMLButtonElement>('#btn-compare-finish');
  const explodeButton = require<HTMLButtonElement>('#btn-explode');
  const resetButton = require<HTMLButtonElement>('#btn-reset');
  const speedInput = require<HTMLInputElement>('#speed');
  const speedOutput = require<HTMLOutputElement>('#speed-value');
  const solverSelect = require<HTMLSelectElement>('#solver');
  const viewSelect = require<HTMLSelectElement>('#view');
  const helpCard = require<HTMLElement>('.hud--help');

  const comparePanel = require<HTMLElement>('#compare');
  const compareRows = {
    left: {
      name: require<HTMLElement>('#cmp-left-name'),
      detail: require<HTMLElement>('#cmp-left-detail'),
      bar: require<HTMLElement>('#cmp-left-bar'),
      count: require<HTMLElement>('#cmp-left-count'),
    },
    right: {
      name: require<HTMLElement>('#cmp-right-name'),
      detail: require<HTMLElement>('#cmp-right-detail'),
      bar: require<HTMLElement>('#cmp-right-bar'),
      count: require<HTMLElement>('#cmp-right-count'),
    },
  };

  solveButton.addEventListener('click', () => handlers.solve());
  scrambleButton.addEventListener('click', () => handlers.scramble());
  compareButton.addEventListener('click', () => handlers.compare());
  compareFinishButton.addEventListener('click', () => handlers.finishCompare());
  explodeButton.addEventListener('click', () => handlers.explode());
  resetButton.addEventListener('click', () => handlers.reset());
  viewSelect.addEventListener('change', () => {
    handlers.setView(viewSelect.value);
    viewSelect.blur();
  });
  inspectSelect.addEventListener('change', () => {
    handlers.setInspect(inspectSelect.value);
    // 把键盘交还给页面：表单控件获得焦点时快捷键会被忽略，
    // 否则下拉框会一直吞掉方向键和空格键。
    inspectSelect.blur();
  });
  importButton.addEventListener('click', () => handlers.importState());
  shareButton.addEventListener('click', () => handlers.share());
  solverSelect.addEventListener('change', () => solverSelect.blur());
  // 时间轴控制。`planRef` 会在 `setPlan` 中保持同步，因此“末尾”按钮
  // 总能知道当前解法有多少步。
  planFirst.addEventListener('click', () => handlers.seek(0));
  planPrev.addEventListener('click', () => handlers.step(-1));
  planPlay.addEventListener('click', () => handlers.playPause());
  planNext.addEventListener('click', () => handlers.step(1));
  planLast.addEventListener('click', () => handlers.seek(planRef ? planRef.length : 0));

  const applySpeed = () => {
    const speed = Number(speedInput.value);
    speedOutput.value = `${speed.toFixed(2).replace(/0$/, '')}×`;
    handlers.setSpeed(speed);
  };
  speedInput.addEventListener('input', applySpeed);
  speedInput.addEventListener('change', () => speedInput.blur());
  // 拖动结束后滑块不再需要焦点，否则它会在本次会话余下的时间里
  // 一直吞掉空格键和方向键。
  speedInput.addEventListener('pointerup', () => speedInput.blur());
  applySpeed();

  // 鼠标点击不能让按钮保留焦点：获得焦点的按钮会接管 Enter / Space
  // （这样 Tab + Enter 可以激活它），否则用鼠标点击“打乱”后，下一次按 Enter
  // 会再次点击它，而不是执行求解。键盘触发的点击其 detail === 0，会保留焦点。
  document.addEventListener('click', (event) => {
    if (event.detail === 0) return;
    const button = (event.target as Element | null)?.closest?.('button');
    if (button) button.blur();
  });

  /** 滑块边界，从页面标记中读取，确保只定义一次。 */
  const speedMin = Number(speedInput.min) || 0.25;
  const speedMax = Number(speedInput.max) || 4;
  const speedStep = Number(speedInput.step) || 0.25;

  const paintRow = (row: typeof compareRows.left, data: CompareRow) => {
    row.name.textContent = data.name;
    row.detail.textContent = data.detail;
    row.count.textContent = `${data.cursor} / ${data.total}`;
    const fraction = data.total === 0 ? 1 : data.cursor / data.total;
    row.bar.style.width = `${(fraction * 100).toFixed(1)}%`;
  };

  // 方案条的渲染状态，仅在方案本身发生变化时重建。
  let planRef: readonly string[] | null = null;
  let chips: HTMLSpanElement[] = [];

  /** 用于阶段着色的色相；层先法有七个阶段，因此需要七种色相。 */
  const PHASE_HUES = [212, 244, 276, 308, 340, 20, 52];

  /**
   * 按所属阶段为每个步数块着色，并标出每个阶段的第一个块，
   * 让人一眼看出“先阶段 1、再阶段 2”。超出最后一个阶段的块
   * （当求解器给出的步数对不上时）保持不着色。
   */
  const paintPhases = (labels: readonly string[], phases: readonly PlanPhase[]) => {
    let index = 0;
    phases.forEach((phase, phaseIndex) => {
      const hue = PHASE_HUES[phaseIndex % PHASE_HUES.length];
      for (let k = 0; k < phase.length && index < labels.length; k++, index++) {
        const chip = chips[index];
        chip.dataset.phase = String(phaseIndex);
        chip.style.setProperty('--phase-hue', String(hue));
        if (k === 0) chip.dataset.first = 'true';
        chip.title = `${phase.label} · 回放到第 ${index} 步`;
      }
    });
  };

  /** 做最小幅度的滚动，使当前激活的块保持在轨道可见范围内。 */
  const revealChip = (chip: HTMLElement) => {
    const left = chip.offsetLeft;
    const right = left + chip.offsetWidth;
    const viewLeft = planTrack.scrollLeft;
    const viewRight = viewLeft + planTrack.clientWidth;

    if (left < viewLeft + 8) planTrack.scrollLeft = Math.max(0, left - 8);
    else if (right > viewRight - 8) planTrack.scrollLeft = right - planTrack.clientWidth + 8;
  };

  /**
   * 时间轴上的一个步数块。
   *
   * 仍使用 <span>，以便现有样式表生效，但以按钮的语义暴露给辅助技术：
   * Tab 可以到达每一步，Enter/Space 可以跳到该步。`stopPropagation` 必不
   * 可少——window 上的 keydown 监听器会把 Enter 当作“求解”、把 Space 当作
   * “播放/暂停”，而已获得焦点的块必须优先接管这些按键。
   */
  const createChip = (label: string, target: number, title: string): HTMLSpanElement => {
    const chip = document.createElement('span');
    chip.textContent = label;
    chip.title = title;
    chip.setAttribute('role', 'button');
    chip.tabIndex = 0;
    chip.setAttribute('aria-label', title);
    const activate = () => handlers.seek(target);
    chip.addEventListener('click', activate);
    chip.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      activate();
    });
    return chip;
  };

  return {
    getSolver() {
      return solverSelect.value === 'kociemba' ? 'kociemba' : 'layer';
    },

    setStatus(text, tone = 'idle') {
      statusStamp++;
      status.textContent = text;
      status.dataset.tone = tone;
    },

    statusVersion() {
      return statusStamp;
    },

    setMoves(list) {
      const visible = list.slice(-MAX_VISIBLE_MOVES);
      moves.replaceChildren(
        ...visible.map((label) => {
          const chip = document.createElement('span');
          chip.textContent = label;
          return chip;
        }),
      );
    },

    setPlan(plan) {
      if (!plan) {
        planStrip.hidden = true;
        planTrack.replaceChildren();
        planCounter.textContent = '';
        planRef = null;
        chips.length = 0;
        return;
      }

      // 仅在方案本身变化时重建；否则每次播放一步都会重新创建节点，
      // 导致这些节点根本无法点击。
      if (plan.moves !== planRef) {
        planRef = plan.moves;
        chips = plan.moves.map((label, index) =>
          createChip(label, index, `回放到第 ${index} 步`),
        );

        // 末尾加一个表示“全部应用完毕”的标记，让结尾也能直接跳到。
        chips.push(createChip('✓', plan.moves.length, '跳到还原状态'));

        if (plan.phases && plan.phases.length > 0) paintPhases(plan.moves, plan.phases);

        planTrack.replaceChildren(...chips);
        planStrip.hidden = false;
      }

      for (let i = 0; i < chips.length; i++) {
        const state = i < plan.cursor ? 'done' : i === plan.cursor ? 'current' : '';
        const chip = chips[i];
        if (state === '') {
          if (chip.dataset.state !== undefined) delete chip.dataset.state;
        } else if (chip.dataset.state !== state) {
          chip.dataset.state = state;
        }

        // 游标标记下一步将要播放的转动；把这一信息暴露给辅助技术，
        // 同时不让其他块改变角色。
        if (state === 'current') chip.setAttribute('aria-current', 'step');
        else if (chip.hasAttribute('aria-current')) chip.removeAttribute('aria-current');
      }

      planCounter.textContent = `${plan.cursor} / ${plan.moves.length}`;
      const active = chips[Math.min(plan.cursor, chips.length - 1)];
      if (active) revealChip(active);
    },

    setPlaying(playing) {
      planPlay.textContent = playing ? '⏸' : '▶';
      planPlay.dataset.playing = String(playing);
      planPlay.setAttribute('aria-label', playing ? '暂停' : '播放');
    },

    setCompare(view) {
      const comparing = view !== null;
      comparePanel.hidden = !comparing;
      document.body.classList.toggle('is-comparing', comparing);
      if (!view) return;

      paintRow(compareRows.left, view.left);
      paintRow(compareRows.right, view.right);
    },

    setExploded(on) {
      explodeButton.setAttribute('aria-pressed', String(on));
    },

    nudgeSpeed(direction) {
      const next = Number((Number(speedInput.value) + direction * speedStep).toFixed(2));
      speedInput.value = String(Math.min(speedMax, Math.max(speedMin, next)));
      applySpeed();
    },

    getView() {
      return viewSelect.value;
    },

    setView(preset) {
      if (viewSelect.value === preset) return;
      viewSelect.value = preset;
      handlers.setView(preset);
    },

    toggleHelp() {
      // 读取实际可见性，而不是盲目切换类名：在窄视口中，
      // 卡片在被明确打开之前由 CSS 隐藏。
      const visible = getComputedStyle(helpCard).display !== 'none';
      document.body.classList.toggle('is-help-hidden', visible);
      document.body.classList.toggle('is-help-shown', !visible);
      return !visible;
    },
  };
}
