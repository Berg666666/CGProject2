/**
 * Benchmark harness for the 4x4 reduction solver.
 *
 * Reproducible from a fixed seed:
 *   npm run evaluate4 -- 50
 *   npm run evaluate4 -- 100 --seed 42
 *   npm run evaluate4 -- 100 --finish layer
 * Results are printed as a markdown summary and written to
 * research/out/evaluation4.json.
 *
 * By default both 3x3 finishes are measured on the same scrambles: the
 * near-optimal Kociemba finish (`两阶段收尾`) and the human-style layer method
 * (`层先收尾`). The reduction stages are identical; only the last stage
 * differs, so reporting both shows the move-count / time trade-off.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, totalmem } from 'node:os';
import { Cube4State, formatMoves4 } from '../src/cube4/Cube4State.ts';
import { randomScramble4 } from '../src/app/scramble4.ts';
import { solve4, type Finish4 } from '../src/solver4/solve4.ts';
import { mulberry32 } from './rng.ts';
import { fmt, mean, moveHistogram, percentile } from './stats.ts';

const args = process.argv.slice(2);
const flag = (name: string): number | null => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? Number(args[index + 1]) : null;
};
const flagString = (name: string): string | null => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : null;
};
const positional = args.filter((arg, i) => !arg.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));

const TRIALS = Number(positional[0] ?? 50);
const SEED = flag('seed') ?? 0x2026_1221;
const SCRAMBLE_LENGTH = flag('length') ?? 40;
const requestedFinish = flagString('finish') ?? 'both';
const FINISHES: Finish4[] =
  requestedFinish === 'layer' ? ['layer'] : requestedFinish === 'kociemba' ? ['kociemba'] : ['kociemba', 'layer'];
const random = mulberry32(SEED);
const OUT_DIR = new URL('./out/', import.meta.url);

const FINISH_LABEL: Record<Finish4, string> = {
  kociemba: '两阶段收尾',
  layer: '层先收尾',
};

interface Sample4 {
  scrambleLength: number;
  finish: Finish4;
  moves: number;
  ms: number;
  stages: { name: string; moves: number }[];
  ollParity: boolean;
  pllParity: boolean;
}

console.log(`\n四阶求解器评测 · ${TRIALS} 个随机 ${SCRAMBLE_LENGTH} 步打乱 · 种子 ${SEED}\n`);

const environment = {
  node: process.version,
  platform: `${platform()} ${arch()}`,
  cpu: cpus()[0]?.model.trim() ?? 'unknown',
  cores: cpus().length,
  memoryGb: Math.round(totalmem() / 1e9),
};
console.log(`运行环境 ${environment.node} · ${environment.platform} · ${environment.cpu} · ${environment.cores} 线程\n`);

const samples: Sample4[] = [];
let failures = 0;
let replayFailures = 0;

for (let i = 0; i < TRIALS; i++) {
  const scramble = randomScramble4({ length: SCRAMBLE_LENGTH, random });
  const state = new Cube4State();
  state.applyMoves(scramble);
  for (const finish of FINISHES) {
    try {
      const result = solve4(state, { finish });
      const replay = state.clone();
      replay.applyMoves(result.moves);
      if (!replay.isSolved()) replayFailures++;
      samples.push({
        scrambleLength: scramble.length,
        finish,
        moves: result.moves.length,
        ms: result.elapsedMs,
        stages: result.stages,
        ollParity: result.ollParity,
        pllParity: result.pllParity,
      });
    } catch (error) {
      failures++;
      console.error(`样本 ${i}（${FINISH_LABEL[finish]}）失败：${formatMoves4(scramble)}\n  ${String(error)}`);
    }
  }
  if ((i + 1) % 10 === 0) process.stdout.write(`  已完成 ${i + 1}/${TRIALS}\n`);
}

function summarizeFinish(finish: Finish4) {
  const rows = samples.filter((sample) => sample.finish === finish);
  const moves = rows.map((s) => s.moves);
  const times = rows.map((s) => s.ms);
  const stageTotals: Record<string, number> = {};
  for (const sample of rows) {
    for (const stage of sample.stages) {
      stageTotals[stage.name] = (stageTotals[stage.name] ?? 0) + stage.moves;
    }
  }
  const stageMean = Object.fromEntries(
    Object.entries(stageTotals).map(([name, total]) => [
      name,
      Number((total / Math.max(1, rows.length)).toFixed(1)),
    ]),
  );
  return {
    label: FINISH_LABEL[finish],
    samples: rows.length,
    moves: {
      mean: Number(mean(moves).toFixed(2)),
      min: moves.length ? Math.min(...moves) : 0,
      p50: percentile(moves, 0.5),
      p95: percentile(moves, 0.95),
      p99: percentile(moves, 0.99),
      max: moves.length ? Math.max(...moves) : 0,
    },
    ms: {
      mean: Number(mean(times).toFixed(1)),
      p50: Number(percentile(times, 0.5).toFixed(1)),
      p95: Number(percentile(times, 0.95).toFixed(1)),
      p99: Number(percentile(times, 0.99).toFixed(1)),
      max: Number((times.length ? Math.max(...times) : 0).toFixed(1)),
    },
    stageMean,
    ollParityRate: Number(
      ((rows.filter((s) => s.ollParity).length / Math.max(1, rows.length)) * 100).toFixed(1),
    ),
    pllParityRate: Number(
      ((rows.filter((s) => s.pllParity).length / Math.max(1, rows.length)) * 100).toFixed(1),
    ),
    histogram: moveHistogram(moves, 20),
  };
}

const summaries = Object.fromEntries(FINISHES.map((finish) => [finish, summarizeFinish(finish)]));

console.log('\n## 结果\n');
console.log('| 收尾方式 | 样本 | 平均步数 | 最短 / 中位 / 最长 | p95 / p99 步数 | 平均耗时 | p50 / p95 / p99 / 最慢 |');
console.log('|---|---|---|---|---|---|---|');
for (const finish of FINISHES) {
  const s = summaries[finish];
  console.log(
    `| ${s.label} | ${s.samples} | ${fmt(s.moves.mean, 1)} | ${s.moves.min} / ${s.moves.p50} / ${s.moves.max} | ` +
      `${s.moves.p95} / ${s.moves.p99} | ${fmt(s.ms.mean, 0)} ms | ` +
      `${s.ms.p50} / ${s.ms.p95} / ${s.ms.p99} / ${s.ms.max} ms |`,
  );
}
console.log(`\n失败 / 回放不一致：${failures} / ${replayFailures}`);
for (const finish of FINISHES) {
  const s = summaries[finish];
  console.log(`\n### ${s.label}\n`);
  console.log(`- 阶段平均步数：${Object.entries(s.stageMean).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  console.log(`- OLL / PLL 奇偶出现率：${s.ollParityRate}% / ${s.pllParityRate}%`);
  console.log('\n步数分布：\n');
  console.log('```');
  for (const bucket of s.histogram) {
    const width = 24;
    const filled = Math.round((bucket.count / Math.max(1, s.samples)) * width);
    console.log(
      `${bucket.label.padStart(7)}  ${'█'.repeat(filled)}${'·'.repeat(width - filled)} ${String(bucket.count).padStart(4)}`,
    );
  }
  console.log('```');
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  new URL('evaluation4.json', OUT_DIR),
  JSON.stringify({ seed: SEED, environment, finishes: FINISHES, summaries, failures, replayFailures, samples }, null, 2),
);
console.log('\n已写入 research/out/evaluation4.json');

// Regression ceilings, not exact targets: deterministic move counts stay well
// below them for the default seed, while a broken stage would blow past them.
const BOUNDS: Record<Finish4, { mean: number; worst: number }> = {
  kociemba: { mean: 230, worst: 330 },
  layer: { mean: 340, worst: 430 },
};
const boundViolations: string[] = [];
if (samples.length === 0) boundViolations.push('没有成功样本');
for (const finish of FINISHES) {
  const s = summaries[finish];
  const bound = BOUNDS[finish];
  if (s.samples === 0) boundViolations.push(`${s.label}没有成功样本`);
  if (s.moves.mean > bound.mean) boundViolations.push(`${s.label}平均步数 ${s.moves.mean} > ${bound.mean}`);
  if (s.moves.max > bound.worst) boundViolations.push(`${s.label}最长步数 ${s.moves.max} > ${bound.worst}`);
}
if (boundViolations.length > 0) console.error(`评测断言失败：${boundViolations.join('；')}`);

const failed = failures + replayFailures + boundViolations.length;
if (failed > 0) process.exit(1);
console.log('评测断言通过');
