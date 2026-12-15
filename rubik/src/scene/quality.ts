/**
 * Adaptive resolution cap for slow GPUs.
 *
 * Frame time is sampled over a short window; when the average drops below 40
 * fps the effective pixel ratio is lowered in quarter steps, down to 1. It
 * never raises the cap again, so the quality cannot oscillate between two
 * levels. Disabled under `?check` and with `?quality=off` so the pixel-level
 * assertions and screenshots stay reproducible.
 */
export class AdaptivePixelRatio {
  private readonly renderer: {
    setPixelRatio(ratio: number): void;
    setSize(w: number, h: number, updateStyle: boolean): void;
  };
  private readonly enabled: boolean;
  private cap: number;
  private elapsed = 0;
  private frames = 0;

  constructor(
    renderer: { setPixelRatio(ratio: number): void; setSize(w: number, h: number, updateStyle: boolean): void },
    enabled: boolean,
  ) {
    this.renderer = renderer;
    this.enabled = enabled;
    this.cap = Math.min(window.devicePixelRatio || 1, 2);
  }

  get capValue(): number {
    return Math.min(window.devicePixelRatio || 1, 2, this.cap);
  }

  /** Re-applies the current cap (also used by the resize handler). */
  apply(): void {
    this.renderer.setPixelRatio(this.capValue);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  sample(deltaSeconds: number): void {
    if (!this.enabled) return;
    if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return;

    // Cap a long tab-switch gap instead of dropping it: a genuinely slow
    // device (more than 500 ms per frame) is exactly what this must react to.
    this.elapsed += Math.min(deltaSeconds, 1);
    this.frames++;
    if (this.elapsed < 2.5) return;

    const fps = this.frames / this.elapsed;
    this.elapsed = 0;
    this.frames = 0;

    const current = this.capValue;
    if (fps < 40 && current > 1.01) {
      const next = Math.max(1, Math.floor((current - 0.25) * 4) / 4);
      if (next < this.cap) {
        this.cap = next;
        this.apply();
      }
    }
  }
}
