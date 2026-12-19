/**
 * Self-check for the 5x5 cube model, geometry, solver and worker client.
 */
import {
  Cube5State,
  formatMoves5,
  parseMove5,
  parseMoves5,
  type Move5,
} from '../src/cubeN/Cube5State.ts';
import { CubeNState, homeNormalsN, solvedFaceletsN } from '../src/cubeN/CubeNState.ts';
import { FaceletErrorN, applyFaceletsN } from '../src/cubeN/codecN.ts';
import { FACES } from '../src/cube/CubeState.ts';
import { createAoFieldN } from '../src/cubeN/aoFieldN.ts';
import { hoverSlicesN, nearestStickerN, resolveSliceTurnN } from '../src/cubeN/turnPickN.ts';
import { cubieHalfForN, pitchForN } from '../src/cubeN/CubieN.ts';
import { randomScrambleN } from '../src/cubeN/scrambleN.ts';
import {
  CENTER_T_MACRO,
  CENTER_X_DOUBLE_MACRO,
  CENTER_X_MACRO,
  CENTER_T_SLOTS,
  CENTER_X_SLOTS,
  centerXDoubleTable,
  solveCenters5,
} from '../src/solverN/center5.ts';
import {
  EDGE_GROUPS5,
  MIDGE_SLOTS5,
  WING_BASE_MACRO,
  WING_SLOTS5,
  midgeGroups5,
  planWings5,
  solveWings5,
  wingPairingValid5,
} from '../src/solverN/wing5.ts';
import { orbitKey, pieceAtOrbit } from '../src/solverN/slotsN.ts';
import { cycleTripleOfN } from '../src/solverN/tripleTableN.ts';
import { simplifyMovesN as simplifyMoves5 } from '../src/solverN/simplifyN.ts';
import { reducedFacelets5, solve5 } from '../src/solverN/solve5.ts';
import { Solver5Client } from '../src/app/solver5Client.ts';
import type { Vec3 } from '../src/cube/math.ts';

let failures = 0;
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const AXIS_OF_FACE: Record<string, number> = { U: 0, D: 0, R: 1, L: 1, F: 2, B: 2 };

function randomScramble5(length = 60, random = Math.random): Move5[] {
  const slices = ['outer', 'wide'] as const;
  const moves: Move5[] = [];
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

function pieceCounts(state: CubeNState): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const cubie of state.cubies) {
    const key = orbitKey(cubie.home);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function permutationParity(perm: ArrayLike<number>): number {
  let inv = 0;
  for (let i = 0; i < perm.length; i++) {
    for (let j = i + 1; j < perm.length; j++) if (perm[i] > perm[j]) inv++;
  }
  return inv % 2;
}

console.log('\n[1] 5x5 solved state');
{
  const state = new Cube5State();
  check('98 cubies', state.cubies.length === 98, String(state.cubies.length));
  const counts = pieceCounts(state);
  check(
    'orbit breakdown',
    counts['4,4,4'] === 8 &&
      counts['4,4,2'] === 24 &&
      counts['4,4,0'] === 12 &&
      counts['4,2,2'] === 24 &&
      counts['4,2,0'] === 24 &&
      counts['4,0,0'] === 6,
    JSON.stringify(counts),
  );
  check('solved facelets', state.toFacelets().length === 150 && state.isSolved());
  check('fixed centres never move under a scramble', (() => {
    const scrambled = new Cube5State();
    scrambled.applyMoves(randomScramble5(40));
    return scrambled.cubies
      .filter((c) => orbitKey(c.home) === '4,0,0')
      .every((c) => c.pos.join(',') === c.home.join(','));
  })());
}

console.log('\n[2] move notation round-trip');
{
  const text = "R 2U' Rw 2L' U2 Fw";
  check('format(parse) stable', formatMoves5(parseMoves5(text)) === text);
  check('parse rejects bad token', (() => {
    try {
      parseMove5('3R');
      return false;
    } catch {
      return true;
    }
  })());
  check(
    "parse rejects a half turn with a prime (Rw2' / 2R2')",
    ["Rw2'", "2R2'"].every((token) => {
      try {
        parseMove5(token);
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
        const state = new Cube5State();
        const times = turns === 2 ? 2 : 4;
        for (let i = 0; i < times; i++) state.applyMove({ face, slice, turns });
        if (!state.isSolved()) bad++;
      }
    }
  }
  check('every move returns to solved after its order', bad === 0, `${bad} bad`);
}

console.log('\n[4] base macros act as pure 3-cycles on their orbits');
{
  const tState = new Cube5State();
  tState.applyMoves(CENTER_T_MACRO);
  check('T macro is a 3-cycle on T-centres', cycleTripleOfN(CENTER_T_MACRO, CENTER_T_SLOTS, 5).length === 3);
  check(
    'T macro leaves midges, wings, corners and X centres out of its T orbit',
    (() => {
      const moved = tState.cubies.filter((c) => c.pos.join(',') !== c.home.join(','));
      const keys = new Map<string, number>();
      for (const c of moved) keys.set(orbitKey(c.home), (keys.get(orbitKey(c.home)) ?? 0) + 1);
      return keys.get('4,2,0') === 3 && keys.get('4,2,2') === 5 && keys.get('4,4,2') === 5;
    })(),
  );

  const xState = new Cube5State();
  xState.applyMoves(CENTER_X_MACRO);
  check('X macro is a pure 3-cycle on X-centres', cycleTripleOfN(CENTER_X_MACRO, CENTER_X_SLOTS, 5).length === 3);
  check(
    'X macro fixes every non-X piece',
    xState.cubies.every((c) => orbitKey(c.home) === '4,2,2' || c.pos.join(',') === c.home.join(',')),
  );

  const xDoubleState = new Cube5State();
  xDoubleState.applyMoves(CENTER_X_DOUBLE_MACRO);
  const xDoublePerm = pieceAtOrbit(xDoubleState, CENTER_X_SLOTS);
  const xDoubleNext = new Int32Array(xDoublePerm.length);
  for (let slot = 0; slot < xDoublePerm.length; slot++) xDoubleNext[xDoublePerm[slot]] = slot;
  const xCycleLengths: number[] = [];
  const xSeen = new Uint8Array(xDoublePerm.length);
  for (let start = 0; start < xDoublePerm.length; start++) {
    if (xDoubleNext[start] === start || xSeen[start]) continue;
    let length = 0;
    let cur = start;
    while (!xSeen[cur]) {
      xSeen[cur] = 1;
      length++;
      cur = xDoubleNext[cur];
    }
    xCycleLengths.push(length);
  }
  check(
    'X double macro is two disjoint X-centre 3-cycles',
    xCycleLengths.length === 2 && xCycleLengths.every((length) => length === 3),
    xCycleLengths.join(','),
  );
  check(
    'X double macro fixes every non-X piece',
    xDoubleState.cubies.every((c) => orbitKey(c.home) === '4,2,2' || c.pos.join(',') === c.home.join(',')),
  );
  check(
    'X double table is populated from depth-3 setups',
    centerXDoubleTable().count > 0,
    String(centerXDoubleTable().count),
  );

  const wState = new Cube5State();
  wState.applyMoves(WING_BASE_MACRO);
  check('wing macro is a pure 3-cycle on wings', cycleTripleOfN(WING_BASE_MACRO, WING_SLOTS5, 5).length === 3);
  check(
    'wing macro fixes centres, midges and corners pointwise',
    wState.cubies.every((c) => orbitKey(c.home) === '4,4,2' || c.pos.join(',') === c.home.join(',')),
  );
}

console.log('\n[5] move simplification is equivalence-preserving');
{
  let bad = 0;
  for (let t = 0; t < 20; t++) {
    const original = randomScramble5(30);
    const simplified = simplifyMoves5(original);
    const a = new Cube5State();
    a.applyMoves(original);
    const b = new Cube5State();
    b.applyMoves(simplified);
    if (a.toFacelets() !== b.toFacelets()) bad++;
    if (simplified.length > original.length) bad++;
  }
  check('simplified sequences have the same effect', bad === 0, `${bad} bad`);

  const commute = simplifyMoves5(parseMoves5("F B F'"));
  check(
    'opposite faces commute during simplification (F B F\' → B)',
    formatMoves5(commute) === 'B',
    formatMoves5(commute),
  );
  const layers = simplifyMoves5(parseMoves5("Rw R'"));
  check(
    'same-face layer sums survive simplification (Rw R\' → 2R)',
    formatMoves5(layers) === '2R',
    formatMoves5(layers),
  );
}

console.log('\n[6] drag and hover geometry on the 5x5');
{
  const state = new Cube5State();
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
    return resolveSliceTurnN(state, index, normal, hit, drag);
  };

  const outerH = pick([4, 4, 4], [0, 0, 1], [1, 0, 0]);
  check(
    'F face top row drag right turns U outer',
    outerH !== null && outerH.move.face === 'U' && outerH.move.slice === 'outer' && outerH.move.turns === 3,
    JSON.stringify(outerH?.move),
  );
  const innerV = pick([2, 4, 4], [0, 0, 1], [0, 1, 0]);
  check(
    'inner wing vertical drag turns an inner R slice',
    innerV !== null && innerV.move.face === 'R' && innerV.move.slice === 'inner' && innerV.move.turns === 1,
    JSON.stringify(innerV?.move),
  );
  const centre = pick([0, 0, 4], [0, 0, 1], [0, 1, 0]);
  check('fixed centre grab needs the screen fallback (returns null geometrically)', centre === null);

  const corner = state.cubies[state.indexOfHome([4, 4, 4])];
  const hover = hoverSlicesN(corner, [0, 0, 1], state.max);
  check(
    'hover returns two perpendicular slices containing the piece',
    hover.length === 2 && hover[0].axis !== hover[1].axis && hover.every((h) => corner.pos[h.axis] === h.layer),
  );
  const fixed = state.cubies[state.indexOfHome([0, 0, 4])];
  const hoverFixed = hoverSlicesN(fixed, [0, 0, 1], state.max);
  check(
    'hovering a fixed face centre highlights its outer face layer',
    hoverFixed.length === 1 && hoverFixed[0].axis === 2 && hoverFixed[0].layer === 4,
  );
  const nearCentre = state.cubies[state.indexOfHome([2, 4, 0])];
  const hoverNearCentre = hoverSlicesN(nearCentre, [0, 1, 0], state.max);
  check(
    'hover never offers the illegal fixed-centre middle layer',
    hoverNearCentre.length === 1 &&
      hoverNearCentre[0].axis === 0 &&
      hoverNearCentre[0].layer === 2,
    JSON.stringify(hoverNearCentre),
  );
  let middleLayerHover = 0;
  for (const cubie of state.cubies) {
    for (const normal of homeNormalsN(cubie.home, state.n)) {
      for (const slice of hoverSlicesN(cubie, normal, state.max)) {
        if (slice.layer === 0) middleLayerHover++;
      }
    }
  }
  check('no piece ever hovers the middle layer', middleLayerHover === 0, `${middleLayerHover}`);
  const seam = nearestStickerN(5, state.cubies[state.indexOfHome([4, 4, 4])], [0.1, 0.98, 0.1], [0, -1, 0], cubieHalfForN(5));
  check('seam hit picks the U sticker', seam !== null && seam[1] === 1);
}

console.log('\n[7] solver pipeline over random states');
{
  const centersSolved = (state: CubeNState): boolean => {
    const f = state.toFacelets();
    for (let face = 0; face < 6; face++) {
      for (let r = 1; r <= 3; r++) {
        for (let c = 1; c <= 3; c++) {
          if (f[face * 25 + r * 5 + c] !== FACES[face]) return false;
        }
      }
    }
    return true;
  };

  let centersOk = 0;
  let wingsOk = 0;
  let solved = 0;
  const samples = 5;
  for (let t = 0; t < samples; t++) {
    const state = new Cube5State();
    state.applyMoves(randomScramble5(t === samples - 1 ? 200 : 60));
    const c = solveCenters5(state);
    state.applyMoves(c.moves);
    if (centersSolved(state)) centersOk++;
    if (planWings5(state).oddParity) {
      state.applyMoves(parseMoves5('2R'));
      const recenters = solveCenters5(state);
      state.applyMoves(recenters.moves);
    }
    const w = solveWings5(state);
    state.applyMoves(w.moves);
    if (wingPairingValid5(state)) wingsOk++;
  }
  check(`${samples}/${samples} centre solves`, centersOk === samples, `${centersOk}/${samples}`);
  check(`${samples}/${samples} wing pairings`, wingsOk === samples, `${wingsOk}/${samples}`);

  let parityCases = 0;
  let parityOk = 0;
  let paritySolvedOnce = 0;
  for (let t = 0; t < 20; t++) {
    const state = new Cube5State();
    state.applyMoves(randomScramble5(60));
    if (!planWings5(state).oddParity) continue;
    parityCases++;
    state.applyMoves(parseMoves5('2R'));
    const afterParity = solveCenters5(state);
    state.applyMoves(afterParity.moves);
    if (centersSolved(state) && !planWings5(state).oddParity) paritySolvedOnce++;
    const w = solveWings5(state);
    state.applyMoves(w.moves);
    if (wingPairingValid5(state)) parityOk++;
  }
  check('odd wing parity cases were exercised', parityCases > 0, `${parityCases} cases`);
  check(
    'inner-slice turn clears parity and centres stay solved in one pass',
    paritySolvedOnce === parityCases,
    `${paritySolvedOnce}/${parityCases}`,
  );
  check(
    'wing pairing succeeds after pre-solve parity fix',
    parityOk === parityCases,
    `${parityOk}/${parityCases}`,
  );

  let totalMoves = 0;
  let maxMs = 0;
  for (let t = 0; t < samples; t++) {
    const state = new Cube5State();
    state.applyMoves(randomScramble5(t === samples - 1 ? 200 : 60));
    try {
      const result = solve5(state);
      const replay = state.clone();
      replay.applyMoves(result.moves);
      if (replay.isSolved()) solved++;
      totalMoves += result.moves.length;
      maxMs = Math.max(maxMs, result.elapsedMs);
    } catch (error) {
      console.log(`  sample ${t} FAILED: ${(error as Error).message}`);
    }
  }
  check(`all ${samples} solves verified`, solved === samples, `${solved}/${samples}`);
  console.log(
    `  avg moves ${(totalMoves / samples).toFixed(0)}, max ${maxMs.toFixed(0)}ms`,
  );
}

console.log('\n[7c] 5x5 alternate finish: layer by layer');
{
  const samples = 2;
  let solvedLayer = 0;
  let hasStage = 0;
  let longer = 0;
  for (let t = 0; t < samples; t++) {
    const state = new Cube5State();
    state.applyMoves(randomScramble5(60));
    const twoPhase = solve5(state, { finish: 'kociemba' });
    const layer = solve5(state, { finish: 'layer' });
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

console.log('\n[8] baked AO field for the 5x5');
{
  const field = createAoFieldN(5);
  const cornerHome: Vec3 = [4, 4, 4];
  const sticker = field.aoAt(cornerHome, [0, 0, 0.49 * pitchForN(5)], [0, 0, 1], pitchForN(5));
  check('sticker surfaces are unoccluded', sticker === 1);
  const seam = field.aoAt(
    cornerHome,
    [-0.48 * pitchForN(5), 0.0, 0.0],
    [-1, 0, 0],
    pitchForN(5),
  );
  check('inward seam faces are occluded', seam < 0.2, String(seam));
  const mirrored = field.aoAt([-4, 4, 4], [-0.1 * pitchForN(5), 0.2 * pitchForN(5), 0.3 * pitchForN(5)], [0, 1, 0], pitchForN(5));
  const original = field.aoAt([4, 4, 4], [0.1 * pitchForN(5), 0.2 * pitchForN(5), 0.3 * pitchForN(5)], [0, 1, 0], pitchForN(5));
  check('mirrored pieces bake identical AO', Math.abs(original - mirrored) < 1e-12);
}

console.log('\n[8b] 5x5 facelet decode');
{
  const solved5 = solvedFaceletsN(5);
  let identical = 0;
  for (let t = 0; t < 10; t++) {
    const state = new Cube5State();
    state.applyMoves(randomScramble5(60));
    const text = state.toFacelets();
    const back = new Cube5State();
    applyFaceletsN(back, 5, text);
    if (back.toFacelets() === text) identical++;

    const move = parseMove5('2R');
    state.applyMove(move);
    back.applyMove(move);
    if (back.toFacelets() === state.toFacelets()) identical++;
  }
  check('10 random states decode and keep tracking moves', identical === 20, `${identical}/20`);

  const solved = new Cube5State();
  applyFaceletsN(solved, 5, solved5);
  check('solved string decodes to a solved 5x5', solved.isSolved());

  const rejected = (label: string, text: string, expected: string) => {
    let code: string | null = null;
    try {
      applyFaceletsN(new Cube5State(), 5, text);
    } catch (error) {
      code = error instanceof FaceletErrorN ? error.code : null;
    }
    check(label, code === expected, `got ${String(code)}, expected ${expected}`);
  };
  // A model/order mismatch must fail before any cubie is overwritten.
  const broken = new Cube5State();
  const scrambled = new Cube5State();
  scrambled.applyMoves(randomScramble5(20));
  const scrambledText = scrambled.toFacelets();
  (broken.cubies[broken.cubies.length - 1] as { home: Vec3 }).home = [99, 99, 99];
  const before = broken.cubies.map((cubie) => `${cubie.pos.join(',')}|${cubie.rot.join(',')}`);
  let atomicCode: string | null = null;
  try {
    applyFaceletsN(broken, 5, scrambledText);
  } catch (error) {
    atomicCode = error instanceof FaceletErrorN ? error.code : null;
  }
  const after = broken.cubies.map((cubie) => `${cubie.pos.join(',')}|${cubie.rot.join(',')}`);
  check(
    'a mismatched model is rejected without modifying state',
    atomicCode === 'UNPLACEABLE' && before.every((value, i) => value === after[i]),
    String(atomicCode),
  );

  rejected('wrong length is rejected', solved5.slice(0, 149), 'LENGTH');
  rejected('unknown colour is rejected', `X${solved5.slice(1)}`, 'UNKNOWN_COLOR');
  rejected('wrong colour count is rejected', `R${solved5.slice(1)}`, 'COLOR_COUNT');

  const swappedCentres = (() => {
    const letters = solved5.split('');
    const held = letters[12];
    letters[12] = letters[37];
    letters[37] = held;
    return letters.join('');
  })();
  rejected('swapped fixed centres are rejected', swappedCentres, 'CENTER');

  const twisted = (() => {
    const letters = solved5.split('');
    const held = letters[24];
    letters[24] = letters[25];
    letters[25] = letters[54];
    letters[54] = held;
    return letters.join('');
  })();
  rejected('a single twisted corner is rejected', twisted, 'CORNER_TWIST');
}

class FakeWorker5 {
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

function fakeSolved5(worker: FakeWorker5): void {
  const solve = worker.posted.find((m) => (m as { type?: string }).type === 'solve') as
    | { id: number }
    | undefined;
  if (!solve) throw new Error('no solve message posted');
  worker.reply({
    type: 'solved',
    id: solve.id,
    moves: ['Rw', "2U'"],
    stages: [{ name: '测试', moves: 2 }],
    elapsedMs: 5,
    tableMs: 0,
  });
}

async function runClientChecks(): Promise<void> {
  console.log('\n[9] Solver5Client worker lifecycle');
  const workers: FakeWorker5[] = [];
  const client = new Solver5Client({
    createWorker: () => {
      const worker = new FakeWorker5();
      workers.push(worker);
      return worker as unknown as Worker;
    },
  });
  let readyBuildMs = -1;
  client.onReady = (stats) => {
    readyBuildMs = stats.buildMs;
  };
  const state = new Cube5State();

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
  fakeSolved5(first);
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
  fakeSolved5(workers[1]);
  const retried = await retry;
  check('the rebuilt worker resolves normally', retried.moves.join(' ') === "Rw 2U'");
}

await runClientChecks();

void midgeGroups5;
void MIDGE_SLOTS5;
void EDGE_GROUPS5;
void reducedFacelets5;
void permutationParity;
void pieceAtOrbit;
void randomScrambleN;

if (failures > 0) {
  console.log(`\n${failures} 5x5 CHECK(S) FAILED`);
  process.exit(1);
}
console.log('\nALL 5x5 CHECKS PASSED');
