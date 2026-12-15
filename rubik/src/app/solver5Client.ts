/**
 * Promise-based client for the 5x5 solver worker.
 * Mirrors `Solver4Client`: keyed requests, cancellation by terminating the
 * worker, and a fresh worker on the next solve.
 */
import type { Cube5State } from '../cubeN/Cube5State.ts';

export type Solver5Finish = 'kociemba' | 'layer';

export interface Solve5ClientResult {
  moves: string[];
  stages: { name: string; moves: number }[];
  finish: Solver5Finish;
  elapsedMs: number;
  tableMs: number;
}

export interface Solve5Options {
  finish?: Solver5Finish;
  timeoutMs?: number;
}

type WorkerMessage =
  | { type: 'ready'; buildMs: number }
  | {
      type: 'solved';
      id: number;
      moves: string[];
      stages: { name: string; moves: number }[];
      finish?: Solver5Finish;
      elapsedMs: number;
      tableMs: number;
    }
  | { type: 'error'; id?: number; message: string };

interface Pending {
  resolve: (value: Solve5ClientResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type Worker5Factory = () => Worker;

function createBrowserWorker(): Worker {
  return new Worker(new URL('../worker/solver5.worker.ts', import.meta.url), { type: 'module' });
}

const DEFAULT_TIMEOUT_MS = 60_000;

export class Solver5Client {
  onReady: ((stats: { buildMs: number }) => void) | null = null;

  private readonly createWorker: Worker5Factory;
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  constructor(options: { createWorker?: Worker5Factory } = {}) {
    this.createWorker = options.createWorker ?? createBrowserWorker;
  }

  warmUp(): void {
    this.ensureWorker();
  }

  solve(state: Cube5State, options: Solve5Options = {}): Promise<Solve5ClientResult> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    return new Promise<Solve5ClientResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new Error(`五阶求解超时（${Math.round(timeoutMs / 1000)} 秒无响应）`));
        this.fail(new Error('5x5 solver worker stopped answering'));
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
      this.fail(new Error(event.message || '5x5 solver worker failed'));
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
      finish: message.finish ?? 'kociemba',
      elapsedMs: message.elapsedMs,
      tableMs: message.tableMs,
    });
  }
}
