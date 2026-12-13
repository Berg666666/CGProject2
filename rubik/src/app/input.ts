import type { Face, Move } from '../cube/CubeState.ts';

export interface InputHandlers {
  onMove(move: Move): void;
  onSolve(): void;
  onCompare(): void;
  onExplode(): void;
  /** Space: play/pause the active plan, or scramble when there is none. */
  onPlayPause(): void;
  /** Arrow keys: move the replay cursor without animating. */
  onStep(delta: number): void;
  onSeekEdge(edge: 'start' | 'end'): void;
  /** `2` arms a half turn for the next face key, like writing `R2`. */
  onDoubleArmed(armed: boolean): void;
}

const KEY_TO_FACE: Record<string, Face> = {
  u: 'U',
  d: 'D',
  l: 'L',
  r: 'R',
  f: 'F',
  b: 'B',
};

/** Binds the face-turn keyboard shortcuts. Returns an unbind function. */
export function bindKeyboard(handlers: InputHandlers): () => void {
  let doubleArmed = false;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;

    // Never steal keys from form controls: the speed slider uses arrows and
    // the selects use them to change value.
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    // `2` arms a half turn for the next face key, mirroring the `R2` notation.
    if (event.key === '2' && !event.shiftKey) {
      event.preventDefault();
      doubleArmed = !doubleArmed;
      handlers.onDoubleArmed(doubleArmed);
      return;
    }

    if (event.key === ' ') {
      event.preventDefault();
      handlers.onPlayPause();
      return;
    }

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      handlers.onStep(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }

    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      handlers.onSeekEdge(event.key === 'Home' ? 'start' : 'end');
      return;
    }

    if (event.key.toLowerCase() === 's' && !event.shiftKey) {
      event.preventDefault();
      handlers.onSolve();
      return;
    }

    if (event.key.toLowerCase() === 'c' && !event.shiftKey) {
      event.preventDefault();
      handlers.onCompare();
      return;
    }

    if (event.key.toLowerCase() === 't' && !event.shiftKey) {
      event.preventDefault();
      handlers.onExplode();
      return;
    }

    const face = KEY_TO_FACE[event.key.toLowerCase()];
    if (!face) return;

    event.preventDefault();
    const armed = doubleArmed;
    if (armed) {
      doubleArmed = false;
      handlers.onDoubleArmed(false);
    }
    handlers.onMove({ face, turns: armed ? 2 : event.shiftKey ? 3 : 1 });
  };

  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}
