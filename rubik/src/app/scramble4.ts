/**
 * WCA-style 4x4 scramble — the generic N x N generator with n = 4 and the
 * 4x4 default length of 40 moves (outer and wide turns).
 */
import type { Move4 } from '../cube4/Cube4State.ts';
import { randomScrambleN, type ScrambleNOptions } from '../cubeN/scrambleN.ts';

export type Scramble4Options = ScrambleNOptions;

export function randomScramble4(options: Scramble4Options = {}): Move4[] {
  return randomScrambleN(4, { length: 40, ...options });
}