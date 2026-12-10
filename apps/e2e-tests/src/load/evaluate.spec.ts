import { describe, expect, it } from 'vitest';
import type { Histogram } from '../lib/histogram.js';
import { durationSeconds, evaluateLoad, readK6Summary, type LoadObservation } from './evaluate.js';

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

  it('fails without dispatch observations', () => {
    expect(evaluateLoad(observation({ dispatch: undefined })).problems).toContain('dispatch_assignment_seconds has no observations');
  });
});
