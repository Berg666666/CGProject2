/**
 * Layer-by-layer ("beginner") solver.
 *
 * Stages run in the order a person would solve the cube:
 *   1. cross on D            2. D-layer corners        3. middle-layer edges
 *   4. last-layer edge orientation                    5. last-layer corners oriented
 *   6. last-layer corner permutation                  7. last-layer edge permutation
 *
 * Stages 1-2 use a small depth-first search per piece: the piece is dropped in
 * while everything already solved is guarded by the goal predicate, so the
 * result is correct by construction rather than by a hand-transcribed case
 * table. Stage 3 uses the two standard insert algorithms, which act on the
 * first two layers only. Stages 4-7 search over whole algorithms plus U
 * alignment, which keeps the last layer honest without a 50-case lookup.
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

/** Edge slot indices: UR UF UL UB DR DF DL DB FR FL BL BR. */
const CROSS_EDGES = [5, 4, 6, 7]; // DF, DR, DL, DB
/** Corner slot indices: URF UFL ULB UBR DFR DLF DBL DRB. */
const D_CORNERS = [4, 5, 6, 7];
/** Middle-layer edge slot indices: FR FL BL BR. */
const MIDDLE_EDGES = [8, 9, 10, 11];

const ALL_MOVES = MOVE_LIST.map((_, i) => i);

/**
 * Rotation about +y by 90°: F -> R -> B -> L -> F, also the clockwise neighbour
 * of each side face seen from above. Used both by `rotY` (renaming faces) and
 * by the middle-edge insert choice, so the two can never disagree.
 */
const ROT_Y: Record<Face, Face> = { F: 'R', R: 'B', B: 'L', L: 'F', U: 'U', D: 'D' };
const SIDE_ORDER: readonly Face[] = ['F', 'R', 'B', 'L'];

const INSERT_RIGHT = "U R U' R' U' F' U F";
const INSERT_LEFT = "U' L' U L U F U' F'";

/** Pops whatever sits in the DFR slot up to UFL. */
const CORNER_POP = "R U R'";

/** Turn count about +y that maps the DFR slot to each D-corner slot. */
const CORNER_ROTATION: Record<number, number> = { 4: 0, 7: 1, 6: 2, 5: 3 };

/**
 * Candidate corner inserts, expressed for the DFR slot. The search picks the
 * one matching the piece's orientation, so no case table is needed.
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
 * Merges consecutive turns of the same face. The resulting sequence has the
 * same effect and is easier to read.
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

/** Parses notation straight to move indices. */
function toIndices(text: string): number[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  return tokens.map((token) => {
    const face = token[0] as Face;
    const suffix = token.slice(1);
    const turns: 1 | 2 | 3 = suffix.startsWith('2') ? 2 : suffix === "'" ? 3 : 1;
    return indexOfMove(face, turns);
  });
}

/** Renames faces under a rotation about +y; rotations keep turn directions. */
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

    // Two turns of the same face in a row collapse into one; merging them keeps
    // the result identical while removing obvious noise like "U U".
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

    // Lift the piece out of the D layer first; the pop algorithm only touches
    // the slot being cleared and the U layer.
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

    // A piece stuck in a middle slot has to be pushed up first; the insert
    // algorithm always sends the slot's occupant to the U layer.
    let slot = cube.edgeSlot(piece);
    if (slot >= 8) {
      const [a] = middleSlotFaces(slot);
      apply(RIGHT_INSERTS[sideIndex(a)]);
      slot = cube.edgeSlot(piece);
    }

    if (slot > 3) throw new SolveError(`middle edge ${piece} did not reach the U layer`, '中层棱块');

    // Rotate U until the piece's side sticker matches the face it sits on.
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

/** Faces flanking a middle-layer slot, in clockwise order. */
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
