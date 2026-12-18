/**
 * Adaptive resolution cap for slow GPUs.
 *
 * Frame time is sampled over a short window; when the average drops below 40
 * fps, an optional relief callback is asked first (post-processing sheds its
 * most expensive passes), and only after that the effective pixel ratio is
 * lowered in quarter steps, down to 1. It never raises the cap again, so the
 * quality cannot oscillate between two levels. Disabled under `?check` and
 * with `?quality=off` so the pixel-level assertions and screenshots stay
 * reproducible.
 */
/** A frame longer than this is a hitch (tab switch, shader compile), not GPU load. */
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
  /** Consecutive frames above HITCH_SECONDS; one alone is a discontinuity. */
  private longFrames = 0;

  constructor(
    renderer: { setPixelRatio(ratio: number): void; setSize(w: number, h: number, updateStyle: boolean): void },
    enabled: boolean,
    /** Returns true when it turned off a costly effect; the pixel ratio is kept for now. */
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

  /** Re-applies the current cap (also used by the resize handler). */
  apply(): void {
    this.renderer.setPixelRatio(this.capValue);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  sample(deltaSeconds: number): void {
    if (!this.enabled) return;
    if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return;

    // A single huge delta comes from a hidden tab or a suspended page, not
    // from the GPU: counting it would make a 60 fps machine look like it is
    // below 40 fps and trigger a permanent downgrade. Drop that frame and
    // restart the window. A genuinely slow device produces long frames back
    // to back, so those later ones are counted (capped at 1 s each).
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
      // Shed post-processing before lowering the render resolution: bloom and
      // AO are cheaper to lose than sharpness, and the next window re-checks.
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
