import * as THREE from 'three';
import { createCubie4, setBodyAoAmount4, viewPosition4 } from './Cubie4.ts';
import type { CubieState4, Cube4State } from './Cube4State.ts';
import type { SliceHighlight4 } from './turnPick4.ts';
import { mat4FromMat3 } from '../cube/three-bridge.ts';
import type { StickerHighlight } from '../scene/highlight.ts';
import { prefersReducedMotion } from '../scene/motion.ts';

interface StickerSlot {
  cubieIndex: number;
  highlight: StickerHighlight;
}

function sameSlices(a: readonly SliceHighlight4[], b: readonly SliceHighlight4[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((slice) =>
    b.some((other) => other.axis === slice.axis && other.layer === slice.layer),
  );
}

/**
 * Owns the 56 4x4 cubie objects and mirrors `Cube4State` onto them, using the
 * same "logical state is the single source of truth" pattern as the 3x3 view.
 */
export class Cube4View {
  readonly group = new THREE.Group();

  private readonly state: Cube4State;
  private readonly objects: THREE.Group[] = [];
  private readonly stickers: StickerSlot[] = [];

  /**
   * Slices the pointer is promising to turn, if any.
   *
   * A 4x4 drag can turn either of two perpendicular slices through the grabbed
   * sticker, so the hover cue lights both candidates until the drag direction
   * picks one.
   */
  private highlighted: SliceHighlight4[] = [];
  /** True once every sticker's rim has faded out and nothing is hovered. */
  private highlightIdle = true;

  /** 0 = closed, 1 = fully separated. Driven by the explode tween. */
  explode = 0;

  constructor(state: Cube4State) {
    this.state = state;
    this.group.name = 'cube4';

    for (let i = 0; i < state.cubies.length; i++) {
      const object = createCubie4(state.cubies[i]);
      object.traverse((child) => {
        child.userData.cubieIndex = i;
        const highlight = child.userData.highlight as StickerHighlight | undefined;
        if (highlight) this.stickers.push({ cubieIndex: i, highlight });
      });
      this.objects.push(object);
      this.group.add(object);
    }

    this.sync();
  }

  objectFor(cubie: CubieState4): THREE.Group {
    const index = this.state.cubies.indexOf(cubie);
    if (index < 0) throw new Error('cubie does not belong to this view');
    return this.objects[index];
  }

  sync(): void {
    const { cubies } = this.state;
    setBodyAoAmount4(1 - this.explode);
    for (let i = 0; i < cubies.length; i++) {
      const cubie = cubies[i];
      const object = this.objects[i];
      object.position.copy(viewPosition4(cubie.pos, this.explode));
      object.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
      object.updateMatrix();
    }
  }

  /**
   * Lights up every sticker whose piece sits in one of `slices`.
   *
   * Pass null (or an empty list) to fade the cue out. The cue is per slice
   * rather than per piece, matching the 3x3 view: grabbing any sticker inside
   * a highlighted slice turns all sixteen pieces of that slice.
   */
  highlightSlices(slices: readonly SliceHighlight4[] | null): void {
    const next = slices ?? [];
    if (next.length === 0) {
      if (this.highlighted.length === 0) return;
    } else if (sameSlices(this.highlighted, next)) {
      return;
    }

    this.highlighted = next.map((slice) => ({ axis: slice.axis, layer: slice.layer }));
    this.highlightIdle = false;
  }

  clearHighlight(): void {
    this.highlightSlices(null);
  }

  /**
   * Rim amount of every sticker, tagged with its piece. Exposed for the
   * headless render check, which asserts the cue covers the expected pieces.
   */
  highlightAmounts(): { cubieIndex: number; amount: number }[] {
    return this.stickers.map((slot) => ({
      cubieIndex: slot.cubieIndex,
      amount: slot.highlight.amount.value,
    }));
  }

  /**
   * Eases every sticker's rim towards its target and advances the pulse clock,
   * mirroring the 3x3 `CubeView.update` so both modes feel identical.
   */
  update(deltaSeconds: number): void {
    if (this.highlightIdle) return;

    const blend = Math.min(1, deltaSeconds * 10);
    let moving = false;

    for (let i = 0; i < this.stickers.length; i++) {
      const slot = this.stickers[i];
      const { amount, time } = slot.highlight;

      const cubie = this.state.cubies[slot.cubieIndex];
      const want = this.highlighted.some((slice) => cubie.pos[slice.axis] === slice.layer) ? 1 : 0;

      const next = amount.value + (want - amount.value) * blend;
      const settled = Math.abs(next - want) < 0.004;
      amount.value = settled ? want : next;
      if (!settled) moving = true;

      if ((amount.value > 0 || moving) && !prefersReducedMotion()) time.value += deltaSeconds;
    }

    this.highlightIdle = !moving && this.highlighted.length === 0;
  }
}
