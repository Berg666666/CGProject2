/**
 * Deep-scramble stress test for the 5x5 solver: each sample is solved and
 * replayed from scratch; any failure exits non-zero.
 */
import { Cube5State } from '../src/cubeN/Cube5State.ts';
import { randomScrambleN } from '../src/cubeN/scrambleN.ts';
import { solve5 } from '../src/solverN/solve5.ts';
import { parseCliArgs } from './args.ts';
import { mulberry32 } from './rng.ts';

const cli = parseCliArgs();
const TRIALS = Number(cli.positional[0] ?? 10);
const LENGTH = cli.numberFlag('length') ?? 200;
const SEED = cli.numberFlag('seed') ?? 0x2026_1221;
const random = mulberry32(SEED);

console.log(`\n五阶压测：${TRIALS} 个 ${LENGTH} 步打乱 · 种子 ${SEED}\n`);
let failed = 0;
let replayMismatch = 0;
let totalMoves = 0;
let maxMoves = 0;
let maxMs = 0;

for (let i = 0; i < TRIALS; i++) {
  const state = new Cube5State();
  state.applyMoves(randomScrambleN(5, { length: LENGTH, random }));
  try {
    const result = solve5(state);
    const replay = state.clone();
    replay.applyMoves(result.moves);
    if (!replay.isSolved()) replayMismatch++;
    totalMoves += result.moves.length;
    maxMoves = Math.max(maxMoves, result.moves.length);
    maxMs = Math.max(maxMs, result.elapsedMs);
  } catch (error) {
    failed++;
    console.error(`样本 ${i} 失败：${String(error)}`);
  }
  if ((i + 1) % 5 === 0) console.log(`  已完成 ${i + 1}/${TRIALS}`);
}

const meanMoves = totalMoves / Math.max(1, TRIALS - failed);
console.log(
  `失败 ${failed} · 回放不一致 ${replayMismatch} · 平均步数 ${meanMoves.toFixed(1)}` +
    ` · 最长 ${maxMoves} · 最慢 ${maxMs.toFixed(0)}ms`,
);

// Deterministic regression guard (fixed seed): the reduction solver averages
// ~292 moves on this batch, so a broken stage would blow past these ceilings.
const MAX_MEAN_MOVES = 380;
const MAX_WORST_MOVES = 480;
const overBound = meanMoves > MAX_MEAN_MOVES || maxMoves > MAX_WORST_MOVES;
if (overBound) {
  console.error(
    `步数超出回归上限：平均 ${meanMoves.toFixed(1)}（上限 ${MAX_MEAN_MOVES}）/ 最长 ${maxMoves}（上限 ${MAX_WORST_MOVES}）`,
  );
}

if (failed || replayMismatch || overBound) process.exit(1);
console.log('压测通过');
