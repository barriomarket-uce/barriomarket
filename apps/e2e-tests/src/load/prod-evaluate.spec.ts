import { describe, expect, it } from 'vitest';
import type { OrdersObservation } from './evaluate.js';
import { evaluateProdLoad } from './prod-evaluate.js';
import { measureLoad, type LoadMeasure, type PodMetrics } from './prod-measure.js';

const ORDERS = 12;
const START = 'process_start_time_seconds 1.7e+09';

/** Counts of up to 0.1 s, up to 1 s and all of them. */
const series = (metric: string, [fast, second, all]: number[]) =>
  [`${metric}_bucket{le="0.1"} ${fast}`, `${metric}_bucket{le="1"} ${second}`, `${metric}_bucket{le="2.5"} ${all}`, `${metric}_bucket{le="+Inf"} ${all}`, `${metric}_sum 1`, `${metric}_count ${all}`].join('\n');
const fleet = (pod: string, counts: number[], start = START): PodMetrics => ({ service: 'fleet-dispatch-engine', pod, exposition: `${start}\n${series('dispatch_assignment_seconds', counts)}` });
const query = (counts: number[]): PodMetrics => ({ service: 'order-query-service', pod: 'query', exposition: `${START}\n${series('order_projection_lag_seconds', counts)}` });

/** One pod of each service, with the slow bursts of before and a fast load. */
const measure = (before: PodMetrics[], after: PodMetrics[]): LoadMeasure => measureLoad([...before, query([0, 0, 500])], [...after, query([90, 90, 590])]);

function orders(overrides: Partial<OrdersObservation> = {}): OrdersObservation {
  const ids = new Set(Array.from({ length: ORDERS }, (_, i) => `order-${i}`));
  return {
    runId: 'prod1',
    rate: 0.2,
    flowsCompleted: ORDERS,
    flowsFailed: 0,
    httpRequests: 600,
    httpFailedRate: 0,
    httpP95Ms: 100,
    readyOrders: ids,
    assignedOrders: ids,
    failedOrders: new Set(),
    ...overrides,
  };
}

const GOOD = measure([fleet('a', [0, 0, 300])], [fleet('a', [12, 12, 312])]);
const GONE = measure([fleet('a', [0, 0, 300]), fleet('b', [0, 0, 0])], [fleet('b', [9, 9, 9])]);

describe('evaluateProdLoad', () => {
  it('passes a fast load after slow bursts, and says how many observations each quantile has', () => {
    const { outcome, markdown } = evaluateProdLoad(orders(), GOOD);
    expect(outcome).toBe('passed');
    expect(markdown).toContain('PROD load test (k6) — passed');
    expect(markdown).toMatch(/dispatch_assignment_seconds p99 \(bucket interpolation, 12 observations\) \| 99\.0 ms \| < 1000 ms/);
    expect(markdown).toMatch(/order_projection_lag_seconds p95 \(90 observations\) \| 95\.0 ms \| < 500 ms/);
    expect(markdown).toContain('| fleet-dispatch-engine | a | same | 300 | 12 |');
  });

  it('fails a slow load after a fast baseline', () => {
    const { outcome, latencies, orders: checked } = evaluateProdLoad(orders(), measure([fleet('a', [5000, 5000, 5000])], [fleet('a', [5000, 5000, 5012])]));
    expect(outcome).toBe('failed');
    expect(checked.passed).toBe(true);
    expect(latencies.state).toBe('failed');
    expect(latencies.problems.join()).toMatch(/p99 of dispatch_assignment_seconds is 2\.\d+ s \(limit < 1 s\)/);
  });

  it('fails a slow projection', () => {
    const slow = measureLoad([fleet('a', [0, 0, 0]), query([500, 500, 500])], [fleet('a', [12, 12, 12]), query([500, 590, 590])]);
    expect(evaluateProdLoad(orders(), slow)).toMatchObject({ outcome: 'failed', latencies: { state: 'failed' } });
  });

  it('is not valid when a pod disappeared, and does not say that its partial values are inside a limit', () => {
    const { outcome, latencies, orders: checked, markdown } = evaluateProdLoad(orders(), GONE);
    expect(outcome).toBe('invalid');
    expect(checked.passed).toBe(true);
    expect(latencies.state).toBe('not measured');
    expect(latencies.reasons[0]).toContain('a: it disappeared');
    expect(markdown).toContain('PROD load test (k6) — NOT VALID');
    expect(markdown).toContain('#### Orders and HTTP — passed');
    expect(markdown).toContain('#### Latencies — NOT MEASURED');
    expect(markdown).toMatch(/dispatch_assignment_seconds p99 \(bucket interpolation, 9 observations\) \| 99\.0 ms \(partial\) \| not checked/);
    expect(markdown).not.toContain('< 1000 ms');
    expect(markdown).toContain('| fleet-dispatch-engine | a | gone | 300 | unknown |');
  });

  it('fails when a pod disappeared and an order has no courier', () => {
    const { readyOrders } = orders();
    const { outcome, latencies, missingAssignments } = evaluateProdLoad(orders({ assignedOrders: new Set([...readyOrders].slice(1)) }), GONE);
    expect(outcome).toBe('failed');
    expect(latencies.state).toBe('not measured');
    expect(missingAssignments).toEqual(['order-0']);
  });

  it('fails when the latencies were not measured and HTTP is over its limits', () => {
    expect(evaluateProdLoad(orders({ httpFailedRate: 0.002 }), GONE).outcome).toBe('failed');
    expect(evaluateProdLoad(orders({ httpP95Ms: 500 }), GONE).outcome).toBe('failed');
  });

  it('is not valid when a pod restarted', () => {
    const { outcome, latencies } = evaluateProdLoad(orders(), measure([fleet('a', [0, 0, 0])], [fleet('a', [12, 12, 12], 'process_start_time_seconds 1.8e+09')]));
    expect(outcome).toBe('invalid');
    expect(latencies.reasons).toEqual(['a: it restarted during the load, and what it had observed is lost']);
  });

  it('is not valid when a pod does not publish the time of its start', () => {
    const { outcome, latencies } = evaluateProdLoad(orders(), measure([fleet('a', [0, 0, 0], '')], [fleet('a', [12, 12, 12], '')]));
    expect(outcome).toBe('invalid');
    expect(latencies.reasons.join()).toContain('process_start_time_seconds');
  });

  it('is not valid with more observations, or more couriers, than orders of the load', () => {
    const more = evaluateProdLoad(orders(), measure([fleet('a', [0, 0, 0])], [fleet('a', [13, 13, 13])]));
    expect(more.outcome).toBe('invalid');
    expect(more.latencies.reasons).toEqual(['dispatch_assignment_seconds has 13 observations for 12 orders of the load: something else was dispatching']);

    // The API lists the orders of everybody: the ones of the load are the flows of k6
    const ids = new Set([...orders().readyOrders, 'from-somebody-else']);
    const foreign = evaluateProdLoad(orders({ readyOrders: ids, assignedOrders: ids }), measure([fleet('a', [0, 0, 0])], [fleet('a', [13, 13, 13])]));
    expect(foreign.outcome).toBe('invalid');
    expect(foreign.latencies.reasons).toHaveLength(2);
  });

  it('is not valid with fewer observations than orders with a courier, or with none', () => {
    const fewer = evaluateProdLoad(orders(), measure([fleet('a', [0, 0, 0])], [fleet('a', [7, 7, 7])]));
    expect(fewer.outcome).toBe('invalid');
    expect(fewer.latencies.reasons).toEqual(['dispatch_assignment_seconds has 7 observations for 12 orders with a courier: part of the measure is lost']);

    const none = evaluateProdLoad(orders(), measure([fleet('a', [5, 5, 5])], [fleet('a', [5, 5, 5])]));
    expect(none.outcome).toBe('invalid');
    expect(none.latencies.reasons).toEqual(['dispatch_assignment_seconds has no observations of the load']);
    expect(none.markdown).not.toContain('NaN');
  });

  it('is not valid without observations of the projection', () => {
    const { outcome, latencies } = evaluateProdLoad(orders(), measureLoad([fleet('a', [0, 0, 0]), query([5, 5, 5])], [fleet('a', [12, 12, 12]), query([5, 5, 5])]));
    expect(outcome).toBe('invalid');
    expect(latencies.reasons).toEqual(['order_projection_lag_seconds has no observations of the load']);
  });
});
