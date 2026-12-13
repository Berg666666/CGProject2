/**
 * Runs the two-phase solver on a worker thread.
 *
 * Pruning table construction takes about a second and the search up to a few
 * hundred milliseconds, so neither belongs on the render thread.
 */
import { formatMove } from '../cube/CubeState.ts';
import { fastFromArrays } from '../solver/fastCube.ts';
import { prepareKociemba, solveKociembaFast } from '../solver/kociemba/index.ts';

interface PrepareMessage {
  type: 'prepare';
}

interface SolveMessage {
  type: 'solve';
  id: number;
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  targetLength?: number;
}

type Incoming = PrepareMessage | SolveMessage;

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown) => void;
};

function ensureTables() {
  return prepareKociemba((label, fraction) => {
    ctx.postMessage({ type: 'progress', label, fraction });
  });
}

ctx.onmessage = (event) => {
  const data = event.data;

  if (data.type === 'prepare') {
    try {
      const tables = ensureTables();
      ctx.postMessage({
        type: 'ready',
        buildMs: tables.buildMs,
        bytes: tables.stats.bytes,
        diameters: tables.stats.diameters,
      });
    } catch (error) {
      ctx.postMessage({ type: 'error', message: String(error) });
    }
    return;
  }

  if (data.type === 'solve') {
    try {
      ensureTables();
      const solution = solveKociembaFast(fastFromArrays(data), {
        targetLength: data.targetLength,
      });
      ctx.postMessage({
        type: 'solved',
        id: data.id,
        moves: solution.moves.map(formatMove),
        split: solution.split,
        phase1: solution.phase1,
        phase2: solution.phase2,
        length: solution.length,
        nodes: solution.nodes,
        searchMs: solution.searchMs,
        truncated: solution.truncated,
      });
    } catch (error) {
      ctx.postMessage({ type: 'error', id: data.id, message: String(error) });
    }
  }
};
