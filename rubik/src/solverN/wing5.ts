/**
 * 5x5 翼棱配对求解器。
 *
 * 翼棱构成一个 24 槽位的轨道（每个棱组两个）；中棱（midge）构成另一个
 * 独立的 12 槽位轨道，行为类似 3x3 的棱块。基础公式与 4x4 求解器相同，
 * 都是保持中心和中棱不动的三循环，用 setup 序列共轭后仍保持这些不变量。
 *
 * 目标：每个棱组的两个翼棱槽必须放着颜色对与该组当前中棱匹配的两个翼棱
 * 块，这样三个块就作为一个整体充当 3x3 的棱（"tredge"）。贪心步骤枚举
 * 所有有序三元组，选出能以最少的化简后步数把最多翼棱放入目标槽位的
 * 三循环。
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
 * 对每个（归位槽，目标槽）对，记录翼棱块获得的旋转。
 * 翼棱朝向由归位位置和当前位置决定（纯置换），因此这张表足以预测任意面上
 * 的贴纸颜色。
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

/** 归位翼棱 `h` 位于槽 `s` 时，在 `faceIndex` 上显示的颜色索引（面索引），没有则为 -1。 */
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

/** 每个几何棱组中当前中棱的归位棱组。 */
export function midgeGroups5(state: CubeNState): number[] {
  const pieceAt = pieceAtOrbit(state, MIDGE_SLOTS5);
  return EDGE_GROUPS5.map((group) => MIDGE_GROUP_OF_SLOT[pieceAt[group.midgeSlot]]);
}

/** 当每一对翼棱的颜色都与其所在组的中棱匹配时返回 true。 */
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
  /** targetPiece[slot] = 应放入 `slot` 的归位翼棱槽索引。 */
  targetPiece: number[];
  /** 从当前槽位到目标槽位的相对置换。 */
  relative: Int32Array;
  /** 当被迫的目标相差一个奇置换（无法通过三循环到达）时为 true。 */
  oddParity: boolean;
}

/**
 * 为每个棱组计算唯一的颜色正确配对目标。
 *
 * 匹配中棱实际的贴纸朝向会给每个组的两个翼棱留下恰好一种有效顺序；
 * 相对置换可能是奇置换，这时在按三循环排序之前需要先做一次调整奇偶性的
 * 转动。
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

    // 根据中棱的位置找出它的归位棱组。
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
          // 移动 a→b、b→c、c→a：新 q[b]=q[a]，新 q[c]=q[b]，新 q[a]=q[c]。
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
