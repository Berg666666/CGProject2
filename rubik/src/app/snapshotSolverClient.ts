/**
 * 4x4 / 5x5 降阶求解器的共享 Worker 客户端生命周期。
 *
 * 两种尺寸都会发送完整快照、等待一个带键的回复、在取消/超时时终止 Worker，
 * 并在下一次求解时重建它。只有快照转换和额外的奇偶字段不同，
 * 因此这些由两个薄子类（`solver4Client.ts` / `solver5Client.ts`）注入。
 */
import type { SnapshotMessage } from '../worker/protocol.ts';

const DEFAULT_TIMEOUT_MS = 60_000;

export interface SnapshotStageRecord {
  name: string;
  moves: number;
}

export interface SnapshotSolverResult<F extends string> {
  moves: string[];
  stages: SnapshotStageRecord[];
  finish: F;
  elapsedMs: number;
  tableMs: number;
}

export interface SnapshotSolverOptions<F extends string> {
  finish?: F;
  timeoutMs?: number;
}

export interface SnapshotSolverReadyStats {
  buildMs: number;
}

export interface SolvedReply<F extends string> {
  type: 'solved';
  id: number;
  moves: string[];
  stages: SnapshotStageRecord[];
  finish?: F;
  elapsedMs: number;
  tableMs: number;
}

interface ReadyReply {
  type: 'ready';
  buildMs: number;
}

interface ErrorReply {
  type: 'error';
  id?: number;
  message: string;
}

type Reply<F extends string, M extends SolvedReply<F>> = ReadyReply | M | ErrorReply;

interface Pending<R> {
  resolve: (value: R) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface SnapshotSolverClientConfig {
  createWorker: () => Worker;
  /** 用于超时/错误消息的人类可读尺寸标签，例如“四阶”。 */
  label: string;
}

export abstract class SnapshotSolverClient<
  S,
  F extends string,
  R extends SnapshotSolverResult<F>,
  M extends SolvedReply<F> = SolvedReply<F>,
> {
  onReady: ((stats: SnapshotSolverReadyStats) => void) | null = null;

  private readonly createWorker: () => Worker;
  private readonly label: string;
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending<R>>();

  protected constructor(config: SnapshotSolverClientConfig) {
    this.createWorker = config.createWorker;
    this.label = config.label;
  }

  protected abstract toSnapshot(state: S): SnapshotMessage;
  protected abstract toResult(message: M): R;

  /** 启动 Worker 并构建其表，不等待求解。 */
  warmUp(): void {
    this.ensureWorker();
  }

  solve(state: S, options: SnapshotSolverOptions<F> = {}): Promise<R> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    return new Promise<R>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new Error(`${this.label}求解超时（${Math.round(timeoutMs / 1000)} 秒无响应）`));
        this.fail(new Error(`${this.label} solver worker stopped answering`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      worker.postMessage({ type: 'solve', id, snapshot: this.toSnapshot(state), finish: options.finish });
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
    worker.onmessage = (event: MessageEvent<Reply<F, M>>) => this.handle(event.data);
    worker.onerror = (event) => {
      this.fail(new Error(event.message || `${this.label} solver worker failed`));
    };
    this.worker = worker;
    worker.postMessage({ type: 'prepare' });
    return worker;
  }

  private handle(message: Reply<F, M>): void {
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

    if (message.type !== 'solved') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    pending.resolve(this.toResult(message));
  }
}
