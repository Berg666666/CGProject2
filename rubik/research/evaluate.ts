/**
 * Benchmark harness for the report.
 *
 * Runs both solvers over a batch of random scrambles and prints a markdown
 * table plus the raw numbers. Everything here is reproducible:
 *
 *   npm run evaluate            # 200 scrambles
 *   npm run evaluate -- 1000    # 1000 scrambles
 *
 * Results go to research/out/evaluation.json so the report's charts can be
 * regenerated without re-running the benchmark by hand.
 *
 * The scrambles come from a seeded generator, so the exact numbers in the
 * report can be reproduced: `npm run evaluate -- 800 --seed 539365921`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, totalmem } from 'node:os';
import { CubeState, formatMoves } from '../src/cube/CubeState.ts';
import { solveLayerByLayer, type Solution } from '../src/solver/beginner.ts';
import { prepareKociemba, solveKociemba, type KociembaSolution } from '../src/solver/kociemba/index.ts';
import { randomScramble } from '../src/app/scramble.ts';
import { mulberry32 } from './rng.ts';

const args = process.argv.slice(2);
const flag = (name: string): number | null => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? Number(args[index + 1]) : null;
};
/** Positional arguments: `npm run evaluate -- 800` is still the sample count. */
const positional = args.filter((arg, i) => !arg.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));

const TRIALS = Number(positional[0] ?? 200);
const SEED = flag('seed') ?? 0x2026_1221;
const random = mulberry32(SEED);
const OUT_DIR = new URL('./out/', import.meta.url);

interface Sample {
  scrambleLength: number;
  layerMoves: number;
  layerMs: number;
  layerStages: number[];
  twoPhaseMoves: number;
  twoPhaseMs: number;
  twoPhaseNodes: number;
  phase1: number;
  phase2: number;
  /** True when the target-driven pass missed and a looser rung answered. */
  fallback: boolean;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
}

function histogram(values: number[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const value of values) map.set(value, (map.get(value) ?? 0) + 1);
  return new Map([...map.entries()].sort((a, b) => a[0] - b[0]));
}

function bar(count: number, total: number, width = 32): string {
  const filled = Math.round((count / total) * width);
  return '█'.repeat(filled) + '·'.repeat(width - filled);
}

function fmt(value: number, digits = 1): string {
  return value.toFixed(digits);
}

console.log(`\n三阶魔方求解器评测 · ${TRIALS} 个随机 20 步打乱 · 种子 ${SEED}\n`);

/**
 * Timings are machine-dependent, so the report needs to know where a number
 * came from. Recording the environment here means the JSON a chart is built
 * from also states the hardware it was produced on.
 */
const environment = {
  node: process.version,
  platform: `${platform()} ${arch()}`,
  cpu: cpus()[0]?.model.trim() ?? 'unknown',
  cores: cpus().length,
  memoryGb: Math.round(totalmem() / 1e9),
};

console.log(`运行环境 ${environment.node} · ${environment.platform} · ${environment.cpu} · ${environment.cores} 线程\n`);

// ------------------------------------------------------------------ tables

const buildStart = performance.now();
const tables = prepareKociemba();
const buildMs = performance.now() - buildStart;

console.log('剪枝表');
console.log(`  构建耗时 ${fmt(buildMs, 0)} ms`);
console.log(`  占用 ${fmt(tables.stats.bytes / 1e6, 1)} MB`);
const diameters = Object.entries(tables.stats.diameters)
  .map(([name, value]) => `${name}=${value}`)
  .join(' ');
console.log(`  各表直径 ${diameters}\n`);

// ----------------------------------------------------------------- samples

const samples: Sample[] = [];
let failures = 0;
let replayFailures = 0;
/** Solutions whose length contradicts the rung that produced them. */
let ladderViolations = 0;
const TARGET = 20;

for (let i = 0; i < TRIALS; i++) {
  const scramble = randomScramble({ random });
  const state = new CubeState();
  state.applyMoves(scramble);

  let layer: Solution | null = null;
  const layerStart = performance.now();
  try {
    layer = solveLayerByLayer(state);
  } catch (error) {
    failures++;
    console.error(`层先法失败：${formatMoves(scramble)} — ${String(error)}`);
    continue;
  }
  const layerMs = performance.now() - layerStart;

  let twoPhase: KociembaSolution | null = null;
  try {
    twoPhase = solveKociemba(state);
  } catch (error) {
    failures++;
    console.error(`两阶段失败：${formatMoves(scramble)} — ${String(error)}`);
    continue;
  }

  // Both answers must actually solve the cube. A length statistic on a wrong
  // answer would be worse than useless.
  for (const solution of [layer.moves, twoPhase.moves]) {
    const replay = new CubeState();
    replay.applyMoves(scramble);
    replay.applyMoves(solution);
    if (!replay.isSolved()) replayFailures++;
  }

  // The solver reports which rung answered. A target-driven answer that is
  // longer than the target would mean the ladder's bookkeeping is wrong, which
  // no statistic in the report would otherwise reveal.
  if (!twoPhase.fallback && twoPhase.length > TARGET) ladderViolations++;

  samples.push({
    scrambleLength: scramble.length,
    layerMoves: layer.moves.length,
    layerMs,
    layerStages: layer.stages.map((stage) => stage.moves),
    twoPhaseMoves: twoPhase.length,
    twoPhaseMs: twoPhase.searchMs,
    twoPhaseNodes: twoPhase.nodes,
    phase1: twoPhase.phase1,
    phase2: twoPhase.phase2,
    fallback: twoPhase.fallback,
  });

  if ((i + 1) % 25 === 0) process.stdout.write(`  已完成 ${i + 1}/${TRIALS}\n`);
}

// ------------------------------------------------------------------ report

const layerMoves = samples.map((s) => s.layerMoves);
const layerTimes = samples.map((s) => s.layerMs);
const twoPhaseMoves = samples.map((s) => s.twoPhaseMoves);
const twoPhaseTimes = samples.map((s) => s.twoPhaseMs);
const twoPhaseNodes = samples.map((s) => s.twoPhaseNodes);

const within20 = twoPhaseMoves.filter((n) => n <= 20).length;
const within21 = twoPhaseMoves.filter((n) => n <= 21).length;

console.log('\n## 步数\n');
console.log('| 求解器 | 平均 | 最短 | 中位 | p95 | p99 | 最长 |');
console.log('|---|---|---|---|---|---|---|');
console.log(
  `| 层先法 | ${fmt(mean(layerMoves))} | ${Math.min(...layerMoves)} | ${percentile(layerMoves, 0.5)} | ${percentile(layerMoves, 0.95)} | ${percentile(layerMoves, 0.99)} | ${Math.max(...layerMoves)} |`,
);
console.log(
  `| 两阶段 | ${fmt(mean(twoPhaseMoves), 2)} | ${Math.min(...twoPhaseMoves)} | ${percentile(twoPhaseMoves, 0.5)} | ${percentile(twoPhaseMoves, 0.95)} | ${percentile(twoPhaseMoves, 0.99)} | ${Math.max(...twoPhaseMoves)} |`,
);

console.log('\n## 耗时\n');
console.log('| 求解器 | 平均 | p50 | p95 | p99 | 最长 |');
console.log('|---|---|---|---|---|---|');
console.log(
  `| 层先法 | ${fmt(mean(layerTimes), 2)} ms | ${fmt(percentile(layerTimes, 0.5), 2)} | ${fmt(percentile(layerTimes, 0.95), 2)} | ${fmt(percentile(layerTimes, 0.99), 2)} | ${fmt(Math.max(...layerTimes), 1)} |`,
);
console.log(
  `| 两阶段 | ${fmt(mean(twoPhaseTimes), 1)} ms | ${fmt(percentile(twoPhaseTimes, 0.5), 1)} | ${fmt(percentile(twoPhaseTimes, 0.95), 1)} | ${fmt(percentile(twoPhaseTimes, 0.99), 1)} | ${fmt(Math.max(...twoPhaseTimes), 1)} |`,
);

console.log('\n## 两阶段解长度分布\n');
const hist = histogram(twoPhaseMoves);
console.log('```');
for (const [length, count] of hist) {
  console.log(`${String(length).padStart(2)} 步  ${bar(count, samples.length)} ${String(count).padStart(4)}`);
}
console.log('```');

console.log('\n## 层先法解长度分布（20 步分桶）\n');
const layerHist = new Map<number, number>();
for (const length of layerMoves) {
  const bucket = Math.floor(length / 20) * 20;
  layerHist.set(bucket, (layerHist.get(bucket) ?? 0) + 1);
}
console.log('```');
for (const [bucket, count] of [...layerHist.entries()].sort((a, b) => a[0] - b[0])) {
  console.log(
    `${String(bucket).padStart(3)}–${String(bucket + 19).padEnd(3)} 步  ${bar(count, samples.length)} ${String(count).padStart(4)}`,
  );
}
console.log('```');
console.log(
  `\n≤20 步：${within20}/${samples.length}（${fmt((100 * within20) / samples.length)}%）` +
    ` · ≤21 步：${within21}/${samples.length}（${fmt((100 * within21) / samples.length)}%）`,
);
console.log(`平均搜索节点数 ${fmt(mean(twoPhaseNodes) / 1000)}k`);
console.log(
  `阶段一 ${fmt(mean(samples.map((s) => s.phase1)))} 步 · 阶段二 ${fmt(mean(samples.map((s) => s.phase2)))} 步`,
);

const fallbackCount = samples.filter((s) => s.fallback).length;
console.log(
  `\n阶梯兜底：${fallbackCount}/${samples.length}（${fmt((100 * fallbackCount) / samples.length)}%）` +
    ` · 其中 ≤${TARGET} 步 ${fallbackCount === 0 ? 0 : samples.filter((s) => s.fallback && s.twoPhaseMoves <= TARGET).length} 条` +
    ` · 目标驱动解全部 ≤${TARGET} 步：${ladderViolations === 0 ? '是' : `否（${ladderViolations} 条违反）`}`,
);

console.log('\n## 层先法各阶段平均步数\n');
const stageNames = ['底面十字', '底面角块', '中层棱块', '顶层棱块翻色', '顶层角块翻色', '顶层角块归位', '顶层棱块归位'];
console.log('| 阶段 | 平均步数 |');
console.log('|---|---|');
stageNames.forEach((name, i) => {
  const perStage = samples.map((s) => s.layerStages[i] ?? 0);
  console.log(`| ${name} | ${fmt(mean(perStage))} |`);
});

const speedup = mean(layerMoves) / Math.max(0.001, mean(twoPhaseMoves));
console.log(`\n**两阶段相对层先法的步数比：1 : ${fmt(speedup, 1)}**`);

if (failures > 0 || replayFailures > 0 || ladderViolations > 0) {
  console.log(
    `\n失败 ${failures} 次，回放校验失败 ${replayFailures} 次，阶梯不变量违反 ${ladderViolations} 次`,
  );
}

mkdirSync(OUT_DIR, { recursive: true });
const payload = {
  trials: TRIALS,
  seed: SEED,
  generatedAt: new Date().toISOString(),
  environment,
  tables: { buildMs, bytes: tables.stats.bytes, diameters: tables.stats.diameters },
  summary: {
    layer: {
      meanMoves: mean(layerMoves),
      minMoves: Math.min(...layerMoves),
      medianMoves: percentile(layerMoves, 0.5),
      p95Moves: percentile(layerMoves, 0.95),
      p99Moves: percentile(layerMoves, 0.99),
      maxMoves: Math.max(...layerMoves),
      meanMs: mean(layerTimes),
      p95Ms: percentile(layerTimes, 0.95),
      p99Ms: percentile(layerTimes, 0.99),
    },
    twoPhase: {
      meanMoves: mean(twoPhaseMoves),
      minMoves: Math.min(...twoPhaseMoves),
      medianMoves: percentile(twoPhaseMoves, 0.5),
      p95Moves: percentile(twoPhaseMoves, 0.95),
      p99Moves: percentile(twoPhaseMoves, 0.99),
      maxMoves: Math.max(...twoPhaseMoves),
      within20,
      meanMs: mean(twoPhaseTimes),
      p50Ms: percentile(twoPhaseTimes, 0.5),
      p95Ms: percentile(twoPhaseTimes, 0.95),
      p99Ms: percentile(twoPhaseTimes, 0.99),
      meanNodes: mean(twoPhaseNodes),
      fallbackCount,
      target: TARGET,
      ladderViolations,
    },
    failures,
    replayFailures,
  },
  histogram: Object.fromEntries(hist),
  samples,
};

writeFileSync(new URL('evaluation.json', OUT_DIR), JSON.stringify(payload, null, 1), 'utf8');
console.log(`\n原始数据已写入 research/out/evaluation.json（复现：npm run evaluate -- ${TRIALS} --seed ${SEED}）`);

// A solved cube must not produce moves; a tiny sanity check against regressions.
const identity = new CubeState();
let identityFailures = 0;
if (solveLayerByLayer(identity).moves.length !== 0) {
  identityFailures++;
  console.error('已还原态仍给出了层先法步数');
}
if (solveKociemba(identity).length !== 0) {
  identityFailures++;
  console.error('已还原态仍给出了两阶段步数');
}

if (failures + replayFailures + ladderViolations + identityFailures > 0) {
  console.error(
    `评测未通过：失败 ${failures}，回放校验失败 ${replayFailures}，阶梯不变量违反 ${ladderViolations}，已还原态异常 ${identityFailures}`,
  );
  process.exit(1);
}

// Regression guard rails: deterministic move counts sit well below these
// ceilings for any normal seed, while a broken solver stage would blow past
// them. Timing is excluded on purpose: it varies with machine load.
const MAX_LAYER_MEAN = 160;
const MAX_LAYER_WORST = 220;
const MAX_TWO_PHASE_MEAN = 25;
const MAX_TWO_PHASE_WORST = 30;
const boundViolations: string[] = [];
if (samples.length === 0) boundViolations.push('没有成功样本');
const boundChecks: [string, number, number, string][] = [
  ['层先法平均步数', mean(layerMoves), MAX_LAYER_MEAN, '>'],
  ['层先法最长步数', Math.max(...layerMoves), MAX_LAYER_WORST, '>'],
  ['两阶段平均步数', mean(twoPhaseMoves), MAX_TWO_PHASE_MEAN, '>'],
  ['两阶段最长步数', Math.max(...twoPhaseMoves), MAX_TWO_PHASE_WORST, '>'],
];
for (const [name, value, limit, op] of boundChecks) {
  if (op === '>' && value > limit) boundViolations.push(`${name} ${fmt(value, 2)} > ${limit}`);
}
if (boundViolations.length > 0) {
  console.error(`评测断言失败：${boundViolations.join('；')}`);
  process.exit(1);
}
console.log('\n评测断言通过');
