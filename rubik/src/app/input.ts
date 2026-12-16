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

/**
 * State of the double-press gesture.
 *
 * Kept in a small pure helper so the reset rule can be tested without a DOM:
 * any non-turn command (scramble, reset, solve, …) must break the gesture,
 * otherwise a face pressed before and after a command could merge into a half
 * turn — and after a scramble the animator queue already holds moves that the
 * merge path would extend instead of turning the user's layer.
 */
export interface TapState {
  face: Face | null;
  at: number;
}

export function createTapState(): TapState {
  return { face: null, at: 0 };
}

/** Advances the gesture state; returns whether `action` completes a 180° turn. */
export function nextMerge(tap: TapState, action: KeyAction, now: number): boolean {
  if (action.type !== 'turn') {
    tap.face = null;
    tap.at = 0;
    return false;
  }

  const merge = shouldMerge(tap.face, tap.at, action.move, now);
  tap.face = action.move.turns === 1 ? action.move.face : null;
  tap.at = now;
  return merge;
}

/** Binds the keyboard shortcuts. Returns an unbind function. */
export function bindKeyboard(handlers: InputHandlers): () => void {
  const tap = createTapState();

  const run = (action: KeyAction): void => {
    const merge = nextMerge(tap, action, performance.now());
    switch (action.type) {
      case 'turn': {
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
