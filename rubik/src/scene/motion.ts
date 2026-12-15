/**
 * Single source for the user's reduced-motion preference.
 *
 * The CSS media query already disables transitions, but the canvas has its own
 * animation (camera tweens, explode easing, the highlight pulse). Reading the
 * same query here keeps the whole page consistent. Cached because the views
 * consult it every frame, and guarded so Node-based checks can import the
 * modules that use it.
 */
let cached: boolean | null = null;

export function prefersReducedMotion(): boolean {
  if (cached === null) {
    cached =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  return cached;
}
