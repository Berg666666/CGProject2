import type { Face, Move } from '../cube/CubeState.ts';

export interface InputHandlers {
  onMove(move: Move): void;
  onScramble(): void;
  onSolve(): void;
  onCompare(): void;
  onExplode(): void;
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
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.key === ' ') {
      event.preventDefault();
      handlers.onScramble();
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
    handlers.onMove({ face, turns: event.shiftKey ? 3 : 1 });
  };

  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}
