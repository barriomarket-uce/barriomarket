// Result of the HPA test (REQ-22, BM-49). Pure: run.ts starts the load and reads the cluster.

/** The limits of REQ-08 in PROD, and no 429: the load must stay under the rate limit of Kong. */
export const LIMITS = { errorRate: 0.001, p95Ms: 500 } as const;
export const RAMP_MS = 60_000;
const WARM_MS = 120_000;
/** k6 may miss a few while it starts its connections. */
const MAX_DROPPED = 0.01;
/** Requests that k6 counts: create and accept. The third write comes with the event of the payment. */
const REQUESTS_PER_ITERATION = 2;
/** Highest rate of infra/k6/hpa-load.js. */
export const MAX_RATE = 70;
/** The HPA ignores a difference of up to 10 % with its target (Kubernetes default). */
const TOLERANCE = 0.1;
/** Over the threshold, so that a low sample does not start the window again. */
const RATE_MARGIN = 1.15;

export interface HpaSample {
  /** Milliseconds since the load started; negative before. */
  at: number;
  /** Time of the day, for the evidence. */
  clock: string;
  /** Use of the CPU request, in percent. Undefined without metrics. */
  cpu: number | undefined;
  desired: number;
  ready: number;
}

/** Written by handleSummary of infra/k6/hpa-load.js. */
export interface LoadSummary {
  requests: number;
  errorRate: number;
  p95Ms: number;
  rateLimited: number;
  /** Requests without an HTTP answer. */
  unanswered: number;
  dropped: number;
  /** Apart: they are not in the figures above. */
  payments: { approved: number; failed: number; requestP95Ms: number; paidP95Ms: number; paidMaxMs: number };
}

export interface HpaRun {
  service: string;
  /** Target of the HPA, in percent of the request. */
  target: number;
  minimum: number;
  /** Writes per second. */
  rate: number;
  samples: HpaSample[];
  load: LoadSummary;
  /** Kong is behind a port-forward. */
  tunnel: boolean;
}

export interface HpaVerdict {
  outcome: 'passed' | 'failed' | 'invalid';
  problems: string[];
  markdown: string;
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;

/** Writes per second that take the CPU over the threshold, from what this run used. */
export function neededRate({ samples, rate, target }: Pick<HpaRun, 'samples' | 'rate' | 'target'>): number | undefined {
  const cpuOf = (list: HpaSample[]) => list.flatMap(({ cpu }) => (cpu === undefined ? [] : [cpu]));
  const idle = cpuOf(samples.filter(({ at }) => at < 0));
  // Only the end: a write takes less CPU as the JVM warms up
  const end = samples.at(-1)?.at ?? 0;
  const loaded = cpuOf(samples.filter(({ at }) => at >= 2 * RAMP_MS && at >= end - WARM_MS));
  if (idle.length === 0 || loaded.length === 0) return undefined;
  const perWrite = (mean(loaded) - mean(idle)) / rate;
  if (perWrite <= 0) return undefined;
  return Math.ceil((target * (1 + TOLERANCE) * RATE_MARGIN - mean(idle)) / perWrite);
}

/** One line per change of the replicas, and one every 30 s. */
export function timeline(samples: HpaSample[]): HpaSample[] {
  const lines: HpaSample[] = [];
  for (const sample of samples) {
    const last = lines.at(-1);
    if (!last || sample.at - last.at >= 30_000 || sample.desired !== last.desired || sample.ready !== last.ready) lines.push(sample);
  }
  return lines;
}

export function evaluate(run: HpaRun): HpaVerdict {
  const { service, target, minimum, rate, samples, load, tunnel } = run;
  const wanted = minimum + 1;
  const under = samples.filter(({ at }) => at >= 0);
  const decided = under.find(({ desired }) => desired >= wanted);
  const ready = under.find((sample) => sample.ready >= wanted);
  const problems: string[] = [];

  if (samples.some(({ at, desired }) => at < 0 && desired > minimum)) problems.push('the HPA had scaled before the load');
  if (!ready) {
    problems.push(decided ? `the replica ${wanted} was not ready` : `the HPA did not ask for ${wanted} replicas`);
    const needed = decided ? undefined : neededRate(run);
    if (needed !== undefined && needed > rate) {
      problems.push(needed > MAX_RATE ? `the CPU was short: about ${needed} writes/s are needed, over the ${MAX_RATE} that Kong allows from one address` : `the CPU was short: about ${needed} writes/s are needed (--rate ${needed})`);
    }
  }
  if (load.requests === 0) problems.push('there was no load');
  if (load.rateLimited > 0) problems.push(`${load.rateLimited} answers 429`);
  if (load.errorRate >= LIMITS.errorRate) problems.push(`${(load.errorRate * 100).toFixed(2)} % of errors (limit < ${LIMITS.errorRate * 100} %)`);
  if (load.payments.failed > 0) problems.push(`${load.payments.failed} orders did not get to PAID`);
  if (load.p95Ms >= LIMITS.p95Ms) problems.push(`p95 of ${Math.round(load.p95Ms)} ms (limit < ${LIMITS.p95Ms} ms)`);
  if (load.dropped * REQUESTS_PER_ITERATION > load.requests * MAX_DROPPED) problems.push(`k6 could not start ${load.dropped} iterations: the rate was lower than ${rate} writes/s`);

  const isInvalid = tunnel && load.unanswered > 0;
  const outcome = isInvalid ? 'invalid' : problems.length > 0 ? 'failed' : 'passed';
  const markdown = [
    `### HPA of ${service}, ${minimum} → ${wanted} replicas — ${{ passed: 'passed', failed: 'FAILED', invalid: 'NOT VALID' }[outcome]}`,
    '',
    '| Time | Since the load | CPU of the request | Desired | Ready |',
    '|---|---|---|---|---|',
    ...timeline(samples).map(({ clock, at, cpu, desired, ready: up }) => `| ${clock} | ${seconds(at)} | ${cpu === undefined ? '—' : `${cpu} %`} | ${desired} | ${up} |`),
    '',
    `- Target ${target} %, and the HPA acts over ${Math.round(target * (1 + TOLERANCE))} %`,
    `- Desired ${wanted}: ${decided ? `after ${seconds(decided.at)}` : 'never'}; ready: ${ready ? `after ${seconds(ready.at)}` : 'never'}`,
    `- Load: ${rate} writes/s, ${load.requests} requests, ${(load.errorRate * 100).toFixed(3)} % of errors, p95 ${load.p95Ms.toFixed(1)} ms, 429: ${load.rateLimited}`,
    `- Payments: ${load.payments.approved} approved, ${load.payments.failed} failed, p95 ${load.payments.requestP95Ms.toFixed(1)} ms; PAID seen after p95 ${seconds(load.payments.paidP95Ms)}, max ${seconds(load.payments.paidMaxMs)}`,
    '',
    ...(isInvalid ? [`**Not valid:** the port-forward lost ${load.unanswered} requests. Run it again.`, ''] : []),
    ...(problems.length > 0 ? ['**Problems:**', '', ...problems.map((problem) => `- ${problem}`), ''] : []),
  ].join('\n');
  return { outcome, problems, markdown };
}
