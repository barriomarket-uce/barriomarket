import { describe, expect, it } from 'vitest';
import { histogramQuantile, parseHistogram } from '../lib/histogram.js';
import { classifyOrders, isSettled, joinExpositions, urlList } from './prod-observation.js';

const POD_A = [
  '# HELP dispatch_assignment_seconds Assignment latency',
  '# TYPE dispatch_assignment_seconds histogram',
  'dispatch_assignment_seconds_bucket{le="0.1"} 8',
  'dispatch_assignment_seconds_bucket{le="0.5"} 10',
  'dispatch_assignment_seconds_bucket{le="+Inf"} 10',
  'dispatch_assignment_seconds_sum 1.2',
  'dispatch_assignment_seconds_count 10',
  '',
].join('\n');

const POD_B = [
  '# HELP dispatch_assignment_seconds Assignment latency',
  '# TYPE dispatch_assignment_seconds histogram',
  'dispatch_assignment_seconds_bucket{le="0.1"} 2',
  'dispatch_assignment_seconds_bucket{le="0.5"} 6',
  'dispatch_assignment_seconds_bucket{le="+Inf"} 10',
  'dispatch_assignment_seconds_sum 6.5',
  'dispatch_assignment_seconds_count 10',
].join('\n');

describe('classifyOrders', () => {
  it('keeps only orders that reached READY_FOR_PICKUP and groups them', () => {
    const run = classifyOrders([
      { orderId: 'created', status: 'CREATED' },
      { orderId: 'accepted', status: 'ACCEPTED' },
      { orderId: 'cancelled', status: 'CANCELLED' },
      { orderId: 'waiting', status: 'READY_FOR_PICKUP', dispatchFailure: null },
      { orderId: 'assigned', status: 'ASSIGNED' },
      { orderId: 'in-transit', status: 'IN_TRANSIT' },
      { orderId: 'delivered', status: 'DELIVERED' },
      { orderId: 'failed', status: 'READY_FOR_PICKUP', dispatchFailure: { reason: 'NO_COURIER' } },
    ]);
    expect([...run.readyOrders].sort()).toEqual(['assigned', 'delivered', 'failed', 'in-transit', 'waiting']);
    expect([...run.assignedOrders].sort()).toEqual(['assigned', 'delivered', 'in-transit']);
    expect([...run.failedOrders]).toEqual(['failed']);
  });
});

describe('isSettled', () => {
  it('waits until the completed flows are projected and every ready order is assigned or failed', () => {
    const waiting = classifyOrders([
      { orderId: 'a', status: 'ASSIGNED' },
      { orderId: 'b', status: 'READY_FOR_PICKUP' },
    ]);
    expect(isSettled(waiting, 2)).toBe(false);

    const missing = classifyOrders([{ orderId: 'a', status: 'ASSIGNED' }]);
    expect(isSettled(missing, 2)).toBe(false);

    const settled = classifyOrders([
      { orderId: 'a', status: 'ASSIGNED' },
      { orderId: 'b', status: 'READY_FOR_PICKUP', dispatchFailure: { reason: 'NO_COURIER' } },
    ]);
    expect(isSettled(settled, 2)).toBe(true);
  });
});

describe('joinExpositions', () => {
  it('adds the histograms of every pod bucket by bucket', () => {
    const histogram = parseHistogram(joinExpositions([POD_A, POD_B]), 'dispatch_assignment_seconds');
    expect(histogram?.count).toBe(20);
    expect(histogram?.sum).toBeCloseTo(7.7);
    expect(histogram?.buckets.map((bucket) => bucket.count)).toEqual([10, 16, 20]);
    // p50 falls in the first bucket only when both pods are counted (10 of 20 below 0.1 s)
    expect(histogramQuantile(0.5, histogram!)).toBeCloseTo(0.1);
  });

  it('keeps a single exposition unchanged', () => {
    expect(parseHistogram(joinExpositions([POD_A]), 'dispatch_assignment_seconds')).toEqual(
      parseHistogram(POD_A, 'dispatch_assignment_seconds'),
    );
  });
});

describe('urlList', () => {
  it('splits and trims a comma-separated list', () => {
    expect(urlList(' http://a:1/metrics, ,http://b:2/metrics ')).toEqual(['http://a:1/metrics', 'http://b:2/metrics']);
    expect(urlList(undefined)).toEqual([]);
  });
});
