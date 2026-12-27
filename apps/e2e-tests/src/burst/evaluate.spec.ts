import { describe, expect, it } from 'vitest';
import type { Histogram } from '../lib/histogram.js';
import { evaluate, overlappingCouriers, type Round, type RoundKind } from './evaluate.js';

const START = Date.parse('2026-12-28T12:00:00Z');
const at = (ms: number) => new Date(START + ms).toISOString();

/** Observations of the same time, in the buckets of the engine that matter here. */
function observations(count: number, seconds: number): Histogram {
  const buckets = [0.25, 0.5, 1, 2.5, Number.POSITIVE_INFINITY].map((le) => ({ le, count: seconds <= le ? count : 0 }));
  return { buckets, count, sum: count * seconds };
}

function round(index: number, size: number, kind: RoundKind = 'measured', change: Partial<Round> = {}): Round {
  const from = index * 30_000;
  const orderIds = Array.from({ length: size }, (_, i) => `r${index}-o${i}`);
  return {
    kind,
    orderIds,
    statuses: orderIds.map(() => 204),
    histogram: observations(size, 0.2),
    rejections: 3,
    // The same couriers in every round, after their deliveries
    orders: orderIds.map((orderId, i) => ({ orderId, courierId: `c${i}`, tripId: `t-${orderId}`, readyAt: at(from), assignedAt: at(from + 1000), deliveredAt: at(from + 12_000) })),
    ...change,
  };
}
const rounds = (first: Partial<Round> = {}, capacity: Partial<Round> = {}) => [round(0, 30, 'measured', first), round(1, 30), round(2, 30), round(3, 60, 'capacity', capacity)];

describe('evaluate', () => {
  it('passes, and takes the measured rounds together', () => {
    const verdict = evaluate(rounds());
    expect(verdict).toMatchObject({ outcome: 'passed', problems: [], measured: { size: 90, observed: 90 }, capacity: { size: 60, assignedPerSecond: 60 } });
    expect(verdict.measured.p99).toBeLessThan(0.25);
  });

  it('fails with a slow assignment in the measured rounds', () => {
    const slow = { histogram: observations(30, 2) };
    expect(evaluate(rounds(slow))).toMatchObject({ outcome: 'failed', problems: [expect.stringMatching(/^p99 of 2\.\d+ s in the measured rounds/)] });
  });

  it('passes with a slow round of capacity, and reports it', () => {
    const verdict = evaluate(rounds({}, { histogram: observations(60, 2) }));
    expect(verdict.outcome).toBe('passed');
    expect(verdict.capacity.p99).toBeGreaterThan(1);
  });

  it('counts an order without an observation as slow', () => {
    const verdict = evaluate(rounds({ histogram: observations(29, 0.2) }));
    expect(verdict.problems).toEqual(['p99 of 2.500 s in the measured rounds (limit < 1 s), with 1 orders without an observation']);
    expect(verdict.markdown).toContain('over 2.5 s');
  });

  it.each(['measured', 'capacity'] as const)('fails with an order without a courier (%s)', (kind) => {
    const all = rounds();
    const one = all.find((candidate) => candidate.kind === kind) as Round;
    one.orders = one.orders.map((order, i) => (i === 0 ? { ...order, courierId: null, tripId: null, assignedAt: null, deliveredAt: null } : order));
    expect(evaluate(all)).toMatchObject({ outcome: 'failed', problems: [expect.stringContaining('1 orders without a courier after 60 s')] });
  });

  it('fails with an order that the API does not list', () => {
    const all = rounds();
    all[1]?.orders.pop();
    expect(evaluate(all).problems).toEqual(['round 2: 1 orders without a courier after 60 s']);
  });

  it.each(['measured', 'capacity'] as const)('fails with a courier with two trips at once (%s)', (kind) => {
    const all = rounds();
    const one = all.find((candidate) => candidate.kind === kind) as Round;
    one.orders = one.orders.map((order, i) => (i === 1 ? { ...order, courierId: 'c0' } : order));
    expect(evaluate(all).problems).toEqual(['1 couriers had two trips at once (c0)']);
  });

  it('fails with a 429, and with an order that was not marked as ready', () => {
    const statuses = [429, 500, ...Array.from({ length: 28 }, () => 204)];
    expect(evaluate(rounds({ statuses })).problems).toEqual(['round 1: 1 answers 429 of Kong', 'round 1: 1 orders were not marked as ready']);
  });

  it('fails when nobody rejected an offer in the measured rounds', () => {
    const all = rounds().map((one) => (one.kind === 'measured' ? { ...one, rejections: 0 } : one));
    expect(evaluate(all).problems).toEqual(['no courier rejected an offer in the measured rounds: the burst did not test it']);
  });

  it('is not valid when a pod restarted, or with observations of other orders', () => {
    expect(evaluate(rounds({ histogram: undefined })).outcome).toBe('invalid');
    expect(evaluate(rounds({ histogram: observations(31, 0.2) })).outcome).toBe('invalid');
  });
});

describe('overlappingCouriers', () => {
  const trip = (courierId: string, from: number, to: number | null) => ({ orderId: `${courierId}-${from}`, courierId, tripId: null, readyAt: at(0), assignedAt: at(from), deliveredAt: to === null ? null : at(to) });

  it('allows one trip after another, in any order', () => {
    expect(overlappingCouriers([trip('a', 5000, 9000), trip('a', 0, 5000), trip('b', 0, null)])).toEqual([]);
  });

  it('finds the ones at once, also with a trip that never ended', () => {
    expect(overlappingCouriers([trip('a', 4999, 9000), trip('a', 0, 5000), trip('b', 0, null), trip('b', 90_000, 95_000)])).toEqual(['a', 'b']);
  });
});
