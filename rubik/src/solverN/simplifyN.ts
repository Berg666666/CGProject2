/**
 * Cancels consecutive moves on the same face for N x N notation.
 *
 * A face's outer layer and its adjacent inner slice share an axis, so a run of
 * turns on one face can be summed per layer: `Rw R'` becomes `2R`, `R R` becomes
 * `R2`, and so on.
 */
import type { MoveN } from '../cubeN/CubeNState.ts';

function components(move: MoveN): { outer: number; inner: number } {
  if (move.slice === 'outer') return { outer: move.turns, inner: 0 };
  if (move.slice === 'inner') return { outer: 0, inner: move.turns };
  return { outer: move.turns, inner: move.turns };
}

function fromComponents(face: MoveN['face'], outer: number, inner: number): MoveN | null {
  if (outer === 0 && inner === 0) return null;
  if (outer !== 0 && inner !== 0) {
    if (outer !== inner) return null;
    return { face, slice: 'wide', turns: outer as 1 | 2 | 3 };
  }
  if (outer !== 0) return { face, slice: 'outer', turns: outer as 1 | 2 | 3 };
  return { face, slice: 'inner', turns: inner as 1 | 2 | 3 };
}

export interface TaggedMoveN {
  move: MoveN;
  stage: number;
}

export function simplifyMovesN(moves: readonly MoveN[]): MoveN[] {
  return simplifyCore(moves.map((move) => ({ move, stage: 0 }))).map((entry) => entry.move);
}

export function simplifyTaggedMovesN(moves: readonly TaggedMoveN[]): TaggedMoveN[] {
  return simplifyCore(moves);
}

function simplifyCore(input: readonly TaggedMoveN[]): TaggedMoveN[] {
  const stack: TaggedMoveN[] = [];

  for (const entry of input) {
    const move = entry.move;
    const last = stack[stack.length - 1];
    if (!last || last.move.face !== move.face) {
      stack.push(entry);
      continue;
    }

    const a = components(last.move);
    const b = components(move);
    const outer = (a.outer + b.outer) % 4;
    const inner = (a.inner + b.inner) % 4;
    const stage = last.stage;

    stack.pop();
    if (outer !== 0 && inner !== 0 && outer !== inner) {
      stack.push({ move: { face: move.face, slice: 'outer', turns: outer as 1 | 2 | 3 }, stage });
      stack.push({ move: { face: move.face, slice: 'inner', turns: inner as 1 | 2 | 3 }, stage });
    } else {
      const combined = fromComponents(move.face, outer, inner);
      if (combined) stack.push({ move: combined, stage });
    }
  }

  return stack;
}
