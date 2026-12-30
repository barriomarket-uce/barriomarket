// Limit and report of the freshness of the catalog (REQ-02 and REQ-06, BM-56). Pure: freshness.ts does the changes.
import { percentile } from '../lib/percentile.js';

/** Written before the first measure (docs/PROGRESS.md, BM-56). Every change has to be below it, not a percentile. */
export const LIMIT_MS = 1000;

export interface Sample {
  price: string;
  /** From the answer of Strapi until the new price came through Kong. Null when it did not come in time. */
  visibleMs: number | null;
  /** The same, from the moment that the request to Strapi was sent. */
  fromRequestMs: number | null;
}

export interface Report {
  sku: string;
  startedAt: string;
  limitMs: number;
  expected: number;
  samples: Sample[];
  medianMs: number | null;
  maxMs: number | null;
  passed: boolean;
  problems: string[];
}

export function evaluate({ sku, startedAt, expected, samples, problems }: Pick<Report, 'sku' | 'startedAt' | 'expected' | 'samples' | 'problems'>): Report {
  const seen = samples.flatMap(({ visibleMs }) => (visibleMs === null ? [] : [visibleMs]));
  const all = [...problems];
  if (samples.length !== expected) all.push(`${samples.length} of ${expected} changes were measured`);
  if (seen.length !== samples.length) all.push(`${samples.length - seen.length} changes did not show in time`);
  const slow = seen.filter((value) => value >= LIMIT_MS).length;
  if (slow > 0) all.push(`${slow} changes took ${LIMIT_MS} ms or more`);
  return {
    sku,
    startedAt,
    limitMs: LIMIT_MS,
    expected,
    samples,
    medianMs: seen.length > 0 ? percentile(0.5, seen) : null,
    maxMs: seen.length > 0 ? Math.max(...seen) : null,
    passed: all.length === 0,
    problems: all,
  };
}
