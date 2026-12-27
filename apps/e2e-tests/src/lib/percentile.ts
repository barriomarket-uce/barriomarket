/** Percentile of real samples (nearest rank): a value that was measured, not an interpolated one. */
export function percentile(q: number, samples: readonly number[]): number {
  if (samples.length === 0) return Number.NaN;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] as number;
}
