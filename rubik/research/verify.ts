/**
 * 魔方状态模型的逻辑自检。运行方式：
 *   node --experimental-strip-types research/verify.ts
 *
 * 覆盖魔方项目中最耗费时间的三类失效模式：facelet 布局、转动方向，
 * 以及状态与动画的偏差。
 */
import {
  CubeState,
  FACES,
  FACE_AXIS,
  SOLVED_FACELETS,
  formatMove,
  formatMoves,
  moveToTurn,
  parseMove,
  parseMoves,
  turnAngleDegrees,
  type Face,
  type Move,
} from '../src/cube/CubeState.ts';
import { matVec, vecEquals, type Vec3 } from '../src/cube/math.ts';
import { resolveDragTurn, classifyDragSign, facePlaneBasis, isOnAxis, layerOfSticker, nearestSticker, resolveCentreGrab } from '../src/cube/turnPick.ts';
import { FaceletError, fromFacelets, type FaceletErrorCode } from '../src/cube/codec.ts';
import { solveLayerByLayer } from '../src/solver/beginner.ts';
import { FastCube } from '../src/solver/fastCube.ts';
import { prepareKociemba, solveKociemba } from '../src/solver/kociemba/index.ts';
import { coordsOf, isInG1 } from '../src/solver/kociemba/coords.ts';
import { randomScramble } from '../src/app/scramble.ts';
import { parseCliArgs } from './args.ts';
import {
  CANONICAL_HOME,
  aoAt,
  canonicalTransform,
  evaluateAoAt,
  pieceKindOf,
  resetAoCache,
  sampleCanonicalAo,
} from '../src/cube/aoField.ts';
import { shouldMerge, resolveKey, type KeyAction, type KeyEventLike } from '../src/app/keymap.ts';
import { createTapState, nextMerge } from '../src/app/input.ts';
import { TwoPhaseClient } from '../src/app/twoPhaseClient.ts';
import { framingDistance, maxOrbitDistance } from '../src/scene/camera.ts';
import { AdaptivePixelRatio } from '../src/scene/quality.ts';
import * as THREE from 'three';
import {
  DEFAULT_PCSS,
  patchShadowChunk,
  patchShadowChunkBasic,
  rawPcssShadowFunction,
} from '../src/scene/pcss.ts';
import { configureShadows, parseShadowMode } from '../src/scene/lighting.ts';
import { parsePostSettings } from '../src/scene/postfx.ts';
import { injectScreenAo } from '../src/scene/screenAo.ts';
import { injectPlanarReflection } from '../src/scene/planarReflection.ts';
import { carryPresentationParams } from '../src/app/urlParams.ts';
import { mulberry32 } from './rng.ts';

let failures = 0;

function replaySolves(state: CubeState, moves: readonly Move[]): boolean {
  const replay = state.clone();
  replay.applyMoves(moves);
  return replay.isSolved();
}

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function faceOf(facelets: string, face: string, row: number, col: number): string {
  const base = 'URFDLB'.indexOf(face) * 9;
  return facelets[base + row * 3 + col];
}

console.log('\n[1] solved cube produces the canonical facelet string');
{
  const state = new CubeState();
  check('facelets match SOLVED_FACELETS', state.toFacelets() === SOLVED_FACELETS, state.toFacelets());
  check('isSolved', state.isSolved());
}

console.log('\n[2] R turns the front-right column up onto the U face');
{
  const state = new CubeState();
  state.applyMove({ face: 'R', turns: 1 });
  const facelets = state.toFacelets();

  // U 面右列现在必须显示 F 面的颜色，顺序由后到前。
  check('U row0 col2 is F', faceOf(facelets, 'U', 0, 2) === 'F', faceOf(facelets, 'U', 0, 2));
  check('U row1 col2 is F', faceOf(facelets, 'U', 1, 2) === 'F', faceOf(facelets, 'U', 1, 2));
  check('U row2 col2 is F', faceOf(facelets, 'U', 2, 2) === 'F', faceOf(facelets, 'U', 2, 2));
  // F 面右列现在必须显示 D 的颜色。
  check('F row0 col2 is D', faceOf(facelets, 'F', 0, 2) === 'D', faceOf(facelets, 'F', 0, 2));
  check('F row1 col2 is D', faceOf(facelets, 'F', 1, 2) === 'D', faceOf(facelets, 'F', 1, 2));
  check('F row2 col2 is D', faceOf(facelets, 'F', 2, 2) === 'D', faceOf(facelets, 'F', 2, 2));
  // R 面保持自己的颜色（它只是在原地旋转）。
  check(
    'R face is uniformly R',
    Array.from({ length: 9 }, (_, i) => facelets[9 + i]).every((c) => c === 'R'),
  );
  check('state is not solved', !state.isSolved());
}

console.log('\n[3] every face turn matches its inverse, both orders');
for (const face of FACES) {
  for (const turns of [1, 2, 3] as const) {
    const state = new CubeState();
    const forward: Move = { face, turns };
    const back: Move = { face, turns: (4 - turns) as 1 | 2 | 3 };
    state.applyMoves([forward, forward, forward, forward]);
    const four = state.isSolved();
    state.applyMoves([back, forward]);
    check(`${face}${turns}: 4 turns is identity and inverse undoes it`, four && state.isSolved());
  }
}

console.log('\n[4] facelet round-trip over 2000 random scrambles');
{
  let mismatch = 0;
  let unknown = 0;
  for (let i = 0; i < 2000; i++) {
    const state = new CubeState();
    const scramble = randomScramble();
    state.applyMoves(scramble);

    const facelets = state.toFacelets();
    if (facelets.includes('?')) unknown++;

    // 在合法状态下，每种颜色必须恰好出现九次。
    for (const color of 'URFDLB') {
      if (facelets.split(color).length - 1 !== 9) mismatch++;
    }

    // 撤销这次打乱后必须重新回到已还原状态。
    const undoSelf = state.clone();
    undoSelf.applyMoves([...scramble].reverse().map((m) => ({
      face: m.face,
      turns: (4 - m.turns) as 1 | 2 | 3,
    })));
    if (!undoSelf.isSolved()) mismatch++;
  }
  check('all 2000 scrambles yield 9 stickers per colour', mismatch === 0, `${mismatch} bad`);
  check('no unknown facelets', unknown === 0, `${unknown} had '?'`);
}

console.log('\n[5] position and orientation stay on the integer grid');
{
  const state = new CubeState();
  let offGrid = 0;
  let badRotation = 0;
  for (let i = 0; i < 500; i++) {
    state.applyMoves(randomScramble({ length: 30 }));
    for (const cubie of state.cubies) {
      if (cubie.pos.some((v) => v !== -1 && v !== 0 && v !== 1)) offGrid++;
      if (cubie.rot.some((v) => v !== -1 && v !== 0 && v !== 1)) badRotation++;
    }
  }
  check('positions stay in {-1,0,1}', offGrid === 0, `${offGrid} bad`);
  check('rotation matrices stay in {-1,0,1}', badRotation === 0, `${badRotation} bad`);
}

console.log('\n[6] move notation round-trips');
{
  const text = "R U' F2 L D' B2 R2 U2 F'";
  check('parse then format is stable', formatMoves(parseMoves(text)) === text, formatMoves(parseMoves(text)));

  // Worker 路径通过 `parseMove` 一次读取一个动作；它必须与 `parseMoves`
  // 使用的是同一个解析器，否则回放可能与搜索结果产生偏差。
  check(
    'parseMove agrees with parseMoves on every token',
    ['R', "U'", 'F2', 'D2', 'L', "B'"].every((token) => formatMove(parseMove(token)) === formatMove(parseMoves(token)[0])),
  );
  let badRejected = false;
  try {
    parseMove('X');
  } catch {
    badRejected = true;
  }
  check('parseMove rejects an unknown face', badRejected);
  check(
    "parseMove rejects a half turn with a prime (R2')",
    (() => {
      try {
        parseMove("R2'");
        return false;
      } catch {
        return true;
      }
    })(),
  );
}

console.log('\n[6b] counterclockwise moves animate the short way');
{
  const angle = (token: string): number => turnAngleDegrees(moveToTurn(parseMove(token)));
  // 虽然存储为三次顺时针 90° 转动，但屏幕上的旋转必须是逆时针 90° 的弧，
  // 而不是顺时针 270° 的弧。
  check('R is -90° about +X', angle('R') === -90);
  check("R' is +90° about +X (not -270°)", angle("R'") === 90);
  check("U' is +90° about +Y (not -270°)", angle("U'") === 90);
  check("F' is +90° about +Z (not -270°)", angle("F'") === 90);
  check("L' is -90° about +X (not +270°)", angle("L'") === -90);
  check("D' is -90° about +Y (not +270°)", angle("D'") === -90);
  check("B' is -90° about +Z (not +270°)", angle("B'") === -90);
  check('half turns still travel 180°', angle('R2') === -180 && angle('U2') === -180);
  check('every inverse is within a 90° arc', (['R', 'U', 'F', 'L', 'D', 'B'] as const).every((face) => Math.abs(angle(`${face}'`)) === 90));
  check(
    'every prime is the exact negation of its clockwise turn',
    (['R', 'U', 'F', 'L', 'D', 'B'] as const).every((face) => angle(`${face}'`) === -angle(face)),
  );
}

console.log('\n[7] layer-by-layer solver');
{
  const solved = solveLayerByLayer(new CubeState());
  check('solved cube needs no moves', solved.moves.length === 0, `${solved.moves.length} moves`);

  const oneMove = new CubeState();
  oneMove.applyMove({ face: 'R', turns: 1 });
  const trivial = solveLayerByLayer(oneMove);
  check('single-turn scramble is solved', replaySolves(oneMove, trivial.moves), formatMoves(trivial.moves));

  const trials = 300;
  let failures = 0;
  let totalMoves = 0;
  let minMoves = Infinity;
  let maxMoves = 0;
  let worstMs = 0;
  const started = performance.now();

  for (let i = 0; i < trials; i++) {
    const state = new CubeState();
    state.applyMoves(randomScramble());

    const solution = solveLayerByLayer(state);
    if (!replaySolves(state, solution.moves)) failures++;

    totalMoves += solution.moves.length;
    minMoves = Math.min(minMoves, solution.moves.length);
    maxMoves = Math.max(maxMoves, solution.moves.length);
    worstMs = Math.max(worstMs, solution.stages.reduce((sum, stage) => sum + stage.elapsedMs, 0));
  }

  const elapsed = performance.now() - started;
  const mean = totalMoves / trials;
  check(`${trials} random scrambles all solve`, failures === 0, `${failures} failed`);
  check(
    'mean solution length matches the human method (90-160)',
    mean >= 90 && mean <= 160,
    `${mean.toFixed(1)} (range ${minMoves}..${maxMoves})`,
  );
  check('no solution exceeds 200 moves', maxMoves <= 200, `${maxMoves}`);
  console.log(
    `       mean ${mean.toFixed(1)} moves, ${(elapsed / trials).toFixed(1)}ms per solve, worst ${worstMs.toFixed(0)}ms`,
  );
}

console.log('\n[8] two-phase (Kociemba) solver');
{
  const buildStarted = performance.now();
  const tables = prepareKociemba();
  const buildMs = performance.now() - buildStarted;
  console.log(
    `       tables: ${(tables.stats.bytes / 1e6).toFixed(1)}MB in ${buildMs.toFixed(0)}ms, ` +
      `diameters ${JSON.stringify(tables.stats.diameters)}`,
  );

  const trivialSolved = solveKociemba(new CubeState());
  check('solved cube needs no moves', trivialSolved.length === 0, `${trivialSolved.length}`);

  const single = new CubeState();
  single.applyMove({ face: 'R', turns: 1 });
  check('single-turn scramble is solved', replaySolves(single, solveKociemba(single).moves));

  // 阶段一必须落在 G1 中：检查分割点是否被一致地报告出来。
  const trials = 40;
  let solveFailures = 0;
  let overLength = 0;
  let totalLength = 0;
  let maxLength = 0;
  let worstMs = 0;

  for (let i = 0; i < trials; i++) {
    const state = new CubeState();
    state.applyMoves(randomScramble());

    const solution = solveKociemba(state);
    if (!replaySolves(state, solution.moves)) solveFailures++;

    if (solution.length > 22) overLength++;
    totalLength += solution.length;
    maxLength = Math.max(maxLength, solution.length);
    worstMs = Math.max(worstMs, solution.searchMs);
  }

  const mean = totalLength / trials;
  check(`${trials} random scrambles all solve`, solveFailures === 0, `${solveFailures} failed`);
  check('every solution is at most 22 moves', overLength === 0, `${overLength} over`);
  check('mean length beats the layer method by more than 5x', mean > 0 && mean < 122 / 5, mean.toFixed(1));
  console.log(`       mean ${mean.toFixed(2)} moves, max ${maxLength}, worst search ${worstMs.toFixed(0)}ms`);
}

console.log('\n[9] drag direction resolves to the turn the user sees');
{
  const state = new CubeState();

  const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: readonly number[], b: readonly number[]): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];

  const findCubie = (pos: readonly number[]) =>
    state.cubies.findIndex((c) => c.pos.every((v, i) => v === pos[i]));

  const label = (resolved: ReturnType<typeof resolveDragTurn>) =>
    resolved ? `${resolved.move.face}${resolved.move.turns === 3 ? "'" : resolved.move.turns === 2 ? '2' : ''}` : 'none';

  // 手工推导的黄金用例：每个可见面各一个，按人眼看到的运动进行核对
  // （例如 U 的前边在 U' 下向右移动，等等）。
  const golden: { name: string; pos: number[]; normal: Vec3; point: Vec3; drag: Vec3; want: string }[] = [
    { name: 'U front edge dragged +x', pos: [0, 1, 1], normal: [0, 1, 0], point: [0, 1.5, 1], drag: [1, 0, 0], want: "U'" },
    { name: 'U right edge dragged +z', pos: [1, 1, 0], normal: [0, 1, 0], point: [1, 1.5, 0], drag: [0, 0, 1], want: 'U' },
    { name: 'F top edge dragged +x', pos: [0, 1, 1], normal: [0, 0, 1], point: [0, 1, 1.5], drag: [1, 0, 0], want: 'F' },
    { name: 'R front edge dragged up', pos: [1, 0, 1], normal: [1, 0, 0], point: [1.5, 0, 1], drag: [0, 1, 0], want: 'R' },
    { name: 'D front edge dragged +x', pos: [0, -1, 1], normal: [0, -1, 0], point: [0, -1.5, 1], drag: [1, 0, 0], want: 'D' },
    { name: 'B top edge dragged +x', pos: [0, 1, -1], normal: [0, 0, -1], point: [0, 1, -1.5], drag: [1, 0, 0], want: "B'" },
  ];

  let goldenFailures = 0;
  for (const item of golden) {
    const index = findCubie(item.pos);
    const result = resolveDragTurn(state, index, item.normal, item.point, item.drag);
    const got = label(result);
    if (got !== item.want) {
      goldenFailures++;
      console.log(`       ${item.name}: want ${item.want}, got ${got}`);
    }
  }
  check('golden drag cases match hand-derived turns', goldenFailures === 0, `${goldenFailures} wrong`);

  // 对每个贴纸、每个面内方向检查结构性质。
  const NORMALS: Vec3[] = [
    [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
  ];

  let cases = 0;
  let unresolved = 0;
  let wrongFace = 0;
  let notOdd = 0;
  let leftLayer = 0;
  let radialAccepted = 0;
  let radialCases = 0;
  let hoverDisagree = 0;

  for (let index = 0; index < state.cubies.length; index++) {
    const cubie = state.cubies[index];

    for (const normal of NORMALS) {
      if (dot(normal, cubie.pos) !== 1) continue;

      const tangentA: Vec3 = Math.abs(normal[0]) === 1 ? [0, 1, 0] : [1, 0, 0];
      const tangentB = cross(normal, tangentA);

      const point: Vec3 = [
        cubie.pos[0] + normal[0] * 0.5 + tangentA[0] * 0.45,
        cubie.pos[1] + normal[1] * 0.5 + tangentA[1] * 0.45,
        cubie.pos[2] + normal[2] * 0.5 + tangentA[2] * 0.45,
      ];

      for (const sign of [1, -1]) {
        const direction: Vec3 = [tangentB[0] * sign, tangentB[1] * sign, tangentB[2] * sign];
        const resolved = resolveDragTurn(state, index, normal, point, direction);
        const reverse = resolveDragTurn(state, index, normal, point, [
          -direction[0],
          -direction[1],
          -direction[2],
        ]);
        cases++;

        if (!resolved || !reverse) {
          unresolved++;
          continue;
        }

        // 抓住一个贴纸时，转动的总是该贴纸所在的那个面。
        const info = FACE_AXIS[resolved.move.face];
        if (info.axis === 0 && normal[0] !== info.layer) wrongFace++;
        if (info.axis === 1 && normal[1] !== info.layer) wrongFace++;
        if (info.axis === 2 && normal[2] !== info.layer) wrongFace++;

        // 反向拖动必须得到相反的转动。
        if ((resolved.move.turns + reverse.move.turns) % 4 !== 0) notOdd++;

        // 该块必须始终留在被转动的那一层中。
        const after = state.clone();
        after.applyMove(resolved.move);
        if (after.cubies[index].pos[info.axis] !== cubie.pos[info.axis]) leftLayer++;

        // 悬停提示在实际拖动前就预示了将要转动的一层。它必须与拖动实际转动的
        // 层完全一致，否则每次抓取时提示都在说谎。
        const hover = layerOfSticker(cubie.rot, normal);
        if (!hover || hover.axis !== info.axis || hover.layer !== info.layer) hoverDisagree++;
      }

      // 沿半径方向径直向外拖动根本没有任何旋转方向；这种情况必须被拒绝，
      // 而不是悄悄转动某个层。
      const inPlane: Vec3 = [
        point[0] - normal[0] * dot(point, normal),
        point[1] - normal[1] * dot(point, normal),
        point[2] - normal[2] * dot(point, normal),
      ];
      const radius = Math.hypot(inPlane[0], inPlane[1], inPlane[2]);
      if (radius > 0.2) {
        radialCases++;
        const radial = resolveDragTurn(state, index, normal, point, [
          inPlane[0] / radius,
          inPlane[1] / radius,
          inPlane[2] / radius,
        ]);
        if (radial) radialAccepted++;
      }
    }
  }

  check(`${cases} drag cases all resolve`, unresolved === 0, `${unresolved} unresolved`);
  check('a drag always turns the face that was grabbed', wrongFace === 0, `${wrongFace} wrong face`);
  check('reversing the drag inverts the turn', notOdd === 0, `${notOdd} not inverted`);
  check('the grabbed piece stays inside the turned layer', leftLayer === 0, `${leftLayer} escaped`);
  check('the hover cue names the layer the drag turns', hoverDisagree === 0, `${hoverDisagree} disagreed`);
  check(
    `a purely radial drag is refused (${radialCases} cases)`,
    radialAccepted === 0,
    `${radialAccepted} accepted`,
  );

  // 中心块的贴纸恰好位于旋转轴上，在这里正负号没有定义。屏幕空间的判定必须
  // 对每个方向都能给出答案 —— 否则两个方向中会有一个悄无声息地不起作用，
  // 这正是以前在 U 面中心上/下拖动时出现的问题。
  const centreIndex = state.cubies.findIndex(
    (c) => c.pos[0] === 0 && c.pos[1] === 1 && c.pos[2] === 0,
  );
  const centreNormal: Vec3 = [0, 1, 0];
  const centreHit: Vec3 = [0, 1.5, 0];
  const toCamera: Vec3 = [5.0 - centreHit[0], 4.25 - centreHit[1], 6.35 - centreHit[2]];

  const centreCubie = state.cubies[centreIndex];
  const basis = facePlaneBasis(centreNormal, toCamera, [0, 1, 0]);
  check('the face plane basis is orthonormal and in the plane', (() => {
    if (!basis) return false;
    const inPlane =
      Math.abs(dot(basis.toward, centreNormal)) < 1e-9 &&
      Math.abs(dot(basis.side, centreNormal)) < 1e-9;
    const orthogonal = Math.abs(dot(basis.toward, basis.side)) < 1e-9;
    const unit =
      Math.abs(Math.hypot(...basis.toward) - 1) < 1e-9 &&
      Math.abs(Math.hypot(...basis.side) - 1) < 1e-9;
    return inPlane && orthogonal && unit;
  })());
  check('a face centre is recognised as on the axis', isOnAxis(centreNormal, centreHit));
  check(
    'a corner sticker is not treated as on the axis',
    !isOnAxis([1, 0, 0], [1.48, 1.4, 1.4]),
  );

  // 在该相机下 U 面的屏幕基向量：“朝向观察者”指向屏幕下方，与之配对的方向
  // 指向右方。拖动是在这个固定基中判定的，它不会随拖动距离增加而旋转。
  const towardScreen: [number, number] = [0, 120];
  const sideScreen: [number, number] = [120, 0];
  const drags: { name: string; drag: [number, number]; want: 1 | -1 }[] = [
    { name: 'right', drag: [62, 0], want: 1 },
    { name: 'left', drag: [-62, 0], want: -1 },
    { name: 'down', drag: [0, 62], want: 1 },
    { name: 'up', drag: [0, -62], want: -1 },
  ];
  let wrongSign = 0;
  for (const item of drags) {
    if (classifyDragSign(item.drag, towardScreen, sideScreen) !== item.want) wrongSign++;
  }
  check('screen drag reads all four directions', wrongSign === 0, `${wrongSign} wrong`);

  let centreMoves = 0;
  let centreNotInverse = 0;
  let centreSame = 0;
  for (const item of drags) {
    const sign = classifyDragSign(item.drag, towardScreen, sideScreen);
    const move = resolveCentreGrab(centreCubie.rot, centreNormal, sign);
    const opposite = resolveCentreGrab(centreCubie.rot, centreNormal, sign > 0 ? -1 : 1);
    if (move) centreMoves++;
    if (move && opposite) {
      if ((move.move.turns + opposite.move.turns) % 4 !== 0) centreNotInverse++;
      if (move.move.turns === opposite.move.turns) centreSame++;
    }
    if (move && move.move.face !== 'U') wrongSign++;
  }
  check('a centre grab resolves in every direction', centreMoves === drags.length, `${centreMoves}`);
  check('opposite drags from the centre are inverses', centreNotInverse === 0, `${centreNotInverse}`);
  check('opposite drags from the centre are not the same turn', centreSame === 0, `${centreSame}`);
  check('a centre grab turns the grabbed face', wrongSign === 0, `${wrongSign} wrong face`);

  // 命中黑色塑料（缝隙 / 圆角倒角）时，必须解析到表面点所在的那个面，
  // 绝不能解析到只是朝向镜头的贴纸。
  const rayDir: Vec3 = [-0.537, -0.456, -0.681];
  const cornerIndex = state.cubies.findIndex(
    (c) => c.pos[0] === 1 && c.pos[1] === 1 && c.pos[2] === 1,
  );
  const corner = state.cubies[cornerIndex];

  const seamOnU = nearestSticker(corner, [0.9, 1.48, 0.9], rayDir);
  check('a seam hit on the U face resolves to U', seamOnU?.[1] === 1, JSON.stringify(seamOnU));

  const seamOnF = nearestSticker(corner, [0.9, 0.9, 1.48], rayDir);
  check('a seam hit on the F face resolves to F', seamOnF?.[2] === 1, JSON.stringify(seamOnF));

  let farSide = 0;
  for (const hit of [[0.9, 1.48, 0.9], [1.48, 0.9, 0.9], [0.9, 0.9, 1.48]] as Vec3[]) {
    const normal = nearestSticker(corner, hit, rayDir);
    if (!normal) {
      farSide++;
      continue;
    }
    if (-dot(matVec(corner.rot, normal), rayDir) <= 0.05) farSide++;
  }
  check('a body hit never selects a sticker facing away', farSide === 0, `${farSide} hidden`);

  // 在爆炸视图中，块绘制在 `pos * (1 + explode * 0.55)` 处；本体命中的偏移
  // 必须以这个视觉中心为基准来测量。
  const explodeScale = 1 + 0.55;
  const visualCenter: Vec3 = [
    corner.pos[0] * explodeScale,
    corner.pos[1] * explodeScale,
    corner.pos[2] * explodeScale,
  ];
  const explodedHit: Vec3 = [
    visualCenter[0] + 0.1,
    visualCenter[1] + 0.49,
    visualCenter[2] + 0.1,
  ];
  const explodedSeam = nearestSticker(corner, explodedHit, rayDir, visualCenter);
  check(
    'an exploded seam hit is measured from the visual centre',
    explodedSeam?.[1] === 1,
    JSON.stringify(explodedSeam),
  );
}

console.log('\n[10] facelet decoding, legality checks, G1 split');
{
  const solved = fromFacelets(SOLVED_FACELETS);
  check('the solved string decodes to a solved state', solved.isSolved());

  let differences = 0;
  for (let i = 0; i < 200; i++) {
    const state = new CubeState();
    state.applyMoves(randomScramble({ length: 30 }));

    const back = fromFacelets(state.toFacelets());
    for (let k = 0; k < state.cubies.length; k++) {
      const before = state.cubies[k];
      const after = back.cubies[k];
      // 中心块是单色块；中心自转不可见，编解码器会把它们保持为单位旋转，
      // 因此只比较角块和棱块。
      if (Math.abs(before.home[0]) + Math.abs(before.home[1]) + Math.abs(before.home[2]) === 1) continue;
      if (!vecEquals(before.pos, after.pos)) differences++;
      for (let m = 0; m < 9; m++) if (before.rot[m] !== after.rot[m]) differences++;
    }
    if (back.toFacelets() !== state.toFacelets()) differences++;
  }
  check('200 random states decode back identically', differences === 0, `${differences} differences`);

  const swap = (text: string, a: number, b: number): string => {
    const letters = text.split('');
    [letters[a], letters[b]] = [letters[b], letters[a]];
    return letters.join('');
  };
  const rejected = (label: string, text: string, expected: FaceletErrorCode) => {
    let threw = false;
    let code: FaceletErrorCode | null = null;
    try {
      fromFacelets(text);
    } catch (error) {
      threw = error instanceof FaceletError;
      code = error instanceof FaceletError ? error.code : null;
    }
    check(label, threw && code === expected, `got ${String(code)}, expected ${expected}`);
  };

  // 单独翻转一个棱块：U 面（第 2 行，第 1 列）<-> F 面（第 0 行，第 1 列）。
  rejected('a single flipped edge is rejected', swap(SOLVED_FACELETS, 7, 19), 'EDGE_FLIP');

  // 单独扭转一个角块：循环置换 URF 角块的三个贴纸。
  const twisted = (() => {
    const letters = SOLVED_FACELETS.split('');
    const held = letters[8];
    letters[8] = letters[9];
    letters[9] = letters[20];
    letters[20] = held;
    return letters.join('');
  })();
  rejected('a single twisted corner is rejected', twisted, 'CORNER_TWIST');

  // 交换两个完整的棱块会破坏排列奇偶性。
  const parity = swap(swap(SOLVED_FACELETS, 7, 5), 19, 10);
  rejected('two swapped edges are rejected (parity)', parity, 'PARITY');

  rejected('a 53-character string is rejected', SOLVED_FACELETS.slice(0, 53), 'LENGTH');
  rejected('an unknown colour is rejected', `X${SOLVED_FACELETS.slice(1)}`, 'UNKNOWN_COLOR');

  // `split` 必须标出真正的 G1 边界，这样状态标签的着色才可信。
  let badSplit = 0;
  let notInG1 = 0;
  for (let i = 0; i < 30; i++) {
    const state = new CubeState();
    state.applyMoves(randomScramble());
    const solution = solveKociemba(state);

    if (solution.split < 0 || solution.split > solution.moves.length) badSplit++;

    const phase1 = state.clone();
    phase1.applyMoves(solution.moves.slice(0, solution.split));
    if (!isInG1(coordsOf(FastCube.from(phase1)))) notInG1++;
  }
  check('split stays inside the solution', badSplit === 0, `${badSplit} out of range`);
  check('replaying phase 1 lands in G1', notInG1 === 0, `${notInG1} not in G1`);
}

console.log('\n[11] keyboard mapping');
{
  const key = (k: string, extra: Partial<KeyEventLike> = {}): KeyAction =>
    resolveKey({ key: k, ...extra });

  const turnOf = (action: KeyAction): string => {
    if (action.type !== 'turn') return action.type;
    const { face, turns } = action.move;
    return `${face}${turns === 2 ? '2' : turns === 3 ? "'" : ''}`;
  };

  // 操作面都放在左手区：Q/E = 下/上，W/A/S/D = 前/左/后/右。
  check('w turns F', turnOf(key('w')) === 'F');
  check('a turns L', turnOf(key('a')) === 'L');
  check('s turns B', turnOf(key('s')) === 'B');
  check('d turns R', turnOf(key('d')) === 'R');
  check('e turns U', turnOf(key('e')) === 'U');
  check('q turns D', turnOf(key('q')) === 'D');
  check("Shift+W turns F'", turnOf(key('W', { shiftKey: true })) === "F'");
  check('Shift+Q turns D\'', turnOf(key('Q', { shiftKey: true })) === "D'");
  check('CapsLock W still means F', turnOf(key('W')) === 'F');
  check('the old home-row face keys are gone', key('u').type === 'none' && key('l').type === 'none');

  // 带修饰键的按键属于浏览器：`Ctrl+R` 在页面看到它之前就已经触发刷新，
  // 这也是 180° 手势改用连按两次的原因。
  check('Ctrl+R is left to the browser', key('r', { ctrlKey: true }).type === 'none');
  check('Cmd+R is left to the browser', key('r', { metaKey: true }).type === 'none');
  check('Alt+R is left to the browser', key('r', { altKey: true }).type === 'none');
  check('Ctrl+S is left to the browser', key('s', { ctrlKey: true }).type === 'none');
  check('an IME composition is ignored', key('w', { isComposing: true }).type === 'none');
  check('autorepeat does not spam turns', key('w', { repeat: true }).type === 'none');
  const scrub = key('ArrowRight', { repeat: true });
  check('autorepeat does scrub the timeline', scrub.type === 'step' && scrub.delta === 1);
  check(
    'a focused form control keeps its keys',
    key('w', { target: { tagName: 'INPUT' } }).type === 'none',
  );
  check(
    'Escape still works while a control has focus',
    key('Escape', { target: { tagName: 'SELECT' } }).type === 'escape',
  );
  check(
    'a focused button owns Enter (Tab + Enter activates it)',
    key('Enter', { target: { tagName: 'BUTTON' } }).type === 'none',
  );
  check(
    'a focused button owns Space',
    key(' ', { target: { tagName: 'BUTTON' } }).type === 'none',
  );
  check(
    '? still works while a button has focus',
    key('?', { shiftKey: true, target: { tagName: 'BUTTON' } }).type === 'toggleHelp',
  );

  check('Space is play/pause', key(' ').type === 'playPause');
  check('Escape is the single way out', key('Escape').type === 'escape');
  // `?` 在焦点位于 HUD 控件上时也必须有效：下拉框或速度滑块在使用后会保持焦点，
  // 此时若丢失帮助切换功能，看起来就像是按键坏了。
  check('? toggles the card', key('?', { shiftKey: true }).type === 'toggleHelp');
  check('? works while a select has focus', key('?', { shiftKey: true, target: { tagName: 'SELECT' } }).type === 'toggleHelp');
  check('? works while a slider has focus', key('?', { shiftKey: true, target: { tagName: 'INPUT', type: 'range' } }).type === 'toggleHelp');
  check('a full-width ？ toggles the card', key('？', { shiftKey: true }).type === 'toggleHelp');
  check('Shift+/ toggles the card', key('/', { shiftKey: true }).type === 'toggleHelp');
  check(
    '? in a text field stays text',
    key('?', { shiftKey: true, target: { tagName: 'TEXTAREA' } }).type === 'none',
  );
  check(
    '? in a text input stays text',
    key('?', { shiftKey: true, target: { tagName: 'INPUT', type: 'text' } }).type === 'none',
  );
  check('2 no longer arms anything', key('2').type === 'none');
  check('@ does nothing', key('@', { shiftKey: true }).type === 'none');

  // 连按两次 = 180°：只有两个相同的 90° 转动才会合并。
  const merge = (face: Face | null, gap: number, next: Move): boolean =>
    shouldMerge(face, 1000, next, 1000 + gap);
  const quarter = (face: Face): Move => ({ face, turns: 1 });

  check('two R presses inside the window merge', merge('R', 120, quarter('R')));
  check('two R presses just inside the window merge', merge('R', 320, quarter('R')));
  check('two R presses outside the window stay separate', !merge('R', 400, quarter('R')));
  check('R then U does not merge', !merge('R', 120, quarter('U')));
  check('R then R\' does not merge', !merge('R', 120, { face: 'R', turns: 3 }));
  check('R2 does not merge', !merge('R', 120, { face: 'R', turns: 2 }));
  check('a first press never merges', !shouldMerge(null, 0, quarter('R'), 100));

  // 中间插入的命令必须打断这个手势；否则在“打乱 R”前后按下的同一个面键
  // 可能合并成一次 180° 转动 —— 动画队列就会去延长一个打乱动作，而不是转动该层。
  const tap = createTapState();
  const pressF: KeyAction = { type: 'turn', move: quarter('F') };
  check('two F presses merge through the keyboard state', !nextMerge(tap, pressF, 1000) && nextMerge(tap, pressF, 1100));
  const tapAfterCommand = createTapState();
  nextMerge(tapAfterCommand, pressF, 1000);
  check('a command between two F presses resets the gesture', !nextMerge(tapAfterCommand, { type: 'scramble' }, 1050));
  check('the F after a command starts a fresh press', !nextMerge(tapAfterCommand, pressF, 1100));
  const tapAfterReset = createTapState();
  nextMerge(tapAfterReset, pressF, 1000);
  nextMerge(tapAfterReset, { type: 'reset' }, 1050);
  check('reset also breaks the half-turn gesture', !nextMerge(tapAfterReset, pressF, 1100));

  const step = (k: string): number => {
    const action = key(k);
    return action.type === 'step' ? action.delta : 0;
  };
  check('arrow keys step by one', step('ArrowLeft') === -1 && step('ArrowRight') === 1);
  check('PageUp/PageDown step by ten', step('PageUp') === -10 && step('PageDown') === 10);

  const edge = (k: string): string => {
    const action = key(k);
    return action.type === 'seekEdge' ? action.edge : 'none';
  };
  check('Home/End seek the edges', edge('Home') === 'start' && edge('End') === 'end');

  const speedOf = (k: string, extra: Partial<KeyEventLike> = {}): number => {
    const action = key(k, extra);
    return action.type === 'speed' ? action.delta : 0;
  };
  check('↑ raises the speed', speedOf('ArrowUp') === 1);
  check('↓ lowers the speed', speedOf('ArrowDown') === -1);
  check('↑/↓ can be held to ramp the speed', speedOf('ArrowUp', { repeat: true }) === 1);
  check('the old bracket keys no longer bound', speedOf(']') === 0 && speedOf('[') === 0);

  check('v cycles the view', key('v').type === 'cycleView');
  check('r scrambles', key('r').type === 'scramble');
  check('f resets', key('f').type === 'reset');
  check('Enter solves', key('Enter').type === 'solve');
  check('b explodes', key('b').type === 'explode');
  check('x compares', key('x').type === 'compare');
  check('Space is play/pause only, never scramble',
    key(' ').type === 'playPause' && key(' ').type !== 'scramble');
  check('the old command letters are free for faces',
    key('c').type === 'none' && key('t').type === 'none');
  check('an unmapped key does nothing', key('z').type === 'none');
}

console.log('\n[12] seeded scramble generator');
{
  const a = randomScramble({ length: 20, random: mulberry32(12345) });
  const b = randomScramble({ length: 20, random: mulberry32(12345) });
  const c = randomScramble({ length: 20, random: mulberry32(54321) });

  check('the same seed reproduces the same scramble', formatMoves(a) === formatMoves(b), formatMoves(a));
  check('a different seed gives a different scramble', formatMoves(a) !== formatMoves(c));

  let repeats = 0;
  for (const sequence of [a, c, randomScramble({ length: 40 })]) {
    for (let i = 1; i < sequence.length; i++) if (sequence[i].face === sequence[i - 1].face) repeats++;
  }
  check('no two consecutive moves share a face', repeats === 0, `${repeats} repeats`);

  const degenerate = randomScramble({ length: 8, random: () => 0 });
  let degenerateRepeats = 0;
  for (let i = 1; i < degenerate.length; i++) {
    if (degenerate[i].face === degenerate[i - 1].face) degenerateRepeats++;
  }
  check(
    'a constant random source still terminates without repeated faces',
    degenerate.length === 8 && degenerateRepeats === 0,
    `${degenerate.length} moves, ${degenerateRepeats} repeats`,
  );

  const cli = parseCliArgs(['--length', '1', '--seed', '42', '10']);
  check(
    'cli parser keeps flag values out of positional arguments',
    cli.positional.length === 1 &&
      cli.positional[0] === '10' &&
      cli.numberFlag('length') === 1 &&
      cli.numberFlag('seed') === 42,
  );
  const terminated = parseCliArgs(['5', '--', '--not-a-flag']);
  check(
    'cli parser treats everything after -- as positional',
    terminated.positional.join('|') === '5|--not-a-flag' && terminated.stringFlag('length') === null,
    terminated.positional.join('|'),
  );
  const rejects = (fn: () => unknown): boolean => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };
  check('cli parser rejects a flag without a value', rejects(() => parseCliArgs(['--seed'])));
  check(
    'cli parser rejects a non-numeric value',
    rejects(() => parseCliArgs(['--length', 'abc']).numberFlag('length')),
  );
}

console.log('\n[13] baked ambient occlusion field');
{
  const homes: Vec3[] = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    if (x !== 0 || y !== 0 || z !== 0) homes.push([x, y, z]);
  }
  const kinds = homes.map(pieceKindOf);
  check(
    'the 26 pieces split into 8 corners, 12 edges, 6 centres',
    kinds.filter((k) => k === 'corner').length === 8 &&
      kinds.filter((k) => k === 'edge').length === 12 &&
      kinds.filter((k) => k === 'center').length === 6,
  );

  let landsOnCanonical = true;
  let preservesLength = true;
  const probe: Vec3 = [0.37, -0.21, 0.48];
  const probeLength = Math.hypot(...probe);
  for (const home of homes) {
    const toCanonical = canonicalTransform(home);
    if (!vecEquals(toCanonical(home), CANONICAL_HOME[pieceKindOf(home)])) landsOnCanonical = false;
    if (Math.abs(Math.hypot(...toCanonical(probe)) - probeLength) > 1e-12) preservesLength = false;
  }
  check('the canonical transform maps each home onto its canonical slot', landsOnCanonical);
  check('the canonical transform is a signed permutation', preservesLength);

  const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  let stickerMin = 1;
  let exteriorMin = 1;
  let seamMax = 0;
  for (const home of homes) {
    for (let axis = 0; axis < 3; axis++) {
      const outward = home[axis];
      for (const dir of [1, -1]) {
        const normal: Vec3 = [axes[axis][0] * dir, axes[axis][1] * dir, axes[axis][2] * dir];
        const local: Vec3 = [normal[0] * 0.48, normal[1] * 0.48, normal[2] * 0.48];
        const value = evaluateAoAt(home, local, normal);
        if (outward !== 0 && dir === Math.sign(outward)) exteriorMin = Math.min(exteriorMin, value);
        else seamMax = Math.max(seamMax, value);
      }
      if (outward !== 0) {
        const sign = Math.sign(outward);
        const normal: Vec3 = [axes[axis][0] * sign, axes[axis][1] * sign, axes[axis][2] * sign];
        const local: Vec3 = [normal[0] * 0.49, normal[1] * 0.49, normal[2] * 0.49];
        stickerMin = Math.min(stickerMin, evaluateAoAt(home, local, normal));
      }
    }
  }
  check('sticker surfaces are unoccluded (AO = 1)', stickerMin === 1, `min ${stickerMin}`);
  check('exterior body face centres are unoccluded (AO = 1)', exteriorMin === 1, `min ${exteriorMin}`);
  check('body faces looking into a seam are occluded (AO < 0.2)', seamMax < 0.2, `max ${seamMax}`);

  // 沿着圆角倒角从外表面进入缝隙，AO 场必须单调下降；镜像对称的块必须烘焙出
  // 完全相同的数值。
  const bevel: number[] = [];
  let mirrorError = 0;
  for (let deg = 0; deg <= 90; deg += 15) {
    const angle = (deg * Math.PI) / 180;
    const nx = Math.cos(angle);
    const ny = -Math.sin(angle);
    const local: Vec3 = [0.38 + 0.1 * nx, -0.38 + 0.1 * ny, 0.2];
    const normal: Vec3 = [nx, ny, 0];
    const value = aoAt([1, 1, 1], local, normal);
    const mirrored = aoAt([-1, 1, 1], [-local[0], local[1], local[2]], [-nx, ny, 0]);
    bevel.push(value);
    mirrorError = Math.max(mirrorError, Math.abs(value - mirrored));
  }
  check(
    'AO falls off along a bevel from 1 at the outer face to ~0.1 in the seam',
    bevel[0] === 1 && bevel[bevel.length - 1] < 0.15 &&
      bevel.every((v, i) => i === 0 || v <= bevel[i - 1]),
    bevel.map((v) => v.toFixed(2)).join(' '),
  );
  check('mirrored pieces bake identical AO', mirrorError === 0, `max error ${mirrorError}`);

  const before = sampleCanonicalAo('corner', [0.38 + 0.1 * Math.SQRT1_2, -0.38 + 0.1 * Math.SQRT1_2, 0.2], [Math.SQRT1_2, -Math.SQRT1_2, 0]);
  resetAoCache();
  const after = sampleCanonicalAo('corner', [0.38 + 0.1 * Math.SQRT1_2, -0.38 + 0.1 * Math.SQRT1_2, 0.2], [Math.SQRT1_2, -Math.SQRT1_2, 0]);
  check('the memoised field reproduces identical values after a cache reset', before === after, `${before} vs ${after}`);
}

console.log('\n[14] PCSS shader patch matches the installed three.js chunks');
{
  const source = THREE.ShaderChunk.shadowmap_pars_fragment;
  const upgradeHint = '升级 three 需同步更新 src/scene/pcss.ts 中的 getShadow 标记';

  // 旧版基于比较的补丁（PCFShadowMap / sampler2DShadow）。
  const patched = patchShadowChunk(source, DEFAULT_PCSS);
  check('shadowmap_pars_fragment contains the expected getShadow markers', patched !== null, upgradeHint);
  check(
    'patched chunk installs the PCSS getShadow',
    patched !== null && patched.includes('pcssDepthAt') && patched.includes('float getShadow('),
  );
  check(
    'patch keeps the original VSM branch',
    patched !== null && patched.includes('#elif defined( SHADOWMAP_TYPE_VSM )'),
  );
  check(
    'patch handles both standard and reversed depth conventions',
    patched !== null &&
      patched.includes('pcssDistance') &&
      patched.includes('USE_REVERSED_DEPTH_BUFFER') &&
      patched.split('USE_REVERSED_DEPTH_BUFFER').length >= 4,
  );
  check(
    'a chunk with missing markers is reported as a failed patch, not silently accepted',
    patchShadowChunk('float getShadow() { return 1.0; }', DEFAULT_PCSS) === null,
  );

  // 默认的原始深度补丁（BasicShadowMap / 普通 sampler2D）。
  const raw = rawPcssShadowFunction(DEFAULT_PCSS);
  const basic = patchShadowChunkBasic(source, DEFAULT_PCSS);
  check('the BasicShadowMap getShadow signature is present in the shadow chunk', basic !== null, upgradeHint);
  check(
    'raw-depth PCSS reads the stored depth directly instead of binary-searching comparisons',
    raw.includes('texture2D( shadowMap, uv ).r') &&
      !raw.includes('pcssDepthAt') &&
      !raw.includes('texture( shadowMap, vec3('),
  );
  check(
    'raw-depth patch installs its getShadow and keeps the PCF/VSM branches',
    basic !== null &&
      basic.includes('pcssRawDistance') &&
      basic.includes('float getShadow( sampler2DShadow shadowMap') &&
      basic.includes('#elif defined( SHADOWMAP_TYPE_VSM )') &&
      basic.includes('float getShadow( sampler2D shadowMap'),
  );
  check(
    'raw-depth patch handles both standard and reversed depth conventions',
    raw.includes('USE_REVERSED_DEPTH_BUFFER') && raw.split('USE_REVERSED_DEPTH_BUFFER').length >= 5,
  );
  check(
    'raw-depth patch rejects missing markers instead of corrupting the chunk',
    patchShadowChunkBasic('float getShadow() { return 1.0; }', DEFAULT_PCSS) === null,
  );
  check(
    'PCF and Basic patches are independent (either order leaves both intact)',
    patched !== null &&
      basic !== null &&
      patchShadowChunkBasic(patched, DEFAULT_PCSS) !== null &&
      patchShadowChunk(basic, DEFAULT_PCSS) !== null,
  );

  console.log('\n[14e] post-processing settings, quality relief and shader hooks');
  {
    const defaults = parsePostSettings('');
    check(
      'default enables every post effect',
      defaults.enabled && defaults.ao && defaults.bloom && defaults.fxaa && defaults.reflection,
    );
    check('?post=off disables the chain', parsePostSettings('?post=off').enabled === false);
    const subset = parsePostSettings('?post=ao,bloom');
    check(
      '?post=ao,bloom enables only those toggles',
      subset.enabled && subset.ao && subset.bloom && !subset.fxaa && !subset.reflection,
    );
    const bogus = parsePostSettings('?post=nonsense');
    check(
      'unknown ?post values keep the defaults',
      bogus.enabled && bogus.ao && bogus.bloom && bogus.fxaa && bogus.reflection,
    );

    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: 'void main() {\n#include <common>\n#include <begin_vertex>\n}',
      fragmentShader: 'void main() {\n#include <common>\n#include <aomap_fragment>\n#include <opaque_fragment>\n}',
    };
    injectScreenAo(shader);
    check(
      'screen AO injects its uniforms and scales indirect light after aomap_fragment',
      Boolean(shader.uniforms.uScreenAoMap && shader.uniforms.uScreenAoStrength && shader.uniforms.uScreenAoSize) &&
        shader.fragmentShader.includes('reflectedLight.indirectDiffuse *= screenAo') &&
        shader.fragmentShader.includes('clearcoatSpecularIndirect *= screenAo') &&
        shader.fragmentShader.indexOf('indirectDiffuse *= screenAo') >
          shader.fragmentShader.indexOf('#include <aomap_fragment>'),
    );
    injectPlanarReflection(shader);
    check(
      'planar reflection injects the world position and adds colour before opaque_fragment',
      shader.vertexShader.includes('vReflWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz') &&
        shader.fragmentShader.includes('outgoingLight += reflColor') &&
        shader.fragmentShader.indexOf('outgoingLight += reflColor') <
          shader.fragmentShader.indexOf('#include <opaque_fragment>') &&
        Boolean(shader.uniforms.uReflectionMap && shader.uniforms.uReflectionStrength),
    );
    check(
      'screen AO and reflection hooks coexist on one material',
      shader.fragmentShader.includes('indirectDiffuse *= screenAo') &&
        shader.fragmentShader.includes('outgoingLight += reflColor') &&
        shader.fragmentShader.includes('uniform sampler2D uScreenAoMap') &&
        shader.fragmentShader.includes('uniform sampler2D uReflectionMap'),
    );

    const g = globalThis as { window?: unknown };
    const hadWindow = 'window' in g;
    const previousWindow = g.window;
    g.window = { devicePixelRatio: 2 };
    try {
      const applied: number[] = [];
      let reliefs = 0;
      const adaptive = new AdaptivePixelRatio(
        { setPixelRatio: (ratio) => applied.push(ratio), setSize: () => {} },
        true,
        () => {
          if (reliefs < 2) {
            reliefs++;
            return true;
          }
          return false;
        },
      );
      for (let i = 0; i < 10; i++) adaptive.sample(0.75);
      check(
        'quality relief is tried before the pixel ratio drops',
        reliefs === 2 && applied.length === 0 && adaptive.capValue === 2,
        `reliefs=${reliefs} applied=${applied.join(',')} cap=${adaptive.capValue}`,
      );
      for (let i = 0; i < 10; i++) adaptive.sample(0.75);
      check(
        'once relief is exhausted the pixel ratio degrades',
        applied.length > 0 && adaptive.capValue < 2,
        `applied=${applied.join(',')} cap=${adaptive.capValue}`,
      );

      let calledOff = 0;
      const disabled = new AdaptivePixelRatio(
        { setPixelRatio: () => {}, setSize: () => {} },
        false,
        () => {
          calledOff++;
          return true;
        },
      );
      for (let i = 0; i < 10; i++) disabled.sample(0.75);
      check('disabled adaptive quality never asks for relief', calledOff === 0);
    } finally {
      if (hadWindow) g.window = previousWindow;
      else delete g.window;
    }
  }

  console.log('\n[14f] mode-switch links keep presentation parameters');
  {
    let url = new URL('https://example.test/CGProject2/?size=4');
    carryPresentationParams('?size=3&light=warm&post=off&shadow=pcf', url);
    check(
      'light / post / shadow carry across cube-size switches',
      url.searchParams.get('size') === '4' &&
        url.searchParams.get('light') === 'warm' &&
        url.searchParams.get('post') === 'off' &&
        url.searchParams.get('shadow') === 'pcf',
      url.search,
    );

    url = new URL('https://example.test/CGProject2/?size=5');
    carryPresentationParams('?nopcss', url);
    check('?nopcss carries across cube-size switches', url.searchParams.has('nopcss'), url.search);

    url = new URL('https://example.test/CGProject2/?size=4&post=full');
    carryPresentationParams('?post=off', url);
    check(
      'an explicit parameter on the target link is not overwritten',
      url.searchParams.get('post') === 'full',
      url.search,
    );

    url = new URL('https://example.test/CGProject2/?size=4');
    carryPresentationParams('', url);
    check('no parameters leaves the target link unchanged', url.search === '?size=4', url.search);
  }

  console.log('\n[14d] ?shadow / ?nopcss selects the shadow backend');
  check('default selects raw-depth PCSS', parseShadowMode('') === 'pcss');
  check('?shadow=pcss selects raw-depth PCSS', parseShadowMode('?shadow=pcss') === 'pcss');
  check('?shadow=pcf selects the legacy compare PCSS', parseShadowMode('?shadow=pcf') === 'pcf');
  check('?shadow=soft selects stock PCF', parseShadowMode('?shadow=soft') === 'soft');
  check('?nopcss selects the same path as stock PCF', parseShadowMode('?nopcss') === 'soft');
  check('unknown ?shadow values fall back to raw-depth PCSS', parseShadowMode('?shadow=bogus') === 'pcss');

  const originalChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const fakeRenderer = { shadowMap: { type: THREE.PCFShadowMap } } as unknown as THREE.WebGLRenderer;
  const originalWarn = console.warn;
  try {
    check(
      'pcss selects BasicShadowMap and installs the raw-depth patch',
      configureShadows(fakeRenderer, 'pcss', DEFAULT_PCSS) === 'pcss-raw' &&
        fakeRenderer.shadowMap.type === THREE.BasicShadowMap,
    );
    THREE.ShaderChunk.shadowmap_pars_fragment = originalChunk;

    check(
      'pcf selects PCFShadowMap and installs the legacy compare patch',
      configureShadows(fakeRenderer, 'pcf', DEFAULT_PCSS) === 'pcss-compare' &&
        fakeRenderer.shadowMap.type === THREE.PCFShadowMap,
    );
    THREE.ShaderChunk.shadowmap_pars_fragment = originalChunk;

    // 模拟 three.js 升级后重命名了 getShadow 标记的情况。
    THREE.ShaderChunk.shadowmap_pars_fragment = 'float getShadow() { return 1.0; }';
    let warnings = 0;
    console.warn = () => {
      warnings++;
    };
    check(
      'a failed raw-depth patch falls back to stock PCFShadowMap with one warning',
      configureShadows(fakeRenderer, 'pcss', DEFAULT_PCSS) === 'pcf' &&
        fakeRenderer.shadowMap.type === THREE.PCFShadowMap &&
        warnings === 1,
    );
    warnings = 0;
    check(
      'a failed compare patch falls back to stock PCFShadowMap with one warning',
      configureShadows(fakeRenderer, 'pcf', DEFAULT_PCSS) === 'pcf' &&
        fakeRenderer.shadowMap.type === THREE.PCFShadowMap &&
        warnings === 1,
    );
    warnings = 0;
    check(
      'soft selects stock PCFShadowMap without a warning',
      configureShadows(fakeRenderer, 'soft', DEFAULT_PCSS) === 'pcf' &&
        fakeRenderer.shadowMap.type === THREE.PCFShadowMap &&
        warnings === 0,
    );
  } finally {
    console.warn = originalWarn;
    THREE.ShaderChunk.shadowmap_pars_fragment = originalChunk;
  }
}

console.log('\n[14b] camera framing distance stays within the orbit limit');
{
  const aspect = 0.3; // 比任何手机都窄；取景需要超过 18 个世界单位的距离
  check('the orbit limit is raised when the viewport needs more distance', maxOrbitDistance(aspect) >= framingDistance(aspect));
  check('the default limit stays 18 on ordinary viewports', maxOrbitDistance(16 / 9) === 18);
}

class FakeWorker {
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

function fakeSolved(worker: FakeWorker, solveIndex = 1): void {
  const message = worker.posted[solveIndex] as { id: number };
  worker.reply({
    type: 'solved',
    id: message.id,
    moves: ['R', "U'"],
    split: 1,
    phase1: 1,
    phase2: 1,
    length: 2,
    nodes: 1,
    searchMs: 1,
    truncated: false,
  });
}

console.log('\n[14c] adaptive pixel ratio ignores a single tab-switch hitch');
{
  const global = globalThis as { window?: unknown };
  const hadWindow = 'window' in global;
  const previousWindow = global.window;
  global.window = { devicePixelRatio: 2 };
  try {
    const applied: number[] = [];
    const adaptive = new AdaptivePixelRatio(
      { setPixelRatio: (ratio) => applied.push(ratio), setSize: () => {} },
      true,
    );
    adaptive.sample(10);
    for (let i = 0; i < 300; i++) adaptive.sample(1 / 60);
    check(
      'one long frame does not degrade a 60 fps device',
      applied.length === 0 && adaptive.capValue === 2,
      `cap=${adaptive.capValue} applied=${applied.join(',')}`,
    );

    const slowApplied: number[] = [];
    const slow = new AdaptivePixelRatio(
      { setPixelRatio: (ratio) => slowApplied.push(ratio), setSize: () => {} },
      true,
    );
    for (let i = 0; i < 5; i++) slow.sample(0.75);
    check(
      'consecutive long frames still degrade a genuinely slow device',
      slowApplied.length > 0 && slow.capValue < 2,
      `cap=${slow.capValue} applied=${slowApplied.join(',')}`,
    );
  } finally {
    if (hadWindow) global.window = previousWindow;
    else delete global.window;
  }
}

async function runClientChecks(): Promise<void> {
  console.log('\n[15] two-phase client worker lifecycle');
  const workers: FakeWorker[] = [];
  const client = new TwoPhaseClient({
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    },
  });
  const cube = FastCube.from(new CubeState());

  const pending = client.solve(cube);
  const first = workers[0];
  check(
    'solve creates a worker and sends prepare then solve',
    workers.length === 1 &&
      (first.posted[0] as { type?: string } | undefined)?.type === 'prepare' &&
      (first.posted[1] as { type?: string } | undefined)?.type === 'solve',
  );
  fakeSolved(first);
  const result = await pending;
  check('a solved message resolves the promise', result.length === 2 && result.moves.join(' ') === "R U'");

  const inFlight = client.solve(cube);
  let cancelledRejected = false;
  inFlight.catch((error: Error) => {
    cancelledRejected = String(error).includes('cancelled');
  });
  client.cancel();
  await inFlight.catch(() => undefined);
  check('cancel terminates the worker and rejects the in-flight solve', cancelledRejected && first.terminated);

  const retry = client.solve(cube);
  check('a later solve creates a fresh worker after cancellation', workers.length === 2);
  fakeSolved(workers[1]);
  const retried = await retry;
  check('the rebuilt worker resolves normally', retried.moves.join(' ') === "R U'");

  const stalled = client.solve(cube, 20);
  let timedOut = false;
  stalled.catch((error: Error) => {
    timedOut = String(error).includes('超时');
  });
  await stalled.catch(() => undefined);
  check('a silent worker times out and is terminated', timedOut && workers[1].terminated);

  const afterTimeout = client.solve(cube);
  check('a solve after a timeout starts another worker', workers.length === 3);
  fakeSolved(workers[2]);
  await afterTimeout;
}

await runClientChecks();

console.log(failures === 0 ? '\nALL CHECKS PASSED\n' : `\n${failures} CHECK(S) FAILED\n`);
process.exit(failures === 0 ? 0 : 1);
