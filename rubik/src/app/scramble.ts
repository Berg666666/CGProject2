import { FACES, type Face, type Move } from '../cube/CubeState.ts';

export interface ScrambleOptions {
  /** Number of moves; WCA-style 3x3 scrambles use 20. */
  length?: number;
  /**
   * Source of randomness in [0, 1). Injectable so a benchmark run can be
   * reproduced from a seed instead of drifting with `Math.random`.
   */
  random?: () => number;
}

/**
 * Random WCA-style scramble: no two consecutive moves on the same face, and
 * each move is a quarter turn, half turn or inverse quarter turn.
 */
export function randomScramble({ length = 20, random = Math.random }: ScrambleOptions = {}): Move[] {
  const moves: Move[] = [];
  let previous: Face | null = null;

  for (let i = 0; i < length; i++) {
    let face: Face = previous ?? 'U';
    let guard = 0;
    while (face === previous && guard++ < 32) {
      face = FACES[Math.floor(random() * FACES.length)];
    }
    // A degenerate random source (constant output) must not loop forever.
    if (face === previous && previous !== null) {
      face = FACES[(FACES.indexOf(previous) + 1) % FACES.length];
    }
    previous = face;
    const turns = (1 + Math.floor(random() * 3)) as 1 | 2 | 3;
    moves.push({ face, turns });
  }

  return moves;
}
