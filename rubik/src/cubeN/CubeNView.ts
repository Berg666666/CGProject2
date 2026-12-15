import * as THREE from 'three';
import { createCubieN, setBodyAoAmountN, viewPositionN } from './CubieN.ts';
import type { CubieStateN, CubeNState } from './CubeNState.ts';
import type { SliceHighlightN } from './turnPickN.ts';
import { mat4FromMat3 } from '../cube/three-bridge.ts';
import type { StickerHighlight } from '../scene/highlight.ts';
import { prefersReducedMotion } from '../scene/motion.ts';

interface StickerSlot {
  cubieIndex: number;
  highlight: StickerHighlight;
}

function sameSlices(a: readonly SliceHighlightN[], b: readonly SliceHighlightN[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((slice) =>
    b.some((other) => other.axis === slice.axis && other.layer === slice.layer),
  );
}

/**
 * Owns every N x N cubie object and mirrors `CubeNState` onto them.
 * Hover highlighting follows the same per-slice easing as the 3x3 and 4x4 views.
 */
export class CubeNView {
  readonly group = new THREE.Group();
  readonly n: number;

  private readonly state: CubeNState;
  private readonly objects: THREE.Group[] = [];
  private readonly stickers: StickerSlot[] = [];

  private highlighted: SliceHighlightN[] = [];
  private highlightIdle = true;

  /** 0 = closed, 1 = fully separated. Driven by the explode tween. */
  explode = 0;

  constructor(state: CubeNState) {
    this.state = state;
    this.n = state.n;
    this.group.name = `cube${state.n}`;

    for (let i = 0; i < state.cubies.length; i++) {
      const object = createCubieN(state.n, state.cubies[i]);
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

  objectFor(cubie: CubieStateN): THREE.Group {
    const index = this.state.cubies.indexOf(cubie);
    if (index < 0) throw new Error('cubie does not belong to this view');
    return this.objects[index];
  }

  sync(): void {
    const { cubies } = this.state;
    setBodyAoAmountN(this.n, 1 - this.explode);
    for (let i = 0; i < cubies.length; i++) {
      const cubie = cubies[i];
      const object = this.objects[i];
      object.position.copy(viewPositionN(cubie.pos, this.n, this.explode));
      object.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
      object.updateMatrix();
    }
  }

  highlightSlices(slices: readonly SliceHighlightN[] | null): void {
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

  highlightAmounts(): { cubieIndex: number; amount: number }[] {
    return this.stickers.map((slot) => ({
      cubieIndex: slot.cubieIndex,
      amount: slot.highlight.amount.value,
    }));
  }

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
