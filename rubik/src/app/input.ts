/**
 * Binds the keyboard to the app commands.
 *
 * The mapping itself lives in `keymap.ts` (pure and unit-tested); this module
 * only owns the DOM listener.
 */
import type { Face, Move } from '../cube/CubeState.ts';
import { shouldMerge, resolveKey, type KeyAction } from './keymap.ts';

export interface InputHandlers {
  /**
   * A face press. `merge` is true when the same face was pressed again within
   * the double-press window, i.e. this press should complete a 180° turn
   * instead of starting a second quarter turn.
   */
  onMove(move: Move, merge: boolean): void;
  onPlayPause(): void;
  /** `R`: new random scramble. */
  onScramble(): void;
  /** `F`: back to the solved cube. */
  onReset(): void;
  onStep(delta: number): void;
  onSeekEdge(edge: 'start' | 'end'): void;
  onSpeed(delta: 1 | -1): void;
  onCycleView(): void;
  onToggleHelp(): void;
  /** Escape: leave comparison mode, or pause a running replay. */
  onEscape(): void;
  onSolve(): void;
  onCompare(): void;
  onExplode(): void;
}

/** Binds the keyboard shortcuts. Returns an unbind function. */
export function bindKeyboard(handlers: InputHandlers): () => void {
  /** Last face pressed and when, for the double-press half turn. */
  let previousFace: Face | null = null;
  let previousAt = 0;

  const run = (action: KeyAction): void => {
    switch (action.type) {
      case 'turn': {
        const now = performance.now();
        const merge = shouldMerge(previousFace, previousAt, action.move, now);
        previousFace = action.move.turns === 1 ? action.move.face : null;
        previousAt = now;
        handlers.onMove(action.move, merge);
        return;
      }

      case 'playPause':
        handlers.onPlayPause();
        return;

      case 'scramble':
        handlers.onScramble();
        return;

      case 'reset':
        handlers.onReset();
        return;

      case 'step':
        handlers.onStep(action.delta);
        return;

      case 'seekEdge':
        handlers.onSeekEdge(action.edge);
        return;

      case 'speed':
        handlers.onSpeed(action.delta);
        return;

      case 'cycleView':
        handlers.onCycleView();
        return;

      case 'toggleHelp':
        handlers.onToggleHelp();
        return;

      case 'explode':
        handlers.onExplode();
        return;

      case 'solve':
        handlers.onSolve();
        return;

      case 'compare':
        handlers.onCompare();
        return;

      case 'escape':
        handlers.onEscape();
        return;

      default:
        return;
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const action = resolveKey(event);
    if (action.type === 'none') return;

    // Escape is deliberately not cancelled: if a select's dropdown is open the
    // browser should still close it, and the app does not depend on it. Every
    // other action is claimed, which is what keeps Ctrl+R from reloading.
    if (action.type !== 'escape') event.preventDefault();
    run(action);
  };

  window.addEventListener('keydown', onKeyDown);

  return () => {
    window.removeEventListener('keydown', onKeyDown);
  };
}
