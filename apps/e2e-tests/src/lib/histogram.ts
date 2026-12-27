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

/** Adds up histograms with the same buckets. */
export function addHistograms(histograms: readonly Histogram[]): Histogram {
  const [first, ...rest] = histograms;
  if (first === undefined) return { buckets: [], count: 0, sum: 0 };
  return rest.reduce((total, next) => combine(total, next, 1), first);
}

/**
 * What a histogram counted between two reads of the same pod. Returns undefined if a counter went back: the pod
 * restarted, and what it had counted is lost.
 */
export function histogramSince(before: Histogram | undefined, after: Histogram): Histogram | undefined {
  if (before === undefined) return after;
  const since = combine(after, before, -1);
  return since.count < 0 || since.buckets.some(({ count }) => count < 0) ? undefined : since;
}

function combine(a: Histogram, b: Histogram, sign: 1 | -1): Histogram {
  if (a.buckets.length !== b.buckets.length || a.buckets.some(({ le }, i) => le !== b.buckets[i]?.le)) throw new Error('The histograms have different buckets');
  return {
    buckets: a.buckets.map(({ le, count }, i) => ({ le, count: count + sign * (b.buckets[i]?.count ?? 0) })),
    count: a.count + sign * b.count,
    sum: a.sum + sign * b.sum,
  };
}

/** Counts events that were never observed as slower than any bucket, so that they are not left out of the quantiles. */
export function withMissing(histogram: Histogram, missing: number): Histogram {
  return {
    ...histogram,
    buckets: histogram.buckets.map(({ le, count }) => ({ le, count: Number.isFinite(le) ? count : count + missing })),
    count: histogram.count + missing,
  };
}

/** Value of a counter, added up over the series that have the given labels; 0 if it has none yet. */
export function counterValue(exposition: string, metric: string, where: Record<string, string> = {}): number {
  let total = 0;
  for (const line of exposition.split(/\r?\n/)) {
    const [, name, labels, value] = SAMPLE.exec(line.trim()) ?? [];
    if (name !== metric || Object.entries(where).some(([label, wanted]) => labelValue(labels, label) !== wanted)) continue;
    total += parseNumber(value ?? '0');
  }
  return total;
}
