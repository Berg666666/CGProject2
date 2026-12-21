/**
 * 4x4 翼棱配对求解器。
 *
 * 翼棱（wing）小块的朝向由其归位槽与当前槽唯一确定，因此翼棱状态只是
 * 24 块上的一个纯置换。本阶段的目标不是把翼棱还原到精确的归位槽（那是
 * 3x3 阶段的任务），而是将它们配对：每条棱的两个翼棱必须位于该棱的两个
 * 翼棱槽中，顺序不限。把十二种颜色对分配到十二个棱组上的任意一种分配
 * 都是有效的降阶——3x3 收尾会置换得到的合并棱（dedge），而现有的奇偶
 * 修正负责处理两种非法情形。
 *
 * 基础公式是翼棱槽上的一个三循环（3-cycle），同时逐点固定所有中心位置，
 * 因此任意 setup 序列都能共轭它，从而在保持已还原中心不动的前提下循环
 * 任意三个翼棱槽。贪心步骤枚举所有有序三元组，选出能以最少的化简后步数
 * 最大化已配对棱组数量的那个。
 */
import { Cube4State, parseMoves4, type Move4 } from '../cube4/Cube4State.ts';
import { createSimplifiedCycleCache, type SimplifiedCycleTable } from '../cube/macroCache.ts';
import {
  EDGE_GROUPS,
  WING_SLOTS,
  centerPointwiseIdentity,
  colorOnFace,
  pieceAtSlots,
} from './slots4.ts';
import { buildTripleSetupTable, cycleTripleOf, type TripleSetupTable } from './tripleTable.ts';
import { simplifyMoves4 } from './simplify4.ts';

/**
 * 在翼棱上逐点固定中心的最短单三循环（9 步），它是通过在中心安全的
 * 6 支撑公式中搜索乘积为三循环的两两组合得到的。
 */
export const WING_BASE_MACRO: readonly Move4[] = parseMoves4(
  "2R U R U' 2R U R' U' 2R2",
);

const SLOT_COUNT = 24;

let table: TripleSetupTable | null = null;

export function wingSetupTable(): TripleSetupTable {
  if (!table) table = buildTripleSetupTable(2, WING_BASE_MACRO);
  return table;
}

let singleCache: SimplifiedCycleTable<Move4> | null = null;

function wingSingles(): SimplifiedCycleTable<Move4> {
  if (!singleCache) singleCache = createSimplifiedCycleCache(wingSetupTable(), simplifyMoves4);
  return singleCache;
}

export interface WingSolution {
  moves: Move4[];
  cycles: number;
}

const GROUP_OF_SLOT: readonly number[] = (() => {
  const map = new Array<number>(SLOT_COUNT).fill(-1);
  EDGE_GROUPS.forEach((group, index) => {
    map[group.slots[0]] = index;
    map[group.slots[1]] = index;
  });
  return map;
})();

const GROUP_SLOTS: readonly (readonly [number, number])[] = EDGE_GROUPS.map(
  (group) => group.slots,
);

/**
 * 物理意义上的配对：每条棱的两个翼棱槽都已对齐（每个面上两格显示相同的
 * 颜色），无论它们携带的是哪条棱的颜色。奇偶算法可能把已配对的合并棱
 * 移到别的槽位，因此这是必须在奇偶算法之后依然保持的不变量。
 */
export function wingPairingValid(state: Cube4State): boolean {
  for (const group of EDGE_GROUPS) {
    const [fa, fb] = group.faces;
    const [pa, pb] = group.slots.map((slot) => WING_SLOTS[slot]);
    const a0 = colorOnFace(state, fa, pa);
    const b0 = colorOnFace(state, fb, pa);
    const a1 = colorOnFace(state, fa, pb);
    const b1 = colorOnFace(state, fb, pb);
    if (a0 !== a1 || b0 !== b1) return false;
  }
  return true;
}

/** 已配对的组：某组两个槽位中的翼棱都来自同一个归位组。 */
function pairedFlags(pieceAt: Int32Array): Uint8Array {
  const flags = new Uint8Array(EDGE_GROUPS.length);
  for (let g = 0; g < EDGE_GROUPS.length; g++) {
    const [a, b] = GROUP_SLOTS[g];
    if (GROUP_OF_SLOT[pieceAt[a]] === GROUP_OF_SLOT[pieceAt[b]]) flags[g] = 1;
  }
  return flags;
}

/**
 * 在发生 a→b、b→c、c→a 的移动之后（a 处的新块 = 原来的 c，b 处 = 原来的 a，
 * c 处 = 原来的 b），棱组 `g` 配对状态的变化量。
 */
function pairedDelta(
  g: number,
  a: number,
  b: number,
  c: number,
  pa: number,
  pb: number,
  pc: number,
  pieceAt: Int32Array,
): number {
  const [x, y] = GROUP_SLOTS[g];
  const beforeX = x === a ? pa : x === b ? pb : x === c ? pc : pieceAt[x];
  const beforeY = y === a ? pa : y === b ? pb : y === c ? pc : pieceAt[y];
  const afterX = x === a ? pc : x === b ? pa : x === c ? pb : pieceAt[x];
  const afterY = y === a ? pc : y === b ? pa : y === c ? pb : pieceAt[y];
  const before = GROUP_OF_SLOT[beforeX] === GROUP_OF_SLOT[beforeY] ? 1 : 0;
  const after = GROUP_OF_SLOT[afterX] === GROUP_OF_SLOT[afterY] ? 1 : 0;
  return after - before;
}

export function solveWings4(input: Cube4State): WingSolution {
  const singles = wingSingles();
  const work = input.clone();
  const moves: Move4[] = [];
  let cycles = 0;

  for (let iter = 0; iter < 80; iter++) {
    const pieceAt = pieceAtSlots(work, 2);
    const paired = pairedFlags(pieceAt);
    let pairedCount = 0;
    for (let g = 0; g < paired.length; g++) pairedCount += paired[g];
    if (pairedCount === EDGE_GROUPS.length) break;

    let bestA = -1;
    let bestB = -1;
    let bestC = -1;
    let bestScore = -Infinity;
    let bestCost = 0;

    for (let a = 0; a < SLOT_COUNT; a++) {
      const pa = pieceAt[a];
      for (let b = 0; b < SLOT_COUNT; b++) {
        if (b === a) continue;
        const pb = pieceAt[b];
        for (let c = 0; c < SLOT_COUNT; c++) {
          if (c === a || c === b) continue;
          const pc = pieceAt[c];
          // 小块移动 a→b、b→c、c→a：newPieceAt[b] = old[a]，依此类推。
          // 只有被 a、b 或 c 触及的棱组才会发生变化。
          const gx = GROUP_OF_SLOT[a];
          const gy = GROUP_OF_SLOT[b];
          const gz = GROUP_OF_SLOT[c];
          let gain = pairedDelta(gx, a, b, c, pa, pb, pc, pieceAt);
          if (gy !== gx) gain += pairedDelta(gy, a, b, c, pa, pb, pc, pieceAt);
          if (gz !== gx && gz !== gy) gain += pairedDelta(gz, a, b, c, pa, pb, pc, pieceAt);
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

    if (bestA < 0) throw new Error('wing solver: no improving 3-cycle found');
    const macro = singles.macro(bestA, bestB, bestC);
    for (const move of macro) {
      work.applyMove(move);
      moves.push(move);
    }
    cycles++;
  }

  if (!wingPairingValid(work)) throw new Error('wing solver: pairing check failed');
  return { moves, cycles };
}

export function wingMacroIsCenterSafe(): boolean {
  return centerPointwiseIdentity(WING_BASE_MACRO) && cycleTripleOf(WING_BASE_MACRO, 2).length === 3;
}
