/**
 * Small deterministic PRNG for the research scripts.
 *
 * `Math.random` cannot be replayed, so a benchmark that quotes "800 samples"
 * is not reproducible by anyone else. mulberry32 is a 32-bit generator with a
 * good enough distribution for shuffling scrambles, is four lines long, and
 * needs no dependency.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
