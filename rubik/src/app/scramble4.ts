import { FACES, type Face } from '../cube/CubeState.ts';
import type { Move4, Slice4 } from '../cube4/Cube4State.ts';

export interface Scramble4Options {
  length?: number;
  random?: () => number;
}

const AXES: Record<Face, 0 | 1 | 2> = {
  U: 1,
  D: 1,
  R: 0,
  L: 0,
  F: 2,
  B: 2,
};

/** WCA-style 4x4 scramble: outer and wide moves, no two consecutive on one axis. */
export function randomScramble4({
  length = 40,
  random = Math.random,
}: Scramble4Options = {}): Move4[] {
  const slices: Slice4[] = ['outer', 'wide'];
  const moves: Move4[] = [];
  let previousAxis = -1;

  for (let i = 0; i < length; i++) {
    let face = FACES[Math.floor(random() * FACES.length)];
    let guard = 0;
    while (AXES[face] === previousAxis && guard++ < 20) {
      face = FACES[Math.floor(random() * FACES.length)];
    }
    previousAxis = AXES[face];
    const slice = slices[Math.floor(random() * slices.length)];
    const turns = (1 + Math.floor(random() * 3)) as 1 | 2 | 3;
    moves.push({ face, slice, turns });
  }
  return moves;
}
