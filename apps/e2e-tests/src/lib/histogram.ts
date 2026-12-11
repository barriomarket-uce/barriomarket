/** Cumulative buckets of a Prometheus histogram, summed over all label sets. */
export interface Histogram {
  /** Upper bounds in ascending order; the last one is +Infinity. */
  buckets: { le: number; count: number }[];
  count: number;
  sum: number;
}

const SAMPLE = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+(\S+)/;

function labelValue(labels: string | undefined, name: string): string | undefined {
  if (!labels) return undefined;
  const match = new RegExp(`(?:^|,)\\s*${name}="([^"]*)"`).exec(labels);
  return match?.[1];
}

function parseNumber(text: string): number {
  if (text === '+Inf') return Number.POSITIVE_INFINITY;
  if (text === '-Inf') return Number.NEGATIVE_INFINITY;
  return Number(text);
}

/**
 * Reads a histogram from the Prometheus text exposition format. Series with other labels are
 * added up per bucket, like sum by (le) in PromQL; with where, only the series whose labels have
 * those values count. Returns undefined if the metric (or the selected series) is absent.
 */
export function parseHistogram(
  exposition: string,
  metric: string,
  where: Record<string, string> = {},
): Histogram | undefined {
  const byLe = new Map<number, number>();
  let count = 0;
  let sum = 0;
  let found = false;
  for (const line of exposition.split(/\r?\n/)) {
    if (line.startsWith('#')) continue;
    const match = SAMPLE.exec(line.trim());
    if (!match) continue;
    const [, name, labels, rawValue] = match;
    if (Object.entries(where).some(([label, wanted]) => labelValue(labels, label) !== wanted)) continue;
    const value = parseNumber(rawValue);
    if (name === `${metric}_bucket`) {
      const le = labelValue(labels, 'le');
      if (le === undefined) continue;
      const bound = parseNumber(le);
      byLe.set(bound, (byLe.get(bound) ?? 0) + value);
      found = true;
    } else if (name === `${metric}_count`) {
      count += value;
      found = true;
    } else if (name === `${metric}_sum`) {
      sum += value;
    }
  }
  if (!found) return undefined;
  const buckets = [...byLe.entries()].sort(([a], [b]) => a - b).map(([le, bucketCount]) => ({ le, count: bucketCount }));
  return { buckets, count, sum };
}

/**
 * Quantile by linear interpolation inside the bucket that holds the rank, as histogram_quantile
 * does in PromQL: the lower bound of the first bucket is 0, and a rank that falls in the +Inf
 * bucket returns the highest finite bound. Returns NaN for an empty histogram.
 */
export function histogramQuantile(q: number, histogram: Histogram): number {
  if (q < 0 || q > 1) throw new RangeError(`quantile must be between 0 and 1: ${q}`);
  const { buckets } = histogram;
  const total = buckets.length > 0 ? buckets[buckets.length - 1].count : 0;
  if (total === 0) return Number.NaN;
  const rank = q * total;
  let previousBound = 0;
  let previousCount = 0;
  for (const bucket of buckets) {
    if (bucket.count >= rank && bucket.count > previousCount) {
      if (!Number.isFinite(bucket.le)) return previousBound;
      const inBucket = bucket.count - previousCount;
      return previousBound + ((bucket.le - previousBound) * (rank - previousCount)) / inBucket;
    }
    if (Number.isFinite(bucket.le)) previousBound = bucket.le;
    previousCount = bucket.count;
  }
  return previousBound;
}
