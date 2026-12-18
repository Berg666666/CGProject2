/** Small statistics helpers shared by the solver benchmark scripts. */

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

export function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
}

export function fmt(value: number, digits = 1): string {
  return value.toFixed(digits);
}

export interface MoveBucket {
  label: string;
  count: number;
}

/** Fixed-width histogram over integer move counts, e.g. 280–299, 300–319, … */
export function moveHistogram(values: number[], bucketSize: number): MoveBucket[] {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const start = Math.floor(min / bucketSize) * bucketSize;
  const buckets = new Map<number, number>();
  for (let lo = start; lo <= max; lo += bucketSize) buckets.set(lo, 0);
  for (const value of values) {
    const lo = Math.floor(value / bucketSize) * bucketSize;
    buckets.set(lo, (buckets.get(lo) ?? 0) + 1);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([lo, count]) => ({ label: `${lo}–${lo + bucketSize - 1}`, count }));
}
