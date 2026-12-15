/**
 * Slot tables for the 4x4 solvers.
 *
 * Every slot list is built by the same coordinate sweep as `Cube4State`, so
 * slot index i always refers to the same physical position the view uses.
 */
import {
  Cube4State,
  FACE_LAYOUT4,
  MAX_COORD,
  homeNormals4,
  type Move4,
  type Slice4,
} from '../cube4/Cube4State.ts';
import { FACES, FACE_NORMAL, type Face } from '../cube/CubeState.ts';
import { matVec, type Vec3 } from '../cube/math.ts';

function allPositions(): Vec3[] {
  const out: Vec3[] = [];
  for (let x = -MAX_COORD; x <= MAX_COORD; x += 2) {
    for (let y = -MAX_COORD; y <= MAX_COORD; y += 2) {
      for (let z = -MAX_COORD; z <= MAX_COORD; z += 2) {
        const v: Vec3 = [x, y, z];
        const outer =
          Math.abs(x) === MAX_COORD || Math.abs(y) === MAX_COORD || Math.abs(z) === MAX_COORD;
        if (outer) out.push(v);
      }
    }
  }
  return out;
}

export function kindOfHome(home: Vec3): 1 | 2 | 3 {
  const count =
    (Math.abs(home[0]) === MAX_COORD ? 1 : 0) +
    (Math.abs(home[1]) === MAX_COORD ? 1 : 0) +
    (Math.abs(home[2]) === MAX_COORD ? 1 : 0);
  return count as 1 | 2 | 3;
}

const POSITIONS = allPositions();

export const CENTER_SLOTS: readonly Vec3[] = POSITIONS.filter((p) => kindOfHome(p) === 1);
export const WING_SLOTS: readonly Vec3[] = POSITIONS.filter((p) => kindOfHome(p) === 2);
export const CORNER_SLOTS4: readonly Vec3[] = POSITIONS.filter((p) => kindOfHome(p) === 3);

export const SLOTS_BY_KIND: Record<1 | 2 | 3, readonly Vec3[]> = {
  1: CENTER_SLOTS,
  2: WING_SLOTS,
  3: CORNER_SLOTS4,
};

export const CENTER_SLOT_INDEX = new Map(CENTER_SLOTS.map((p, i) => [p.join(','), i]));
export const WING_SLOT_INDEX = new Map(WING_SLOTS.map((p, i) => [p.join(','), i]));
export const CORNER_SLOT_INDEX = new Map(CORNER_SLOTS4.map((p, i) => [p.join(','), i]));

const SLOT_INDEX: Record<1 | 2 | 3, Map<string, number>> = {
  1: CENTER_SLOT_INDEX,
  2: WING_SLOT_INDEX,
  3: CORNER_SLOT_INDEX,
};

export interface EdgeGroup {
  /** The two wing slots of this edge, in ascending slot index order. */
  readonly slots: readonly [number, number];
  readonly faces: readonly [Face, Face];
}

/** The 12 edges, each described by the pair of wing slots it occupies. */
export const EDGE_GROUPS: readonly EdgeGroup[] = (() => {
  const groups: EdgeGroup[] = [];
  for (let a = 0; a < FACES.length; a++) {
    for (let b = a + 1; b < FACES.length; b++) {
      const fa = FACES[a];
      const fb = FACES[b];
      const na = FACE_NORMAL[fa];
      const nb = FACE_NORMAL[fb];
      if (na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] !== 0) continue;
      const slots: number[] = [];
      for (let i = 0; i < WING_SLOTS.length; i++) {
        const p = WING_SLOTS[i];
        const onA = p[0] * na[0] + p[1] * na[1] + p[2] * na[2] === MAX_COORD;
        const onB = p[0] * nb[0] + p[1] * nb[1] + p[2] * nb[2] === MAX_COORD;
        if (onA && onB) slots.push(i);
      }
      if (slots.length !== 2) throw new Error(`edge ${fa}${fb} has ${slots.length} wing slots`);
      slots.sort((x, y) => x - y);
      groups.push({ slots: [slots[0], slots[1]], faces: [fa, fb] });
    }
  }
  return groups;
})();

export const EDGE_GROUP_OF_SLOT: readonly number[] = (() => {
  const map = new Array<number>(WING_SLOTS.length).fill(-1);
  EDGE_GROUPS.forEach((group, index) => {
    map[group.slots[0]] = index;
    map[group.slots[1]] = index;
  });
  return map;
})();

/** All 54 moves: 6 faces × outer/inner/wide × 1/2/3 turns. */
export const ALL_MOVES4: readonly Move4[] = (() => {
  const slices: Slice4[] = ['outer', 'inner', 'wide'];
  const turns = [1, 2, 3] as const;
  const out: Move4[] = [];
  for (const face of FACES) {
    for (const slice of slices) {
      for (const t of turns) out.push({ face, slice, turns: t });
    }
  }
  return out;
})();

export function inverseMove4(move: Move4): Move4 {
  return { ...move, turns: move.turns === 2 ? 2 : move.turns === 1 ? 3 : 1 };
}

export function inverseMoves4(moves: readonly Move4[]): Move4[] {
  return [...moves].reverse().map(inverseMove4);
}

function sameVec(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/**
 * Maps each slot of `kind` to the slot its piece occupies after `move`.
 * The move tables used by the setup searches are derived from `Cube4State`
 * itself, so the solvers cannot disagree with the renderer about a turn.
 */
export function movePermutation(move: Move4, kind: 1 | 2 | 3): Int32Array {
  const slots = SLOTS_BY_KIND[kind];
  const index = SLOT_INDEX[kind];
  const state = new Cube4State();
  state.applyMove(move);
  const perm = new Int32Array(slots.length);
  for (let from = 0; from < slots.length; from++) {
    const home = slots[from];
    const cubie = state.cubies.find((c) => sameVec(c.home, home));
    if (!cubie) throw new Error('slot missing after move');
    perm[from] = index.get(cubie.pos.join(','))!;
  }
  return perm;
}

/**
 * `pieceAt[slot] = home slot index` of the piece currently sitting in `slot`,
 * for pieces of the requested kind.
 */
export function pieceAtSlots(state: Cube4State, kind: 1 | 2 | 3): Int32Array {
  const slots = SLOTS_BY_KIND[kind];
  const index = SLOT_INDEX[kind];
  const out = new Int32Array(slots.length).fill(-1);
  for (const cubie of state.cubies) {
    if (kindOfHome(cubie.home) !== kind) continue;
    const homeIdx = index.get(cubie.home.join(','));
    const posIdx = index.get(cubie.pos.join(','));
    if (homeIdx === undefined || posIdx === undefined) throw new Error('bad slot');
    out[posIdx] = homeIdx;
  }
  return out;
}

/** Face a centre slot belongs to. */
export function centerFaceOfSlot(slotIndex: number): Face {
  const p = CENTER_SLOTS[slotIndex];
  const normal = p.map((v) => (Math.abs(v) === MAX_COORD ? Math.sign(v) : 0));
  for (const face of FACES) {
    const n = FACE_NORMAL[face];
    if (n[0] === normal[0] && n[1] === normal[1] && n[2] === normal[2]) return face;
  }
  throw new Error('center slot has no face');
}

/** Colour shown on `face` at the slab position `p`. */
export function colorOnFace(state: Cube4State, face: Face, p: Vec3): Face {
  const outward = FACE_NORMAL[face];
  for (const cubie of state.cubies) {
    if (!sameVec(cubie.pos, p)) continue;
    for (const n of homeNormals4(cubie.home)) {
      if (sameVec(matVec(cubie.rot, n), outward)) {
        for (const f of FACES) {
          if (sameVec(FACE_NORMAL[f], n)) return f;
        }
      }
    }
  }
  throw new Error(`no sticker on ${face} at ${p.join(',')}`);
}

/** Centre colour currently shown at each centre slot. */
export function centerColorsAt(state: Cube4State): Face[] {
  return CENTER_SLOTS.map((p, i) => colorOnFace(state, centerFaceOfSlot(i), p));
}

/** Validate that a move sequence keeps every centre colour on its own face. */
export function centerColorsPreserved(moves: readonly Move4[]): boolean {
  const state = new Cube4State();
  state.applyMoves(moves);
  const colors = centerColorsAt(state);
  for (let i = 0; i < colors.length; i++) {
    if (colors[i] !== centerFaceOfSlot(i)) return false;
  }
  return true;
}

/** True when a move sequence fixes every centre position pointwise. */
export function centerPointwiseIdentity(moves: readonly Move4[]): boolean {
  const state = new Cube4State();
  state.applyMoves(moves);
  for (const cubie of state.cubies) {
    if (kindOfHome(cubie.home) !== 1) continue;
    if (!sameVec(cubie.pos, cubie.home)) return false;
  }
  return true;
}

export { FACE_LAYOUT4 };
