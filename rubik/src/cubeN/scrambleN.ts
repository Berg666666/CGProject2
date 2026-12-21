import { FACES, type Face } from '../cube/CubeState.ts';
import type { MoveN } from './CubeNState.ts';

export interface ScrambleNOptions {
  length?: number;
  random?: () => number;
}

const AXES: Record<Face, 0 | 1 | 2> = { U: 1, D: 1, R: 0, L: 0, F: 2, B: 2 };

/** WCA 风格打乱：外层和宽层转动，同一轴上不连续出现两次。 */
export function randomScrambleN(n: number, { length = n * 12, random = Math.random }: ScrambleNOptions = {}): MoveN[] {
  const moves: MoveN[] = [];
  let previousAxis = -1;
  for (let i = 0; i < length; i++) {
    let face = FACES[Math.floor(random() * FACES.length)];
    let guard = 0;
    while (AXES[face] === previousAxis && guard++ < 20) {
      face = FACES[Math.floor(random() * FACES.length)];
    }
    // 即使随机源退化，也必须满足同轴不连续规则。
    if (AXES[face] === previousAxis) {
      face = FACES.find((candidate) => AXES[candidate] !== previousAxis) ?? face;
    }
    previousAxis = AXES[face];
    const slice = random() < 0.5 ? 'outer' : 'wide';
    const turns = (1 + Math.floor(random() * 3)) as 1 | 2 | 3;
    moves.push({ face, slice, turns });
  }
  return moves;
}
