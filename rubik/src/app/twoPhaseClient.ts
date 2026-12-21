/**
 * 两阶段求解器 Worker 的客户端。
 *
 * Worker 在首次使用时创建，并在后台准备表，
 * 因此提前到达的求解请求只需等待准备完成。
 */
import type { FastCube } from '../solver/fastCube.ts';
import type { TwoPhaseResponse as WorkerMessage } from '../worker/protocol.ts';

export interface TwoPhaseSolution {
  moves: string[];
  /** 阶段 1 的步数（在两条路径合并之后）。 */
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

interface Pending {
  resolve: (value: TwoPhaseSolution) => void;
  reject: (error: Error) => void;
  /** 结算时清除；参见 `DEFAULT_TIMEOUT_MS`。 */
  timer: ReturnType<typeof setTimeout>;
}

/**
 * 单次求解在客户端放弃 Worker 之前最多可以花费的时间。
 *
 * Worker 自身的预算按每轮计算（求解器中的 `DEFAULT_BUDGET_MS`），
 * 回退阶梯最多可运行四轮再加上一次性的建表，
 * 因此正常的最坏情况约为 13 秒；所以 30 秒只会在 Worker 已经消失时触发
 * （静默崩溃，或标签页在 postMessage 中途被挂起）。
 */
const DEFAULT_TIMEOUT_MS = 30_000;

/** 可注入，以便在 Node 中对客户端的 Worker 生命周期做单元测试。 */
export type WorkerFactory = () => Worker;

function createBrowserWorker(): Worker {
  return new Worker(new URL('../worker/solver.worker.ts', import.meta.url), { type: 'module' });
}

export class TwoPhaseClient {
  onProgress: ((label: string, fraction: number) => void) | null = null;
  /** 剪枝表构建完成后触发一次。 */
  onReady: ((stats: TableStats) => void) | null = null;

  private readonly createWorker: WorkerFactory;
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor(options: { createWorker?: WorkerFactory } = {}) {
    this.createWorker = options.createWorker ?? createBrowserWorker;
  }

  /** 启动 Worker（及其建表）而不等待。 */
  warmUp(): void {
    this.ensureWorker();
  }

  /**
   * 在 Worker 上求解。如果 Worker 未能在 `timeoutMs` 内响应则 reject，
   * 这样丢失的 Worker 不会让 UI 永远停在“搜索中…”。
   */
  solve(cube: FastCube, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<TwoPhaseSolution> {
    const worker = this.ensureWorker();
    const id = this.nextId++;

    return new Promise<TwoPhaseSolution>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new Error(`两阶段求解超时（${Math.round(timeoutMs / 1000)} 秒无响应）`));
        // 错过自身预算的 Worker 不能被信任来处理下一次请求：
        // 丢弃它，让后续求解启动一个新的 Worker。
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
   * 丢弃所有进行中的请求（求解运行期间按 Esc）。
   *
   * 处于搜索过程中的 Worker 无法被温和地中断，因此会终止它；
   * 下一次 `solve` 会启动新的 Worker 并重建剪枝表（不到一秒）。
   * 调用方会看到其 promise 被 reject，UI 正是借此知道等待已结束。
   */
  cancel(): void {
    this.fail(new Error('solver cancelled'));
  }

  /**
   * reject 所有进行中的请求并丢弃 Worker，这样之后的 `solve`
   * 会启动一个新的 Worker，而不是把消息发给已死的 Worker，
   * 让 UI 挂在一个永远无法结算的 promise 上。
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
