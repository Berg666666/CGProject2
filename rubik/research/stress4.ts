/**
 * Deep-scramble stress test for the 4x4 reduction solver.
 *
 *   npm run stress4                          # 30 scrambles of 200 moves
 *   npm run stress4 -- 60 --length 500
 *   npm run stress4 -- 30 --seed 42
 *
 * Exit code is the result: 0 = every answer replayed to a solved cube.
 */
import { Cube4State, formatMoves4 } from '../src/cube4/Cube4State.ts';
import { randomScramble4 } from '../src/app/scramble4.ts';
import { solve4 } from '../src/solver4/solve4.ts';
import { mulberry32 } from './rng.ts';

const args = process.argv.slice(2);
const flag = (name: string): number | null => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? Number(args[index + 1]) : null;
};
const positional = args.filter((arg, i) => !arg.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));

const SCRAMBLES = Number(positional[0] ?? 30);
const LENGTH = flag('length') ?? 200;
const SEED = flag('seed') ?? 0x2026_1221;
const random = mulberry32(SEED);

console.log(`\n四阶压测：${SCRAMBLES} 个 ${LENGTH} 步打乱 · 种子 ${SEED}\n`);

let failures = 0;
let replayFailures = 0;
let totalMoves = 0;
let worstMoves = 0;
let totalMs = 0;
let worstMs = 0;
let ollCount = 0;
let pllCount = 0;

for (let i = 0; i < SCRAMBLES; i++) {
  const scramble = randomScramble4({ length: LENGTH, random });
  const state = new Cube4State();
  state.applyMoves(scramble);
  try {
    const result = solve4(state);
    const replay = state.clone();
    replay.applyMoves(result.moves);
    if (!replay.isSolved()) {
      replayFailures++;
      console.error(`回放不一致：${formatMoves4(scramble)}`);
    }
    totalMoves += result.moves.length;
    worstMoves = Math.max(worstMoves, result.moves.length);
    totalMs += result.elapsedMs;
    worstMs = Math.max(worstMs, result.elapsedMs);
    if (result.ollParity) ollCount++;
    if (result.pllParity) pllCount++;
  } catch (error) {
    failures++;
    console.error(`四阶求解失败：${formatMoves4(scramble)}\n  ${String(error)}`);
  }
  if ((i + 1) % 10 === 0) process.stdout.write(`  已完成 ${i + 1}/${SCRAMBLES}\n`);
}

const meanMoves = totalMoves / Math.max(1, SCRAMBLES);
const meanMs = totalMs / Math.max(1, SCRAMBLES);

console.log('\n## 结果\n');
console.log('| 失败 | 回放不一致 | 平均步数 | 最长 | 平均耗时 | 最慢 | OLL / PLL |');
console.log('|---|---|---|---|---|---|---|');
console.log(
  `| ${failures} | ${replayFailures} | ${meanMoves.toFixed(1)} | ${worstMoves} | ${meanMs.toFixed(0)} ms | ${worstMs.toFixed(0)} ms | ${ollCount} / ${pllCount} |`,
);

// Deterministic regression guard (fixed seed): the reduction solver averages
// ~158 moves on this batch, so a broken stage would blow past these ceilings.
const MAX_MEAN_MOVES = 220;
const MAX_WORST_MOVES = 330;
const overBound = meanMoves > MAX_MEAN_MOVES || worstMoves > MAX_WORST_MOVES;
if (overBound) {
  console.error(
    `步数超出回归上限：平均 ${meanMoves.toFixed(1)}（上限 ${MAX_MEAN_MOVES}）/ 最长 ${worstMoves}（上限 ${MAX_WORST_MOVES}）`,
  );
}

const failed = failures + replayFailures + (overBound ? 1 : 0);
console.log(failed === 0 ? '\n压测通过\n' : `\n压测失败：${failed} 项\n`);
process.exit(failed === 0 ? 0 : 1);
