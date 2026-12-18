/**
 * 5x5 wing pairing solver.
 *
 * Wings form one 24-slot orbit (two per edge group); midges form a separate
 * 12-slot orbit and behave like 3x3 edges. The base macro is the same
 * center-safe, midge-safe 3-cycle as the 4x4 solver, and conjugation by setup
 * sequences keeps those invariants.
 *
 * Target: each edge group's two wing slots must hold the two wing pieces whose
 * colour pair matches the midge currently in that group, so the three pieces
 * act as one 3x3 edge ("tredge"). The greedy step enumerates every ordered
 * triple and picks the 3-cycle that puts the most wings into their target
 * slots for the fewest simplified moves.
 */
import {
  CubeNState,
  faceletIndexOfN,
  moveToTurnN,
  parseMovesN,
  type MoveN,
} from '../cubeN/CubeNState.ts';
import { createSimplifiedCycleCache, type SimplifiedCycleTable } from '../cube/macroCache.ts';
import { buildTripleSetupTableN, type TripleSetupTableN } from './tripleTableN.ts';
import {
  allMovesN,
  edgeGroupsN,
  pieceAtOrbit,
  slotsForOrbit,
  type EdgeGroupN,
} from './slotsN.ts';
import { FACES, FACE_NORMAL, type Face } from '../cube/CubeState.ts';
import { axisRotation, matMul, matVec, type Mat3, type Vec3 } from '../cube/math.ts';
import { simplifyMovesN } from './simplifyN.ts';

export const N5 = 5;

export const WING_BASE_MACRO: readonly MoveN[] = parseMovesN(
  "2R U R U' 2R U R' U' 2R2",
);

export const WING_SLOTS5: readonly Vec3[] = slotsForOrbit(N5, '4,4,2');
export const MIDGE_SLOTS5: readonly Vec3[] = slotsForOrbit(N5, '4,4,0');
export const EDGE_GROUPS5: readonly EdgeGroupN[] = edgeGroupsN(N5, WING_SLOTS5, MIDGE_SLOTS5);

const SLOT_COUNT = 24;

const MIDGE_GROUP_OF_SLOT: readonly number[] = (() => {
  const map = new Array<number>(MIDGE_SLOTS5.length).fill(-1);
  EDGE_GROUPS5.forEach((group, gi) => {
    map[group.midgeSlot] = gi;
  });
  return map;
})();

let wingTable: TripleSetupTableN | null = null;

export function wingTable5(): TripleSetupTableN {
  if (!wingTable) wingTable = buildTripleSetupTableN(N5, WING_SLOTS5, WING_BASE_MACRO);
  return wingTable;
}

let singleCache: SimplifiedCycleTable<MoveN> | null = null;

function wingSingles5(): SimplifiedCycleTable<MoveN> {
  if (!singleCache) singleCache = createSimplifiedCycleCache(wingTable5(), simplifyMovesN);
  return singleCache;
}

/**
 * For every (home slot, target slot) pair, the rotation a wing piece acquires.
 * Wing orientation is determined by home and position (pure permutation), so
 * this table is enough to predict the sticker colours on any face.
 */
const WING_ROTATIONS: readonly Mat3[][] = (() => {
  const table: Mat3[][] = [];
  const moves = allMovesN();
  for (let h = 0; h < WING_SLOTS5.length; h++) {
    const home = WING_SLOTS5[h];
    const seen = new Map<string, Mat3>();
    const start: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const queue: { pos: Vec3; rot: Mat3 }[] = [{ pos: home, rot: start }];
    seen.set(home.join(','), start);
    for (let qi = 0; qi < queue.length; qi++) {
      const { pos, rot } = queue[qi];
      for (const move of moves) {
        const t = moveToTurnN(move, N5);
        if (!t.layers.includes(pos[t.axis])) continue;
        const R = axisRotation(t.axis, -t.turns * t.side);
        const np = matVec(R, pos);
        const key = np.join(',');
        if (!seen.has(key)) {
          const nr = matMul(R, rot);
          seen.set(key, nr);
          queue.push({ pos: np, rot: nr });
        }
      }
    }
    const row: Mat3[] = [];
    for (let s = 0; s < WING_SLOTS5.length; s++) {
      const rot = seen.get(WING_SLOTS5[s].join(','));
      if (!rot) throw new Error('wing slot unreachable');
      row.push(rot);
    }
    table.push(row);
  }
  return table;
})();

/** Colour face index shown on `faceIndex` by home wing `h` in slot `s`, or -1. */
function wingColorFaces(h: number, s: number): number[] {
  const home = WING_SLOTS5[h];
  const rot = WING_ROTATIONS[h][s];
  const out = new Array<number>(6).fill(-1);
  for (let colorFace = 0; colorFace < 6; colorFace++) {
    const homeNormal = FACE_NORMAL[FACES[colorFace]];
    const onPiece =
      homeNormal[0] * home[0] + homeNormal[1] * home[1] + homeNormal[2] * home[2] === N5 - 1;
    if (!onPiece) continue;
    const world = matVec(rot, homeNormal);
    for (let face = 0; face < 6; face++) {
      const n = FACE_NORMAL[FACES[face]];
      if (n[0] === world[0] && n[1] === world[1] && n[2] === world[2]) out[face] = colorFace;
    }
  }
  return out;
}

function permutationParity(perm: Int32Array): number {
  const n = perm.length;
  const visited = new Uint8Array(n);
  let parity = 0;
  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    let length = 0;
    let cur = i;
    while (!visited[cur]) {
      visited[cur] = 1;
      cur = perm[cur];
      length++;
    }
    parity ^= (length - 1) & 1;
  }
  return parity;
}

export interface WingSolution5 {
  moves: MoveN[];
  cycles: number;
}

/** Home edge group of the midge currently sitting in each geometric group. */
export function midgeGroups5(state: CubeNState): number[] {
  const pieceAt = pieceAtOrbit(state, MIDGE_SLOTS5);
  return EDGE_GROUPS5.map((group) => MIDGE_GROUP_OF_SLOT[pieceAt[group.midgeSlot]]);
}

/** True when every wing pair matches the colours of its group's midge. */
export function wingPairingValid5(state: CubeNState): boolean {
  const facelets = state.toFacelets();
  const n = state.n;
  const colorAt = (face: Face, pos: Vec3): string => {
    const f = FACES.indexOf(face);
    return facelets[f * n * n + faceletIndexOfN(face, pos, n)];
  };

  for (const group of EDGE_GROUPS5) {
    const [fa, fb] = group.faces;
    const midgePos = MIDGE_SLOTS5[group.midgeSlot];
    const wingPos = group.wingSlots.map((slot) => WING_SLOTS5[slot]);
    for (const face of [fa, fb]) {
      const target = colorAt(face, midgePos);
      for (const pos of wingPos) {
        if (colorAt(face, pos) !== target) return false;
      }
    }
  }
  return true;
}

export interface WingPlan5 {
  /** targetPiece[slot] = home wing slot index that belongs in `slot`. */
  targetPiece: number[];
  /** Relative permutation from current slots to target slots. */
  relative: Int32Array;
  /** True when the forced target differs by an odd (unreachable by 3-cycles) permutation. */
  oddParity: boolean;
}

/**
 * Computes the unique colour-correct pairing target for every edge group.
 *
 * Matching the midge's actual sticker orientation leaves exactly one valid
 * order for each group's two wings; the relative permutation can be odd, in
 * which case a parity-adjusting move is needed before 3-cycle sorting.
 */
export function planWings5(state: CubeNState): WingPlan5 {
  const facelets = state.toFacelets();
  const n = state.n;
  const colorAt = (face: Face, pos: Vec3): number => {
    const f = FACES.indexOf(face);
    return FACES.indexOf(facelets[f * n * n + faceletIndexOfN(face, pos, n)] as Face);
  };

  const pieceAt = pieceAtOrbit(state, WING_SLOTS5);
  const targetPiece: number[] = new Array(WING_SLOTS5.length).fill(-1);

  for (const group of EDGE_GROUPS5) {
    const midgePos = MIDGE_SLOTS5[group.midgeSlot];
    const midgeColors = group.faces.map((face) => colorAt(face, midgePos));

    // Find the midge's home edge group from its position.
    const midgeCubie = state.cubies.find(
      (c) => c.pos.join(',') === midgePos.join(','),
    );
    if (!midgeCubie) throw new Error('5x5 wing solver: midge missing');
    const midgeHomeSlot = MIDGE_SLOTS5.findIndex(
      (p) => p.join(',') === midgeCubie.home.join(','),
    );
    const targetGroup = EDGE_GROUPS5.findIndex((g) => g.midgeSlot === midgeHomeSlot);
    if (targetGroup < 0) throw new Error('5x5 wing solver: midge group missing');
    const sourceSlots = EDGE_GROUPS5[targetGroup].wingSlots;
    const faceIdx = group.faces.map((f) => FACES.indexOf(f));

    let chosen = -1;
    for (const order of [0, 1]) {
      let ok = true;
      for (let k = 0; k < 2; k++) {
        const home = sourceSlots[order ? 1 - k : k];
        const slot = group.wingSlots[k];
        const colors = wingColorFaces(home, slot);
        if (colors[faceIdx[0]] !== midgeColors[0] || colors[faceIdx[1]] !== midgeColors[1]) {
          ok = false;
        }
      }
      if (ok) {
        chosen = order;
        break;
      }
    }
    if (chosen < 0) throw new Error('5x5 wing solver: no orientation match');

    targetPiece[group.wingSlots[0]] = sourceSlots[chosen ? 1 : 0];
    targetPiece[group.wingSlots[1]] = sourceSlots[chosen ? 0 : 1];
  }

  const targetSlotOf = new Array<number>(WING_SLOTS5.length);
  for (let slot = 0; slot < targetPiece.length; slot++) targetSlotOf[targetPiece[slot]] = slot;
  const relative = new Int32Array(WING_SLOTS5.length);
  for (let slot = 0; slot < WING_SLOTS5.length; slot++) {
    relative[slot] = targetSlotOf[pieceAt[slot]];
  }

  return { targetPiece, relative, oddParity: permutationParity(relative) !== 0 };
}

export function solveWings5(input: CubeNState): WingSolution5 {
  const work = input.clone();
  const singles = wingSingles5();
  const moves: MoveN[] = [];
  let cycles = 0;

  const plan = planWings5(work);
  if (plan.oddParity) {
    throw new Error('5x5 wing solver: odd wing permutation (parity adjustment required)');
  }
  const targetSlotOf = new Array<number>(WING_SLOTS5.length);
  for (let slot = 0; slot < plan.targetPiece.length; slot++) {
    targetSlotOf[plan.targetPiece[slot]] = slot;
  }

  const q = new Int32Array(SLOT_COUNT);

  for (let iter = 0; iter < 80; iter++) {
    const pieceAt = pieceAtOrbit(work, WING_SLOTS5);
    let wrong = 0;
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      q[slot] = targetSlotOf[pieceAt[slot]];
      if (q[slot] !== slot) wrong++;
    }
    if (wrong === 0) break;

    let bestA = -1;
    let bestB = -1;
    let bestC = -1;
    let bestScore = -Infinity;
    let bestCost = 0;

    for (let a = 0; a < SLOT_COUNT; a++) {
      const qa = q[a];
      const beforeA = qa === a ? 1 : 0;
      for (let b = 0; b < SLOT_COUNT; b++) {
        if (b === a) continue;
        const qb = q[b];
        const afterB = qa === b ? 1 : 0;
        const beforeB = qb === b ? 1 : 0;
        for (let c = 0; c < SLOT_COUNT; c++) {
          if (c === a || c === b) continue;
          const qc = q[c];
          const before = beforeA + beforeB + (qc === c ? 1 : 0);
          // Movement a→b, b→c, c→a: new q[b]=q[a], new q[c]=q[b], new q[a]=q[c].
          const after = afterB + (qb === c ? 1 : 0) + (qc === a ? 1 : 0);
          const gain = after - before;
          if (gain <= 0) continue;
          const cost = singles.length(a, b, c);
          const score = gain * 10 - cost;
          if (score > bestScore || (score === bestScore && cost < bestCost)) {
            bestA = a;
            bestB = b;
            bestC = c;
            bestScore = score;
            bestCost = cost;
          }
        }
      }
    }

    if (bestA < 0) throw new Error('5x5 wing solver: no improving 3-cycle found');
    const macro = singles.macro(bestA, bestB, bestC);
    for (const move of macro) {
      work.applyMove(move);
      moves.push(move);
    }
    cycles++;
  }

  const finalAt = pieceAtOrbit(work, WING_SLOTS5);
  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    if (targetSlotOf[finalAt[slot]] !== slot) throw new Error('5x5 wing solver: target not reached');
  }
  if (!wingPairingValid5(work)) throw new Error('5x5 wing solver: pairing check failed');
  return { moves, cycles };
}
