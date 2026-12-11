import { describe, expect, it } from 'vitest';
import { histogramQuantile, parseHistogram } from './histogram.js';

const EXPOSITION = `# HELP dispatch_assignment_seconds Kafka record timestamp to PUBACK of the first offer
# TYPE dispatch_assignment_seconds histogram
dispatch_assignment_seconds_bucket{le="0.05"} 10
dispatch_assignment_seconds_bucket{le="0.1"} 60
dispatch_assignment_seconds_bucket{le="0.25"} 95
dispatch_assignment_seconds_bucket{le="0.5"} 100
dispatch_assignment_seconds_bucket{le="1"} 100
dispatch_assignment_seconds_bucket{le="+Inf"} 100
dispatch_assignment_seconds_sum 9.5
dispatch_assignment_seconds_count 100
order_ready_queue_seconds_bucket{le="0.05"} 3
`;

describe('parseHistogram', () => {
  it('reads the buckets, count and sum of the metric', () => {
    const histogram = parseHistogram(EXPOSITION, 'dispatch_assignment_seconds');
    expect(histogram?.count).toBe(100);
    expect(histogram?.sum).toBe(9.5);
    expect(histogram?.buckets.map((b) => b.le)).toEqual([0.05, 0.1, 0.25, 0.5, 1, Number.POSITIVE_INFINITY]);
  });

  it('adds up the series that differ in other labels', () => {
    const text = [
      'm_bucket{partition="0",le="1"} 2',
      'm_bucket{partition="1",le="1"} 3',
      'm_bucket{le="+Inf",partition="0"} 2',
      'm_bucket{le="+Inf",partition="1"} 4',
      'm_count{partition="0"} 2',
      'm_count{partition="1"} 4',
    ].join('\r\n');
    expect(parseHistogram(text, 'm')).toEqual({
      buckets: [
        { le: 1, count: 5 },
        { le: Number.POSITIVE_INFINITY, count: 6 },
      ],
      count: 6,
      sum: 0,
    });
  });

  it('keeps only the series with the selected labels', () => {
    const text = [
      'p_bucket{topic="order-events",le="0.5"} 4',
      'p_bucket{topic="fleet-events",le="0.5"} 1',
      'p_bucket{topic="order-events",le="+Inf"} 5',
      'p_bucket{topic="fleet-events",le="+Inf"} 1',
      'p_count{topic="order-events"} 5',
      'p_count{topic="fleet-events"} 1',
    ].join('\n');
    expect(parseHistogram(text, 'p', { topic: 'order-events' })?.count).toBe(5);
    expect(parseHistogram(text, 'p', { topic: 'fleet-events' })?.buckets).toEqual([
      { le: 0.5, count: 1 },
      { le: Number.POSITIVE_INFINITY, count: 1 },
    ]);
    expect(parseHistogram(text, 'p', { topic: 'billing-events' })).toBeUndefined();
  });

  it('returns undefined when the metric is absent', () => {
    expect(parseHistogram(EXPOSITION, 'missing_metric')).toBeUndefined();
  });
});

describe('histogramQuantile', () => {
  const parsed = parseHistogram(EXPOSITION, 'dispatch_assignment_seconds');
  if (!parsed) throw new Error('fixture without dispatch_assignment_seconds');
  const histogram = parsed;

  it('interpolates linearly inside the bucket of the rank', () => {
    // rank 50 falls in (0.05, 0.1] with 50 observations: 0.05 + 0.05 * 40/50
    expect(histogramQuantile(0.5, histogram)).toBeCloseTo(0.09, 10);
    // rank 99 falls in (0.25, 0.5] with 5 observations: 0.25 + 0.25 * 4/5
    expect(histogramQuantile(0.99, histogram)).toBeCloseTo(0.45, 10);
  });

  it('starts the first bucket at zero', () => {
    expect(histogramQuantile(0.05, histogram)).toBeCloseTo(0.025, 10);
  });

  it('returns the highest finite bound when the rank is in the +Inf bucket', () => {
    const tail = { buckets: [{ le: 1, count: 90 }, { le: Number.POSITIVE_INFINITY, count: 100 }], count: 100, sum: 0 };
    expect(histogramQuantile(0.99, tail)).toBe(1);
  });

  it('returns NaN for an empty histogram and rejects invalid quantiles', () => {
    expect(histogramQuantile(0.99, { buckets: [{ le: Number.POSITIVE_INFINITY, count: 0 }], count: 0, sum: 0 })).toBeNaN();
    expect(() => histogramQuantile(1.5, histogram)).toThrow(RangeError);
  });
});
