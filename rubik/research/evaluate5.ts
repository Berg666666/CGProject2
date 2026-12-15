/**
 * Benchmark harness for the 5x5 reduction solver.
 * Reproducible from a fixed seed.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, totalmem } from 'node:os';
import { Cube5State } from '../src/cubeN/Cube5State.ts';
import { randomScrambleN } from '../src/cubeN/scrambleN.ts';
import { solve5 } from '../src/solverN/solve5.ts';
import { mulberry32 } from './rng.ts';

const args = process.argv.slice(2);
const flag = (name: string): number | null => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? Number(args[index + 1]) : null;
};
const positional = args.filter((arg, i) => !arg.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));

const TRIALS = Number(positional[0] ?? 20);
const SEED = flag('seed') ?? 0x2026_1221;
const SCRAMBLE_LENGTH = flag('length') ?? 60;
const random = mulberry32(SEED);
const OUT_DIR = new URL('./out/', import.meta.url);

interface Sample5 {
  moves: number;
  ms: number;
  stages: { name: string; moves: number }[];
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}
const mean = (values: number[]) =>
  values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);

console.log(`\n五阶求解器评测 · ${TRIALS} 个随机 ${SCRAMBLE_LENGTH} 步打乱 · 种子 ${SEED}\n`);

const environment = {
  node: process.version,
  platform: `${platform()} ${arch()}`,
  cpu: cpus()[0]?.model.trim() ?? 'unknown',
  cores: cpus().length,
  memoryGb: Math.round(totalmem() / 1e9),
};
console.log(`运行环境 ${environment.node} · ${environment.platform} · ${environment.cpu} · ${environment.cores} 线程\n`);

const samples: Sample5[] = [];
let failures = 0;
let replayFailures = 0;

for (let i = 0; i < TRIALS; i++) {
  const scramble = randomScrambleN(5, { length: SCRAMBLE_LENGTH, random });
  const state = new Cube5State();
  state.applyMoves(scramble);
  try {
    const result = solve5(state);
    const replay = state.clone();
    replay.applyMoves(result.moves);
    if (!replay.isSolved()) replayFailures++;
    samples.push({ moves: result.moves.length, ms: result.elapsedMs, stages: result.stages });
  } catch (error) {
    failures++;
    console.error(`样本 ${i} 失败：${String(error)}`);
  }
  if ((i + 1) % 5 === 0) process.stdout.write(`  已完成 ${i + 1}/${TRIALS}\n`);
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
  Object.entries(stageTotals).map(([name, total]) => [
    name,
    Number((total / Math.max(1, samples.length)).toFixed(1)),
  ]),
);

const summary = {
  trials: TRIALS,
  scrambleLength: SCRAMBLE_LENGTH,
  seed: SEED,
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
  },
  stageMean,
};

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  new URL('./evaluation5.json', OUT_DIR),
  JSON.stringify({ seed: SEED, environment, summary }, null, 2),
);
console.log(JSON.stringify(summary, null, 2));

// Regression ceilings for the reduction solver; deterministic move counts for
// the default seed sit comfortably below them.
const MAX_MEAN_MOVES = 650;
const MAX_WORST_MOVES = 850;
const boundViolations: string[] = [];
if (samples.length === 0) boundViolations.push('没有成功样本');
if (summary.moves.mean > MAX_MEAN_MOVES) {
  boundViolations.push(`平均步数 ${summary.moves.mean} > ${MAX_MEAN_MOVES}`);
}
if (summary.moves.max > MAX_WORST_MOVES) {
  boundViolations.push(`最长步数 ${summary.moves.max} > ${MAX_WORST_MOVES}`);
}
if (boundViolations.length > 0) console.error(`评测断言失败：${boundViolations.join('；')}`);

if (failures + replayFailures + boundViolations.length > 0) process.exit(1);
console.log('评测断言通过');
