// Limits and report of the pod recovery test (REQ-18, BM-49). Pure: run.ts does the requests and the changes.

export const PROBES = ['web', 'read', 'create', 'track'] as const;
export type Probe = (typeof PROBES)[number];

/** Requests per second of each probe, one after another without waiting for the answers and without retries. */
export const RATES: Record<Probe, number> = { web: 10, read: 10, create: 5, track: 5 };

/** Probes that a service answers, also through another one: tracking-service asks order-query-service. */
export const PROBES_OF: Record<string, Probe[]> = {
  web: ['web'],
  'order-query-service': ['read', 'track'],
  'order-command-service': ['create'],
  'tracking-service': ['track'],
};
export const SERVICES = Object.keys(PROBES_OF);

export type Profile = 'integration' | 'full';
export type StepKind = 'baseline' | 'delete' | 'rollout' | 'gateway';

/** Written before the first measure (docs/PROGRESS.md, BM-49). */
export const LIMITS = {
  /** Every step where a replica stays, and the probes that a step does not touch: shorter than this. */
  streakMs: 1000,
  /** Over the sum of the steps of the same kind: with 1,500 requests, 2 errors of one step would be over it. */
  errorRate: 0.001,
  /** One replica, deleted: from the deletion to the last error. */
  singleReplicaMs: { web: 30_000, 'tracking-service': 30_000, 'order-query-service': 90_000, 'order-command-service': 90_000 } as Record<string, number>,
  /** A pod of Kong behind the NLB (ADR-010): the NLB may cut the connections that are open. */
  gateway: { errorRate: 0.01, cleanAfterMs: 60_000 },
} as const;

/** ok; wrong: the answer of another service; tunnel: no answer from the port-forward; anything else is an error. */
export interface Sample {
  probe: Probe;
  /** Milliseconds since the start of the run. */
  sentAt: number;
  outcome: 'ok' | 'wrong' | 'tunnel' | 'error';
  /** Status or network error, for the report. */
  detail: string;
}

export interface Step {
  kind: StepKind;
  /** Deployment that changes; undefined in the baseline. */
  service?: string;
  startedAt: number;
  /** When every replica was ready again and the old pods were gone. */
  readyAt: number;
  endedAt: number;
}

/** Orders sent, against the ones that the API lists at the end. */
export interface Reconciliation {
  accepted: number;
  /** Accepted with 201 and not in the list. */
  lost: string[];
  /** In the list more than once, or with another id than the one of the 201. */
  duplicated: string[];
  /** Without a 201: the client cannot know. */
  ambiguousCreated: number;
  ambiguousAbsent: number;
}

export interface StepReport {
  step: Step;
  requests: number;
  errors: number;
  wrong: number;
  tunnel: number;
  errorTypes: Record<string, number>;
  /** Longest run of failures of one probe, from the first one to the next good answer. */
  streakMs: number;
  /** The same, only for the probes that the step should not touch. */
  otherStreakMs: number;
  /** From the change to the last failure; 0 without failures. */
  recoveryMs: number;
}

export interface Verdict {
  outcome: 'passed' | 'failed' | 'invalid';
  problems: string[];
  steps: StepReport[];
  markdown: string;
}

const failed = (sample: Pick<Sample, 'outcome'>) => sample.outcome === 'error' || sample.outcome === 'wrong';

/** Longest streak of one probe, in milliseconds. One that is open at the end lasts until endedAt. */
export function longestStreak(samples: Pick<Sample, 'sentAt' | 'outcome'>[], endedAt: number): number {
  let longest = 0;
  let since: number | undefined;
  for (const sample of [...samples].sort((a, b) => a.sentAt - b.sentAt)) {
    // A request that the tunnel lost says nothing about the service
    if (sample.outcome === 'tunnel') continue;
    if (failed(sample)) {
      since ??= sample.sentAt;
    } else if (since !== undefined) {
      longest = Math.max(longest, sample.sentAt - since);
      since = undefined;
    }
  }
  return since === undefined ? longest : Math.max(longest, endedAt - since);
}

export function reportStep(step: Step, samples: Sample[]): StepReport {
  const own = samples.filter(({ sentAt }) => sentAt >= step.startedAt && sentAt < step.endedAt);
  const failures = own.filter(failed);
  const errorTypes: Record<string, number> = {};
  for (const { probe, outcome, detail } of own) {
    if (outcome === 'ok') continue;
    const type = `${probe} ${outcome === 'wrong' ? `wrong answer (${detail})` : detail}`;
    errorTypes[type] = (errorTypes[type] ?? 0) + 1;
  }
  const streakOf = (probe: Probe) => longestStreak(own.filter((sample) => sample.probe === probe), step.endedAt);
  const touched = step.service === undefined || step.kind === 'gateway' ? PROBES : (PROBES_OF[step.service] ?? []);
  return {
    step,
    requests: own.length,
    errors: failures.length,
    wrong: own.filter(({ outcome }) => outcome === 'wrong').length,
    tunnel: own.filter(({ outcome }) => outcome === 'tunnel').length,
    errorTypes,
    streakMs: Math.max(...PROBES.map(streakOf)),
    otherStreakMs: Math.max(0, ...PROBES.filter((probe) => !touched.includes(probe)).map(streakOf)),
    recoveryMs: failures.length === 0 ? 0 : Math.max(...failures.map(({ sentAt }) => sentAt)) - step.startedAt,
  };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const percent = (rate: number) => `${(rate * 100).toFixed(2)} %`;
const nameOf = ({ kind, service }: Step) => (service === undefined ? kind : `${kind} ${service}`);

/** With onlyGateway, the run deletes a pod of Kong and nothing else. Otherwise, every kind of step must be there. */
export function evaluate(profile: Profile, steps: Step[], samples: Sample[], orders: Reconciliation, onlyGateway = false): Verdict {
  const reports = steps.map((step) => reportStep(step, samples));
  const problems: string[] = [];
  const oneReplica = profile === 'integration';

  for (const report of reports) {
    const { step, errors, streakMs, otherStreakMs, recoveryMs } = report;
    const name = nameOf(step);
    if (report.wrong > 0) problems.push(`${name}: ${report.wrong} answers of another service`);
    if (step.kind === 'baseline' && errors > 0) problems.push(`baseline: ${errors} errors before any change`);
    if (step.kind === 'delete' && oneReplica) {
      const limit = LIMITS.singleReplicaMs[step.service ?? ''] ?? 0;
      if (recoveryMs > limit) problems.push(`${name}: back after ${seconds(recoveryMs)} (limit ${seconds(limit)})`);
      if (otherStreakMs >= LIMITS.streakMs) problems.push(`${name}: another service failed for ${seconds(otherStreakMs)}`);
    } else if (streakMs >= LIMITS.streakMs) {
      problems.push(`${name}: errors in a row for ${seconds(streakMs)} (limit < ${seconds(LIMITS.streakMs)})`);
    }
    if (step.kind === 'gateway') {
      const { errorRate, cleanAfterMs } = LIMITS.gateway;
      if (errors > report.requests * errorRate) problems.push(`${name}: ${percent(errors / report.requests)} of errors (limit ${percent(errorRate)})`);
      if (recoveryMs > cleanAfterMs) problems.push(`${name}: errors ${seconds(recoveryMs)} after the deletion (limit ${seconds(cleanAfterMs)})`);
    }
  }

  if ((onlyGateway || profile === 'full') && !steps.some(({ kind }) => kind === 'gateway')) problems.push('no gateway step');
  const totals: string[] = [];
  for (const kind of onlyGateway ? [] : (['delete', 'rollout'] as const)) {
    const same = reports.filter(({ step }) => step.kind === kind);
    const requests = same.reduce((sum, report) => sum + report.requests, 0);
    const errors = same.reduce((sum, report) => sum + report.errors, 0);
    if (same.length === 0) {
      problems.push(`no ${kind} step`);
      continue;
    }
    const isLimited = !(kind === 'delete' && oneReplica);
    const rate = errors / requests;
    totals.push(`- ${kind}, ${same.length} steps: ${errors} errors in ${requests} requests (${percent(rate)}${isLimited ? `, limit ${percent(LIMITS.errorRate)}` : ', no limit with one replica'})`);
    if (isLimited && !(rate <= LIMITS.errorRate)) problems.push(`${kind}: ${percent(rate)} of errors in all its steps (limit ${percent(LIMITS.errorRate)})`);
  }
  if (orders.accepted === 0) problems.push('no order was accepted');
  if (orders.lost.length > 0) problems.push(`${orders.lost.length} accepted orders are not in the list`);
  if (orders.duplicated.length > 0) problems.push(`${orders.duplicated.length} orders are duplicated`);

  const tunnel = reports.reduce((sum, report) => sum + report.tunnel, 0);
  const outcome = tunnel > 0 ? 'invalid' : problems.length > 0 ? 'failed' : 'passed';
  const rows = reports.map(({ step, requests, errors, errorTypes, streakMs, recoveryMs }) => {
    const types = Object.entries(errorTypes).map(([type, count]) => `${count} × ${type}`).join(', ');
    const ready = step.kind === 'baseline' ? '' : seconds(step.readyAt - step.startedAt);
    return `| ${nameOf(step)} | ${requests} | ${errors} | ${types || '—'} | ${seconds(streakMs)} | ${seconds(recoveryMs)} | ${ready} |`;
  });
  const markdown = [
    `### Pod recovery${onlyGateway ? ' of Kong' : ''}, profile ${profile} — ${{ passed: 'passed', failed: 'FAILED', invalid: 'NOT VALID' }[outcome]}`,
    '',
    '| Step | Requests | Errors | Types | Longest streak | Last error after | Replicas ready after |',
    '|---|---|---|---|---|---|---|',
    ...rows,
    '',
    ...totals,
    `- Orders: ${orders.accepted} accepted, ${orders.lost.length} lost, ${orders.duplicated.length} duplicated; without an answer, ${orders.ambiguousCreated} exist and ${orders.ambiguousAbsent} do not`,
    '',
    ...(tunnel > 0 ? [`**Not valid:** the port-forward lost ${tunnel} requests, which says nothing about the services. Run it again.`, ''] : []),
    ...(problems.length > 0 ? ['**Problems:**', '', ...problems.map((problem) => `- ${problem}`), ''] : []),
  ].join('\n');
  return { outcome, problems, steps: reports, markdown };
}
