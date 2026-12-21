/**
 * 供 HUD 使用的帧统计。
 *
 * 目的是让性能指标在演示运行时也能被验证：帧时间使用与动画相同的增量来测量，绘制调用次数则来自 `renderer.info`。
 * 有两个细节保证这些数字真实可信：
 *   - 帧时间使用指数平均进行平滑，但报告的 fps 是在固定的实际时间窗口内计算得出，
 *     而不是取自平滑值，这样单帧变慢不会让 fps 数字突然跳动；
 *   - 该窗口还会记录最慢的一帧，因为这才是观看者真正会察觉的（在由 16 ms 帧组成的一秒里，
 *     平滑平均值会掩盖一次 40 ms 的卡顿）。
 */
export interface FrameStats {
  /** 每帧调用一次，且要在该帧的所有渲染完成之后调用。 */
  sample(frameSeconds: number, calls: number, triangles: number): void;
}

/** DOM 的更新频率；大约每秒四次。 */
const REPORT_MS = 250;

/** 指数平均中最新的样本所占的权重。 */
const SMOOTHING = 0.08;

/** 超过此值的帧属于加载卡顿（切换标签页、编译着色器）。 */
const HITCH_SECONDS = 0.5;

export function mountStats(selector: string): FrameStats {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`missing element: ${selector}`);

  let smoothed = 0;
  let frames = 0;
  let elapsed = 0;
  let slowest = 0;
  let calls = 0;
  let triangles = 0;

  return {
    sample(frameSeconds, callCount, triangleCount) {
      // 第一帧承载了整个页面加载和首次编译着色器程序的耗时；
      // 每次切换标签页后也会出现同样的情况。
      // 这两者都不能反映渲染开销，因此直接丢弃而不显示。
      if (!Number.isFinite(frameSeconds) || frameSeconds <= 0 || frameSeconds > HITCH_SECONDS) return;

      smoothed = smoothed === 0 ? frameSeconds : smoothed + (frameSeconds - smoothed) * SMOOTHING;
      if (frameSeconds > slowest) slowest = frameSeconds;
      calls = callCount;
      triangles = triangleCount;
      frames++;
      elapsed += frameSeconds;

      if (elapsed * 1000 < REPORT_MS) return;

      const fps = frames / elapsed;
      const ms = (smoothed * 1000).toFixed(1);
      element.textContent = `${fps.toFixed(0)} fps · ${ms} ms · ${calls} draws`;
      element.title =
        `绘制 ${calls} 次 · ${(triangles / 1000).toFixed(0)}k 三角面` +
        ` · 本窗口最慢一帧 ${(slowest * 1000).toFixed(1)} ms`;

      // 只重置统计窗口：如果每 250 ms 就重置一次平均值，
      // 显示的帧时间会像原始值一样忽上忽下。
      frames = 0;
      elapsed = 0;
      slowest = 0;
    },
  };
}
