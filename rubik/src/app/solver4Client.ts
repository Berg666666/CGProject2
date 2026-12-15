/**
 * Promise-based client for the 4x4 solver worker.
 *
 * Mirrors `TwoPhaseClient`: one request at a time in practice, but requests are
 * keyed so a cancelled worker rejects cleanly; `cancel()` terminates the
 * worker so the next solve rebuilds its tables from scratch.
 */
import type { Cube4State } from '../cube4/Cube4State.ts';

export type Solver4Finish = 'kociemba' | 'layer';

export interface Solve4ClientResult {
  moves: string[];
  stages: { name: string; moves: number }[];
  ollParity: boolean;
  pllParity: boolean;
  finish: Solver4Finish;
  elapsedMs: number;
  /** Time spent building tables during this request; 0 when pre-warmed. */
  tableMs: number;
}

export interface Solve4Options {
  finish?: Solver4Finish;
  timeoutMs?: number;
}

export interface Solver4ReadyStats {
  buildMs: number;
}

type WorkerMessage =
  | { type: 'ready'; buildMs: number }
  | {
      type: 'solved';
      id: number;
      moves: string[];
      stages: { name: string; moves: number }[];
      ollParity: boolean;
      pllParity: boolean;
      finish?: Solver4Finish;
      elapsedMs: number;
      tableMs: number;
    }
  | { type: 'error'; id?: number; message: string };

interface Pending {
  resolve: (value: Solve4ClientResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type Worker4Factory = () => Worker;

function createBrowserWorker(): Worker {
  return new Worker(new URL('../worker/solver4.worker.ts', import.meta.url), { type: 'module' });
}

const DEFAULT_TIMEOUT_MS = 60_000;

export class Solver4Client {
  onReady: ((stats: Solver4ReadyStats) => void) | null = null;

  private readonly createWorker: Worker4Factory;
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  constructor(options: { createWorker?: Worker4Factory } = {}) {
    this.createWorker = options.createWorker ?? createBrowserWorker;
  }

  /** Starts the worker and builds its tables without waiting for a solve. */
  warmUp(): void {
    this.ensureWorker();
  }

  solve(state: Cube4State, options: Solve4Options = {}): Promise<Solve4ClientResult> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    return new Promise<Solve4ClientResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new Error(`四阶求解超时（${Math.round(timeoutMs / 1000)} 秒无响应）`));
        this.fail(new Error('4x4 solver worker stopped answering'));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      worker.postMessage({ type: 'solve', id, snapshot: state.toSnapshot(), finish: options.finish });
    });
  }

  cancel(): void {
    this.fail(new Error('solver cancelled'));
  }

  dispose(): void {
    this.fail(new Error('solver disposed'));
  }

  private fail(error: Error): void {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = this.createWorker();
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => this.handle(event.data);
    worker.onerror = (event) => {
      this.fail(new Error(event.message || '4x4 solver worker failed'));
    };
    this.worker = worker;
    worker.postMessage({ type: 'prepare' });
    return worker;
  }

  private handle(message: WorkerMessage): void {
    if (message.type === 'ready') {
      this.onReady?.({ buildMs: message.buildMs });
      return;
    }

    if (message.type === 'error') {
      const error = new Error(message.message);
      if (message.id === undefined) {
        this.fail(error);
        return;
      }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      pending.reject(error);
      return;
    }

    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    pending.resolve({
      moves: message.moves,
      stages: message.stages,
      ollParity: message.ollParity,
      pllParity: message.pllParity,
      finish: message.finish ?? 'kociemba',
      elapsedMs: message.elapsedMs,
      tableMs: message.tableMs,
    });
  }
}
