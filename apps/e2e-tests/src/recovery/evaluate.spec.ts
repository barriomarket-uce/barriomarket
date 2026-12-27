import { describe, expect, it } from 'vitest';
import { evaluate, longestStreak, reportStep, SERVICES, type Probe, type Profile, type Reconciliation, type Sample, type Step } from './evaluate.js';

const STEP_MS = 60_000;
const ORDERS: Reconciliation = { accepted: 100, lost: [], duplicated: [], ambiguousCreated: 0, ambiguousAbsent: 0 };

const sample = (probe: Probe, sentAt: number, outcome: Sample['outcome'] = 'ok', detail = outcome === 'ok' ? '200' : '502'): Sample => ({ probe, sentAt, outcome, detail });

/** Baseline, and delete and rollout of the four services, one minute each. */
function stepsOf(profile: Profile): Step[] {
  const changes = SERVICES.flatMap((service) => (['delete', 'rollout'] as const).map((kind) => ({ kind, service })));
  const all: Pick<Step, 'kind' | 'service'>[] = [{ kind: 'baseline' }, ...changes];
  if (profile === 'full') all.push({ kind: 'gateway', service: 'kong' });
  return all.map((step, index) => ({ ...step, startedAt: index * STEP_MS, readyAt: index * STEP_MS + 5000, endedAt: (index + 1) * STEP_MS }));
}

/** Ten good requests per second of each probe, with the given failures in place of theirs. */
function traffic(steps: Step[], failures: Sample[] = []): Sample[] {
  const end = steps.at(-1)?.endedAt ?? 0;
  const replaced = new Set(failures.map(({ probe, sentAt }) => `${probe} ${sentAt}`));
  const good: Sample[] = [];
  for (let at = 0; at < end; at += 100) {
    for (const probe of ['web', 'read', 'create', 'track'] as const) if (!replaced.has(`${probe} ${at}`)) good.push(sample(probe, at));
  }
  return [...good, ...failures];
}

const stepAt = (steps: Step[], kind: Step['kind'], service: string) => {
  const step = steps.find((candidate) => candidate.kind === kind && candidate.service === service);
  if (!step) throw new Error(`no step ${kind} ${service}`);
  return step.startedAt;
};
const failuresFrom = (probe: Probe, from: number, count: number) => Array.from({ length: count }, (_, i) => sample(probe, from + i * 100, 'error'));

describe('longestStreak', () => {
  it('goes from the first failure to the next good answer', () => {
    expect(longestStreak([sample('web', 0), sample('web', 100, 'error'), sample('web', 200, 'wrong'), sample('web', 300)], 1000)).toBe(200);
  });

  it('counts a streak that is still open, and sorts the answers that arrived late', () => {
    expect(longestStreak([sample('web', 300, 'error'), sample('web', 100)], 1000)).toBe(700);
  });

  it('does not take a loss of the tunnel as an error, or as a good answer', () => {
    expect(longestStreak([sample('web', 0, 'error'), sample('web', 100, 'tunnel'), sample('web', 200)], 1000)).toBe(200);
  });
});

it('reportStep counts only its own requests and names the errors', () => {
  const step: Step = { kind: 'delete', service: 'web', startedAt: 1000, readyAt: 2000, endedAt: 3000 };
  const report = reportStep(step, [sample('web', 900, 'error'), sample('web', 1000, 'error'), sample('read', 1500, 'wrong', '404'), sample('web', 1600), sample('read', 1700)]);
  expect(report).toMatchObject({ requests: 4, errors: 2, wrong: 1, streakMs: 600, otherStreakMs: 200, recoveryMs: 500 });
  expect(report.errorTypes).toEqual({ 'web 502': 1, 'read wrong answer (404)': 1 });
});

describe('evaluate', () => {
  it.each(['integration', 'full'] as const)('passes without errors (%s)', (profile) => {
    const steps = stepsOf(profile);
    expect(evaluate(profile, steps, traffic(steps), ORDERS)).toMatchObject({ outcome: 'passed', problems: [] });
  });

  it('with only the gateway, asks for that step and for no other', () => {
    const steps = stepsOf('full').filter(({ kind }) => kind === 'baseline' || kind === 'gateway');
    expect(evaluate('integration', steps, traffic(steps), ORDERS, true)).toMatchObject({ outcome: 'passed', problems: [] });
    expect(evaluate('integration', steps, traffic(steps), ORDERS).problems).toEqual(['no delete step', 'no rollout step']);
    const baseline = steps.slice(0, 1);
    expect(evaluate('integration', baseline, traffic(baseline), ORDERS, true).problems).toEqual(['no gateway step']);
  });

  it('with only the gateway, keeps the limits of Kong', () => {
    const steps = stepsOf('full').filter(({ kind }) => kind === 'baseline' || kind === 'gateway');
    const from = stepAt(steps, 'gateway', 'kong');
    const { outcome, problems } = evaluate('integration', steps, traffic(steps, failuresFrom('web', from, 30)), ORDERS, true);
    expect(outcome).toBe('failed');
    expect(problems).toEqual(['gateway kong: errors in a row for 3.0 s (limit < 1.0 s)', 'gateway kong: 1.25 % of errors (limit 1.00 %)']);
  });

  it('takes the 0.1 % over the sum of the steps of a kind, not of each one', () => {
    const steps = stepsOf('full');
    // 9,600 requests in the four deletions: 9 errors pass, although they are 0.37 % of their step
    const from = stepAt(steps, 'delete', 'web');
    expect(evaluate('full', steps, traffic(steps, failuresFrom('web', from, 9)), ORDERS).outcome).toBe('passed');
    const second = stepAt(steps, 'delete', 'tracking-service');
    const verdict = evaluate('full', steps, traffic(steps, [...failuresFrom('web', from, 9), ...failuresFrom('track', second, 1)]), ORDERS);
    expect(verdict.problems).toEqual(['delete: 0.10 % of errors in all its steps (limit 0.10 %)']);
  });

  it('fails with one second of errors in a row in one step', () => {
    const steps = stepsOf('full');
    const { outcome, problems } = evaluate('full', steps, traffic(steps, failuresFrom('read', stepAt(steps, 'rollout', 'order-query-service'), 10)), ORDERS);
    expect(outcome).toBe('failed');
    expect(problems[0]).toBe('rollout order-query-service: errors in a row for 1.0 s (limit < 1.0 s)');
  });

  it('with one replica, allows the cut of the deleted pod until its limit', () => {
    const steps = stepsOf('integration');
    const from = stepAt(steps, 'delete', 'web');
    expect(evaluate('integration', steps, traffic(steps, failuresFrom('web', from, 300)), ORDERS).outcome).toBe('passed');
    const { problems } = evaluate('integration', steps, traffic(steps, failuresFrom('web', from, 350)), ORDERS);
    expect(problems).toEqual(['delete web: back after 34.9 s (limit 30.0 s)']);
  });

  it('with one replica, gives the route of the order to order-query-service, but not the web', () => {
    const steps = stepsOf('integration');
    const from = stepAt(steps, 'delete', 'order-query-service');
    expect(evaluate('integration', steps, traffic(steps, [...failuresFrom('read', from, 200), ...failuresFrom('track', from, 200)]), ORDERS).outcome).toBe('passed');
    const { problems } = evaluate('integration', steps, traffic(steps, failuresFrom('web', from, 20)), ORDERS);
    expect(problems).toEqual(['delete order-query-service: another service failed for 2.0 s']);
  });

  it('gives the pod of Kong its own limit, out of the sum', () => {
    const steps = stepsOf('full');
    const from = stepAt(steps, 'gateway', 'kong');
    // 2,400 requests in the step
    const spread = (count: number) => Array.from({ length: count }, (_, i) => sample('web', from + i * 200, 'error', 'ECONNRESET'));
    expect(evaluate('full', steps, traffic(steps, spread(24)), ORDERS).outcome).toBe('passed');
    expect(evaluate('full', steps, traffic(steps, spread(25)), ORDERS).problems).toEqual(['gateway kong: 1.04 % of errors (limit 1.00 %)']);
  });

  it('fails with an answer of another service, a lost order or a duplicated one', () => {
    const steps = stepsOf('full');
    const wrong = traffic(steps, [sample('read', stepAt(steps, 'rollout', 'web'), 'wrong', '200')]);
    expect(evaluate('full', steps, wrong, { ...ORDERS, lost: ['a'], duplicated: ['b', 'c'] }).problems).toEqual([
      'rollout web: 1 answers of another service',
      '1 accepted orders are not in the list',
      '2 orders are duplicated',
    ]);
  });

  it('is not valid when the port-forward lost requests', () => {
    const steps = stepsOf('integration');
    const verdict = evaluate('integration', steps, traffic(steps, [sample('web', 100, 'tunnel', 'ECONNRESET')]), ORDERS);
    expect(verdict.outcome).toBe('invalid');
    expect(verdict.markdown).toContain('the port-forward lost 1 requests');
  });

  it('fails without orders or without steps', () => {
    expect(evaluate('full', [], [], { ...ORDERS, accepted: 0 }).problems).toEqual(['no gateway step', 'no delete step', 'no rollout step', 'no order was accepted']);
  });
});
