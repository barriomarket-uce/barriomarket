import { describe, expect, it } from 'vitest';
import type { ReceivedMessage } from '../lib/tracking-client.js';
import { deliveredOf, evaluate, longestGap, type Delivery, type Observation } from './evaluate.js';

const LEG_MS = 30_000;
const position = (ts: number, latency: number): ReceivedMessage => ({ message: { type: 'position', orderId: 'o', tripId: 't', ts }, receivedAt: ts + latency });

/** 30 positions, one per second. The client connects with the second one stored and receives the rest live. */
function delivery(index: number, latency = 100, change: Partial<Delivery> = {}): Delivery {
  const times = Array.from({ length: 30 }, (_, i) => 1_000_000 + index * 10 + i * 1000);
  const [stored, ...live] = times.slice(1);
  return {
    orderId: `o-${index}`,
    messages: [position(stored as number, 5000), ...live.map((ts) => position(ts, latency)), { message: { type: 'ended', orderId: 'o', tripId: 't' }, receivedAt: 0 }],
    closeCode: 1000,
    routeTimes: times,
    ...change,
  };
}
const run = (deliveries: Delivery[], change: Partial<Observation> = {}) =>
  evaluate({ orders: 20, deliveries, legMs: LEG_MS, intervalMs: 1000, tunnel: false, roundTripsMs: [80, 90], ...change });
const twenty = (latency?: number) => Array.from({ length: 20 }, (_, i) => delivery(i, latency));

describe('evaluate', () => {
  it('passes, without the position sent on connecting', () => {
    const verdict = run(twenty());
    expect(verdict).toMatchObject({ outcome: 'passed', problems: [], expected: 560, received: 560, cut: 0 });
    expect(verdict.latency).toEqual({ p50: 100, p95: 100, p99: 100, max: 100, samples: 560 });
  });

  it('fails with a high latency, from 300 ms', () => {
    expect(run(twenty(299)).outcome).toBe('passed');
    expect(run(twenty(300))).toMatchObject({ outcome: 'failed', problems: ['p95 of 300 ms (limit < 300 ms)'] });
  });

  it('looks at the p95: one slow connection in twenty passes, and two do not', () => {
    expect(run([delivery(0, 900), ...twenty().slice(1)]).outcome).toBe('passed');
    expect(run([delivery(0, 900), delivery(1, 900), ...twenty().slice(2)]).problems).toEqual(['p95 of 900 ms (limit < 300 ms)']);
  });

  it('fails with few samples, although they are fast', () => {
    const { problems } = run(twenty().slice(0, 10));
    expect(problems).toEqual(['10 of 20 orders had no connection', '280 positions, too few to decide (minimum 400)']);
    expect(run([]).problems).toContain('0 positions, too few to decide (minimum 400)');
  });

  it('fails when one connection opened too late', () => {
    const late = delivery(0);
    const changed = { ...late, messages: late.messages.slice(-12) };
    expect(run([changed, ...twenty().slice(1)]).problems).toEqual(['1 connections with less than 15 positions']);
  });

  it('fails when positions of the history did not arrive', () => {
    const lossy = twenty().map((one) => ({ ...one, messages: one.messages.filter((_, i) => i % 10 !== 5) }));
    expect(run(lossy).problems[0]).toBe('500 of 560 positions arrived (minimum 95.0 %)');
  });

  it.each([1001, 1006, undefined])('fails with a connection cut (%s)', (closeCode) => {
    expect(run([delivery(0, 100, { closeCode }), ...twenty().slice(1)])).toMatchObject({ outcome: 'failed', cut: 1 });
  });

  it('behind a port-forward, a cut without a close message is not valid; the close of the server still fails', () => {
    expect(run([delivery(0, 100, { closeCode: 1006 }), ...twenty().slice(1)], { tunnel: true }).outcome).toBe('invalid');
    expect(run([delivery(0, 100, { closeCode: 1001 }), ...twenty().slice(1)], { tunnel: true }).outcome).toBe('failed');
  });

  it('fails with a gap or with few points in the history', () => {
    const { routeTimes } = delivery(0);
    const problem = '1 routes incomplete in the history (minimum 27 points, without a gap over 3 s)';
    const missing = (from: number, count: number) => delivery(0, 100, { routeTimes: routeTimes.filter((_, i) => i < from || i >= from + count) });
    expect(run([missing(10, 2), ...twenty().slice(1)]).outcome).toBe('passed');
    expect(run([missing(10, 3), ...twenty().slice(1)]).problems).toEqual([problem]);
    expect(run([missing(0, 4), ...twenty().slice(1)]).problems).toEqual([problem]);
  });
});

it('deliveredOf expects the whole route when nothing arrived', () => {
  expect(deliveredOf({ messages: [], routeTimes: [1, 2, 3] })).toEqual({ expected: 3, received: 0 });
});

it('longestGap sorts the points', () => {
  expect(longestGap([5000, 1000, 2000])).toBe(3000);
  expect(longestGap([])).toBe(0);
});
