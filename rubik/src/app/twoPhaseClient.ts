/**
 * Client for the two-phase solver worker.
 *
 * The worker is created on first use and prepares its tables in the background,
 * so a solve request that arrives early simply waits for the preparation.
 */
import type { FastCube } from '../solver/fastCube.ts';

export interface TwoPhaseSolution {
  moves: string[];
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
  | { type: 'solved'; id: number; moves: string[]; phase1: number; phase2: number; length: number; nodes: number; searchMs: number; truncated: boolean }
  | { type: 'error'; id?: number; message: string };

interface Pending {
  resolve: (value: TwoPhaseSolution) => void;
  reject: (error: Error) => void;
}

export class TwoPhaseClient {
  onProgress: ((label: string, fraction: number) => void) | null = null;

  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  private readyPromise: Promise<TableStats> | null = null;
  private markReady: ((stats: TableStats) => void) | null = null;
  private failReady: ((error: Error) => void) | null = null;

  /** Starts the worker (and its table build) without waiting. */
  warmUp(): void {
    this.ensureWorker();
  }

  whenReady(): Promise<TableStats> {
    this.ensureWorker();
    return this.readyPromise!;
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
    for (const [, pending] of this.pending) pending.reject(new Error('solver disposed'));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;

    this.readyPromise = new Promise<TableStats>((resolve, reject) => {
      this.markReady = resolve;
      this.failReady = reject;
    });

    const worker = new Worker(new URL('../worker/solver.worker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent<WorkerMessage>) => this.handle(event.data);
    worker.onerror = (event) => {
      const error = new Error(event.message || 'solver worker failed');
      this.failReady?.(error);
      for (const [, pending] of this.pending) pending.reject(error);
      this.pending.clear();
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
        this.markReady?.({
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
          this.failReady?.(error);
          for (const [, pending] of this.pending) pending.reject(error);
          this.pending.clear();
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
