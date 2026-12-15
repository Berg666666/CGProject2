/**
 * Move cancellation for layered (4x4 / 5x5) notation.
 *
 * Two rules are applied until neither changes anything:
 *   1. Consecutive turns of the same face are summed per layer, so `Rw R'`
 *      becomes `2R` and `R R` becomes `R2`.
 *   2. Opposite faces (R/L, U/D, F/B) act on disjoint layers and therefore
 *      commute, so `R L R'` collapses to `L`. Only moves on the opposite face
 *      may sit between the two same-face moves for the merge to be valid.
 *
 * Stage tags follow the earlier move so a merge across a stage boundary still
 * attributes the result to the stage that introduced the layer turn.
 */
import type { Face } from './CubeState.ts';

export type SlideKind = 'outer' | 'inner' | 'wide';

export interface LayeredMove {
  face: Face;
  slice: SlideKind;
  turns: 1 | 2 | 3;
}

export interface TaggedLayeredMove<M extends LayeredMove> {
  move: M;
  stage: number;
}

const AXIS: Record<Face, 0 | 1 | 2> = {
  U: 1,
  D: 1,
  R: 0,
  L: 0,
  F: 2,
  B: 2,
};

function components(move: LayeredMove): { outer: number; inner: number } {
  if (move.slice === 'outer') return { outer: move.turns, inner: 0 };
  if (move.slice === 'inner') return { outer: 0, inner: move.turns };
  return { outer: move.turns, inner: move.turns };
}

function fromComponents<M extends LayeredMove>(
  face: Face,
  outer: number,
  inner: number,
  template: M,
): M[] {
  if (outer === 0 && inner === 0) return [];
  const make = (slice: SlideKind, turns: number): M =>
    ({ ...template, face, slice, turns: turns as 1 | 2 | 3 }) as M;

  if (outer !== 0 && inner !== 0) {
    if (outer === inner) return [make('wide', outer)];
    // Outer and inner layers on one face also commute, so two separate moves
    // are an exact representation.
    return [make('outer', outer), make('inner', inner)];
  }
  return outer !== 0 ? [make('outer', outer)] : [make('inner', inner)];
}

function sameMove(a: LayeredMove, b: LayeredMove): boolean {
  return a.face === b.face && a.slice === b.slice && a.turns === b.turns;
}

function combine<M extends LayeredMove>(
  a: TaggedLayeredMove<M>,
  b: TaggedLayeredMove<M>,
): TaggedLayeredMove<M>[] {
  const ca = components(a.move);
  const cb = components(b.move);
  const outer = (ca.outer + cb.outer) % 4;
  const inner = (ca.inner + cb.inner) % 4;
  return fromComponents(a.move.face, outer, inner, a.move).map((move) => ({
    move,
    stage: a.stage,
  }));
}

export function simplifyLayeredTagged<M extends LayeredMove>(
  input: readonly TaggedLayeredMove<M>[],
): TaggedLayeredMove<M>[] {
  let list: TaggedLayeredMove<M>[] = input.map((entry) => ({ ...entry }));
  let changed = true;
  let guard = 0;
  const maxPasses = 8 + list.length * 4;

  while (changed && guard++ < maxPasses) {
    changed = false;

    // 1. Adjacent moves on the same face.
    const out: TaggedLayeredMove<M>[] = [];
    for (const entry of list) {
      const last = out[out.length - 1];
      if (last && last.move.face === entry.move.face) {
        const combined = combine(last, entry);
        const unchanged =
          combined.length === 2 &&
          sameMove(combined[0].move, last.move) &&
          sameMove(combined[1].move, entry.move);
        if (!unchanged) {
          out.pop();
          out.push(...combined);
          changed = true;
          continue;
        }
      }
      out.push(entry);
    }
    list = out;

    // 2. Same-face moves separated only by opposite-face moves.
    outer: for (let i = 0; i < list.length; i++) {
      const face = list[i].move.face;
      const axis = AXIS[face];
      for (let j = i - 1; j >= 0; j--) {
        const betweenFace = list[j].move.face;
        if (betweenFace === face) {
          const combined = combine(list[j], list[i]);
          const between = list.slice(j + 1, i);
          // The merged move commutes with every opposite-face move in between,
          // so it can be placed at the earlier position.
          list = [...list.slice(0, j), ...combined, ...between, ...list.slice(i + 1)];
          changed = true;
          break outer;
        }
        if (AXIS[betweenFace] !== axis) break;
      }
    }
  }

  return list;
}

export function simplifyLayered<M extends LayeredMove>(moves: readonly M[]): M[] {
  return simplifyLayeredTagged<M>(moves.map((move) => ({ move, stage: 0 }))).map(
    (entry) => entry.move,
  );
}
