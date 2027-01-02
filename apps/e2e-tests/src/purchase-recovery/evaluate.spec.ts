import { describe, expect, it } from 'vitest';
import { classify, evaluate, ROUTES, type RouteName, type Sample, type Step, type StepKind } from './evaluate.js';

const proofs = [{ name: 'an order that was lost', found: true }];
const sample = (route: RouteName, sentAt: number, outcome: Sample['outcome'] = 'ok', ms = 20): Sample => ({ route, sentAt, ms, outcome, detail: outcome === 'ok' ? '200' : outcome === 'unavailable' ? '503' : '500' });
/** Ten requests per second of these routes for 100 s. The change is at 10 s, and it is ready at 30 s. */
const good = (...routes: RouteName[]) => routes.flatMap((route) => Array.from({ length: 1000 }, (_, i) => sample(route, i * 100)));
const step = (kind: StepKind, failures: Sample[] = [], changes: Partial<Step> = {}): Step => {
  const replaced = new Set(failures.map(({ route, sentAt }) => `${route} ${sentAt}`));
  const samples = [...good('read stock', 'read order', 'create').filter(({ route, sentAt }) => !replaced.has(`${route} ${sentAt}`)), ...failures];
  return { kind, startedAt: 10_000, readyAt: 30_000, endedAt: 100_000, samples, created: 9, consistency: [], proofs, restarted: [], ...changes };
};
const down = (route: RouteName, from: number, to: number) => Array.from({ length: (to - from) / 100 }, (_, i) => sample(route, from + i * 100, 'unavailable'));
const problems = (...steps: Step[]) => evaluate(steps).problems.join('\n');

it('classify: the expected status, 503, and the rest', () => {
  expect(classify('create', 201).outcome).toBe('ok');
  expect(classify('create', 503)).toEqual({ outcome: 'unavailable', detail: '503' });
  for (const status of [200, 429, 500, 502, 504]) expect(classify('create', status).outcome).toBe('error');
  expect(classify('pay', 404).outcome).toBe('ok');
});

describe('evaluate', () => {
  it('passes three steps without a failure', () => {
    const verdict = evaluate([step('rollout'), step('delete'), step('database')]);
    expect(verdict).toMatchObject({ outcome: 'passed', problems: [] });
    expect(verdict.markdown).toContain('| create | 1000 | 0 | 0 | 0.0 s | < 15.0 s |');
  });

  it('fails without steps, traffic or orders', () => {
    expect(problems()).toContain('no step was done');
    expect(problems(step('rollout', [], { samples: [], created: 0 }))).toMatch(/no traffic[\s\S]*no order/);
  });

  it('a rollout has the limits of pod-recovery.sh: a streak under 1 s and 0.1 % of failures', () => {
    expect(evaluate([step('rollout', down('create', 20_000, 20_300))]).outcome).toBe('passed');
    expect(problems(step('rollout', down('create', 20_000, 21_000)))).toContain('create: failures in a row for 1.0 s');
    expect(problems(step('rollout', [0, 1, 2, 3].flatMap((i) => down('create', 20_000 + i * 5_000, 20_100 + i * 5_000))))).toContain('4 failures in 3000 requests');
  });

  it('with the only replica gone, inventory can fail for 90 s, and the rest cannot', () => {
    expect(evaluate([step('delete', [...down('create', 11_000, 60_000), ...down('read stock', 11_000, 60_000)])]).outcome).toBe('passed');
    expect(problems(step('delete', down('read order', 20_000, 21_000)))).toContain('read order: failures in a row');
    expect(problems(step('delete', [sample('create', 100_100, 'unavailable')]))).toContain('90.1 s after the deletion');
  });

  it('the database: 40 s from the moment that it accepts connections', () => {
    expect(evaluate([step('database', down('read order', 11_000, 70_000))]).outcome).toBe('passed');
    expect(problems(step('database', [sample('read order', 70_100, 'unavailable')]))).toContain('40.1 s after the database accepted connections');
    expect(problems(step('database', [], { readyAt: undefined }))).toContain('the database did not come back');
  });

  it.each(Object.entries(ROUTES))('%s has to answer before its limit, also with a 503', (name, { limitMs }) => {
    const route = name as RouteName;
    expect(evaluate([step('database', [sample(route, 20_050, 'unavailable', limitMs - 1)])]).outcome).toBe('passed');
    expect(problems(step('database', [sample(route, 20_050, 'unavailable', limitMs)]))).toContain(`${route}: 1 answers took`);
  });

  it('an answer that is not 503 fails in any step', () => {
    for (const kind of ['rollout', 'delete', 'database'] as const) expect(problems(step(kind, [sample('create', 20_000, 'error')]))).toContain('create: 1 answers that are neither');
  });

  it('fails with a problem of consistency, a restart, or a check that misses a mistake', () => {
    expect(problems(step('database', [], { consistency: ['order x was lost'] }))).toContain('order x was lost');
    expect(problems(step('database', [], { restarted: ['payment-1'] }))).toContain('payment-1 restarted');
    expect(problems(step('database', [], { proofs: [{ name: 'a second charge', found: false }] }))).toContain('does not see a second charge');
  });

  it('a lost port-forward says nothing about the services', () => {
    expect(evaluate([step('rollout', [sample('create', 20_000, 'tunnel')], { consistency: ['x'] })]).outcome).toBe('invalid');
  });
});
