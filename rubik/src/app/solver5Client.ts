/**
 * Promise-based client for the 5x5 solver worker.
 *
 * Mirrors `Solver4Client` through the shared `SnapshotSolverClient`: keyed
 * requests, cancellation by terminating the worker, and a fresh worker on the
 * next solve.
 */
import type { Cube5State } from '../cubeN/Cube5State.ts';
import type { SnapshotMessage } from '../worker/protocol.ts';
import {
  SnapshotSolverClient,
  type SnapshotSolverOptions,
  type SnapshotSolverReadyStats,
  type SnapshotSolverResult,
  type SolvedReply,
} from './snapshotSolverClient.ts';

export type Solver5Finish = 'kociemba' | 'layer';

export interface Solve5ClientResult extends SnapshotSolverResult<Solver5Finish> {}

export type Solve5Options = SnapshotSolverOptions<Solver5Finish>;

export type Solver5ReadyStats = SnapshotSolverReadyStats;

export type Worker5Factory = () => Worker;

function createBrowserWorker(): Worker {
  return new Worker(new URL('../worker/solver5.worker.ts', import.meta.url), { type: 'module' });
}

export class Solver5Client extends SnapshotSolverClient<
  Cube5State,
  Solver5Finish,
  Solve5ClientResult
> {
  constructor(options: { createWorker?: Worker5Factory } = {}) {
    super({ createWorker: options.createWorker ?? createBrowserWorker, label: '五阶' });
  }

  protected toSnapshot(state: Cube5State): SnapshotMessage {
    return state.toSnapshot();
  }

  protected toResult(message: SolvedReply<Solver5Finish>): Solve5ClientResult {
    return {
      moves: message.moves,
      stages: message.stages,
      finish: message.finish ?? 'kociemba',
      elapsedMs: message.elapsedMs,
      tableMs: message.tableMs,
    };
  }
}
