/**
 * 三个求解器 Worker 共用的消息协议。
 *
 * 两端都导入这些类型，因此给请求或响应新增字段时，
 * 客户端和 Worker 都会同时接受类型检查，
 * 而不会在两个本地副本之间产生分歧。
 */
import type { Finish4 } from '../solver4/solve4.ts';
import type { Finish5 } from '../solverN/solve5.ts';

export interface PrepareRequest {
  type: 'prepare';
}

export interface ErrorMessage {
  type: 'error';
  id?: number;
  message: string;
}

export interface StageRecord {
  name: string;
  moves: number;
}

/* ---------- 3x3 二阶段求解 ---------- */

export interface TwoPhaseSolveRequest {
  type: 'solve';
  id: number;
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  targetLength?: number;
}

export type TwoPhaseRequest = PrepareRequest | TwoPhaseSolveRequest;

export interface TwoPhaseProgressMessage {
  type: 'progress';
  label: string;
  fraction: number;
}

export interface TwoPhaseReadyMessage {
  type: 'ready';
  buildMs: number;
  bytes: number;
  diameters: Record<string, number>;
}

export interface TwoPhaseSolvedMessage {
  type: 'solved';
  id: number;
  moves: string[];
  split: number;
  phase1: number;
  phase2: number;
  length: number;
  nodes: number;
  searchMs: number;
  truncated: boolean;
}

export type TwoPhaseResponse =
  | TwoPhaseProgressMessage
  | TwoPhaseReadyMessage
  | TwoPhaseSolvedMessage
  | ErrorMessage;

/* ---------- 4x4 降阶求解 ---------- */

export interface SnapshotMessage {
  pos: number[];
  rot: number[];
}

export interface Solve4Request {
  type: 'solve';
  id: number;
  snapshot: SnapshotMessage;
  finish?: Finish4;
}

export type Solver4Request = PrepareRequest | Solve4Request;

export interface ReadyMessage {
  type: 'ready';
  buildMs: number;
}

export interface Solved4Message {
  type: 'solved';
  id: number;
  moves: string[];
  stages: StageRecord[];
  ollParity: boolean;
  pllParity: boolean;
  finish?: Finish4;
  elapsedMs: number;
  tableMs: number;
}

export type Solver4Response = ReadyMessage | Solved4Message | ErrorMessage;

/* ---------- 5x5 降阶求解 ---------- */

export interface Solve5Request {
  type: 'solve';
  id: number;
  snapshot: SnapshotMessage;
  finish?: Finish5;
}

export type Solver5Request = PrepareRequest | Solve5Request;

export interface Solved5Message {
  type: 'solved';
  id: number;
  moves: string[];
  stages: StageRecord[];
  finish?: Finish5;
  elapsedMs: number;
  tableMs: number;
}

export type Solver5Response = ReadyMessage | Solved5Message | ErrorMessage;
