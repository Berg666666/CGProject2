/**
 * Client for the two-phase solver worker.
 *
 * The worker is created on first use and prepares its tables in the background,
 * so a solve request that arrives early simply waits for the preparation.
 */
import type { FastCube } from '../solver/fastCube.ts';

export interface TwoPhaseSolution {
  moves: string[];
  /** Moves from phase 1, after the two paths have been merged. */
  split: number;
  phase1: number;
  phase2: number;
  length: number;
  nodes: number;
  searchMs: number;
  truncated: boolean;
}

export interface TableStats {
  buildMs: number;
  bytes: number;
  diameters: Record<string, number>;
}

type WorkerMessage =
  | { type: 'progress'; label: string; fraction: number }
  | { type: 'ready'; buildMs: number; bytes: number; diameters: Record<string, number> }
  | { type: 'solved'; id: number; moves: string[]; split: number; phase1: number; phase2: number; length: number; nodes: number; searchMs: number; truncated: boolean }
  | { type: 'error'; id?: number; message: string };

interface Pending {
  resolve: (value: TwoPhaseSolution) => void;
  reject: (error: Error) => void;
  /** Cleared on settle; see `DEFAULT_TIMEOUT_MS`. */
  timer: ReturnType<typeof setTimeout>;
}

/**
 * How long a single solve may take before the client gives up on the worker.
 *
 * The worker's own budget is per pass (`DEFAULT_BUDGET_MS` in the solver) and
 * the fallback ladder can run up to four passes plus the one-off table build,
 * so a healthy worst case is around 13 s; 30 s therefore only fires when the
 * worker is gone (crashed silently, or the tab was suspended mid-postMessage).
 */
const DEFAULT_TIMEOUT_MS = 30_000;

/** Injectable so the client's worker lifecycle can be unit-tested in Node. */
export type WorkerFactory = () => Worker;

function createBrowserWorker(): Worker {
  return new Worker(new URL('../worker/solver.worker.ts', import.meta.url), { type: 'module' });
}

export class TwoPhaseClient {
  onProgress: ((label: string, fraction: number) => void) | null = null;
  /** Fired once when the pruning tables have been built. */
  onReady: ((stats: TableStats) => void) | null = null;

  private readonly createWorker: WorkerFactory;
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor(options: { createWorker?: WorkerFactory } = {}) {
    this.createWorker = options.createWorker ?? createBrowserWorker;
  }

  /** Starts the worker (and its table build) without waiting. */
  warmUp(): void {
    this.ensureWorker();
  }

  /**
   * Solves on the worker. Rejects if the worker does not answer within
   * `timeoutMs`, so a lost worker cannot leave the UI in "搜索中…" forever.
   */
  solve(cube: FastCube, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<TwoPhaseSolution> {
    const worker = this.ensureWorker();
    const id = this.nextId++;

    return new Promise<TwoPhaseSolution>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new Error(`两阶段求解超时（${Math.round(timeoutMs / 1000)} 秒无响应）`));
        // A worker that missed its own budget cannot be trusted with the next
        // request: drop it so the following solve starts a fresh one.
        this.fail(new Error('solver worker stopped answering'));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      worker.postMessage({ type: 'solve', id, ...cube.toArrays() });
    });
  }

  dispose(): void {
    this.fail(new Error('solver disposed'));
  }

  /**
   * Drops every request in flight (Esc while a solve is running).
   *
   * A worker that is inside a search cannot be interrupted politely, so it is
   * terminated; the next `solve` starts a fresh one and rebuilds the pruning
   * tables (under a second). The caller sees its promise reject, which is how
   * the UI knows the wait ended.
   */
  cancel(): void {
    this.fail(new Error('solver cancelled'));
  }

  /**
   * Rejects everything in flight and drops the worker, so a later `solve`
   * starts a fresh one instead of posting into a dead worker and hanging the
   * UI on a promise that can never settle.
   */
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
      this.fail(new Error(event.message || 'solver worker failed'));
    };

    this.worker = worker;
    worker.postMessage({ type: 'prepare' });
    return worker;
  }

  private handle(message: WorkerMessage): void {
    switch (message.type) {
      case 'progress':
        this.onProgress?.(message.label, message.fraction);
        return;

      case 'ready':
        this.onReady?.({
          buildMs: message.buildMs,
          bytes: message.bytes,
          diameters: message.diameters,
        });
        return;

      case 'solved': {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        pending.resolve({
          moves: message.moves,
          split: message.split,
          phase1: message.phase1,
          phase2: message.phase2,
          length: message.length,
          nodes: message.nodes,
          searchMs: message.searchMs,
          truncated: message.truncated,
        });
        return;
      }

      case 'error': {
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
      }
    }
  }
}
