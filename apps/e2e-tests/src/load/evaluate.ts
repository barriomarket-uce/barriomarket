import { histogramQuantile, type Histogram } from '../lib/histogram.js';

/** Release gate limits of the load test. */
export const LIMITS = {
  /** OBJ-01: offer published in less than 1 s (p99) after the event reaches Kafka. */
  dispatchP99Seconds: 1,
  httpFailedRate: 0.01,
  httpP95Ms: 500,
} as const;

/** What the verifier gathered after k6. */
export interface LoadObservation {
  runId: string;
  rate: number;
  flowsCompleted: number;
  flowsFailed: number;
  httpRequests: number;
  httpFailedRate: number;
  httpP95Ms: number;
  /** orderId of every OrderReadyForPickup of the run. */
  readyOrders: Set<string>;
  /** orderId of every CourierAssigned of the run. */
  assignedOrders: Set<string>;
  /** orderId of every DispatchFailed of the run. */
  failedOrders: Set<string>;
  dispatch: Histogram | undefined;
}

export interface LoadVerdict {
  passed: boolean;
  dispatchP99Seconds: number;
  missingAssignments: string[];
  problems: string[];
  markdown: string;
}

/** Seconds of a k6 duration such as 1s, 4s, 500ms or 1m (NaN when it cannot be parsed). */
export function durationSeconds(duration: string): number {
  const match = /^([0-9]+)(ms|s|m)$/.exec(duration);
  if (!match) return Number.NaN;
  const amount = Number(match[1]);
  return match[2] === 'ms' ? amount / 1000 : match[2] === 'm' ? amount * 60 : amount;
}

/**
 * Reads the k6 summary written by handleSummary (infra/k6/order-dispatch-load.js). The rate is
 * normalised to flows per second: RATE flows start every TIME_UNIT (1s when absent).
 */
export function readK6Summary(summary: unknown): Pick<
  LoadObservation,
  'runId' | 'rate' | 'flowsCompleted' | 'flowsFailed' | 'httpRequests' | 'httpFailedRate' | 'httpP95Ms'
> {
  const data = summary as {
    runId?: unknown;
    rate?: unknown;
    timeUnit?: unknown;
    metrics?: Record<string, { values?: Record<string, number> }>;
  };
  if (typeof data.runId !== 'string' || !data.metrics) throw new Error('k6 summary without runId or metrics');
  const metrics = data.metrics;
  const value = (metric: string, stat: string): number => metrics[metric]?.values?.[stat] ?? 0;
  return {
    runId: data.runId,
    rate:
      typeof data.rate === 'number'
        ? data.rate / durationSeconds(typeof data.timeUnit === 'string' ? data.timeUnit : '1s')
        : Number.NaN,
    flowsCompleted: value('flows_completed', 'count'),
    flowsFailed: value('flows_failed', 'count'),
    httpRequests: value('http_reqs', 'count'),
    httpFailedRate: value('http_req_failed', 'rate'),
    httpP95Ms: value('http_req_duration', 'p(95)'),
  };
}

function format(value: number, digits: number): string {
  return Number.isFinite(value) ? value.toFixed(digits) : 'n/a';
}

/** Applies the release gate rules to the observation and renders a Markdown report. */
export function evaluateLoad(observation: LoadObservation): LoadVerdict {
  const problems: string[] = [];
  const missingAssignments = [...observation.readyOrders].filter((orderId) => !observation.assignedOrders.has(orderId)).sort();
  const dispatchP99Seconds = observation.dispatch ? histogramQuantile(0.99, observation.dispatch) : Number.NaN;

  if (observation.flowsCompleted === 0) problems.push('k6 completed no order flow');
  if (observation.readyOrders.size < observation.flowsCompleted) {
    problems.push(`only ${observation.readyOrders.size} of ${observation.flowsCompleted} completed flows reached order-ready-topic`);
  }
  if (missingAssignments.length > 0) problems.push(`${missingAssignments.length} ready orders without CourierAssigned`);
  if (observation.failedOrders.size > 0) problems.push(`${observation.failedOrders.size} orders ended in DispatchFailed`);
  if (!observation.dispatch || observation.dispatch.count === 0) {
    problems.push('dispatch_assignment_seconds has no observations');
  } else if (observation.dispatch.count < observation.assignedOrders.size) {
    problems.push(`dispatch_assignment_seconds has ${observation.dispatch.count} observations for ${observation.assignedOrders.size} assignments`);
  }
  if (!(dispatchP99Seconds < LIMITS.dispatchP99Seconds)) {
    problems.push(`p99 of dispatch_assignment_seconds is ${format(dispatchP99Seconds, 3)} s (limit < ${LIMITS.dispatchP99Seconds} s)`);
  }
  if (!(observation.httpFailedRate < LIMITS.httpFailedRate)) {
    problems.push(`http_req_failed is ${format(observation.httpFailedRate * 100, 2)}% (limit < 1%)`);
  }
  if (!(observation.httpP95Ms < LIMITS.httpP95Ms)) {
    problems.push(`p95 of http_req_duration is ${format(observation.httpP95Ms, 1)} ms (limit < ${LIMITS.httpP95Ms} ms)`);
  }

  const passed = problems.length === 0;
  const markdown = [
    `### Load test (k6) — ${passed ? 'passed' : 'FAILED'}`,
    '',
    `Run \`${observation.runId}\`, ${format(observation.rate, 2)} flows/s (4 requests per flow).`,
    '',
    '| Measure | Value | Limit |',
    '|---|---|---|',
    `| Flows completed / failed | ${observation.flowsCompleted} / ${observation.flowsFailed} | |`,
    `| HTTP requests | ${observation.httpRequests} | |`,
    `| http_req_failed | ${format(observation.httpFailedRate * 100, 2)}% | < 1% |`,
    `| http_req_duration p95 | ${format(observation.httpP95Ms, 1)} ms | < ${LIMITS.httpP95Ms} ms |`,
    `| Orders ready / CourierAssigned / DispatchFailed | ${observation.readyOrders.size} / ${observation.assignedOrders.size} / ${observation.failedOrders.size} | all assigned |`,
    `| dispatch_assignment_seconds p99 (bucket interpolation, ${observation.dispatch?.count ?? 0} observations) | ${format(dispatchP99Seconds * 1000, 1)} ms | < ${LIMITS.dispatchP99Seconds * 1000} ms |`,
    '',
    ...(passed ? [] : ['**Problems:**', '', ...problems.map((problem) => `- ${problem}`), '']),
  ].join('\n');

  return { passed, dispatchP99Seconds, missingAssignments, problems, markdown };
}
