/**
 * 针对较慢 GPU 的自适应分辨率上限。
 *
 * 帧时间在短时间窗口内采样；当平均帧率低于 40 fps 时，会先询问可选的缓解
 * 回调（后处理会先舍弃开销最大的通道），只有在此之后才会以 0.25 为步长降低
 * 实际像素比，最低降到 1。上限一旦降低就不会再提高，因此画质不会在两个档位
 * 之间来回振荡。在 `?check` 下以及使用 `?quality=off` 时禁用，以保证像素级
 * 断言和截图可复现。
 */
/** 超过此值的帧属于卡顿（切换标签页、编译着色器），而不是 GPU 负载。 */
const HITCH_SECONDS = 0.5;

export class AdaptivePixelRatio {
  private readonly renderer: {
    setPixelRatio(ratio: number): void;
    setSize(w: number, h: number, updateStyle: boolean): void;
  };
  private readonly enabled: boolean;
  private readonly relieve: (() => boolean) | undefined;
  private cap: number;
  private elapsed = 0;
  private frames = 0;
  /** 连续超过 HITCH_SECONDS 的帧数；仅单独一帧属于偶发中断。 */
  private longFrames = 0;

  constructor(
    renderer: { setPixelRatio(ratio: number): void; setSize(w: number, h: number, updateStyle: boolean): void },
    enabled: boolean,
    /** 关闭了某个高开销效果时返回 true；此时暂时保留像素比。 */
    relieve?: () => boolean,
  ) {
    this.renderer = renderer;
    this.enabled = enabled;
    this.relieve = relieve;
    this.cap = Math.min(window.devicePixelRatio || 1, 2);
  }

  get capValue(): number {
    return Math.min(window.devicePixelRatio || 1, 2, this.cap);
  }

  /** 重新应用当前上限（调整尺寸的处理程序也会调用它）。 */
  apply(): void {
    this.renderer.setPixelRatio(this.capValue);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  sample(deltaSeconds: number): void {
    if (!this.enabled) return;
    if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return;

    // 单个特别大的时间增量来自隐藏的标签页或挂起的页面，而不是 GPU：
    // 若把它计入，会让一台 60 fps 的机器看起来低于 40 fps，并触发永久降级。
    // 丢弃这一帧并重新开始统计窗口。真正慢的设备会连续产生长帧，
    // 因此后续长帧仍会计入（每帧最多按 1 秒计算）。
    if (deltaSeconds > HITCH_SECONDS) {
      this.longFrames++;
      if (this.longFrames === 1) {
        this.elapsed = 0;
        this.frames = 0;
        return;
      }
    } else {
      this.longFrames = 0;
    }

    this.elapsed += Math.min(deltaSeconds, 1);
    this.frames++;
    if (this.elapsed < 2.5) return;

    const fps = this.frames / this.elapsed;
    this.elapsed = 0;
    this.frames = 0;

    if (fps < 40) {
      // 先削减后处理，再降低渲染分辨率：相比丢失清晰度，舍弃 bloom 和 AO
      // 的代价更小，而且下一个统计窗口还会再次检查。
      if (this.relieve?.()) return;

      const current = this.capValue;
      if (current > 1.01) {
        const next = Math.max(1, Math.floor((current - 0.25) * 4) / 4);
        if (next < this.cap) {
          this.cap = next;
          this.apply();
        }
      }
    }
  }
}
