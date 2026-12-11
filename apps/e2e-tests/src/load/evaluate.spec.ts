import { describe, expect, it } from 'vitest';
import type { Histogram } from '../lib/histogram.js';
import { durationSeconds, evaluateLoad, PROD_LIMITS, readK6Summary, type LoadObservation } from './evaluate.js';

const FAST: Histogram = {
  buckets: [
    { le: 0.1, count: 90 },
    { le: 0.25, count: 100 },
    { le: 1, count: 100 },
    { le: Number.POSITIVE_INFINITY, count: 100 },
  ],
  count: 100,
  sum: 7,
};

const PROJECTION_FAST: Histogram = {
  buckets: [
    { le: 0.05, count: 80 },
    { le: 0.1, count: 100 },
    { le: Number.POSITIVE_INFINITY, count: 100 },
  ],
  count: 100,
  sum: 4,
};

function observation(overrides: Partial<LoadObservation> = {}): LoadObservation {
  const orders = new Set(Array.from({ length: 100 }, (_, i) => `order-${i}`));
  return {
    runId: 'abc123',
    rate: 3,
    flowsCompleted: 100,
    flowsFailed: 0,
    httpRequests: 400,
    httpFailedRate: 0,
    httpP95Ms: 42,
    readyOrders: orders,
    assignedOrders: new Set(orders),
    failedOrders: new Set(),
    dispatch: FAST,
    projection: { lag: PROJECTION_FAST, lagByTopic: { 'fleet-events': PROJECTION_FAST }, endToEnd: FAST },
    ...overrides,
  };
}

describe('readK6Summary', () => {
  it('reads the counters, rates and p95 of the summary', () => {
    const summary = {
      runId: 'abc123',
      rate: 3,
      metrics: {
        flows_completed: { values: { count: 180 } },
        http_reqs: { values: { count: 720, rate: 11.9 } },
        http_req_failed: { values: { rate: 0.001 } },
        http_req_duration: { values: { 'p(95)': 37.5 } },
      },
    };
    expect(readK6Summary(summary)).toEqual({
      runId: 'abc123',
      rate: 3,
      flowsCompleted: 180,
      flowsFailed: 0,
      httpRequests: 720,
      httpFailedRate: 0.001,
      httpP95Ms: 37.5,
    });
  });

  it('normalises RATE per TIME_UNIT to flows per second', () => {
    const summary = { runId: 'slow1', rate: 1, timeUnit: '4s', metrics: {} };
    expect(readK6Summary(summary).rate).toBe(0.25);
  });

  it('rejects a summary without runId', () => {
    expect(() => readK6Summary({ metrics: {} })).toThrow(/runId/);
  });

  it('reads the HTTP figures of the tagged submetrics when a tag is given', () => {
    const summary = {
      runId: 'prod1',
      rate: 1,
      metrics: {
        flows_completed: { values: { count: 120 } },
        http_reqs: { values: { count: 6100 } },
        'http_reqs{phase:load}': { values: { count: 6000 } },
        http_req_failed: { values: { rate: 0.01 } },
        'http_req_failed{phase:load}': { values: { rate: 0.0005 } },
        http_req_duration: { values: { 'p(95)': 900 } },
        'http_req_duration{phase:load}': { values: { 'p(95)': 120 } },
      },
    };
    expect(readK6Summary(summary, { tag: 'phase:load' })).toMatchObject({
      flowsCompleted: 120,
      httpRequests: 6000,
      httpFailedRate: 0.0005,
      httpP95Ms: 120,
    });
  });

  it('rejects a tag without its submetric', () => {
    const summary = { runId: 'prod1', metrics: { http_reqs: { values: { count: 1 } } } };
    expect(() => readK6Summary(summary, { tag: 'phase:load' })).toThrow(/http_reqs\{phase:load\}/);
  });
});

describe('durationSeconds', () => {
  it('parses the k6 durations accepted by TIME_UNIT', () => {
    expect(durationSeconds('1s')).toBe(1);
    expect(durationSeconds('4s')).toBe(4);
    expect(durationSeconds('500ms')).toBe(0.5);
    expect(durationSeconds('2m')).toBe(120);
    expect(durationSeconds('soon')).toBeNaN();
  });
});

describe('evaluateLoad', () => {
  it('passes when every order is assigned and the limits hold', () => {
    const verdict = evaluateLoad(observation());
    expect(verdict.passed).toBe(true);
    expect(verdict.problems).toEqual([]);
    // rank 99 in (0.1, 0.25] with 10 observations: 0.1 + 0.15 * 9/10
    expect(verdict.dispatchP99Seconds).toBeCloseTo(0.235, 10);
    expect(verdict.markdown).toContain('passed');
  });

  it('fails and lists the orders without CourierAssigned', () => {
    const base = observation();
    const assigned = new Set(base.assignedOrders);
    assigned.delete('order-7');
    const verdict = evaluateLoad({ ...base, assignedOrders: assigned });
    expect(verdict.passed).toBe(false);
    expect(verdict.missingAssignments).toEqual(['order-7']);
    expect(verdict.markdown).toContain('1 ready orders without CourierAssigned');
  });

  it('fails when completed flows never reached order-ready-topic', () => {
    expect(evaluateLoad(observation({ flowsCompleted: 101 })).problems).toContain(
      'only 100 of 101 completed flows reached order-ready-topic',
    );
  });

  it('fails on DispatchFailed, a slow dispatch p99 or broken HTTP thresholds', () => {
    const slow: Histogram = { buckets: [{ le: 1, count: 50 }, { le: 2.5, count: 100 }, { le: Number.POSITIVE_INFINITY, count: 100 }], count: 100, sum: 120 };
    const verdict = evaluateLoad(
      observation({ failedOrders: new Set(['order-1']), dispatch: slow, httpFailedRate: 0.02, httpP95Ms: 650 }),
    );
    expect(verdict.passed).toBe(false);
    expect(verdict.problems).toHaveLength(4);
    expect(verdict.problems.join('\n')).toMatch(/DispatchFailed[\s\S]*dispatch_assignment_seconds[\s\S]*http_req_failed[\s\S]*http_req_duration/);
  });

  it('applies the 0.1 % error limit of PROD only with PROD_LIMITS', () => {
    expect(evaluateLoad(observation({ httpFailedRate: 0.005 })).passed).toBe(true);
    const prod = evaluateLoad(observation({ httpFailedRate: 0.005 }), PROD_LIMITS);
    expect(prod.passed).toBe(false);
    expect(prod.problems).toEqual(['http_req_failed is 0.50% (limit < 0.1%)']);
    expect(prod.markdown).toContain('| < 0.1% |');
  });

  it('gates the projection lag p95 and only reports the end-to-end p95', () => {
    const slow: Histogram = { buckets: [{ le: 0.5, count: 50 }, { le: 1, count: 100 }, { le: Number.POSITIVE_INFINITY, count: 100 }], count: 100, sum: 60 };

    const reportOnly = evaluateLoad(observation({ projection: { lag: PROJECTION_FAST, lagByTopic: {}, endToEnd: slow } }));
    expect(reportOnly.passed).toBe(true);
    // rank 95 in (0.05, 0.1] with 20 observations: 0.05 + 0.05 * 15/20
    expect(reportOnly.projectionLagP95Seconds).toBeCloseTo(0.0875, 10);
    expect(reportOnly.projectionEndToEndP95Seconds).toBeCloseTo(0.95, 10);
    expect(reportOnly.markdown).toMatch(/order_projection_end_to_end_seconds p95.*950\.0 ms \| report only/);
    expect(reportOnly.markdown).toContain('| ↳ fleet-events (0) | n/a | report only |');

    const gated = evaluateLoad(observation({ projection: { lag: slow, lagByTopic: {}, endToEnd: FAST } }));
    expect(gated.passed).toBe(false);
    expect(gated.problems).toEqual(['p95 of order_projection_lag_seconds is 0.950 s (limit < 0.5 s)']);
  });

  it('fails without projection observations', () => {
    expect(evaluateLoad(observation({ projection: { lag: undefined, lagByTopic: {}, endToEnd: undefined } })).problems).toEqual([
      'order_projection_lag_seconds has no observations',
    ]);
  });

  it('fails without dispatch observations', () => {
    expect(evaluateLoad(observation({ dispatch: undefined })).problems).toContain('dispatch_assignment_seconds has no observations');
  });
});
