/**
 * Self-check for the 4x4 cube model, geometry, solver and worker client.
 */
import {
  Cube4State,
  PITCH_4,
  SOLVED_FACELETS_4,
  formatMove4,
  formatMoves4,
  homeNormals4,
  parseMove4,
  parseMoves4,
  type Move4,
} from '../src/cube4/Cube4State.ts';
import { CubeState, FACES } from '../src/cube/CubeState.ts';
import { FaceletError, fromFacelets } from '../src/cube/codec.ts';
import { FaceletErrorN, applyFaceletsN, decodeFaceletsN } from '../src/cubeN/codecN.ts';
import { CubeNState, formatMoveN, parseMoveN } from '../src/cubeN/CubeNState.ts';
import { hoverSlices4, nearestSticker4, resolveSliceTurn4 } from '../src/cube4/turnPick4.ts';
import {
  CANONICAL_HOME4,
  aoAt4,
  canonicalTransform4,
  evaluateAoAt4,
  pieceKindOf4,
} from '../src/cube4/aoField4.ts';
import { matVec, vecEquals, type Vec3 } from '../src/cube/math.ts';
import {
  CENTER_BASE_MACRO,
  CENTER_DOUBLE_MACRO,
  centerDoubleTable,
  solveCenters4,
} from '../src/solver4/centerSolver.ts';
import { solveWings4, wingMacroIsCenterSafe, wingPairingValid } from '../src/solver4/wingSolver.ts';
import { cycleTripleOf } from '../src/solver4/tripleTable.ts';
import { OLL_PARITY_MOVES, PLL_PARITY_MOVES } from '../src/solver4/parity.ts';
import { simplifyMoves4 } from '../src/solver4/simplify4.ts';
import { reducedFacelets, solve4 } from '../src/solver4/solve4.ts';
import {
  centerColorsAt,
  centerFaceOfSlot,
  centerColorsPreserved,
  pieceAtSlots,
} from '../src/solver4/slots4.ts';
import { Solver4Client } from '../src/app/solver4Client.ts';
import { mulberry32 } from './rng.ts';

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
  check(
    '24 centres / 24 wings / 8 corners',
    [1, 2, 3].every((k) => pieceAtSlots(state, k as 1 | 2 | 3).length === (k === 3 ? 8 : 24)),
  );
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
  check(
    '2R and Rw parse to distinct slices',
    parseMove4('2R').slice === 'inner' && parseMove4('Rw').slice === 'wide',
  );
  check(
    "parse rejects a half turn with a prime (Rw2' / 2R2')",
    ["Rw2'", "2R2'"].every((token) => {
      try {
        parseMove4(token);
        return false;
      } catch {
        return true;
      }
    }),
  );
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

console.log('\n[4] outer moves project onto the 3x3 move group');
{
  let mismatches = 0;
  for (const face of FACES) {
    for (const turns of [1, 2, 3] as const) {
      const state4 = new Cube4State();
      state4.applyMove({ face, slice: 'outer', turns });
      const state3 = new CubeState();
      state3.applyMove({ face, turns });
      if (reducedFacelets(state4) !== state3.toFacelets()) mismatches++;
    }
  }
  check('4x4 outer moves match the 3x3 reduced facelets', mismatches === 0, `${mismatches} bad`);
}

console.log('\n[5] base macros and parity algorithms');
{
  check('centre macro is a single 3-cycle', cycleTripleOf(CENTER_BASE_MACRO, 1).length === 3);

  const doubleState = new Cube4State();
  doubleState.applyMoves(CENTER_DOUBLE_MACRO);
  const doublePerm = pieceAtSlots(doubleState, 1);
  const doubleNext = new Int32Array(doublePerm.length);
  for (let slot = 0; slot < doublePerm.length; slot++) doubleNext[doublePerm[slot]] = slot;
  const cycleLengths: number[] = [];
  const seenSlots = new Uint8Array(doublePerm.length);
  for (let start = 0; start < doublePerm.length; start++) {
    if (doubleNext[start] === start || seenSlots[start]) continue;
    let length = 0;
    let cur = start;
    while (!seenSlots[cur]) {
      seenSlots[cur] = 1;
      length++;
      cur = doubleNext[cur];
    }
    cycleLengths.push(length);
  }
  check(
    'centre double macro is two disjoint centre 3-cycles',
    cycleLengths.length === 2 && cycleLengths.every((length) => length === 3),
    cycleLengths.join(','),
  );
  check(
    'centre double table is populated from depth-3 setups',
    centerDoubleTable().count > 0,
    String(centerDoubleTable().count),
  );
  check('wing macro fixes centres pointwise and is a 3-cycle', wingMacroIsCenterSafe());

  const ollState = new Cube4State();
  ollState.applyMoves(OLL_PARITY_MOVES);
  check('OLL parity keeps centre colours', centerColorsPreserved(OLL_PARITY_MOVES));
  check('OLL parity keeps wing pairing valid', wingPairingValid(ollState));
  let ollCode: string | null = null;
  try {
    fromFacelets(reducedFacelets(ollState));
  } catch (error) {
    ollCode = error instanceof FaceletError ? error.code : null;
  }
  check('OLL parity produces an odd edge flip', ollCode === 'EDGE_FLIP', String(ollCode));

  const pllState = new Cube4State();
  pllState.applyMoves(PLL_PARITY_MOVES);
  check('PLL parity keeps centre colours', centerColorsPreserved(PLL_PARITY_MOVES));
  check('PLL parity keeps wing pairing valid', wingPairingValid(pllState));
  let pllCode: string | null = null;
  try {
    fromFacelets(reducedFacelets(pllState));
  } catch (error) {
    pllCode = error instanceof FaceletError ? error.code : null;
  }
  check(
    'PLL parity produces a permutation-parity error',
    pllCode === 'PARITY',
    String(pllCode),
  );
}

console.log('\n[6] move simplification is equivalence-preserving');
{
  let bad = 0;
  for (let t = 0; t < 30; t++) {
    const original = randomScramble4(30);
    const simplified = simplifyMoves4(original);
    const a = new Cube4State();
    a.applyMoves(original);
    const b = new Cube4State();
    b.applyMoves(simplified);
    if (a.toFacelets() !== b.toFacelets()) bad++;
    if (simplified.length > original.length) bad++;
    for (let i = 1; i < simplified.length; i++) {
      if (simplified[i].face === simplified[i - 1].face) bad++;
    }
  }
  check('simplified sequences have the same effect and fewer moves', bad === 0, `${bad} bad`);

  const commute = simplifyMoves4(parseMoves4("R L R'"));
  check(
    'opposite faces commute during simplification (R L R\' → L)',
    formatMoves4(commute) === 'L',
    formatMoves4(commute),
  );
  const layers = simplifyMoves4(parseMoves4("Rw R'"));
  check(
    'same-face layer sums survive simplification (Rw R\' → 2R)',
    formatMoves4(layers) === '2R',
    formatMoves4(layers),
  );
}

console.log('\n[7] drag geometry on the 4x4');
{
  const state = new Cube4State();
  const pick = (
    pos: [number, number, number],
    normal: [number, number, number],
    drag: [number, number, number],
  ) => {
    const index = state.indexOfHome(pos);
    const hit: [number, number, number] = [
      pos[0] + normal[0] * 0.3,
      pos[1] + normal[1] * 0.3,
      pos[2] + normal[2] * 0.3,
    ];
    return resolveSliceTurn4(state, index, normal, hit, drag);
  };

  const h = pick([3, 3, 3], [0, 0, 1], [1, 0, 0]);
  check(
    'F face top row drag right turns U outer',
    h !== null && h.move.face === 'U' && h.move.slice === 'outer' && h.move.turns === 3,
    JSON.stringify(h?.move),
  );
  const hr = pick([3, 3, 3], [0, 0, 1], [-1, 0, 0]);
  check(
    'opposite horizontal drag inverts the turn',
    hr !== null && h !== null && (h.move.turns + hr.move.turns) % 4 === 0,
  );
  const v = pick([3, 3, 3], [0, 0, 1], [0, 1, 0]);
  check(
    'F face right column drag up turns R outer',
    v !== null && v.move.face === 'R' && v.move.slice === 'outer' && v.move.turns === 1,
    JSON.stringify(v?.move),
  );
  const innerH = pick([3, 1, 3], [0, 0, 1], [1, 0, 0]);
  check(
    'inner wing horizontal drag turns an inner U slice',
    innerH !== null && innerH.move.face === 'U' && innerH.move.slice === 'inner' && innerH.move.turns === 3,
    JSON.stringify(innerH?.move),
  );
  const innerV = pick([1, 3, 3], [0, 0, 1], [0, 1, 0]);
  check(
    'inner wing vertical drag turns an inner R slice',
    innerV !== null && innerV.move.face === 'R' && innerV.move.slice === 'inner' && innerV.move.turns === 1,
    JSON.stringify(innerV?.move),
  );
  const diag = pick([3, 3, 3], [0, 0, 1], [1, 0.15, 0]);
  check('dominant axis decides a slightly diagonal drag', diag !== null && diag.move.face === 'U');
  check(
    'grabbed piece lies in the resolved layer',
    h !== null && state.cubies[state.indexOfHome([3, 3, 3])].pos[h.axis] === h.layer,
  );
}

console.log('\n[7a] hover slices cover both drag axes');
{
  const samples: Cube4State[] = [new Cube4State()];
  for (let t = 0; t < 3; t++) {
    const scrambled = new Cube4State();
    scrambled.applyMoves(randomScramble4(30));
    samples.push(scrambled);
  }

  let checked = 0;
  let bad = 0;
  let notPair = 0;
  let notContaining = 0;
  for (const state of samples) {
    for (let index = 0; index < state.cubies.length; index++) {
      const cubie = state.cubies[index];
      for (const localNormal of homeNormals4(cubie.home)) {
        const slices = hoverSlices4(cubie, localNormal);
        if (slices.length !== 2 || slices[0].axis === slices[1].axis) notPair++;
        if (!slices.every((slice) => cubie.pos[slice.axis] === slice.layer)) notContaining++;

        const worldNormal = matVec(cubie.rot, localNormal);
        let normalAxis: 0 | 1 | 2 = 0;
        if (Math.abs(worldNormal[1]) > Math.abs(worldNormal[normalAxis])) normalAxis = 1;
        if (Math.abs(worldNormal[2]) > Math.abs(worldNormal[normalAxis])) normalAxis = 2;
        const hit: Vec3 = [
          cubie.pos[0] + worldNormal[0] * 0.5,
          cubie.pos[1] + worldNormal[1] * 0.5,
          cubie.pos[2] + worldNormal[2] * 0.5,
        ];

        for (const dragAxis of [0, 1, 2] as const) {
          if (dragAxis === normalAxis) continue;
          const drag: Vec3 = [
            dragAxis === 0 ? 1 : 0,
            dragAxis === 1 ? 1 : 0,
            dragAxis === 2 ? 1 : 0,
          ];
          const resolved = resolveSliceTurn4(state, index, localNormal, hit, drag);
          checked++;
          if (
            !resolved ||
            !slices.some((slice) => slice.axis === resolved.axis && slice.layer === resolved.layer)
          ) {
            bad++;
          }
        }
      }
    }
  }

  check(
    'hover returns two perpendicular slices containing the piece',
    notPair === 0 && notContaining === 0,
    `pairs ${notPair}, containment ${notContaining}`,
  );
  check('hover slices cover every layer a drag can turn', bad === 0, `${bad}/${checked} bad`);
}

console.log('\n[7b] seam hits resolve to the nearest visible face');
{
  const solved = new Cube4State();
  const corner = solved.cubies[solved.indexOfHome([3, 3, 3])];
  const half = 1;
  const up = nearestSticker4(corner, [0.1, 0.98, 0.1], [0, -1, 0], half);
  check('top-face seam picks the U sticker', up !== null && up[1] === 1 && up[0] === 0 && up[2] === 0);
  const oblique = nearestSticker4(corner, [-0.2, 0.99, -0.2], [-0.7, -0.7, 0], half);
  check('oblique seam hit still picks the surface it lies on', oblique !== null && oblique[1] === 1);
  const hidden = nearestSticker4(corner, [0.99, 0.1, 0.1], [1, 0, 0], half);
  check('a body hit never selects a sticker facing away', hidden === null || hidden[0] !== 1);
}

console.log('\n[7c] baked AO field for the 4x4');
{
  const homes = new Cube4State().cubies.map((c) => c.home);
  const kinds = homes.map((h) => pieceKindOf4(h));
  check(
    '56 pieces split into 8 corners, 24 wings, 24 centres',
    kinds.filter((k) => k === 'corner').length === 8 &&
      kinds.filter((k) => k === 'wing').length === 24 &&
      kinds.filter((k) => k === 'center').length === 24,
  );

  let landsOnCanonical = true;
  let preservesLength = true;
  const probe: Vec3 = [0.37, -0.21, 0.48];
  const probeLength = Math.hypot(...probe);
  for (const home of homes) {
    const toCanonical = canonicalTransform4(home);
    const canonical = CANONICAL_HOME4[pieceKindOf4(home)];
    const mapped = toCanonical(home);
    // Homes are logical (±3/±1); canonical homes are in pitch units, so the
    // image of the logical home is twice the canonical slot.
    const expected: Vec3 = [canonical[0] * 2, canonical[1] * 2, canonical[2] * 2];
    if (Math.abs(mapped[0] - expected[0]) > 1e-12 ||
        Math.abs(mapped[1] - expected[1]) > 1e-12 ||
        Math.abs(mapped[2] - expected[2]) > 1e-12) {
      landsOnCanonical = false;
    }
    if (Math.abs(Math.hypot(...toCanonical(probe)) - probeLength) > 1e-12) preservesLength = false;
  }
  check('canonical transform preserves length', preservesLength);
  check('canonical transform maps every home onto its canonical slot', landsOnCanonical);

  const cellSet = new Set(homes.map((h) => h.join(',')));
  const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  let stickerMin = 1;
  let exteriorMin = 1;
  let seamMax = 0;
  let seamSamples = 0;
  for (const home of homes) {
    for (let axis = 0; axis < 3; axis++) {
      const outward = home[axis];
      const isOuter = Math.abs(outward) === 3;
      for (const dir of [1, -1]) {
        const normal: Vec3 = [axes[axis][0] * dir, axes[axis][1] * dir, axes[axis][2] * dir];
        const localPitch: Vec3 = [normal[0] * 0.48, normal[1] * 0.48, normal[2] * 0.48];
        const localView: Vec3 = [
          localPitch[0] * PITCH_4,
          localPitch[1] * PITCH_4,
          localPitch[2] * PITCH_4,
        ];
        const value = aoAt4(home, localView, normal);
        const isExterior = isOuter && dir === Math.sign(outward);
        if (isExterior) {
          exteriorMin = Math.min(exteriorMin, value);
        } else {
          // Only directions with an adjacent piece are seams; the inward face
          // of a centre piece looks into the hollow core.
          const neighbor: Vec3 = [
            home[0] + (axis === 0 ? dir * 2 : 0),
            home[1] + (axis === 1 ? dir * 2 : 0),
            home[2] + (axis === 2 ? dir * 2 : 0),
          ];
          if (cellSet.has(neighbor.join(','))) {
            seamSamples++;
            seamMax = Math.max(seamMax, value);
          }
        }
      }
      if (isOuter) {
        const sign = Math.sign(outward);
        const normal: Vec3 = [axes[axis][0] * sign, axes[axis][1] * sign, axes[axis][2] * sign];
        const localView: Vec3 = [
          normal[0] * 0.49 * PITCH_4,
          normal[1] * 0.49 * PITCH_4,
          normal[2] * 0.49 * PITCH_4,
        ];
        stickerMin = Math.min(stickerMin, aoAt4(home, localView, normal));
      }
    }
  }
  check('sticker surfaces are unoccluded (AO = 1)', stickerMin === 1, `min ${stickerMin}`);
  check('exterior body face centres are unoccluded (AO = 1)', exteriorMin === 1, `min ${exteriorMin}`);
  check('seam faces are occluded (AO < 0.2)', seamSamples > 0 && seamMax < 0.2, `max ${seamMax}`);

  const bevelStart = evaluateAoAt4(CANONICAL_HOME4.corner, [0.48, -0.38, 0.2], [1, 0, 0]);
  const bevelEnd = evaluateAoAt4(CANONICAL_HOME4.corner, [0.38, -0.48, 0.2], [0, -1, 0]);
  check('AO falls off from the outer face into the seam', bevelStart === 1 && bevelEnd < 0.15, `${bevelStart} → ${bevelEnd}`);

  const original = aoAt4([3, 3, 3], [0.1 * PITCH_4, 0.2 * PITCH_4, 0.3 * PITCH_4], [0, 1, 0]);
  const mirrored = aoAt4([-3, 3, 3], [-0.1 * PITCH_4, 0.2 * PITCH_4, 0.3 * PITCH_4], [0, 1, 0]);
  check('mirrored pieces bake identical AO', Math.abs(original - mirrored) < 1e-12, `${original} vs ${mirrored}`);
}

console.log('\n[8] stage solver sanity over 20 random states');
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
    if (wingPairingValid(afterWings)) wingOk++;
  }
  check('centres solved in 20/20', centerOk === 20, `${centerOk}/20`);
  check('wings paired in 20/20', wingOk === 20, `${wingOk}/20`);
}

console.log('\n[9] full solve over 20 random states + deep scramble');
{
  const samples = 20;
  let solved = 0;
  let totalMoves = 0;
  let maxMoves = 0;
  let ollCount = 0;
  let pllCount = 0;
  let maxMs = 0;
  for (let t = 0; t < samples; t++) {
    const scramble = randomScramble4(t === samples - 1 ? 200 : 40);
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
    } catch (error) {
      console.log(`  sample ${t} FAILED: ${(error as Error).message}`);
    }
  }
  check(`all ${samples} solves verified`, solved === samples, `${solved}/${samples}`);
  console.log(
    `  avg moves ${(totalMoves / samples).toFixed(0)}, max ${maxMoves}, oll ${ollCount}, pll ${pllCount}, max ${maxMs.toFixed(0)}ms`,
  );
}

console.log('\n[9b] 4x4 alternate finish: layer by layer');
{
  const samples = 3;
  let solvedLayer = 0;
  let hasStage = 0;
  let longer = 0;
  for (let t = 0; t < samples; t++) {
    const state = new Cube4State();
    state.applyMoves(randomScramble4(40));
    const twoPhase = solve4(state, { finish: 'kociemba' });
    const layer = solve4(state, { finish: 'layer' });
    const replay = state.clone();
    replay.applyMoves(layer.moves);
    if (replay.isSolved()) solvedLayer++;
    if (layer.stages.some((stage) => stage.name.includes('层先'))) hasStage++;
    if (layer.moves.length > twoPhase.moves.length) longer++;
  }
  check(`${samples}/${samples} layer-finish solves verified`, solvedLayer === samples, `${solvedLayer}/${samples}`);
  check('layer finish is labelled in stages', hasStage === samples, `${hasStage}/${samples}`);
  check('layer finish uses more moves than two-phase finish', longer === samples, `${longer}/${samples}`);
}

console.log('\n[10] 4x4 facelet decode');
{
  let identical = 0;
  let consistentMoves = 0;
  for (let t = 0; t < 20; t++) {
    const state = new Cube4State();
    state.applyMoves(randomScramble4(40));
    const text = state.toFacelets();
    const back = new Cube4State();
    applyFaceletsN(back, 4, text);
    if (back.toFacelets() === text) identical++;
    if (decodeFaceletsN(4, text).length === 56) consistentMoves++;

    const move = parseMove4('2R');
    state.applyMove(move);
    back.applyMove(move);
    if (back.toFacelets() === state.toFacelets()) consistentMoves++;
  }
  check('20 random states decode back identically', identical === 20, `${identical}/20`);
  check('decoded states keep tracking later moves', consistentMoves === 40, `${consistentMoves}/40`);

  const solved = new Cube4State();
  applyFaceletsN(solved, 4, SOLVED_FACELETS_4);
  check('solved string decodes to a solved 4x4', solved.isSolved());

  const rejected = (label: string, text: string, expected: string) => {
    let code: string | null = null;
    try {
      applyFaceletsN(new Cube4State(), 4, text);
    } catch (error) {
      code = error instanceof FaceletErrorN ? error.code : null;
    }
    check(label, code === expected, `got ${String(code)}, expected ${expected}`);
  };
  rejected('wrong length is rejected', SOLVED_FACELETS_4.slice(0, 95), 'LENGTH');
  rejected('unknown colour is rejected', `X${SOLVED_FACELETS_4.slice(1)}`, 'UNKNOWN_COLOR');
  rejected('wrong colour count is rejected', `R${SOLVED_FACELETS_4.slice(1)}`, 'COLOR_COUNT');
  const twisted = (() => {
    const letters = SOLVED_FACELETS_4.split('');
    const held = letters[15];
    letters[15] = letters[16];
    letters[16] = letters[35];
    letters[35] = held;
    return letters.join('');
  })();
  rejected('a single twisted corner is rejected', twisted, 'CORNER_TWIST');
}

class FakeWorker4 {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  readonly posted: unknown[] = [];
  terminated = false;

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(data: unknown): void {
    this.onmessage?.({ data });
  }
}

function fakeSolved4(worker: FakeWorker4): void {
  const solve = worker.posted.find((m) => (m as { type?: string }).type === 'solve') as
    | { id: number }
    | undefined;
  if (!solve) throw new Error('no solve message posted');
  worker.reply({
    type: 'solved',
    id: solve.id,
    moves: ['Rw', "2U'"],
    stages: [{ name: '测试', moves: 2 }],
    ollParity: false,
    pllParity: false,
    elapsedMs: 5,
    tableMs: 0,
  });
}

async function runClientChecks(): Promise<void> {
  console.log('\n[10] Solver4Client worker lifecycle');
  const workers: FakeWorker4[] = [];
  const client = new Solver4Client({
    createWorker: () => {
      const worker = new FakeWorker4();
      workers.push(worker);
      return worker as unknown as Worker;
    },
  });
  let readyBuildMs = -1;
  client.onReady = (stats) => {
    readyBuildMs = stats.buildMs;
  };
  const state = new Cube4State();

  const pending = client.solve(state);
  const first = workers[0];
  check(
    'solve creates a worker and sends prepare then solve',
    workers.length === 1 &&
      (first.posted[0] as { type?: string } | undefined)?.type === 'prepare' &&
      (first.posted[1] as { type?: string } | undefined)?.type === 'solve',
  );
  first.reply({ type: 'ready', buildMs: 42 });
  check('ready message reaches onReady', readyBuildMs === 42);
  fakeSolved4(first);
  const result = await pending;
  check('a solved message resolves the promise', result.moves.join(' ') === "Rw 2U'");

  const inFlight = client.solve(state);
  let cancelledRejected = false;
  inFlight.catch((error: Error) => {
    cancelledRejected = String(error).includes('cancelled');
  });
  client.cancel();
  await inFlight.catch(() => undefined);
  check('cancel terminates the worker and rejects the in-flight solve', cancelledRejected && first.terminated);

  const retry = client.solve(state);
  check('a later solve creates a fresh worker after cancellation', workers.length === 2);
  fakeSolved4(workers[1]);
  const retried = await retry;
  check('the rebuilt worker resolves normally', retried.moves.join(' ') === "Rw 2U'");

  const stalled = client.solve(state, { timeoutMs: 20 });
  let timedOut = false;
  stalled.catch((error: Error) => {
    timedOut = String(error).includes('超时');
  });
  await stalled.catch(() => undefined);
  check('a silent worker times out and is terminated', timedOut && workers[1].terminated);

  const afterTimeout = client.solve(state);
  check('a solve after a timeout starts another worker', workers.length === 3);
  fakeSolved4(workers[2]);
  await afterTimeout;
}

await runClientChecks();

console.log('\n[11] Cube4State and generic CubeNState(4) stay in lockstep');
{
  const random = mulberry32(0x2026_1215);
  let faceletMismatches = 0;
  let pieceMismatches = 0;
  let notationMismatches = 0;
  let decodeMismatches = 0;

  for (let trial = 0; trial < 50; trial++) {
    const moves = randomScramble4(40, random);
    const state4 = new Cube4State();
    const stateN = new CubeNState(4);

    for (const move of moves) {
      state4.applyMove(move);
      stateN.applyMove({ face: move.face, slice: move.slice, turns: move.turns });
      if (formatMoveN(parseMoveN(formatMove4(move))) !== formatMove4(move)) notationMismatches++;
    }

    if (state4.toFacelets() !== stateN.toFacelets()) faceletMismatches++;

    const byHome = new Map(stateN.cubies.map((cubie) => [cubie.home.join(','), cubie]));
    for (const cubie of state4.cubies) {
      const other = byHome.get(cubie.home.join(','));
      if (
        !other ||
        !vecEquals(cubie.pos, other.pos) ||
        cubie.rot.some((value, index) => value !== other.rot[index])
      ) {
        pieceMismatches++;
      }
    }

    const decoded = new CubeNState(4);
    try {
      applyFaceletsN(decoded, 4, state4.toFacelets());
      if (decoded.toFacelets() !== state4.toFacelets()) decodeMismatches++;
    } catch {
      decodeMismatches++;
    }
  }

  check('50 random 4x4 sequences give identical facelets', faceletMismatches === 0, String(faceletMismatches));
  check('piece positions and orientations match by home', pieceMismatches === 0, String(pieceMismatches));
  check('move notation round-trips through the generic parser', notationMismatches === 0, String(notationMismatches));
  check('generic codec decodes Cube4State facelets identically', decodeMismatches === 0, String(decodeMismatches));
}

if (failures > 0) {
  console.log(`\n${failures} 4x4 CHECK(S) FAILED`);
  process.exit(1);
}
console.log('\nALL 4x4 CHECKS PASSED');
