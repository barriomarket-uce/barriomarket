import { histogramQuantile, type Histogram } from '../lib/histogram.js';

/** Limits of a load test run (the release gate uses LIMITS, the PROD load test PROD_LIMITS). */
export interface LoadLimits {
  dispatchP99Seconds: number;
  httpFailedRate: number;
  httpP95Ms: number;
  projectionLagP95Seconds: number;
}

/** Release gate limits of the load test. */
export const LIMITS: LoadLimits = {
  /** OBJ-01: offer published in less than 1 s (p99) after the event reaches Kafka. */
  dispatchP99Seconds: 1,
  httpFailedRate: 0.01,
  httpP95Ms: 500,
  /**
   * REQ-16 / ADR-003: p95 of order_projection_lag_seconds (Kafka record timestamp to the commit of
   * the read model in order-query-service) below 500 ms.
   */
  projectionLagP95Seconds: 0.5,
};

/**
 * PROD load test (infra/k6/prod-load.js, BM-35): the same dispatch and projection gates, and the
 * REQ-08 PROD error limit of 0.1 %.
 */
export const PROD_LIMITS: LoadLimits = { ...LIMITS, httpFailedRate: 0.001 };

/** Topics projected by order-query-service, reported one by one. */
export const PROJECTED_TOPICS = ['order-events', 'order-ready-topic', 'fleet-events'] as const;

/** Histograms read from /actuator/prometheus of order-query-service. */
export interface ProjectionObservation {
  /** order_projection_lag_seconds of every topic (gated). */
  lag: Histogram | undefined;
  /** order_projection_lag_seconds per topic (reported). */
  lagByTopic: Partial<Record<(typeof PROJECTED_TOPICS)[number], Histogram>>;
  /** order_projection_end_to_end_seconds: occurredAt to commit (reported, never gated). */
  endToEnd: Histogram | undefined;
}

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
  projection: ProjectionObservation;
}

/** What k6 and the orders say. */
export type OrdersObservation = Omit<LoadObservation, 'dispatch' | 'projection'>;
/** What the histograms say. */
export type LatencyObservation = Pick<LoadObservation, 'assignedOrders' | 'dispatch' | 'projection'>;

export interface LoadVerdict {
  passed: boolean;
  dispatchP99Seconds: number;
  projectionLagP95Seconds: number;
  projectionEndToEndP95Seconds: number;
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
 * Reads the k6 summary written by handleSummary (infra/k6/order-dispatch-load.js or
 * infra/k6/prod-load.js). The rate is normalised to flows per second: RATE flows start every
 * TIME_UNIT (1s when absent). With tag (e.g. phase:load) the HTTP figures come from the tagged
 * submetrics, which prod-load.js declares in its thresholds so that sign-in and setup requests
 * never count.
 */
export function readK6Summary(
  summary: unknown,
  { tag }: { tag?: string } = {},
): Pick<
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
  const http = (metric: string, stat: string): number => {
    const tagged = tag === undefined ? undefined : metrics[`${metric}{${tag}}`];
    if (tag !== undefined && !tagged) throw new Error(`k6 summary without the submetric ${metric}{${tag}}`);
    return (tagged ?? metrics[metric])?.values?.[stat] ?? 0;
  };
  return {
    runId: data.runId,
    rate:
      typeof data.rate === 'number'
        ? data.rate / durationSeconds(typeof data.timeUnit === 'string' ? data.timeUnit : '1s')
        : Number.NaN,
    flowsCompleted: value('flows_completed', 'count'),
    flowsFailed: value('flows_failed', 'count'),
    httpRequests: http('http_reqs', 'count'),
    httpFailedRate: http('http_req_failed', 'rate'),
    httpP95Ms: http('http_req_duration', 'p(95)'),
  };
}

function format(value: number, digits: number): string {
  return Number.isFinite(value) ? value.toFixed(digits) : 'n/a';
}

/** Ready orders that have no courier, sorted. */
export function ordersWithoutCourier({ readyOrders, assignedOrders }: Pick<LoadObservation, 'readyOrders' | 'assignedOrders'>): string[] {
  return [...readyOrders].filter((orderId) => !assignedOrders.has(orderId)).sort();
}

export function orderProblems(observation: OrdersObservation): string[] {
  const problems: string[] = [];
  const missing = ordersWithoutCourier(observation).length;
  if (observation.flowsCompleted === 0) problems.push('k6 completed no order flow');
  if (observation.readyOrders.size < observation.flowsCompleted) {
    problems.push(`only ${observation.readyOrders.size} of ${observation.flowsCompleted} completed flows reached order-ready-topic`);
  }
  if (missing > 0) problems.push(`${missing} ready orders without CourierAssigned`);
  if (observation.failedOrders.size > 0) problems.push(`${observation.failedOrders.size} orders ended in DispatchFailed`);
  return problems;
}

export function httpProblems(observation: OrdersObservation, limits: LoadLimits): string[] {
  const problems: string[] = [];
  if (!(observation.httpFailedRate < limits.httpFailedRate)) {
    problems.push(`http_req_failed is ${format(observation.httpFailedRate * 100, 2)}% (limit < ${format(limits.httpFailedRate * 100, 1)}%)`);
  }
  if (!(observation.httpP95Ms < limits.httpP95Ms)) {
    problems.push(`p95 of http_req_duration is ${format(observation.httpP95Ms, 1)} ms (limit < ${limits.httpP95Ms} ms)`);
  }
  return problems;
}

const p95 = (histogram: Histogram | undefined): number => (histogram ? histogramQuantile(0.95, histogram) : Number.NaN);

/** The quantiles of the histograms, in seconds. */
function latencyQuantiles({ dispatch, projection }: LatencyObservation) {
  return {
    dispatchP99Seconds: dispatch ? histogramQuantile(0.99, dispatch) : Number.NaN,
    projectionLagP95Seconds: p95(projection.lag),
    projectionEndToEndP95Seconds: p95(projection.endToEnd),
  };
}

export function latencyProblems(observation: LatencyObservation, limits: LoadLimits): string[] {
  const problems: string[] = [];
  const { dispatch, projection } = observation;
  const { dispatchP99Seconds, projectionLagP95Seconds } = latencyQuantiles(observation);
  if (!dispatch || dispatch.count === 0) {
    problems.push('dispatch_assignment_seconds has no observations');
  } else if (dispatch.count < observation.assignedOrders.size) {
    problems.push(`dispatch_assignment_seconds has ${dispatch.count} observations for ${observation.assignedOrders.size} assignments`);
  }
  if (!(dispatchP99Seconds < limits.dispatchP99Seconds)) {
    problems.push(`p99 of dispatch_assignment_seconds is ${format(dispatchP99Seconds, 3)} s (limit < ${limits.dispatchP99Seconds} s)`);
  }
  if (!projection.lag || projection.lag.count === 0) {
    problems.push('order_projection_lag_seconds has no observations');
  } else if (!(projectionLagP95Seconds < limits.projectionLagP95Seconds)) {
    problems.push(
      `p95 of order_projection_lag_seconds is ${format(projectionLagP95Seconds, 3)} s (limit < ${limits.projectionLagP95Seconds} s)`,
    );
  }
  return problems;
}

/** A row of the report. */
export interface Measure {
  name: string;
  value: string;
  limit: string;
}

export const REPORT_ONLY = 'report only';

export function orderMeasures(observation: OrdersObservation, limits: LoadLimits): Measure[] {
  return [
    { name: 'Flows completed / failed', value: `${observation.flowsCompleted} / ${observation.flowsFailed}`, limit: '' },
    { name: 'HTTP requests', value: String(observation.httpRequests), limit: '' },
    { name: 'http_req_failed', value: `${format(observation.httpFailedRate * 100, 2)}%`, limit: `< ${format(limits.httpFailedRate * 100, 1)}%` },
    { name: 'http_req_duration p95', value: `${format(observation.httpP95Ms, 1)} ms`, limit: `< ${limits.httpP95Ms} ms` },
    {
      name: 'Orders ready / CourierAssigned / DispatchFailed',
      value: `${observation.readyOrders.size} / ${observation.assignedOrders.size} / ${observation.failedOrders.size}`,
      limit: 'all assigned',
    },
  ];
}

export function latencyMeasures(observation: LatencyObservation, limits: LoadLimits): Measure[] {
  const { dispatch, projection } = observation;
  const { dispatchP99Seconds, projectionLagP95Seconds, projectionEndToEndP95Seconds } = latencyQuantiles(observation);
  return [
    {
      name: `dispatch_assignment_seconds p99 (bucket interpolation, ${dispatch?.count ?? 0} observations)`,
      value: `${format(dispatchP99Seconds * 1000, 1)} ms`,
      limit: `< ${limits.dispatchP99Seconds * 1000} ms`,
    },
    {
      name: `order_projection_lag_seconds p95 (${projection.lag?.count ?? 0} observations)`,
      value: `${format(projectionLagP95Seconds * 1000, 1)} ms`,
      limit: `< ${limits.projectionLagP95Seconds * 1000} ms`,
    },
    ...PROJECTED_TOPICS.map((topic) => {
      const histogram = projection.lagByTopic[topic];
      return { name: `↳ ${topic} (${histogram?.count ?? 0})`, value: histogram ? `${format(p95(histogram) * 1000, 1)} ms` : 'n/a', limit: REPORT_ONLY };
    }),
    {
      name: `order_projection_end_to_end_seconds p95, occurredAt to commit (${projection.endToEnd?.count ?? 0})`,
      value: `${format(projectionEndToEndP95Seconds * 1000, 1)} ms`,
      limit: REPORT_ONLY,
    },
  ];
}

export function measureTable(measures: readonly Measure[]): string[] {
  return ['| Measure | Value | Limit |', '|---|---|---|', ...measures.map(({ name, value, limit }) => `| ${name} | ${value} |${limit && ` ${limit}`} |`)];
}

export function runLine({ runId, rate }: Pick<LoadObservation, 'runId' | 'rate'>): string {
  return `Run \`${runId}\`, ${format(rate, 2)} flows/s (4 requests per flow).`;
}

/** Applies the limits (release gate by default) to the observation and renders a Markdown report. */
export function evaluateLoad(observation: LoadObservation, limits: LoadLimits = LIMITS): LoadVerdict {
  const problems = [...orderProblems(observation), ...latencyProblems(observation, limits), ...httpProblems(observation, limits)];
  const passed = problems.length === 0;
  const markdown = [
    `### Load test (k6) — ${passed ? 'passed' : 'FAILED'}`,
    '',
    runLine(observation),
    '',
    ...measureTable([...orderMeasures(observation, limits), ...latencyMeasures(observation, limits)]),
    '',
    ...(passed ? [] : ['**Problems:**', '', ...problems.map((problem) => `- ${problem}`), '']),
  ].join('\n');

  return { passed, ...latencyQuantiles(observation), missingAssignments: ordersWithoutCourier(observation), problems, markdown };
}
