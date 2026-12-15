export interface PanelHandlers {
  scramble(): void;
  solve(): void;
  compare(): void;
  finishCompare(): void;
  reset(): void;
  explode(): void;
  setView(preset: string): void;
  setSpeed(speed: number): void;
  /** Jump the replay cursor to `index` without animating. */
  seek(index: number): void;
  /** Play or pause the active plan. */
  playPause(): void;
  /** Move the cursor by `delta` steps without animating. */
  step(delta: number): void;
  /** Switch the debug rendering mode. */
  setInspect(mode: string): void;
  /** Ask the user for a facelet string and load that state. */
  importState(): void;
  /** Copy a link that reopens the page with the current state. */
  share(): void;
}

/** One contiguous run of moves, used to colour the timeline. */
export interface PlanPhase {
  label: string;
  length: number;
}

export interface PlanView {
  moves: readonly string[];
  cursor: number;
  /** Optional stage boundaries; omitted for a plain move list. */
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
  /** Monotonic counter bumped by every `setStatus`, for stale async writers. */
  statusVersion(): number;
  setMoves(moves: readonly string[]): void;
  /** Shows the solution with `cursor` marking the move about to play. */
  setPlan(plan: PlanView | null): void;
  /** Reflects playback state on the play/pause button. */
  setPlaying(playing: boolean): void;
  getSolver(): SolverKind;
  /** Pass null to leave comparison mode. */
  setCompare(view: CompareView | null): void;
  setExploded(on: boolean): void;
  /** Steps the speed slider one notch and applies it. */
  nudgeSpeed(direction: 1 | -1): void;
  /** Currently selected view preset, for cycling with the keyboard. */
  getView(): string;
  setView(preset: string): void;
  /** Toggles the shortcut card; returns true when it becomes visible. */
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
    // Hand the keyboard back: shortcuts are ignored while a form control has
    // focus, and a select would otherwise keep swallowing arrows and Space.
    inspectSelect.blur();
  });
  importButton.addEventListener('click', () => handlers.importState());
  shareButton.addEventListener('click', () => handlers.share());
  solverSelect.addEventListener('change', () => solverSelect.blur());
  // Timeline transport. `planRef` is kept in sync in `setPlan`, so the "last"
  // button always knows how many moves the current solution has.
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
  // A slider has no use for focus once the drag ends, and keeping it would
  // swallow Space and the arrow keys for the rest of the session.
  speedInput.addEventListener('pointerup', () => speedInput.blur());
  applySpeed();

  // Pointer clicks must not leave focus on a button: a focused button owns
  // Enter / Space (so Tab + Enter can activate it), and a mouse click on
  // "打乱" would otherwise make the next Enter re-click it instead of solving.
  // Keyboard activation reports detail === 0 and keeps its focus.
  document.addEventListener('click', (event) => {
    if (event.detail === 0) return;
    const button = (event.target as Element | null)?.closest?.('button');
    if (button) button.blur();
  });

  /** Slider bounds, read from the markup so they can only be defined once. */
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

  // Plan strip state, rebuilt only when the plan identity changes.
  let planRef: readonly string[] | null = null;
  let chips: HTMLSpanElement[] = [];

  /** Hues for stage tinting; seven stages of the layer method need seven. */
  const PHASE_HUES = [212, 244, 276, 308, 340, 20, 52];

  /**
   * Tints each chip by the stage it belongs to and marks the first chip of a
   * stage, so "phase 1 then phase 2" is visible at a glance. Chips past the
   * last phase (when the solver's counts do not add up) stay untinted.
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

  /** Scrolls just enough to keep the active chip inside the track. */
  const revealChip = (chip: HTMLElement) => {
    const left = chip.offsetLeft;
    const right = left + chip.offsetWidth;
    const viewLeft = planTrack.scrollLeft;
    const viewRight = viewLeft + planTrack.clientWidth;

    if (left < viewLeft + 8) planTrack.scrollLeft = Math.max(0, left - 8);
    else if (right > viewRight - 8) planTrack.scrollLeft = right - planTrack.clientWidth + 8;
  };

  /**
   * One step chip on the timeline.
   *
   * Kept a <span> so the existing stylesheet applies, but exposed as a button:
   * Tab reaches every step and Enter/Space seek to it. `stopPropagation` is
   * essential — the window keydown listener reads Enter as "solve" and Space as
   * "play/pause", and a focused chip must own those keys while it has them.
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

      // Rebuild only when the plan itself changes; otherwise playback would
      // recreate the nodes every move, which makes them impossible to click.
      if (plan.moves !== planRef) {
        planRef = plan.moves;
        chips = plan.moves.map((label, index) =>
          createChip(label, index, `回放到第 ${index} 步`),
        );

        // A trailing marker for "everything applied", so the end is reachable.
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

        // The cursor marks the next move to play; expose that to assistive
        // tech without making the other chips change role.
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
      // Read the effective visibility instead of toggling a class blindly: on
      // narrow viewports the card is hidden by CSS until explicitly opened.
      const visible = getComputedStyle(helpCard).display !== 'none';
      document.body.classList.toggle('is-help-hidden', visible);
      document.body.classList.toggle('is-help-shown', !visible);
      return !visible;
    },
  };
}
