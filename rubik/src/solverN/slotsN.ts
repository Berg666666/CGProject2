/**
 * Slot tables and move helpers for N x N solvers.
 *
 * Slots are identified by the sorted absolute coordinates of their home
 * position, which is the orbit invariant under every legal move. All tables
 * are derived from `CubeNState` itself so the solver and the view can never
 * disagree about a turn.
 */
import {
  CubeNState,
  type MoveN,
  type SliceN,
} from '../cubeN/CubeNState.ts';
import { FACES, FACE_NORMAL, type Face } from '../cube/CubeState.ts';
import type { Vec3 } from '../cube/math.ts';

/** Sorted absolute coordinate key, e.g. "4,4,2" for a 5x5 wing. */
export function orbitKey(v: Vec3): string {
  return [Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])]
    .sort((a, b) => b - a)
    .join(',');
}

export function slotsForOrbit(n: number, key: string): readonly Vec3[] {
  const state = new CubeNState(n);
  return state.cubies.filter((c) => orbitKey(c.home) === key).map((c) => c.home);
}

/** All 54 moves: 6 faces x outer/inner/wide x 1/2/3 turns. */
export function allMovesN(): readonly MoveN[] {
  const slices: SliceN[] = ['outer', 'inner', 'wide'];
  const turns = [1, 2, 3] as const;
  const out: MoveN[] = [];
  for (const face of FACES) {
    for (const slice of slices) {
      for (const t of turns) out.push({ face, slice, turns: t });
    }
  }
  return out;
}

export function inverseMoveN(move: MoveN): MoveN {
  return { ...move, turns: move.turns === 2 ? 2 : move.turns === 1 ? 3 : 1 };
}

export function inverseMovesN(moves: readonly MoveN[]): MoveN[] {
  return [...moves].reverse().map(inverseMoveN);
}

function sameVec(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** Maps each slot of `slots` to the slot its piece occupies after `move`. */
export function movePermutationN(move: MoveN, slots: readonly Vec3[], n: number): Int32Array {
  const state = new CubeNState(n);
  state.applyMove(move);
  const index = new Map(slots.map((p, i) => [p.join(','), i]));
  const perm = new Int32Array(slots.length);
  for (let from = 0; from < slots.length; from++) {
    const home = slots[from];
    const cubie = state.cubies.find((c) => sameVec(c.home, home));
    if (!cubie) throw new Error('slot missing after move');
    const to = index.get(cubie.pos.join(','));
    if (to === undefined) throw new Error('move left the orbit');
    perm[from] = to;
  }
  return perm;
}

/** `pieceAt[slot] = home slot index` for pieces of the given orbit. */
export function pieceAtOrbit(state: CubeNState, slots: readonly Vec3[]): Int32Array {
  const index = new Map(slots.map((p, i) => [p.join(','), i]));
  const out = new Int32Array(slots.length).fill(-1);
  for (const cubie of state.cubies) {
    const homeIdx = index.get(cubie.home.join(','));
    if (homeIdx === undefined) continue;
    const posIdx = index.get(cubie.pos.join(','));
    if (posIdx === undefined) throw new Error('piece left its orbit');
    out[posIdx] = homeIdx;
  }
  return out;
}

/** Face index (in FACES order) of a center/sticker slot home. */
export function faceIndexOfSlot(home: Vec3, n: number): number {
  const max = n - 1;
  for (let f = 0; f < FACES.length; f++) {
    const normal = FACE_NORMAL[FACES[f]];
    if (normal[0] * home[0] + normal[1] * home[1] + normal[2] * home[2] === max) return f;
  }
  throw new Error(`slot ${home.join(',')} does not lie on a face`);
}

export interface EdgeGroupN {
  /** Wing slot indices belonging to this edge group. */
  wingSlots: number[];
  /** Midge slot index, or -1 when the cube has no midge (even N). */
  midgeSlot: number;
  faces: [Face, Face];
}

/** Edge groups for a cube size: adjacent face pairs and their edge slots. */
export function edgeGroupsN(
  n: number,
  wingSlots: readonly Vec3[],
  midgeSlots: readonly Vec3[] = [],
): EdgeGroupN[] {
  const max = n - 1;
  const groups: EdgeGroupN[] = [];
  for (let a = 0; a < FACES.length; a++) {
    for (let b = a + 1; b < FACES.length; b++) {
      const na = FACE_NORMAL[FACES[a]];
      const nb = FACE_NORMAL[FACES[b]];
      if (na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] !== 0) continue;
      const onBoth = (p: Vec3) =>
        p[0] * na[0] + p[1] * na[1] + p[2] * na[2] === max &&
        p[0] * nb[0] + p[1] * nb[1] + p[2] * nb[2] === max;
      const wing = wingSlots.map((p, i) => (onBoth(p) ? i : -1)).filter((i) => i >= 0);
      const midge = midgeSlots.findIndex((p) => onBoth(p));
      groups.push({ wingSlots: wing, midgeSlot: midge, faces: [FACES[a], FACES[b]] });
    }
  }
  return groups;
}
