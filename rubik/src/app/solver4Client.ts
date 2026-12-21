/**
 * 4x4 求解器 Worker 的基于 Promise 的客户端。
 *
 * 共享生命周期位于 `SnapshotSolverClient`；本模块加入 4x4 快照转换
 * 以及回复中的 OLL/PLL 奇偶标志。
 */
import type { Cube4State } from '../cube4/Cube4State.ts';
import type { SnapshotMessage } from '../worker/protocol.ts';
import {
  SnapshotSolverClient,
  type SnapshotSolverOptions,
  type SnapshotSolverReadyStats,
  type SnapshotSolverResult,
  type SolvedReply,
} from './snapshotSolverClient.ts';

export type Solver4Finish = 'kociemba' | 'layer';

export interface Solve4ClientResult extends SnapshotSolverResult<Solver4Finish> {
  ollParity: boolean;
  pllParity: boolean;
}

export type Solve4Options = SnapshotSolverOptions<Solver4Finish>;

export type Solver4ReadyStats = SnapshotSolverReadyStats;

export type Worker4Factory = () => Worker;

interface Solved4Reply extends SolvedReply<Solver4Finish> {
  ollParity: boolean;
  pllParity: boolean;
}

function createBrowserWorker(): Worker {
  return new Worker(new URL('../worker/solver4.worker.ts', import.meta.url), { type: 'module' });
}

export class Solver4Client extends SnapshotSolverClient<
  Cube4State,
  Solver4Finish,
  Solve4ClientResult,
  Solved4Reply
> {
  constructor(options: { createWorker?: Worker4Factory } = {}) {
    super({ createWorker: options.createWorker ?? createBrowserWorker, label: '四阶' });
  }

  protected toSnapshot(state: Cube4State): SnapshotMessage {
    return state.toSnapshot();
  }

  protected toResult(message: Solved4Reply): Solve4ClientResult {
    return {
      moves: message.moves,
      stages: message.stages,
      ollParity: message.ollParity,
      pllParity: message.pllParity,
      finish: message.finish ?? 'kociemba',
      elapsedMs: message.elapsedMs,
      tableMs: message.tableMs,
    };
  }
}
