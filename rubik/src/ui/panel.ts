export interface PanelHandlers {
  scramble(): void;
  solve(): void;
  compare(): void;
  reset(): void;
  explode(): void;
  setView(preset: string): void;
  setSpeed(speed: number): void;
  /** Jump the replay cursor to `index` without animating. */
  seek(index: number): void;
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
  setMoves(moves: readonly string[]): void;
  /** Shows the solution with `cursor` marking the move about to play. */
  setPlan(plan: { moves: readonly string[]; cursor: number } | null): void;
  getSolver(): SolverKind;
  /** Pass null to leave comparison mode. */
  setCompare(view: CompareView | null): void;
  setExploded(on: boolean): void;
}
const MAX_VISIBLE_MOVES = 16;

function require<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`missing element: ${selector}`);
  return element;
}

export function mountPanel(handlers: PanelHandlers): Panel {
  const status = require<HTMLElement>('#status');
  const moves = require<HTMLElement>('#moves');
  const planStrip = require<HTMLElement>('#plan');
  const planTrack = require<HTMLElement>('#plan-track');
  const planCounter = require<HTMLElement>('#plan-counter');
  const solveButton = require<HTMLButtonElement>('#btn-solve');
  const scrambleButton = require<HTMLButtonElement>('#btn-scramble');
  const compareButton = require<HTMLButtonElement>('#btn-compare');
  const explodeButton = require<HTMLButtonElement>('#btn-explode');
  const resetButton = require<HTMLButtonElement>('#btn-reset');
  const speedInput = require<HTMLInputElement>('#speed');
  const speedOutput = require<HTMLOutputElement>('#speed-value');
  const solverSelect = require<HTMLSelectElement>('#solver');
  const viewSelect = require<HTMLSelectElement>('#view');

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
  explodeButton.addEventListener('click', () => handlers.explode());
  resetButton.addEventListener('click', () => handlers.reset());
  viewSelect.addEventListener('change', () => handlers.setView(viewSelect.value));

  const applySpeed = () => {
    const speed = Number(speedInput.value);
    speedOutput.value = `${speed.toFixed(2).replace(/0$/, '')}×`;
    handlers.setSpeed(speed);
  };
  speedInput.addEventListener('input', applySpeed);
  applySpeed();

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

  /** Scrolls just enough to keep the active chip inside the track. */
  const revealChip = (chip: HTMLElement) => {
    const left = chip.offsetLeft;
    const right = left + chip.offsetWidth;
    const viewLeft = planTrack.scrollLeft;
    const viewRight = viewLeft + planTrack.clientWidth;

    if (left < viewLeft + 8) planTrack.scrollLeft = Math.max(0, left - 8);
    else if (right > viewRight - 8) planTrack.scrollLeft = right - planTrack.clientWidth + 8;
  };

  return {
    getSolver() {
      return solverSelect.value === 'kociemba' ? 'kociemba' : 'layer';
    },

    setStatus(text, tone = 'idle') {
      status.textContent = text;
      status.dataset.tone = tone;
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
        chips = plan.moves.map((label, index) => {
          const chip = document.createElement('span');
          chip.textContent = label;
          chip.title = `回放到第 ${index} 步`;
          chip.addEventListener('click', () => handlers.seek(index));
          return chip;
        });

        // A trailing marker for "everything applied", so the end is reachable.
        const done = document.createElement('span');
        done.textContent = '✓';
        done.title = '跳到还原状态';
        done.addEventListener('click', () => handlers.seek(plan.moves.length));
        chips.push(done);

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
      }

      planCounter.textContent = `${plan.cursor} / ${plan.moves.length}`;
      const active = chips[Math.min(plan.cursor, chips.length - 1)];
      if (active) revealChip(active);    },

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
      explodeButton.classList.toggle('is-on', on);
    },
  };
}
