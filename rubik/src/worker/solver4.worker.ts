/**
 * Runs the 4x4 reduction solver on a worker thread.
 *
 * The centre/wing setup tables and the existing 3x3 pruning tables are built on
 * `prepare` (or lazily on the first solve); keeping that off the render thread
 * keeps the UI responsive while the cube is being solved.
 */
import { Cube4State, formatMove4 } from '../cube4/Cube4State.ts';
import { prepareKociemba } from '../solver/kociemba/index.ts';
import { centerSetupTable } from '../solver4/centerSolver.ts';
import { solve4, type Finish4 } from '../solver4/solve4.ts';
import { wingSetupTable } from '../solver4/wingSolver.ts';

interface PrepareMessage {
  type: 'prepare';
}

interface Solve4Message {
  type: 'solve';
  id: number;
  snapshot: { pos: number[]; rot: number[] };
  finish?: Finish4;
}

type Incoming = PrepareMessage | Solve4Message;

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown) => void;
};

let tablesReady = false;

function ensureTables(): void {
  if (tablesReady) return;
  centerSetupTable();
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
    const state = Cube4State.fromSnapshot(data.snapshot);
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
