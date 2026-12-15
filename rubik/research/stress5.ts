/**
 * Deep-scramble stress test for the 5x5 solver: each sample is solved and
 * replayed from scratch; any failure exits non-zero.
 */
import { Cube5State } from '../src/cubeN/Cube5State.ts';
import { randomScrambleN } from '../src/cubeN/scrambleN.ts';
import { solve5 } from '../src/solverN/solve5.ts';
import { mulberry32 } from './rng.ts';

const args = process.argv.slice(2);
const TRIALS = Number(args.find((a) => !a.startsWith('--')) ?? 10);
const lengthIndex = args.indexOf('--length');
const LENGTH = lengthIndex >= 0 ? Number(args[lengthIndex + 1]) : 200;
const random = mulberry32(0x2026_1221);

console.log(`\n五阶压测：${TRIALS} 个 ${LENGTH} 步打乱\n`);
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

console.log(
  `失败 ${failed} · 回放不一致 ${replayMismatch} · 平均步数 ${(totalMoves / Math.max(1, TRIALS - failed)).toFixed(1)}` +
    ` · 最长 ${maxMoves} · 最慢 ${maxMs.toFixed(0)}ms`,
);
if (failed || replayMismatch) process.exit(1);
console.log('压测通过');
