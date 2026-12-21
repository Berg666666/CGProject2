/**
 * 在 Worker 线程中运行 5x5 降阶求解器。
 *
 * 中心块/棱块准备表以及 3x3 剪枝表都在 `prepare` 时构建（或在首次求解时
 * 惰性构建），从而让渲染线程保持响应。
 */
import { Cube5State, formatMoves5 } from '../cubeN/Cube5State.ts';
import { prepareKociemba } from '../solver/kociemba/index.ts';
import { centerTTable, centerXDoubleTable, centerXTable } from '../solverN/center5.ts';
import { solve5 } from '../solverN/solve5.ts';
import { wingTable5 } from '../solverN/wing5.ts';
import type { Solver5Request as Incoming } from './protocol.ts';

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown) => void;
};

let tablesReady = false;

function ensureTables(): void {
  if (tablesReady) return;
  centerTTable();
  centerXTable();
  centerXDoubleTable();
  wingTable5();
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
    const state = Cube5State.fromSnapshot5(data.snapshot);
    const result = solve5(state, { finish: data.finish });
    ctx.postMessage({
      type: 'solved',
      id: data.id,
      moves: formatMoves5(result.moves).split(' ').filter(Boolean),
      stages: result.stages,
      finish: result.finish,
      elapsedMs: result.elapsedMs,
      tableMs,
    });
  } catch (error) {
    ctx.postMessage({ type: 'error', id: data.id, message: String(error) });
  }
};
