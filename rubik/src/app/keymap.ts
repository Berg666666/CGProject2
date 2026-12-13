/**
 * Keyboard mapping: one key event in, one command out.
 *
 * Deliberately free of the DOM, timers and app state so the whole mapping can
 * be asserted in Node (`research/verify.ts`). The stateful parts stay in the
 * callers: `input.ts` owns the `2` arm countdown, `main.ts` owns the playback
 * state machine.
 *
 * Rules that keep the bindings predictable:
 *   - a modifier-carrying press (Ctrl/Meta/Alt) belongs to the browser, not us;
 *   - keys typed into a form control or an active IME belong to that control;
 *   - autorepeat is allowed only for scrubbing keys, never for turning faces;
 *   - `2` arms exactly one following face key, and `Shift` still wins over it.
 */
import type { Face, Move } from '../cube/CubeState.ts';

/** How long the `2` arm stays armed before it lapses on its own. */
export const ARM_TIMEOUT_MS = 2000;

/** Page-sized jump for the replay cursor. */
export const PAGE_STEPS = 10;

export type KeyAction =
  | { type: 'none' }
  | { type: 'turn'; move: Move }
  | { type: 'armDouble' }
  | { type: 'playPause' }
  | { type: 'step'; delta: number }
  | { type: 'seekEdge'; edge: 'start' | 'end' }
  | { type: 'speed'; delta: 1 | -1 }
  | { type: 'cycleView' }
  | { type: 'toggleHelp' }
  | { type: 'explode' }
  | { type: 'solve' }
  | { type: 'compare' }
  | { type: 'escape' };

const NONE: KeyAction = { type: 'none' };

/** Just enough of a KeyboardEvent to decide what it means. */
export interface KeyEventLike {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  /** True while an IME is composing; the keystroke belongs to the IME. */
  isComposing?: boolean;
  /** The event target; only its tag name matters (form controls keep keys). */
  target?: unknown;
}

export interface KeyContext {
  /** True while `2` is armed, so the next face key becomes a half turn. */
  doubleArmed: boolean;
}

const FACE_KEYS: Record<string, Face> = {
  u: 'U',
  d: 'D',
  l: 'L',
  r: 'R',
  f: 'F',
  b: 'B',
};

/** Keys where holding the key is the point: scrubbing the timeline. */
const REPEATABLE = new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown']);

function isFormControl(target: unknown): boolean {
  const tag = (target as { tagName?: unknown } | null | undefined)?.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

export function resolveKey(event: KeyEventLike, context: KeyContext): KeyAction {
  if (event.ctrlKey || event.metaKey || event.altKey) return NONE;
  if (event.isComposing) return NONE;

  // Escape is the global "back out" key: it must work even when a select or
  // slider has focus, otherwise clicking the speed slider silently disables
  // the only way out of comparison mode.
  if (event.key === 'Escape') return { type: 'escape' };

  if (event.repeat && !REPEATABLE.has(event.key)) return NONE;
  if (isFormControl(event.target)) return NONE;

  switch (event.key) {
    case ' ':
      return { type: 'playPause' };
    case 'ArrowLeft':
      return { type: 'step', delta: -1 };
    case 'ArrowRight':
      return { type: 'step', delta: 1 };
    case 'PageUp':
      return { type: 'step', delta: -PAGE_STEPS };
    case 'PageDown':
      return { type: 'step', delta: PAGE_STEPS };
    case 'Home':
      return { type: 'seekEdge', edge: 'start' };
    case 'End':
      return { type: 'seekEdge', edge: 'end' };
    case '?':
      return { type: 'toggleHelp' };
    case '[':
      return { type: 'speed', delta: -1 };
    case ']':
      return { type: 'speed', delta: 1 };
    case '2':
      // Shift+2 is `@`; only the bare key arms a half turn.
      return event.shiftKey ? NONE : { type: 'armDouble' };
    default:
      break;
  }

  const face = FACE_KEYS[event.key.toLowerCase()];
  if (face) {
    // An explicit modifier always wins over the armed double turn.
    const turns = event.shiftKey ? 3 : context.doubleArmed ? 2 : 1;
    return { type: 'turn', move: { face, turns } };
  }

  const lower = event.key.toLowerCase();
  if (event.shiftKey) return NONE;
  if (lower === 's') return { type: 'solve' };
  if (lower === 'c') return { type: 'compare' };
  if (lower === 't') return { type: 'explode' };
  if (lower === 'v') return { type: 'cycleView' };

  return NONE;
}
