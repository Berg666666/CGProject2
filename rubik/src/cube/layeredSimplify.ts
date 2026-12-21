/**
 * 分层记号（4x4 / 5x5）下的转动抵消。
 *
 * 反复应用以下两条规则，直到两者都不再产生任何变化：
 *   1. 同一面的连续转动按层求和，因此 `Rw R'` 变成 `2R`，`R R` 变成 `R2`。
 *   2. 相对两面（R/L、U/D、F/B）作用于互不相交的层，因此可交换，所以
 *      `R L R'` 可以合并为 `L`。要使合并有效，两个同面转动之间只能夹有
 *      相对面的转动。
 *
 * 阶段标签跟随较早的那个转动，这样跨阶段边界合并后，结果仍归属于引入该
 * 层转动的那一阶段。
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
    // 同一面的外层与内层也可以交换，因此拆成两个独立转动是精确等价的表示。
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

    // 1. 同一面上相邻的转动。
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

    // 2. 仅由相对面转动隔开的同面转动。
    outer: for (let i = 0; i < list.length; i++) {
      const face = list[i].move.face;
      const axis = AXIS[face];
      for (let j = i - 1; j >= 0; j--) {
        const betweenFace = list[j].move.face;
        if (betweenFace === face) {
          const combined = combine(list[j], list[i]);
          const between = list.slice(j + 1, i);
          // 合并后的转动与中间每一个相对面转动都可交换，因此可以把它放在
          // 更早的位置。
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
