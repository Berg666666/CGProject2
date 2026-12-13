/**
 * Binds the keyboard to the app commands.
 *
 * The mapping itself lives in `keymap.ts` (pure and unit-tested); this module
 * only owns the two pieces of state a key press can change: the `2` arm, which
 * lapses after `ARM_TIMEOUT_MS`, and the DOM listener itself.
 */
import type { Move } from '../cube/CubeState.ts';
import { ARM_TIMEOUT_MS, resolveKey, type KeyAction } from './keymap.ts';

export interface InputHandlers {
  onMove(move: Move): void;
  /** Called when `2` is armed or released, so the UI can say so. */
  onDoubleArmed(armed: boolean): void;
  onPlayPause(): void;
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
  let doubleArmed = false;
  let armTimer = 0;

  const clearArm = (): boolean => {
    if (armTimer !== 0) {
      window.clearTimeout(armTimer);
      armTimer = 0;
    }
    const was = doubleArmed;
    doubleArmed = false;
    return was;
  };

  /** Arms `2`, expiring on its own so a stray press cannot linger. */
  const toggleArm = (): void => {
    if (clearArm()) {
      handlers.onDoubleArmed(false);
      return;
    }

    doubleArmed = true;
    armTimer = window.setTimeout(() => {
      armTimer = 0;
      doubleArmed = false;
      handlers.onDoubleArmed(false);
    }, ARM_TIMEOUT_MS);
    handlers.onDoubleArmed(true);
  };

  const run = (action: KeyAction): void => {
    switch (action.type) {
      case 'turn':
        // The arm is one-shot: consume it silently, the turn's own status
        // message replaces whatever the arm wrote.
        clearArm();
        handlers.onMove(action.move);
        return;

      case 'armDouble':
        toggleArm();
        return;

      case 'playPause':
        handlers.onPlayPause();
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
        if (clearArm()) handlers.onDoubleArmed(false);
        handlers.onEscape();
        return;

      default:
        return;
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const action = resolveKey(event, { doubleArmed });
    if (action.type === 'none') return;

    // Escape is deliberately not cancelled: if a select's dropdown is open the
    // browser should still close it, and the app does not depend on it.
    if (action.type !== 'escape') event.preventDefault();
    run(action);
  };

  window.addEventListener('keydown', onKeyDown);

  return () => {
    clearArm();
    window.removeEventListener('keydown', onKeyDown);
  };
}
