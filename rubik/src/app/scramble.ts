import { FACES, type Face, type Move } from '../cube/CubeState.ts';

export interface ScrambleOptions {
  /** Number of moves; WCA-style 3x3 scrambles use 20. */
  length?: number;
}

/**
 * Random WCA-style scramble: no two consecutive moves on the same face, and
 * each move is a quarter turn, half turn or inverse quarter turn.
 */
export function randomScramble({ length = 20 }: ScrambleOptions = {}): Move[] {
  const moves: Move[] = [];
  let previous: Face | null = null;

  for (let i = 0; i < length; i++) {
    let face: Face = previous ?? 'U';
    while (face === previous) {
      face = FACES[Math.floor(Math.random() * FACES.length)];
    }
    previous = face;
    const turns = (1 + Math.floor(Math.random() * 3)) as 1 | 2 | 3;
    moves.push({ face, turns });
  }

  return moves;
}
