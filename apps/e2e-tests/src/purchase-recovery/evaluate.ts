// Limits and report of the outages of a purchase in a cluster (BM-67). Pure: run.ts does the requests and the changes.
import { longestStreak, LIMITS as POD_LIMITS } from '../recovery/evaluate.js';

export type StepKind = 'rollout' | 'delete' | 'database';

/** What a client of the web waits for a read and for a change. Kong can take 1.8 s of them to connect (ADR-010). */
const READ_MS = 10_000;
const CHANGE_MS = 15_000;
const KONG_MS = 1_800;

interface Route {
  /** Any other status is an error, except 503. */
  expected: readonly number[];
  limitMs: number;
  /** inventory-service answers it, or is asked by the one that does. */
  needsInventory?: true;
}

/** Every request of the traffic. The steps of a purchase are repeated by their customer, and the rest are not. */
export const ROUTES = {
  // 404: the event of the order has not arrived. 409: the payment is known or the order is closed
  create: { expected: [201], limitMs: CHANGE_MS, needsInventory: true },
  pay: { expected: [200, 201, 202, 404, 409], limitMs: READ_MS },
  // 409: the payment has not arrived, or the request before this one did it
  accept: { expected: [204, 409], limitMs: CHANGE_MS },
  reject: { expected: [204, 409], limitMs: CHANGE_MS },
  cancel: { expected: [204, 409], limitMs: CHANGE_MS },
  // Of an order that is closed: it reads it, and changes nothing
  ready: { expected: [409], limitMs: CHANGE_MS },
  'read order': { expected: [200], limitMs: READ_MS },
  'list orders': { expected: [200], limitMs: READ_MS },
  'read payment': { expected: [200], limitMs: READ_MS },
  'read stock': { expected: [200], limitMs: READ_MS, needsInventory: true },
  availability: { expected: [200], limitMs: READ_MS, needsInventory: true },
  'read tenant': { expected: [200], limitMs: READ_MS },
  'list users': { expected: [200], limitMs: READ_MS },
  'read tenant, without Kong': { expected: [200], limitMs: READ_MS - KONG_MS },
  // The plan that it already has
  'change plan, without Kong': { expected: [200], limitMs: CHANGE_MS - KONG_MS },
} satisfies Record<string, Route>;
export type RouteName = keyof typeof ROUTES;
const routeOf = (name: RouteName): Route => ROUTES[name];

/** Written before the first measure (docs/testing-strategy.md, BM-67). */
export const LIMITS = {
  /** A rollout, as in pod-recovery.sh. */
  streakMs: POD_LIMITS.streakMs,
  errorRate: POD_LIMITS.errorRate,
  /** The only replica, deleted: from the deletion to the last failure. */
  replicaMs: 90_000,
  /** From the first connection that the database accepts to the last failure. */
  databaseMs: 40_000,
} as const;

/** unavailable: 503, which a client repeats. tunnel: the port-forward failed, and not a service. */
export interface Sample {
  route: RouteName;
  /** Milliseconds since the start of the step. */
  sentAt: number;
  ms: number;
  outcome: 'ok' | 'unavailable' | 'tunnel' | 'error';
  /** Status or network error, for the report. */
  detail: string;
}

export function classify(route: RouteName, status: number): Pick<Sample, 'outcome' | 'detail'> {
  const isExpected = routeOf(route).expected.includes(status);
  return { outcome: isExpected ? 'ok' : status === 503 ? 'unavailable' : 'error', detail: String(status) };
}

export interface Step {
  kind: StepKind;
  startedAt: number;
  /** When the new pod was ready, or the database accepted connections. undefined: it never did. */
  readyAt: number | undefined;
  endedAt: number;
  samples: Sample[];
  created: number;
  /** What is wrong with the orders, the stock and the money, against the state just before the step. */
  consistency: string[];
  /** Mistakes made in a copy of the final state, and whether the same check found each one. */
  proofs: { name: string; found: boolean }[];
  /** Pods that restarted or are gone, without the ones that the step replaced. */
  restarted: string[];
}

export interface Verdict {
  outcome: 'passed' | 'failed' | 'invalid';
  problems: string[];
  markdown: string;
}

const NAMES: Record<StepKind, string> = {
  rollout: 'Rollout of inventory-service',
  delete: 'Only pod of inventory-service, deleted',
  database: 'Restart of the database',
};
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** As a sample of pod-recovery, where anything that is not ok is a failure. */
const asPodSample = ({ sentAt, outcome }: Sample) => ({ sentAt, outcome: outcome === 'unavailable' ? ('error' as const) : outcome });
const isFailure = ({ outcome }: Sample) => outcome === 'unavailable' || outcome === 'error';
/** When the client learned of the last failure, from a moment of the step. */
const lastFailureAfter = (samples: Sample[], since: number) => Math.max(0, ...samples.filter(isFailure).map(({ sentAt }) => sentAt - since));

function problemsOf(step: Step): string[] {
  const { kind, samples, startedAt, readyAt, endedAt } = step;
  const problems: string[] = [];
  const streakOf = (own: Sample[]) => longestStreak(own.map(asPodSample), endedAt);
  const names = [...new Set(samples.map(({ route }) => route))];

  for (const name of names) {
    const { limitMs, needsInventory } = routeOf(name);
    const own = samples.filter(({ route }) => route === name);
    const slow = own.filter(({ ms, outcome }) => outcome !== 'tunnel' && ms >= limitMs);
    if (slow.length > 0) problems.push(`${name}: ${slow.length} answers took ${seconds(limitMs)} or more, up to ${seconds(Math.max(...slow.map(({ ms }) => ms)))}`);
    const errors = own.filter(({ outcome }) => outcome === 'error');
    if (errors.length > 0) problems.push(`${name}: ${errors.length} answers that are neither the expected one nor 503 (${[...new Set(errors.map(({ detail }) => detail))].join(', ')})`);
    if (kind === 'rollout' || (kind === 'delete' && !needsInventory)) {
      const streak = streakOf(own);
      if (streak >= LIMITS.streakMs) problems.push(`${name}: failures in a row for ${seconds(streak)} (limit < ${seconds(LIMITS.streakMs)})`);
    }
  }
  if (samples.length === 0) problems.push('there was no traffic');
  if (step.created === 0) problems.push('no order was created');

  const failures = samples.filter(isFailure).length;
  if (kind === 'rollout' && failures > samples.length * LIMITS.errorRate) problems.push(`${failures} failures in ${samples.length} requests (limit ${LIMITS.errorRate * 100} %)`);
  if (readyAt === undefined) problems.push(kind === 'database' ? 'the database did not come back' : 'the new pod was not ready');
  else if (kind === 'delete' && lastFailureAfter(samples, startedAt) > LIMITS.replicaMs) {
    problems.push(`the last failure was ${seconds(lastFailureAfter(samples, startedAt))} after the deletion (limit ${seconds(LIMITS.replicaMs)})`);
  } else if (kind === 'database' && lastFailureAfter(samples, readyAt) > LIMITS.databaseMs) {
    problems.push(`the last failure was ${seconds(lastFailureAfter(samples, readyAt))} after the database accepted connections (limit ${seconds(LIMITS.databaseMs)})`);
  }

  problems.push(...step.restarted.map((pod) => `${pod} restarted or is gone`));
  problems.push(...step.consistency);
  problems.push(...step.proofs.filter(({ found }) => !found).map(({ name }) => `the check does not see ${name}, so it proves nothing`));
  return problems;
}

function table({ samples }: Step): string[] {
  const names = (Object.keys(ROUTES) as RouteName[]).filter((name) => samples.some(({ route }) => route === name));
  return [
    '| Request | Sent | 503 | Errors | Slowest answer | Limit |',
    '|---|---|---|---|---|---|',
    ...names.map((name) => {
      const own = samples.filter(({ route }) => route === name);
      const count = (outcome: Sample['outcome']) => own.filter((sample) => sample.outcome === outcome).length;
      return `| ${name} | ${own.length} | ${count('unavailable')} | ${count('error')} | ${seconds(Math.max(...own.map(({ ms }) => ms)))} | < ${seconds(routeOf(name).limitMs)} |`;
    }),
  ];
}

export function evaluate(steps: Step[]): Verdict {
  const problems = steps.flatMap((step) => problemsOf(step).map((problem) => `${NAMES[step.kind]}: ${problem}`));
  if (steps.length === 0) problems.push('no step was done');
  const tunnel = steps.reduce((sum, { samples }) => sum + samples.filter(({ outcome }) => outcome === 'tunnel').length, 0);
  const outcome = tunnel > 0 ? 'invalid' : problems.length > 0 ? 'failed' : 'passed';
  const sections = steps.flatMap((step) => {
    const { kind, startedAt, readyAt, samples } = step;
    const ready = readyAt === undefined ? 'never' : `after ${seconds(readyAt - startedAt)}`;
    const since = kind === 'database' ? (readyAt ?? startedAt) : startedAt;
    const failures = samples.filter(isFailure).length;
    return [
      `#### ${NAMES[kind]}`,
      '',
      ...table(step),
      '',
      `- ${kind === 'database' ? 'The database accepted connections' : 'The new pod was ready'} ${ready}.`,
      `- Failures: ${failures} of ${samples.length}${failures > 0 ? `. The last one, ${seconds(lastFailureAfter(samples, since))} after ${kind === 'database' ? 'that' : 'the change'}` : ''}.`,
      `- Orders: ${step.created} created. ${step.consistency.length === 0 ? 'Orders, stock and money agree with the state before the step.' : `${step.consistency.length} problems of consistency.`}`,
      `- Mistakes made in a copy, to prove the check: ${step.proofs.map(({ name, found }) => `${name}, ${found ? 'found' : 'MISSED'}`).join('; ')}.`,
      '',
    ];
  });
  const markdown = [
    `### Purchase recovery — ${{ passed: 'passed', failed: 'FAILED', invalid: 'NOT VALID' }[outcome]}`,
    '',
    ...sections,
    ...(tunnel > 0 ? [`**Not valid:** the port-forward lost ${tunnel} requests, which says nothing about the services. Run it again.`, ''] : []),
    ...(problems.length > 0 ? ['**Problems:**', '', ...problems.slice(0, 50).map((problem) => `- ${problem}`), ''] : []),
  ].join('\n');
  return { outcome, problems, markdown };
}
