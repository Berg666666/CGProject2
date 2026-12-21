/**
 * WCA 风格的 4x4 打乱——即 n = 4 的通用 N×N 生成器，
 * 4x4 默认长度为 40 步（外层和双层转动）。
 */
import type { Move4 } from '../cube4/Cube4State.ts';
import { randomScrambleN, type ScrambleNOptions } from '../cubeN/scrambleN.ts';

export type Scramble4Options = ScrambleNOptions;

export function randomScramble4(options: Scramble4Options = {}): Move4[] {
  return randomScrambleN(4, { length: 40, ...options });
}