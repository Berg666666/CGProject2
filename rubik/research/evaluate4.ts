/**
 * Benchmark harness for the 4x4 reduction solver.
 *
 * Reproducible from a fixed seed:
 *   npm run evaluate4 -- 50
 *   npm run evaluate4 -- 100 --seed 42
 * Results are printed as a markdown summary and written to
 * research/out/evaluation4.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, totalmem } from 'node:os';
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

const TRIALS = Number(positional[0] ?? 50);
const SEED = flag('seed') ?? 0x2026_1221;
const SCRAMBLE_LENGTH = flag('length') ?? 40;
const random = mulberry32(SEED);
const OUT_DIR = new URL('./out/', import.meta.url);

interface Sample4 {
  scrambleLength: number;
  moves: number;
  ms: number;
  stages: { name: string; moves: number }[];
  ollParity: boolean;
  pllParity: boolean;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
}

function fmt(value: number, digits = 1): string {
  return value.toFixed(digits);
}

console.log(`\n四阶求解器评测 · ${TRIALS} 个随机 ${SCRAMBLE_LENGTH} 步打乱 · 种子 ${SEED}\n`);

const environment = {
  node: process.version,
  platform: `${platform()} ${arch()}`,
  cpu: cpus()[0]?.model.trim() ?? 'unknown',
  cores: cpus().length,
  memoryGb: Math.round(totalmem() / 1e9),
};

const samples: Sample4[] = [];
let failures = 0;
let replayFailures = 0;

for (let i = 0; i < TRIALS; i++) {
  const scramble = randomScramble4({ length: SCRAMBLE_LENGTH, random });
  const state = new Cube4State();
  state.applyMoves(scramble);
  try {
    const result = solve4(state);
    const replay = state.clone();
    replay.applyMoves(result.moves);
    if (!replay.isSolved()) replayFailures++;
    samples.push({
      scrambleLength: scramble.length,
      moves: result.moves.length,
      ms: result.elapsedMs,
      stages: result.stages,
      ollParity: result.ollParity,
      pllParity: result.pllParity,
    });
  } catch (error) {
    failures++;
    console.error(`样本 ${i} 失败：${formatMoves4(scramble)}\n  ${String(error)}`);
  }
  if ((i + 1) % 10 === 0) process.stdout.write(`  已完成 ${i + 1}/${TRIALS}\n`);
}

const moves = samples.map((s) => s.moves);
const times = samples.map((s) => s.ms);
const stageTotals: Record<string, number> = {};
for (const sample of samples) {
  for (const stage of sample.stages) {
    stageTotals[stage.name] = (stageTotals[stage.name] ?? 0) + stage.moves;
  }
}
const stageMean = Object.fromEntries(
  Object.entries(stageTotals).map(([name, total]) => [name, Number((total / samples.length).toFixed(1))]),
);
const ollCount = samples.filter((s) => s.ollParity).length;
const pllCount = samples.filter((s) => s.pllParity).length;

const summary = {
  trials: TRIALS,
  scrambleLength: SCRAMBLE_LENGTH,
  failures,
  replayFailures,
  moves: {
    mean: Number(mean(moves).toFixed(2)),
    min: moves.length ? Math.min(...moves) : 0,
    p50: percentile(moves, 0.5),
    p95: percentile(moves, 0.95),
    max: moves.length ? Math.max(...moves) : 0,
  },
  ms: {
    mean: Number(mean(times).toFixed(1)),
    p50: Number(percentile(times, 0.5).toFixed(1)),
    p95: Number(percentile(times, 0.95).toFixed(1)),
    max: Number((times.length ? Math.max(...times) : 0).toFixed(1)),
  },
  stageMean,
  ollParityRate: Number(((ollCount / Math.max(1, samples.length)) * 100).toFixed(1)),
  pllParityRate: Number(((pllCount / Math.max(1, samples.length)) * 100).toFixed(1)),
};

console.log('\n## 结果\n');
console.log('| 指标 | 数值 |');
console.log('|---|---|');
console.log(`| 样本数 | ${TRIALS} |`);
console.log(`| 失败 / 回放不一致 | ${failures} / ${replayFailures} |`);
console.log(`| 平均步数 | ${fmt(summary.moves.mean, 1)} |`);
console.log(`| 最短 / 中位 / 最长 | ${summary.moves.min} / ${summary.moves.p50} / ${summary.moves.max} |`);
console.log(`| 平均耗时 | ${fmt(summary.ms.mean, 0)} ms |`);
console.log(`| p50 / p95 / 最慢 | ${summary.ms.p50} / ${summary.ms.p95} / ${summary.ms.max} ms |`);
console.log(`| 阶段平均步数 | ${Object.entries(stageMean).map(([k, v]) => `${k} ${v}`).join(' · ')} |`);
console.log(`| OLL / PLL 奇偶出现率 | ${summary.ollParityRate}% / ${summary.pllParityRate}% |`);

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  new URL('evaluation4.json', OUT_DIR),
  JSON.stringify({ seed: SEED, environment, summary, samples }, null, 2),
);
console.log('\n已写入 research/out/evaluation4.json');

// Regression ceilings, not exact targets: deterministic move counts stay well
// below them for the default seed, while a broken stage would blow past them.
const MAX_MEAN_MOVES = 450;
const MAX_WORST_MOVES = 650;
const boundViolations: string[] = [];
if (samples.length === 0) boundViolations.push('没有成功样本');
if (summary.moves.mean > MAX_MEAN_MOVES) {
  boundViolations.push(`平均步数 ${summary.moves.mean} > ${MAX_MEAN_MOVES}`);
}
if (summary.moves.max > MAX_WORST_MOVES) {
  boundViolations.push(`最长步数 ${summary.moves.max} > ${MAX_WORST_MOVES}`);
}
if (boundViolations.length > 0) console.error(`评测断言失败：${boundViolations.join('；')}`);

const failed = failures + replayFailures + boundViolations.length;
if (failed > 0) process.exit(1);
console.log('评测断言通过');
