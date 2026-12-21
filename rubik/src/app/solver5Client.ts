/**
 * 5x5 求解器 Worker 的基于 Promise 的客户端。
 *
 * 通过共享的 `SnapshotSolverClient` 与 `Solver4Client` 保持一致：
 * 带键请求、通过终止 Worker 实现取消，以及下次求解时使用全新的 Worker。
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
