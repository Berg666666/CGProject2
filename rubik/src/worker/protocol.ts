/**
 * Shared worker message protocol for the three solver workers.
 *
 * Both sides import these types, so a field added to a request or response is
 * checked in the client and the worker instead of drifting between two local
 * copies.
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

/* ---------- 3x3 two-phase ---------- */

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

/* ---------- 4x4 reduction ---------- */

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

/* ---------- 5x5 reduction ---------- */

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
