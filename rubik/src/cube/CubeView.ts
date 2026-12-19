import * as THREE from 'three';
import { createCubie, setBodyAoAmount } from './Cubie.ts';
import type { CubieState, CubeState } from './CubeState.ts';
import { mat4FromMat3 } from './three-bridge.ts';
import type { StickerLayer } from './turnPick.ts';
import {
  collectStickerSlots,
  easeHighlight,
  type HighlightedStickerSlot,
} from './viewHighlight.ts';

/** Extra separation per unit of explode; view position is scaled by `1 + explode * EXPLODE_SPREAD`. */
export const EXPLODE_SPREAD = 0.55;

/**
 * Owns the 26 cubie objects and mirrors `CubeState` onto them.
 *
 * The state is always the single source of truth: after every turn the view
 * is re-synced from it, so rounding errors from the animation never pile up.
 */
export class CubeView {
  readonly group = new THREE.Group();

  private readonly state: CubeState;
  private readonly objects: THREE.Group[] = [];
  private readonly stickers: HighlightedStickerSlot[] = [];

  /** Layer the pointer is promising to turn, if any. */
  private highlighted: StickerLayer | null = null;
  /** True once every sticker's rim has faded out and nothing is hovered. */
  private highlightIdle = true;

  /** 0 = closed, 1 = fully separated. Driven by the explode tween. */
  explode = 0;

  constructor(state: CubeState) {
    this.state = state;
    this.group.name = 'cube';

    for (let i = 0; i < state.cubies.length; i++) {
      const object = createCubie(state.cubies[i]);
      // Every surface, the plastic body included, reports the piece it belongs
      // to: a hit on the black seam between two pieces still has to resolve to
      // one of them. Stickers additionally carry `localNormal` and their
      // highlight uniforms.
      collectStickerSlots(object, i, this.stickers);
      this.objects.push(object);
      this.group.add(object);
    }

    this.sync();
  }

  objectFor(cubie: CubieState): THREE.Group {
    const index = this.state.cubies.indexOf(cubie);
    if (index < 0) throw new Error('cubie does not belong to this view');
    return this.objects[index];
  }

  /** Snaps every object back onto the integer grid described by the state. */
  sync(): void {
    const { cubies } = this.state;
    const scale = 1 + this.explode * EXPLODE_SPREAD;
    setBodyAoAmount(1 - this.explode);

    for (let i = 0; i < cubies.length; i++) {
      const cubie = cubies[i];
      const object = this.objects[i];
      object.position.set(cubie.pos[0] * scale, cubie.pos[1] * scale, cubie.pos[2] * scale);
      object.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
      object.updateMatrix();
    }
  }

  /**
   * Lights up every sticker whose piece sits in `layer`.
   *
   * The cue is per layer rather than per piece because that is what a drag
   * does: grabbing any sticker of R turns all nine pieces of R.
   */
  highlightLayer(layer: StickerLayer | null): void {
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

  /**
   * Rim amount of every sticker, tagged with its piece.
   *
   * Exposed for the headless render check: the cue is only useful if it covers
   * exactly the nine pieces of the hovered layer and nothing else, which is a
   * property of the eased uniforms rather than of the shader.
   */
  highlightAmounts(): { cubieIndex: number; amount: number }[] {
    return this.stickers.map((slot) => ({
      cubieIndex: slot.cubieIndex,
      amount: slot.highlight.amount.value,
    }));
  }

  /**
   * Eases every sticker's rim towards its target and advances the pulse clock.
   *
   * Called from the render loop rather than from `sync`, so the view keeps
   * being a pure mirror of the logical state and the fade stays a rendering
   * concern.
   */
  update(deltaSeconds: number): void {
    if (this.highlightIdle) return;

    const moving = easeHighlight(
      this.stickers,
      (cubieIndex) => {
        const cubie = this.state.cubies[cubieIndex];
        return this.highlighted !== null && cubie.pos[this.highlighted.axis] === this.highlighted.layer;
      },
      deltaSeconds,
    );

    this.highlightIdle = !moving && this.highlighted === null;
  }
}
