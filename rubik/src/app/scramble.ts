import { FACES, type Face, type Move } from '../cube/CubeState.ts';

export interface ScrambleOptions {
  /** 步数；WCA 风格的 3x3 打乱使用 20 步。 */
  length?: number;
  /**
   * [0, 1) 内的随机数来源。可注入，使基准测试运行可以由种子复现，
   * 而不是随 `Math.random` 漂移。
   */
  random?: () => number;
}

/**
 * 随机 WCA 风格打乱：连续两步不在同一面，
 * 且每一步为 90° 转动、180° 转动或反向 90° 转动。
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
    // 退化的随机源（常量输出）绝不能导致无限循环。
    if (face === previous && previous !== null) {
      face = FACES[(FACES.indexOf(previous) + 1) % FACES.length];
    }
    previous = face;
    const turns = (1 + Math.floor(random() * 3)) as 1 | 2 | 3;
    moves.push({ face, turns });
  }

  return moves;
}
