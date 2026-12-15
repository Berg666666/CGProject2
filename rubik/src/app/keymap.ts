/**
 * Keyboard mapping: one key event in, one command out.
 *
 * Deliberately free of the DOM, timers and app state so the whole mapping can
 * be asserted in Node (`research/verify.ts`); `input.ts` only owns the listener
 * and `main.ts` owns the playback state machine.
 *
 * Rules that keep the bindings predictable:
 *   - faces sit on the left hand, in a layout a player already knows:
 *     `W`/`S` front and back, `A`/`D` left and right, `E`/`Q` up and down;
 *   - each face key is three gestures: plain = 90° clockwise, `Shift` = 90°
 *     counter clockwise, and pressing the same face twice in a row (within
 *     `DOUBLE_TAP_MS`) = 180°;
 *   - commands sit on the right hand and on `Enter`, so a hand never has to
 *     travel for the two keys used most (`R` scramble, `F` reset);
 *   - a modifier-carrying press belongs to the browser: `Ctrl`/`Meta` are page
 *     and OS shortcuts (`Ctrl+R` reloads before a page ever sees it), `Alt`
 *     opens menus, so none of them can be hijacked for a cube gesture;
 *   - keys typed into a form control or an active IME belong to that control;
 *   - autorepeat is allowed only for scrubbing keys, never for turning faces.
 */
import type { Face, Move } from '../cube/CubeState.ts';

/** Page-sized jump for the replay cursor. */
export const PAGE_STEPS = 10;

/**
 * Window for reading two presses of one face as a single 180° turn.
 *
 * Long enough to survive a deliberate double press (~250 ms between presses),
 * short enough that two separate quarter turns a moment apart stay separate.
 */
export const DOUBLE_TAP_MS = 320;

export type KeyAction =
  | { type: 'none' }
  | { type: 'turn'; move: Move }
  | { type: 'playPause' }
  | { type: 'scramble' }
  | { type: 'reset' }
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

/**
 * Faces on the left hand.
 *
 * `W`/`S` drive the front and back faces, `A`/`D` the left and right ones, and
 * `E`/`Q` the top and bottom -- the layout people already use for movement, so
 * the hand does not have to learn a second coordinate system.
 */
const FACE_KEYS: Record<string, Face> = {
  q: 'D', // 下
  e: 'U', // 上
  w: 'F', // 前
  a: 'L', // 左
  s: 'B', // 后
  d: 'R', // 右
};

/** Commands on the right hand, plus `Enter` for the one action used most. */
const COMMAND_KEYS: Record<string, KeyAction> = {
  r: { type: 'scramble' },
  f: { type: 'reset' },
  v: { type: 'cycleView' },
  b: { type: 'explode' },
  x: { type: 'compare' },
};

/**
 * Keys where holding the key is the point: scrubbing the timeline, or ramping
 * the replay speed up and down.
 */
const REPEATABLE = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
]);

function isFormControl(target: unknown): boolean {
  const tag = (target as { tagName?: unknown } | null | undefined)?.tagName;
  // A focused <button> owns Enter and Space so Tab + Enter activates the
  // button instead of running the global "solve" / "play" shortcut. Pointer
  // clicks blur the button (see `panel.ts`), so mouse users keep shortcuts.
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON';
}

/**
 * Fields where a literal `?` is text, not a command.
 *
 * The current HUD has no always-visible text field (importing a facelet string
 * opens a modal textarea), but a text entry must keep its own `?`; sliders,
 * selects and checkboxes never do.
 */
function isTextEntry(target: unknown): boolean {
  const element = target as { tagName?: string; type?: string } | null | undefined;
  if (!element) return false;
  if (element.tagName === 'TEXTAREA') return true;
  if (element.tagName !== 'INPUT') return false;

  const type = (element.type ?? 'text').toLowerCase();
  return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file'].includes(type);
}

/**
 * `?` is the one shortcut that must work everywhere: it is a view command, and
 * a `<select>` or the speed slider keeps keyboard focus after being clicked, so
 * a plain form-control guard would silently disable the help card.
 *
 * `Shift+/` and the full-width `？` are accepted too, because a Chinese IME
 * often delivers the full-width form and some layouts report the shifted key as
 * `/` rather than `?`.
 */
function isHelpKey(event: KeyEventLike): boolean {
  return event.key === '?' || event.key === '？' || (event.key === '/' && event.shiftKey === true);
}

export function resolveKey(event: KeyEventLike): KeyAction {
  if (event.isComposing) return NONE;

  // Escape is the global "back out" key: it must work even when a select or
  // slider has focus, otherwise clicking the speed slider silently disables
  // the only way out of comparison mode.
  if (event.key === 'Escape') return { type: 'escape' };

  if (event.repeat && !REPEATABLE.has(event.key)) return NONE;

  // The help toggle sits with Escape, ahead of the form-control guard, for the
  // same reason: those controls never consume `?`, and they do keep focus.
  if (isHelpKey(event) && !isTextEntry(event.target)) return { type: 'toggleHelp' };

  if (isFormControl(event.target)) return NONE;

  // Modifier presses belong to the browser / OS. `Ctrl+R` and friends are
  // handled before the page is even reached, so a cube gesture must not live
  // on a modifier; the 180° turn is a double press instead (see `shouldMerge`).
  if (event.ctrlKey || event.metaKey || event.altKey) return NONE;

  switch (event.key) {
    case ' ':
      return { type: 'playPause' };
    case 'Enter':
      return { type: 'solve' };
    case 'ArrowLeft':
      return { type: 'step', delta: -1 };
    case 'ArrowRight':
      return { type: 'step', delta: 1 };
    case 'ArrowUp':
      return { type: 'speed', delta: 1 };
    case 'ArrowDown':
      return { type: 'speed', delta: -1 };
    case 'PageUp':
      return { type: 'step', delta: -PAGE_STEPS };
    case 'PageDown':
      return { type: 'step', delta: PAGE_STEPS };
    case 'Home':
      return { type: 'seekEdge', edge: 'start' };
    case 'End':
      return { type: 'seekEdge', edge: 'end' };
    default:
      break;
  }

  const lower = event.key.toLowerCase();

  const face = FACE_KEYS[lower];
  if (face) {
    return { type: 'turn', move: { face, turns: event.shiftKey ? 3 : 1 } };
  }

  // A shifted letter is a different keystroke (`Shift+R` is a capital R), and
  // no command is bound to one: `Shift` belongs to the face gesture only.
  if (event.shiftKey) return NONE;

  return COMMAND_KEYS[lower] ?? NONE;
}

/**
 * Whether a face press should extend the previous one into a 180° turn.
 *
 * Kept pure so it can be asserted in Node: the caller supplies the previous
 * face and the two timestamps. Only two identical quarter turns merge; `R`
 * followed by `R'` is a cancel, `R` followed by `U` is two different layers.
 */
export function shouldMerge(
  previous: Face | null,
  previousAt: number,
  move: Move,
  now: number,
): boolean {
  if (!previous || previous !== move.face) return false;
  if (move.turns !== 1) return false;
  return now - previousAt <= DOUBLE_TAP_MS;
}
