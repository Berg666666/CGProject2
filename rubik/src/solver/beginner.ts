/**
 * 逐层法（“入门法”）求解器。
 *
 * 各阶段按人还原魔方的顺序执行：
 *   1. 底面十字          2. 底面角块            3. 中层棱块
 *   4. 顶层棱块翻色      5. 顶层角块翻色
 *   6. 顶层角块归位      7. 顶层棱块归位
 *
 * 第 1～2 阶段对每个块做一次小规模深度优先搜索：把该块放进去，同时用目标谓词
 * 保证已完成的部分不被破坏，因此结果由构造方式保证正确，而不依赖手抄的公式表。
 * 第 3 阶段使用两条标准插入公式，它们只作用于前两层。第 4～7 阶段在整条公式
 * 加上 U 层对齐的范围内搜索，从而无需 50 种情况的查表也能正确处理顶层。
 */
import { type Face, type Move, CubeState } from '../cube/CubeState.ts';
import {
  FastCube,
  MOVE_LIST,
  moveIndex,
} from './fastCube.ts';
import { searchFast, searchMacros, type Macro } from './searchFast.ts';

export interface StageRecord {
  name: string;
  moves: number;
  elapsedMs: number;
}

export interface Solution {
  moves: Move[];
  solver: 'layer-by-layer';
  stages: StageRecord[];
}

export class SolveError extends Error {
  readonly stage: string;

  constructor(message: string, stage: string) {
    super(message);
    this.name = 'SolveError';
    this.stage = stage;
  }
}

/** 棱块槽位索引：UR UF UL UB DR DF DL DB FR FL BL BR。 */
const CROSS_EDGES = [5, 4, 6, 7]; // 底十字棱块槽位：DF、DR、DL、DB
/** 角块槽位索引：URF UFL ULB UBR DFR DLF DBL DRB。 */
const D_CORNERS = [4, 5, 6, 7];
/** 中层棱块槽位索引：FR FL BL BR。 */
const MIDDLE_EDGES = [8, 9, 10, 11];

const ALL_MOVES = MOVE_LIST.map((_, i) => i);

/**
 * 绕 +y 轴旋转 90°：F -> R -> B -> L -> F，同时也是从上方看每个侧面顺时针方向
 * 的下一个面。`rotY`（重命名各面）和中层棱块插入方向的选择都会用到它，因此
 * 二者绝不会不一致。
 */
const ROT_Y: Record<Face, Face> = { F: 'R', R: 'B', B: 'L', L: 'F', U: 'U', D: 'D' };
const SIDE_ORDER: readonly Face[] = ['F', 'R', 'B', 'L'];

const INSERT_RIGHT = "U R U' R' U' F' U F";
const INSERT_LEFT = "U' L' U L U F U' F'";

/** 将 DFR 槽位中的任意块弹出到 UFL。 */
const CORNER_POP = "R U R'";

/** 将 DFR 槽位映射到每个底层角块槽位所需的绕 +y 转数。 */
const CORNER_ROTATION: Record<number, number> = { 4: 0, 7: 1, 6: 2, 5: 3 };

/**
 * 候选角块插入公式，均以 DFR 槽位为基准表述。搜索会选择与角块朝向匹配的
 * 那一条，因此无需情况表。
 */
const CORNER_INSERTS = [
  "R U R'",
  "R U2 R' U' R U R'",
  "R U R' U'",
  "R U' R'",
  "F' U' F",
  "F' U2 F U F' U' F",
  "F' U' F U",
  "F U F'",
];

const LL_CROSS = "F R U R' U' F'";
const LL_SUNE = "R U R' U R U2 R'";
const LL_CORNER_PERM = "R' F R' B2 R F' R' B2 R2";
const LL_EDGE_PERM = "R U' R U R U R U' R' U' R2";

function indexOfMove(face: Face, turns: 1 | 2 | 3): number {
  return moveIndex(face, turns);
}

/**
 * 合并同一面的连续转动。结果序列效果相同，也更易读。
 */
function simplifyIndices(indices: readonly number[]): number[] {
  const out: number[] = [];

  for (const index of indices) {
    const move = MOVE_LIST[index];
    const lastIndex = out[out.length - 1];
    const last = lastIndex === undefined ? null : MOVE_LIST[lastIndex];

    if (last && last.face === move.face) {
      const turns = (last.turns + move.turns) % 4;
      out.pop();
      if (turns !== 0) out.push(indexOfMove(move.face, turns as 1 | 2 | 3));
    } else {
      out.push(index);
    }
  }

  return out;
}

/** 将转动记号直接解析为转动索引。 */
function toIndices(text: string): number[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  return tokens.map((token) => {
    const face = token[0] as Face;
    const suffix = token.slice(1);
    const turns: 1 | 2 | 3 = suffix.startsWith('2') ? 2 : suffix === "'" ? 3 : 1;
    return indexOfMove(face, turns);
  });
}

/** 在绕 +y 旋转下重命名各面；旋转不会改变转动方向。 */
function rotY(indices: readonly number[], times: number): number[] {
  let map: Record<Face, Face> = { F: 'F', R: 'R', B: 'B', L: 'L', U: 'U', D: 'D' };
  for (let i = 0; i < times; i++) {
    const next = {} as Record<Face, Face>;
    for (const face of ['U', 'D', 'F', 'R', 'B', 'L'] as Face[]) next[face] = map[ROT_Y[face]];
    map = next;
  }

  return indices.map((index) => {
    const move = MOVE_LIST[index];
    return indexOfMove(map[move.face], move.turns);
  });
}

function sideIndex(face: Face): number {
  return SIDE_ORDER.indexOf(face);
}

const RIGHT_INSERTS = SIDE_ORDER.map((_, k) => rotY(toIndices(INSERT_RIGHT), k));
const LEFT_INSERTS = SIDE_ORDER.map((_, k) => rotY(toIndices(INSERT_LEFT), k));

export function solveLayerByLayer(state: CubeState): Solution {
  const cube = FastCube.from(state);
  const moves: number[] = [];
  const stages: StageRecord[] = [];

  const apply = (indices: readonly number[]) => {
    for (const index of indices) {
      cube.applyMove(index);
      moves.push(index);
    }
  };

  const stage = (name: string, body: () => void) => {
    const before = moves.length;
    const started = performance.now();
    body();

    // 同一面连续转两次会合并为一次；合并后结果完全相同，同时去掉 "U U"
    // 这类明显冗余。
    const simplified = simplifyIndices(moves.slice(before));
    moves.length = before;
    moves.push(...simplified);

    stages.push({ name, moves: simplified.length, elapsedMs: performance.now() - started });
  };

  stage('底面十字', () => solveCross(cube, apply));
  stage('底面角块', () => solveBottomCorners(cube, apply));
  stage('中层棱块', () => solveMiddleEdges(cube, apply));
  stage('顶层棱块翻色', () => solveLastLayerEdgesOriented(cube, apply));
  stage('顶层角块翻色', () => solveLastLayerCornersOriented(cube, apply));
  stage('顶层角块归位', () => solveLastLayerCornersPlaced(cube, apply));
  stage('顶层棱块归位', () => solveLastLayerSolved(cube, apply));

  if (!cube.isSolved()) {
    throw new SolveError('solver finished but the cube is not solved', 'final check');
  }

  return {
    moves: moves.map((index) => MOVE_LIST[index]),
    solver: 'layer-by-layer',
    stages,
  };
}

type Apply = (indices: readonly number[]) => void;

function solveCross(cube: FastCube, apply: Apply): void {
  const solved: number[] = [];

  for (const slot of CROSS_EDGES) {
    const sequence = searchFast(
      cube,
      (c) => c.edgeSolved(slot) && solved.every((done) => c.edgeSolved(done)),
      ALL_MOVES,
      6,
    );

    if (!sequence) throw new SolveError(`cannot place cross edge ${slot}`, '底面十字');

    apply(sequence);
    solved.push(slot);
  }
}

function solveBottomCorners(cube: FastCube, apply: Apply): void {
  const placed: number[] = [];

  for (const slot of D_CORNERS) {
    if (cube.cornerSolved(slot)) {
      placed.push(slot);
      continue;
    }

    // 先把该块从底层提出来；弹出公式只影响待清空的槽位和顶层。
    const current = cube.cornerSlot(slot);
    if (current >= 4) {
      apply(rotY(toIndices(CORNER_POP), CORNER_ROTATION[current]));
    }

    if (cube.cornerSlot(slot) >= 4) {
      throw new SolveError(
        `corner ${slot} could not be lifted out (was at ${current}, now ${cube.cornerSlot(slot)})`,
        '底面角块',
      );
    }

    const goal = (c: FastCube) =>
      c.cornerSolved(slot) &&
      CROSS_EDGES.every((edge) => c.edgeSolved(edge)) &&
      placed.every((done) => c.cornerSolved(done));

    const k = CORNER_ROTATION[slot];
    const macros: Macro[] = [
      { moves: [indexOfMove('U', 1)], isAuf: true },
      { moves: [indexOfMove('U', 2)], isAuf: true },
      { moves: [indexOfMove('U', 3)], isAuf: true },
      ...CORNER_INSERTS.map((text) => ({ moves: rotY(toIndices(text), k), isAuf: false })),
    ];

    let result = searchMacros(cube, goal, macros, 3);
    if (!result) result = searchMacros(cube, goal, macros, 4);
    if (!result) throw new SolveError(`cannot place corner ${slot}`, '底面角块');

    apply(result.moves);
    placed.push(slot);
  }
}

function solveMiddleEdges(cube: FastCube, apply: Apply): void {
  for (const piece of MIDDLE_EDGES) {
    if (cube.edgeSolved(piece)) continue;

    // 卡在中层槽位里的块必须先推上去；插入公式总会把该槽位原有的块送到顶层。
    let slot = cube.edgeSlot(piece);
    if (slot >= 8) {
      const [a] = middleSlotFaces(slot);
      apply(RIGHT_INSERTS[sideIndex(a)]);
      slot = cube.edgeSlot(piece);
    }

    if (slot > 3) throw new SolveError(`middle edge ${piece} did not reach the U layer`, '中层棱块');

    // 转动 U 层，直到该块的侧面贴纸与其所在的面一致。
    let aligned = false;
    for (let k = 0; k < 4 && !aligned; k++) {
      const trial = cube.clone();
      for (let i = 0; i < k; i++) trial.applyMove(indexOfMove('U', 1));

      const at = trial.edgeSlot(piece);
      const face = sideFaceOfUSlot(at);
      if (face && trial.edgeColorAt(at, 1) === face) {
        for (let i = 0; i < k; i++) apply([indexOfMove('U', 1)]);
        aligned = true;
      }
    }

    if (!aligned) throw new SolveError(`cannot align middle edge ${piece}`, '中层棱块');

    const at = cube.edgeSlot(piece);
    const matched = sideFaceOfUSlot(at)!;
    const other = cube.edgeColorAt(at, 0);
    const insert = ROT_Y[matched] === other
      ? RIGHT_INSERTS[sideIndex(matched)]
      : LEFT_INSERTS[sideIndex(matched)];

    apply(insert);

    if (!cube.edgeSolved(piece)) throw new SolveError(`insert failed for ${piece}`, '中层棱块');
  }
}

/** 中层槽位两侧相邻的面，按顺时针顺序排列。 */
function middleSlotFaces(slot: number): [Face, Face] {
  switch (slot) {
    case 8:
      return ['F', 'R'];
    case 9:
      return ['L', 'F'];
    case 10:
      return ['B', 'L'];
    case 11:
      return ['R', 'B'];
    default:
      throw new Error(`not a middle slot: ${slot}`);
  }
}

function sideFaceOfUSlot(slot: number): Face | null {
  switch (slot) {
    case 0:
      return 'R';
    case 1:
      return 'F';
    case 2:
      return 'L';
    case 3:
      return 'B';
    default:
      return null;
  }
}

function solveLastLayerEdgesOriented(cube: FastCube, apply: Apply): void {
  const macros: Macro[] = [
    { moves: [indexOfMove('U', 1)], isAuf: true },
    { moves: [indexOfMove('U', 2)], isAuf: true },
    { moves: [indexOfMove('U', 3)], isAuf: true },
    { moves: toIndices(LL_CROSS), isAuf: false },
  ];

  const result = searchMacros(cube, (c) => [0, 1, 2, 3].every((s) => c.eo[s] === 0), macros, 8);
  if (!result) throw new SolveError('cannot orient top edges', '顶层棱块翻色');
  apply(result.moves);
}

function solveLastLayerCornersOriented(cube: FastCube, apply: Apply): void {
  const macros: Macro[] = [
    { moves: [indexOfMove('U', 1)], isAuf: true },
    { moves: [indexOfMove('U', 2)], isAuf: true },
    { moves: [indexOfMove('U', 3)], isAuf: true },
    { moves: toIndices(LL_SUNE), isAuf: false },
  ];

  const result = searchMacros(cube, (c) => [0, 1, 2, 3].every((s) => c.co[s] === 0), macros, 10);
  if (!result) throw new SolveError('cannot orient top corners', '顶层角块翻色');
  apply(result.moves);
}

function solveLastLayerCornersPlaced(cube: FastCube, apply: Apply): void {
  const macros: Macro[] = [
    { moves: [indexOfMove('U', 1)], isAuf: true },
    { moves: [indexOfMove('U', 2)], isAuf: true },
    { moves: [indexOfMove('U', 3)], isAuf: true },
    { moves: toIndices(LL_CORNER_PERM), isAuf: false },
  ];

  const result = searchMacros(cube, (c) => [0, 1, 2, 3].every((s) => c.cp[s] === s), macros, 8);
  if (!result) throw new SolveError('cannot permute top corners', '顶层角块归位');
  apply(result.moves);
}

function solveLastLayerSolved(cube: FastCube, apply: Apply): void {
  const macros: Macro[] = [
    { moves: [indexOfMove('U', 1)], isAuf: true },
    { moves: [indexOfMove('U', 2)], isAuf: true },
    { moves: [indexOfMove('U', 3)], isAuf: true },
    { moves: toIndices(LL_EDGE_PERM), isAuf: false },
  ];

  const result = searchMacros(cube, (c) => c.isSolved(), macros, 8);
  if (!result) throw new SolveError('cannot permute top edges', '顶层棱块归位');
  apply(result.moves);
}
