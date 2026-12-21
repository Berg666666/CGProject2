/**
 * 在 Worker 线程中运行 4x4 降阶求解器。
 *
 * 中心块/棱块准备表以及现有的 3x3 剪枝表都在 `prepare` 时构建
 * （或在首次求解时惰性构建）；把它们移出渲染线程，
 * 可以在求解魔方期间保持界面响应。
 */
import { Cube4State, formatMove4 } from '../cube4/Cube4State.ts';
import { prepareKociemba } from '../solver/kociemba/index.ts';
import { centerDoubleTable, centerSetupTable } from '../solver4/centerSolver.ts';
import { solve4 } from '../solver4/solve4.ts';
import { wingSetupTable } from '../solver4/wingSolver.ts';
import type { Solver4Request as Incoming } from './protocol.ts';

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown) => void;
};

let tablesReady = false;

function ensureTables(): void {
  if (tablesReady) return;
  centerSetupTable();
  centerDoubleTable();
  wingSetupTable();
  prepareKociemba();
  tablesReady = true;
}

ctx.onmessage = (event) => {
  const data = event.data;

  if (data.type === 'prepare') {
    try {
      const started = performance.now();
      ensureTables();
      ctx.postMessage({ type: 'ready', buildMs: performance.now() - started });
    } catch (error) {
      ctx.postMessage({ type: 'error', message: String(error) });
    }
    return;
  }

  if (data.type !== 'solve') return;

  try {
    const wasReady = tablesReady;
    const tableStart = performance.now();
    ensureTables();
    const tableMs = wasReady ? 0 : performance.now() - tableStart;
    const state = Cube4State.fromSnapshot4(data.snapshot);
    const result = solve4(state, { finish: data.finish });
    ctx.postMessage({
      type: 'solved',
      id: data.id,
      moves: result.moves.map(formatMove4),
      stages: result.stages,
      ollParity: result.ollParity,
      pllParity: result.pllParity,
      finish: result.finish,
      elapsedMs: result.elapsedMs,
      tableMs,
    });
  } catch (error) {
    ctx.postMessage({ type: 'error', id: data.id, message: String(error) });
  }
};
