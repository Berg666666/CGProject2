/**
 * Cancels consecutive moves on the same face.
 *
 * On a 4x4 a face's outer layer and its adjacent inner slice turn about the
 * same axis in the same direction, so a run of turns on one face can be summed
 * per layer: `Rw R'` becomes `2R` (the outer turn cancels, the inner stays)
 * and `R R` becomes `R2`.
 */
import type { Move4 } from '../cube4/Cube4State.ts';

function components(move: Move4): { outer: number; inner: number } {
  if (move.slice === 'outer') return { outer: move.turns, inner: 0 };
  if (move.slice === 'inner') return { outer: 0, inner: move.turns };
  return { outer: move.turns, inner: move.turns };
}

function fromComponents(face: Move4['face'], outer: number, inner: number): Move4 | null {
  if (outer === 0 && inner === 0) return null;
  if (outer !== 0 && inner !== 0) {
    if (outer !== inner) {
      // Different turns per layer cannot be one move; unlikely after sums but
      // handle it by emitting two moves in a fixed order.
      return null;
    }
    return { face, slice: 'wide', turns: outer as 1 | 2 | 3 };
  }
  if (outer !== 0) return { face, slice: 'outer', turns: outer as 1 | 2 | 3 };
  return { face, slice: 'inner', turns: inner as 1 | 2 | 3 };
}

export function simplifyMoves4(moves: readonly Move4[]): Move4[] {
  const stack: Move4[] = [];

  for (const move of moves) {
    const last = stack[stack.length - 1];
    if (!last || last.face !== move.face) {
      stack.push(move);
      continue;
    }

    const a = components(last);
    const b = components(move);
    const outer = (a.outer + b.outer) % 4;
    const inner = (a.inner + b.inner) % 4;

    stack.pop();
    if (outer !== 0 && inner !== 0 && outer !== inner) {
      // Rare: turn layers separately (still equivalent, just not one move).
      stack.push({ face: move.face, slice: 'outer', turns: outer as 1 | 2 | 3 });
      stack.push({ face: move.face, slice: 'inner', turns: inner as 1 | 2 | 3 });
    } else {
      const combined = fromComponents(move.face, outer, inner);
      if (combined) stack.push(combined);
    }
  }

  return stack;
}
