import type * as THREE from 'three';
import type { StickerHighlight } from '../scene/highlight.ts';
import { prefersReducedMotion } from '../scene/motion.ts';

export interface HighlightedStickerSlot {
  cubieIndex: number;
  highlight: StickerHighlight;
}

/** 给一个小块对象树打上索引标记，并收集贴纸 uniform。 */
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
 * 让每张贴纸的边缘朝目标缓动，并推进脉冲时钟。
 * 任意贴纸仍在变化时返回 true。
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
    // 在最后几个百分点直接吸附，使 uniform 精确到达 0，
    // 自发光项按位完全消失。
    const settled = Math.abs(next - want) < 0.004;
    amount.value = settled ? want : next;
    if (!settled) moving = true;

    if ((amount.value > 0 || moving) && !prefersReducedMotion()) time.value += deltaSeconds;
  }

  return moving;
}
