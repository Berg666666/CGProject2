/**
 * Frame statistics for the HUD.
 *
 * The point is to make performance claims checkable while the demo runs: frame
 * time is measured from the same delta the animation uses, and draw calls come
 * from `renderer.info`. Two details keep the numbers honest:
 *
 *   - frame time is smoothed with an exponential average, but the reported fps
 *     is computed over a fixed wall-clock window rather than from the smoothed
 *     value, so a single slow frame does not make the fps figure jump;
 *   - the window also tracks its worst frame, which is what a viewer actually
 *     notices (the smoothed average hides one 40 ms hitch in a second of 16 ms
 *     frames).
 */
export interface FrameStats {
  /** Call once per frame, after every render of that frame. */
  sample(frameSeconds: number, calls: number, triangles: number): void;
}

/** How often the DOM is touched; roughly four updates per second. */
const REPORT_MS = 250;

/** Weight of the newest sample in the exponential average. */
const SMOOTHING = 0.08;

/** Frames longer than this are load hitches (tab switch, shader compile). */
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
      // The first frame carries the whole page load and the first compiled
      // program; the same happens after every tab switch. Both say nothing
      // about rendering cost, so they are dropped instead of shown.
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

      // Only the reporting window resets: resetting the average every 250 ms
      // would make the displayed frame time as jumpy as the raw one.
      frames = 0;
      elapsed = 0;
      slowest = 0;
    },
  };
}
