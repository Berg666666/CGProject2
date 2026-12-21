/**
 * 深度打乱压测。
 *
 * 评测脚本采样的是打乱生成器实际产生的分布（20 步）。这个脚本则相反：
 * 它把又长又难缠的序列丢给两个求解器 —— 200 步会让同一批块被反复访问多次 ——
 * 并断言每一个答案都确实能把魔方还原。
 *
 *   npm run stress                          # 300 个 200 步打乱
 *   npm run stress -- 60 --length 500        # 数量更少、打乱更深
 *   npm run stress -- 60 --seed 42           # 另一组可复现的样本
 *
 * 退出码即结果：0 表示每个答案回放后都能还原魔方。
 */
import { CubeState, formatMoves } from '../src/cube/CubeState.ts';
import { solveLayerByLayer } from '../src/solver/beginner.ts';
import { solveKociemba } from '../src/solver/kociemba/index.ts';
import { randomScramble } from '../src/app/scramble.ts';
import { parseCliArgs } from './args.ts';
import { mulberry32 } from './rng.ts';

const cli = parseCliArgs();

const SCRAMBLES = Number(cli.positional[0] ?? 300);
const LENGTH = cli.numberFlag('length') ?? 200;
const SEED = cli.numberFlag('seed') ?? 0x2026_1221;
const TARGET = 20;

const random = mulberry32(SEED);

function replaySolves(state: CubeState, moves: ReturnType<typeof solveLayerByLayer>['moves']): boolean {
  const replay = state.clone();
  replay.applyMoves(moves);
  return replay.isSolved();
}

console.log(`\n压测：${SCRAMBLES} 个 ${LENGTH} 步打乱 · 种子 ${SEED}\n`);

let layerFailures = 0;
let twoPhaseFailures = 0;
let layerReplayFailures = 0;
let twoPhaseReplayFailures = 0;
let ladderViolations = 0;
let totalLayerMoves = 0;
let totalLayerMs = 0;
let worstLayerMoves = 0;
let worstLayerMs = 0;
let totalTwoPhaseMoves = 0;
let totalTwoPhaseMs = 0;
let worstTwoPhaseMoves = 0;
let worstTwoPhaseMs = 0;

for (let i = 0; i < SCRAMBLES; i++) {
  const scramble = randomScramble({ length: LENGTH, random });
  const state = new CubeState();
  state.applyMoves(scramble);

  const layerStart = performance.now();
  try {
    const layer = solveLayerByLayer(state);
    const layerMs = performance.now() - layerStart;
    totalLayerMs += layerMs;
    totalLayerMoves += layer.moves.length;
    worstLayerMs = Math.max(worstLayerMs, layerMs);
    worstLayerMoves = Math.max(worstLayerMoves, layer.moves.length);
    if (!replaySolves(state, layer.moves)) layerReplayFailures++;
  } catch (error) {
    layerFailures++;
    console.error(`层先法失败：${formatMoves(scramble)}\n  ${String(error)}`);
  }

  const twoPhaseStart = performance.now();
  try {
    const twoPhase = solveKociemba(state);
    const twoPhaseMs = performance.now() - twoPhaseStart;
    totalTwoPhaseMs += twoPhaseMs;
    worstTwoPhaseMs = Math.max(worstTwoPhaseMs, twoPhaseMs);
    worstTwoPhaseMoves = Math.max(worstTwoPhaseMoves, twoPhase.length);
    totalTwoPhaseMoves += twoPhase.length;
    if (!twoPhase.fallback && twoPhase.length > TARGET) ladderViolations++;
    if (!replaySolves(state, twoPhase.moves)) twoPhaseReplayFailures++;
  } catch (error) {
    twoPhaseFailures++;
    console.error(`两阶段失败：${formatMoves(scramble)}\n  ${String(error)}`);
  }

  if ((i + 1) % 25 === 0) process.stdout.write(`  已完成 ${i + 1}/${SCRAMBLES}\n`);
}

const mean = (total: number) => (SCRAMBLES === 0 ? 0 : total / SCRAMBLES);

console.log('\n## 结果\n');
console.log('| 求解器 | 失败 | 回放不一致 | 平均步数 | 最长 | 平均耗时 | 最慢 |');
console.log('|---|---|---|---|---|---|---|');
console.log(
  `| 层先法 | ${layerFailures} | ${layerReplayFailures} | ${mean(totalLayerMoves).toFixed(1)} | ${worstLayerMoves} | ${mean(totalLayerMs).toFixed(1)} ms | ${worstLayerMs.toFixed(0)} ms |`,
);
console.log(
  `| 两阶段 | ${twoPhaseFailures} | ${twoPhaseReplayFailures} | ${mean(totalTwoPhaseMoves).toFixed(2)} | ${worstTwoPhaseMoves} | ${mean(totalTwoPhaseMs).toFixed(0)} ms | ${worstTwoPhaseMs.toFixed(0)} ms |`,
);

if (ladderViolations > 0) {
  console.log(`\n阶梯不变量违反 ${ladderViolations} 次：非兜底解出现了超过 ${TARGET} 步的答案。`);
}

const failed = layerFailures + twoPhaseFailures + layerReplayFailures + twoPhaseReplayFailures + ladderViolations;
console.log(failed === 0 ? '\n压测通过\n' : `\n压测失败：${failed} 项\n`);
process.exit(failed === 0 ? 0 : 1);
