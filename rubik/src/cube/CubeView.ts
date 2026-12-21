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

/** 每单位 explode 的额外间距；视图位置按 `1 + explode * EXPLODE_SPREAD` 缩放。 */
export const EXPLODE_SPREAD = 0.55;

/**
 * 持有 26 个小块对象，并把 `CubeState` 同步到它们之上。
 *
 * 状态始终是唯一真相来源：每次转动后都会从状态重新同步视图，因此动画产生的
 * 舍入误差绝不会累积。
 */
export class CubeView {
  readonly group = new THREE.Group();

  private readonly state: CubeState;
  private readonly objects: THREE.Group[] = [];
  private readonly stickers: HighlightedStickerSlot[] = [];

  /** 指针提示将要转动的层（若有）。 */
  private highlighted: StickerLayer | null = null;
  /** 当所有贴纸的边缘都已淡出且没有悬停对象时为 true。 */
  private highlightIdle = true;

  /** 0 = 闭合，1 = 完全分离。由 explode 补间动画驱动。 */
  explode = 0;

  constructor(state: CubeState) {
    this.state = state;
    this.group.name = 'cube';

    for (let i = 0; i < state.cubies.length; i++) {
      const object = createCubie(state.cubies[i]);
      // 包括塑料主体在内的每个表面都会报告所属小块：
      // 即使命中两个小块之间的黑色缝隙，也必须能解析到其中一个小块。
      // 贴纸还额外携带 `localNormal` 及其高亮 uniform。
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

  /** 将每个对象吸附回状态所描述的整数网格。 */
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
   * 点亮其所在小块位于 `layer` 中的每一张贴纸。
   *
   * 提示以整层而非单个小块为单位，因为拖动正是如此：
   * 抓住 R 面的任意一张贴纸，就会转动 R 面的全部九个小块。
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
   * 每张贴纸的边缘高亮强度，并附带其所属小块。
   *
   * 为无头渲染检查而暴露：只有当提示恰好覆盖悬停层的九个小块、不涉及其他小块时
   * 才有用；这是缓动 uniform 的性质，而不是着色器的性质。
   */
  highlightAmounts(): { cubieIndex: number; amount: number }[] {
    return this.stickers.map((slot) => ({
      cubieIndex: slot.cubieIndex,
      amount: slot.highlight.amount.value,
    }));
  }

  /**
   * 将每张贴纸的边缘朝目标值缓动，并推进脉冲时钟。
   *
   * 由渲染循环而不是 `sync` 调用，因此视图始终保持为逻辑状态的纯粹镜像，
   * 淡出也始终只是渲染层的事情。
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
