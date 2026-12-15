import * as THREE from 'three';
import { createCubie4, viewPosition4 } from './Cubie4.ts';
import type { CubieState4, Cube4State } from './Cube4State.ts';
import { mat4FromMat3 } from '../cube/three-bridge.ts';
import type { StickerHighlight } from '../scene/highlight.ts';

export interface StickerLayer4 {
  axis: 0 | 1 | 2;
  /** Coordinate of the layer: ±3 for an outer layer, ±1 for an inner slice. */
  layer: number;
}

interface StickerSlot {
  cubieIndex: number;
  highlight: StickerHighlight;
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

  private highlighted: StickerLayer4 | null = null;
  private highlightIdle = true;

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
    for (let i = 0; i < cubies.length; i++) {
      const cubie = cubies[i];
      const object = this.objects[i];
      object.position.copy(viewPosition4(cubie.pos, this.explode));
      object.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
      object.updateMatrix();
    }
  }

  highlightLayer(layer: StickerLayer4 | null): void {
    if (layer === null) {
      if (this.highlighted === null) return;
    } else if (
      this.highlighted !== null &&
      this.highlighted.axis === layer.axis &&
      this.highlighted.layer === layer.layer
    ) {
      return;
    }
    this.highlighted = layer;
    this.highlightIdle = false;
  }

  clearHighlight(): void {
    this.highlightLayer(null);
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

    for (const slot of this.stickers) {
      const { amount, time } = slot.highlight;
      const cubie = this.state.cubies[slot.cubieIndex];
      const want =
        this.highlighted !== null && cubie.pos[this.highlighted.axis] === this.highlighted.layer
          ? 1
          : 0;
      const next = amount.value + (want - amount.value) * blend;
      const settled = Math.abs(next - want) < 0.004;
      amount.value = settled ? want : next;
      if (!settled) moving = true;
      if (amount.value > 0 || moving) time.value += deltaSeconds;
    }

    this.highlightIdle = !moving && this.highlighted === null;
  }
}
