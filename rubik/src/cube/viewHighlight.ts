import type * as THREE from 'three';
import type { StickerHighlight } from '../scene/highlight.ts';
import { prefersReducedMotion } from '../scene/motion.ts';

export interface HighlightedStickerSlot {
  cubieIndex: number;
  highlight: StickerHighlight;
}

/** Tags one cubie object tree with its index and collects the sticker uniforms. */
export function collectStickerSlots(
  object: THREE.Object3D,
  cubieIndex: number,
  stickers: HighlightedStickerSlot[],
): void {
  object.traverse((child) => {
    child.userData.cubieIndex = cubieIndex;
    const highlight = child.userData.highlight as StickerHighlight | undefined;
    if (highlight) stickers.push({ cubieIndex, highlight });
  });
}

/**
 * Eases every sticker's rim toward its target and advances the pulse clock.
 * Returns true while any sticker is still moving.
 */
export function easeHighlight(
  stickers: readonly HighlightedStickerSlot[],
  isLit: (cubieIndex: number) => boolean,
  deltaSeconds: number,
): boolean {
  const blend = Math.min(1, deltaSeconds * 10);
  let moving = false;

  for (let i = 0; i < stickers.length; i++) {
    const slot = stickers[i];
    const { amount, time } = slot.highlight;

    const want = isLit(slot.cubieIndex) ? 1 : 0;
    const next = amount.value + (want - amount.value) * blend;
    // Snap the last few percent so the uniform reaches exactly 0 and the
    // emissive term disappears bit-for-bit.
    const settled = Math.abs(next - want) < 0.004;
    amount.value = settled ? want : next;
    if (!settled) moving = true;

    if ((amount.value > 0 || moving) && !prefersReducedMotion()) time.value += deltaSeconds;
  }

  return moving;
}
