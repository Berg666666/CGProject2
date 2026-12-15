/**
 * Self-check for the 4x4 cube model and solver.
 */
import {
  Cube4State,
  SOLVED_FACELETS_4,
  formatMoves4,
  parseMove4,
  parseMoves4,
  type Move4,
} from '../src/cube4/Cube4State.ts';
import { FACES } from '../src/cube/CubeState.ts';
import { CENTER_BASE_MACRO, solveCenters4 } from '../src/solver4/centerSolver.ts';
import { cycleTripleOf } from '../src/solver4/tripleTable.ts';
import { solveWings4, wingMacroIsCenterSafe, wingPairingSolved } from '../src/solver4/wingSolver.ts';
import { solve4 } from '../src/solver4/solve4.ts';
import { centerColorsAt, centerFaceOfSlot, pieceAtSlots } from '../src/solver4/slots4.ts';

let failures = 0;
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const AXIS_OF_FACE: Record<string, number> = { U: 0, D: 0, R: 1, L: 1, F: 2, B: 2 };

function randomScramble4(length = 40, random = Math.random): Move4[] {
  const slices = ['outer', 'wide', 'inner'] as const;
  const moves: Move4[] = [];
  let previousAxis = -1;
  for (let i = 0; i < length; i++) {
    let face = FACES[Math.floor(random() * FACES.length)];
    let tries = 0;
    while (AXIS_OF_FACE[face] === previousAxis && tries++ < 20) {
      face = FACES[Math.floor(random() * FACES.length)];
    }
    previousAxis = AXIS_OF_FACE[face];
    const slice = slices[Math.floor(random() * slices.length)];
    const turns = (1 + Math.floor(random() * 3)) as 1 | 2 | 3;
    moves.push({ face, slice, turns });
  }
  return moves;
}

console.log('\n[1] 4x4 solved state');
{
  const state = new Cube4State();
  check('56 cubies', state.cubies.length === 56, String(state.cubies.length));
  check('24 wings / 24 centres / 8 corners', [1, 2, 3].every((k) => pieceAtSlots(state, k as 1 | 2 | 3).length === (k === 3 ? 8 : 24)));
  check('solved facelets', state.toFacelets() === SOLVED_FACELETS_4);
  check('isSolved', state.isSolved());
}

console.log('\n[2] move notation round-trip');
{
  const text = "R U2 F' Rw 2L' 2U2";
  check('format(parse) stable', formatMoves4(parseMoves4(text)) === text);
  check('parse rejects bad token', (() => {
    try {
      parseMove4('Xx');
      return false;
    } catch {
      return true;
    }
  })());
}

console.log('\n[3] each move has order dividing 4');
{
  let bad = 0;
  for (const face of FACES) {
    for (const slice of ['outer', 'inner', 'wide'] as const) {
      for (const turns of [1, 2, 3] as const) {
        const state = new Cube4State();
        const move: Move4 = { face, slice, turns };
        const times = turns === 2 ? 2 : 4;
        for (let i = 0; i < times; i++) state.applyMove(move);
        if (!state.isSolved()) bad++;
      }
    }
  }
  check('every move returns to solved after its order', bad === 0, `${bad} bad`);
}

console.log('\n[4] base macros');
{
  check('centre macro is a single 3-cycle', cycleTripleOf(CENTER_BASE_MACRO, 1).length === 3);
  check('wing macro fixes centres pointwise and is a 3-cycle', wingMacroIsCenterSafe());
}

console.log('\n[5] stage solver sanity over 20 random states');
{
  let centerOk = 0;
  let wingOk = 0;
  for (let t = 0; t < 20; t++) {
    const state = new Cube4State();
    state.applyMoves(randomScramble4(40));
    const c = solveCenters4(state);
    const afterCenters = state.clone();
    afterCenters.applyMoves(c.moves);
    const colors = centerColorsAt(afterCenters);
    if (colors.every((col, i) => col === centerFaceOfSlot(i))) centerOk++;
    const w = solveWings4(afterCenters);
    const afterWings = afterCenters.clone();
    afterWings.applyMoves(w.moves);
    if (wingPairingSolved(afterWings)) wingOk++;
  }
  check('centres solved in 20/20', centerOk === 20, `${centerOk}/20`);
  check('wings paired in 20/20', wingOk === 20, `${wingOk}/20`);
}

console.log('\n[6] full solve over random states');
{
  const samples = 8;
  let solved = 0;
  let totalMoves = 0;
  let maxMoves = 0;
  let ollCount = 0;
  let pllCount = 0;
  let maxMs = 0;
  for (let t = 0; t < samples; t++) {
    const scramble = randomScramble4(40);
    const state = new Cube4State();
    state.applyMoves(scramble);
    try {
      const result = solve4(state);
      const replay = state.clone();
      replay.applyMoves(result.moves);
      if (replay.isSolved()) solved++;
      totalMoves += result.moves.length;
      maxMoves = Math.max(maxMoves, result.moves.length);
      maxMs = Math.max(maxMs, result.elapsedMs);
      if (result.ollParity) ollCount++;
      if (result.pllParity) pllCount++;
      console.log(
        `  sample ${t}: ${result.moves.length} moves (${result.stages.map((s) => `${s.name}:${s.moves}`).join(', ')}) ` +
          `oll=${result.ollParity} pll=${result.pllParity} ${result.elapsedMs.toFixed(0)}ms`,
      );
    } catch (error) {
      console.log(`  sample ${t} FAILED: ${(error as Error).message}`);
    }
  }
  check(`all ${samples} solves verified`, solved === samples, `${solved}/${samples}`);
  console.log(
    `  avg moves ${(totalMoves / samples).toFixed(0)}, max ${maxMoves}, oll ${ollCount}, pll ${pllCount}, max ${maxMs.toFixed(0)}ms`,
  );
}

if (failures > 0) {
  console.log(`\n${failures} 4x4 CHECK(S) FAILED`);
  process.exit(1);
}
console.log('\nALL 4x4 CHECKS PASSED');
