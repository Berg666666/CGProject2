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
}

export class TwoPhaseClient {
  onProgress: ((label: string, fraction: number) => void) | null = null;
  /** Fired once when the pruning tables have been built. */
  onReady: ((stats: TableStats) => void) | null = null;

  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  /** Starts the worker (and its table build) without waiting. */
  warmUp(): void {
    this.ensureWorker();
  }

  solve(cube: FastCube): Promise<TwoPhaseSolution> {
    const worker = this.ensureWorker();
    const id = this.nextId++;

    return new Promise<TwoPhaseSolution>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ type: 'solve', id, ...cube.toArrays() });
    });
  }

  dispose(): void {
    this.fail(new Error('solver disposed'));
  }

  /**
   * Rejects everything in flight and drops the worker, so a later `solve`
   * starts a fresh one instead of posting into a dead worker and hanging the
   * UI on a promise that can never settle.
   */
  private fail(error: Error): void {
    for (const [, pending] of this.pending) pending.reject(error);
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;

    const worker = new Worker(new URL('../worker/solver.worker.ts', import.meta.url), {
      type: 'module',
    });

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
        pending.reject(error);
      }
    }
  }
}
