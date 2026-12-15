/**
 * Runs the 4x4 reduction solver on a worker thread.
 *
 * The centre/wing setup tables and the existing 3x3 pruning tables are built
 * lazily on first solve; keeping that off the render thread keeps the UI
 * responsive while the cube is being solved.
 */
import { Cube4State, formatMove4 } from '../cube4/Cube4State.ts';
import { solve4 } from '../solver4/solve4.ts';

interface Solve4Message {
  type: 'solve';
  id: number;
  snapshot: { pos: number[]; rot: number[] };
}

type Incoming = Solve4Message;

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown) => void;
};

ctx.onmessage = (event) => {
  const data = event.data;
  if (data.type !== 'solve') return;

  try {
    const state = Cube4State.fromSnapshot(data.snapshot);
    const result = solve4(state);
    ctx.postMessage({
      type: 'solved',
      id: data.id,
      moves: result.moves.map(formatMove4),
      stages: result.stages,
      ollParity: result.ollParity,
      pllParity: result.pllParity,
      elapsedMs: result.elapsedMs,
    });
  } catch (error) {
    ctx.postMessage({ type: 'error', id: data.id, message: String(error) });
  }
};
