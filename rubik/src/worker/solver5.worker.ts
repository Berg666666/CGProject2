/**
 * Runs the 5x5 reduction solver on a worker thread.
 *
 * Centre/wing setup tables and the 3x3 pruning tables are built on `prepare`
 * (or lazily on first solve), so the render thread stays responsive.
 */
import { Cube5State, formatMoves5 } from '../cubeN/Cube5State.ts';
import { prepareKociemba } from '../solver/kociemba/index.ts';
import { centerTTable, centerXTable } from '../solverN/center5.ts';
import { solve5, type Finish5 } from '../solverN/solve5.ts';
import { wingTable5 } from '../solverN/wing5.ts';

interface PrepareMessage {
  type: 'prepare';
}

interface Solve5Message {
  type: 'solve';
  id: number;
  snapshot: { pos: number[]; rot: number[] };
  finish?: Finish5;
}

type Incoming = PrepareMessage | Solve5Message;

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown) => void;
};

let tablesReady = false;

function ensureTables(): void {
  if (tablesReady) return;
  centerTTable();
  centerXTable();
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
