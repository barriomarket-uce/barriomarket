import { describe, expect, it } from 'vitest';
import { evaluate, neededRate, timeline, type HpaRun, type HpaSample } from './evaluate.js';

const at = (seconds: number, cpu: number | undefined, desired = 2, ready = desired): HpaSample => ({ at: seconds * 1000, clock: '10:00:00', cpu, desired, ready });

const payments = { approved: 9_000, failed: 0, requestP95Ms: 40, paidP95Ms: 1_000, paidMaxMs: 2_000 };

/** Two replicas that use 10 % idle and cpu under load; the third is asked for at 250 s and ready at 300 s. */
function run(cpu: number, scales: boolean, change: Partial<HpaRun> = {}): HpaRun {
  const samples = [at(-1, 10), at(-1, 10)];
  for (let second = 0; second <= 400; second += 5) {
    samples.push(at(second, second < 60 ? 10 : cpu, scales && second >= 250 ? 3 : 2, scales && second >= 300 ? 3 : 2));
  }
  const load = { requests: 20_000, errorRate: 0, p95Ms: 80, rateLimited: 0, unanswered: 0, dropped: 0, payments };
  return { service: 'order-command-service', target: 60, minimum: 2, rate: 60, samples, load, tunnel: false, ...change };
}

describe('evaluate', () => {
  it('passes when the new replica is ready, and gives both times', () => {
    const { outcome, problems, markdown } = evaluate(run(90, true));
    expect({ outcome, problems }).toEqual({ outcome: 'passed', problems: [] });
    expect(markdown).toContain('Desired 3: after 250 s; ready: after 300 s');
    expect(markdown).toContain('9000 approved, 0 failed');
  });

  it('fails without a new replica, and says the rate it needs', () => {
    // 60 % more for 60 writes/s is 1 % each: 75.9 - 10 = 65.9. With 40 % more, 65.9 / 0.667 = 98.9
    expect(evaluate(run(70, false)).problems).toEqual(['the HPA did not ask for 3 replicas', 'the CPU was short: about 66 writes/s are needed (--rate 66)']);
    expect(evaluate(run(50, false)).problems[1]).toBe('the CPU was short: about 99 writes/s are needed, over the 70 that Kong allows from one address');
  });

  it('does not talk about the rate when the replica was asked for but never ready', () => {
    const waiting = run(90, true);
    waiting.samples = waiting.samples.map((sample) => ({ ...sample, ready: 2 }));
    expect(evaluate(waiting).problems).toEqual(['the replica 3 was not ready']);
  });

  it('fails with errors at the limit, slow answers, a 429 or a lower rate', () => {
    const load = { requests: 20_000, errorRate: 0.001, p95Ms: 500, rateLimited: 2, unanswered: 0, dropped: 101, payments: { ...payments, failed: 3 } };
    expect(evaluate(run(90, true, { load })).problems).toEqual([
      '2 answers 429',
      '0.10 % of errors (limit < 0.1 %)',
      '3 orders did not get to PAID',
      'p95 of 500 ms (limit < 500 ms)',
      'k6 could not start 101 iterations: the rate was lower than 60 writes/s',
    ]);
  });

  it('fails when the HPA had already scaled, or without load', () => {
    const early = run(90, true);
    early.samples.unshift(at(-1, 10, 3, 2));
    expect(evaluate(early).problems).toEqual(['the HPA had scaled before the load']);
    const load = { requests: 0, errorRate: 0, p95Ms: 0, rateLimited: 0, unanswered: 0, dropped: 0, payments };
    expect(evaluate(run(90, true, { load })).problems).toEqual(['there was no load']);
  });

  it('is not valid when the port-forward lost requests, and fails when the balancer did', () => {
    const load = { requests: 20_000, errorRate: 0.01, p95Ms: 80, rateLimited: 0, unanswered: 200, dropped: 0, payments };
    expect(evaluate(run(90, true, { load, tunnel: true })).outcome).toBe('invalid');
    expect(evaluate(run(90, true, { load })).outcome).toBe('failed');
  });
});

it('neededRate has no answer without metrics, or when the load used nothing', () => {
  expect(neededRate({ samples: [at(-1, undefined), at(200, 50)], rate: 60, target: 60 })).toBeUndefined();
  expect(neededRate({ samples: [at(-1, 10), at(200, 10)], rate: 60, target: 60 })).toBeUndefined();
});

it('neededRate takes the CPU of the last two minutes, with a warm JVM', () => {
  const samples = [at(-1, 10), at(130, 100), at(250, 100), at(300, 50), at(420, 50)];
  expect(neededRate({ samples, rate: 60, target: 60 })).toBe(99);
});

it('timeline keeps every change and one line every 30 s', () => {
  const samples = [at(0, 10), at(5, 11), at(10, 12, 3, 2), at(15, 12, 3, 2), at(20, 12, 3, 3), at(45, 12, 3), at(50, 12, 3)];
  expect(timeline(samples).map((sample) => sample.at / 1000)).toEqual([0, 10, 20, 50]);
});
