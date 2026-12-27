// Limits and report of the concurrent assignment (HU-01, BM-50). Pure: run.ts sends the bursts.
import { addHistograms, histogramQuantile, withMissing, type Histogram } from '../lib/histogram.js';
import type { OrderView } from '../lib/order-query-client.js';
import { percentile } from '../lib/percentile.js';

/** Written before the first measure (docs/PROGRESS.md, BM-50). */
export const LIMITS = {
  /** OBJ-01, over the measured rounds together. */
  p99Seconds: 1,
  /** Every order of a round has a courier after this time. */
  assignedWithinMs: 60_000,
} as const;

/**
 * measured: its orders decide the p99. capacity: a bigger burst of the same store, without a limit of time. The orders
 * of a store share a partition of order-ready-topic and are dispatched one after another (ADR-004).
 */
export type RoundKind = 'measured' | 'capacity';

export interface Round {
  kind: RoundKind;
  orderIds: string[];
  /** Status of each POST …/ready. */
  statuses: number[];
  /** What dispatch_assignment_seconds counted during the round; undefined if a pod restarted. */
  histogram: Histogram | undefined;
  /** Offers rejected by the couriers during the round. */
  rejections: number;
  /** The orders after the deliveries, as order-query-service has them. */
  orders: Pick<OrderView, 'orderId' | 'courierId' | 'tripId' | 'readyAt' | 'assignedAt' | 'deliveredAt'>[];
}

export interface RoundReport {
  size: number;
  observed: number;
  p50: number;
  p99: number;
  /** From the first order ready to the last courier assigned. */
  assignedPerSecond: number;
  /** Slowest readyAt to assignedAt of the 95 %, in seconds. */
  completeP95: number;
}

export interface Verdict {
  outcome: 'passed' | 'failed' | 'invalid';
  problems: string[];
  measured: RoundReport;
  capacity: RoundReport;
  markdown: string;
}

const EMPTY: Histogram = { buckets: [], count: 0, sum: 0 };
const time = (value: string | null) => (value === null ? Number.NaN : Date.parse(value));
const isAssigned = ({ courierId, assignedAt }: Round['orders'][number]) => courierId !== null && assignedAt !== null;

/** Couriers that had a trip while another one of theirs was open. A trip without a delivery is still open. */
export function overlappingCouriers(orders: Round['orders']): string[] {
  const trips = new Map<string, { from: number; to: number }[]>();
  for (const order of orders.filter(isAssigned)) {
    const to = order.deliveredAt === null ? Number.POSITIVE_INFINITY : time(order.deliveredAt);
    trips.set(order.courierId as string, [...(trips.get(order.courierId as string) ?? []), { from: time(order.assignedAt), to }]);
  }
  return [...trips]
    .filter(([, own]) => {
      const sorted = own.sort((a, b) => a.from - b.from);
      return sorted.some(({ from }, i) => i > 0 && from < (sorted[i - 1] as { to: number }).to);
    })
    .map(([courier]) => courier);
}

function reportOf(rounds: Round[]): RoundReport {
  const size = rounds.reduce((sum, { orderIds }) => sum + orderIds.length, 0);
  const observed = addHistograms(rounds.flatMap(({ histogram }) => (histogram && histogram.count > 0 ? [histogram] : [])));
  // The engine does not observe an order that it leaves for its next pass, 5 s later: here it counts as slow
  const complete = observed.count === 0 ? EMPTY : withMissing(observed, Math.max(0, size - observed.count));
  const seconds = rounds.map(({ orders }) => {
    const assigned = orders.filter(isAssigned);
    return (Math.max(...assigned.map(({ assignedAt }) => time(assignedAt))) - Math.min(...assigned.map(({ readyAt }) => time(readyAt)))) / 1000;
  });
  const waits = rounds.flatMap(({ orders }) => orders.filter(isAssigned).map(({ readyAt, assignedAt }) => (time(assignedAt) - time(readyAt)) / 1000));
  return {
    size,
    observed: observed.count,
    p50: histogramQuantile(0.5, complete),
    p99: histogramQuantile(0.99, complete),
    assignedPerSecond: size / seconds.reduce((sum, value) => sum + value, 0),
    completeP95: percentile(0.95, waits),
  };
}

const roundOf = (report: RoundReport, highest: number, value: number) => (report.size > report.observed && value >= highest ? `over ${highest} s` : `${value.toFixed(3)} s`);

export function evaluate(rounds: Round[]): Verdict {
  const problems: string[] = [];
  const invalid: string[] = [];
  const measuredRounds = rounds.filter(({ kind }) => kind === 'measured');
  const measured = reportOf(measuredRounds);
  const capacity = reportOf(rounds.filter(({ kind }) => kind === 'capacity'));

  for (const [index, { orderIds, statuses, histogram, orders }] of rounds.entries()) {
    const name = `round ${index + 1}`;
    const limited = statuses.filter((status) => status === 429).length;
    const refused = statuses.filter((status) => status !== 204 && status !== 429).length;
    if (limited > 0) problems.push(`${name}: ${limited} answers 429 of Kong`);
    if (refused > 0) problems.push(`${name}: ${refused} orders were not marked as ready`);
    const byId = new Map(orders.map((order) => [order.orderId, order]));
    const without = orderIds.filter((id) => {
      const order = byId.get(id);
      return order === undefined || !isAssigned(order);
    });
    if (without.length > 0) problems.push(`${name}: ${without.length} orders without a courier after ${LIMITS.assignedWithinMs / 1000} s`);
    if (histogram === undefined) invalid.push(`${name}: a pod of fleet-dispatch-engine restarted, and its counters started again`);
    else if (histogram.count > orderIds.length) invalid.push(`${name}: ${histogram.count} observations for ${orderIds.length} orders: something else was dispatching`);
  }
  const everyOrder = rounds.flatMap(({ orders }) => orders);
  const trips = everyOrder.flatMap(({ tripId }) => (tripId === null ? [] : [tripId]));
  if (new Set(trips).size < trips.length) problems.push(`${trips.length - new Set(trips).size} trips are in more than one order`);
  const overlaps = overlappingCouriers(everyOrder);
  if (overlaps.length > 0) problems.push(`${overlaps.length} couriers had two trips at once (${overlaps.slice(0, 5).join(', ')})`);
  if (measuredRounds.reduce((sum, { rejections }) => sum + rejections, 0) === 0) problems.push('no courier rejected an offer in the measured rounds: the burst did not test it');
  if (invalid.length === 0 && !(measured.p99 < LIMITS.p99Seconds)) {
    const missing = measured.size - measured.observed;
    problems.push(`p99 of ${measured.p99.toFixed(3)} s in the measured rounds (limit < ${LIMITS.p99Seconds} s)${missing > 0 ? `, with ${missing} orders without an observation` : ''}`);
  }

  const outcome = invalid.length > 0 ? 'invalid' : problems.length > 0 ? 'failed' : 'passed';
  const highest = Math.max(0, ...rounds.flatMap(({ histogram }) => (histogram?.buckets ?? []).map(({ le }) => le).filter(Number.isFinite)));
  const row = (name: string, report: RoundReport, limit: string) =>
    `| ${name} | ${report.size} | ${roundOf(report, highest, report.p50)} | ${roundOf(report, highest, report.p99)} | ${limit} | ${report.size - report.observed} | ${report.assignedPerSecond.toFixed(1)} | ${report.completeP95.toFixed(2)} s |`;
  const markdown = [
    `### Concurrent assignment, HU-01 — ${{ passed: 'passed', failed: 'FAILED', invalid: 'NOT VALID' }[outcome]}`,
    '',
    '| Rounds | Orders | p50 | p99 | Limit of the p99 | Without an observation | Assigned per second | readyAt to assignedAt, p95 |',
    '|---|---|---|---|---|---|---|---|',
    row(`${measuredRounds.length} measured`, measured, `< ${LIMITS.p99Seconds} s`),
    row('Capacity of one store', capacity, 'none'),
    '',
    `- Every order has one courier: ${everyOrder.filter(isAssigned).length} of ${measured.size + capacity.size}. Couriers with two trips at once: ${overlaps.length}. Offers rejected: ${rounds.map(({ rejections }) => rejections).join(', ')} in each round.`,
    '- `dispatch_assignment_seconds` goes from the record in `order-ready-topic` to the acknowledgement of the **first offer** by the MQTT broker. It leaves out the request, the wait in the outbox (up to 500 ms), the answer of the courier and the offers after a rejection.',
    '- The engine does not observe an order that it leaves for later. Here it counts as slower than any bucket.',
    '- The quantiles are interpolated between the buckets of the histogram.',
    '- `readyAt` to `assignedAt` has all of that, until a courier accepts. It has no limit, and it compares the clocks of two pods.',
    '- All the orders are of one store, so they share a partition and are dispatched one after another: the wait grows with the burst (ADR-004). That is why the last round has no limit of time.',
    '',
    ...(invalid.length > 0 ? ['**Not valid:**', '', ...invalid.map((reason) => `- ${reason}`), ''] : []),
    ...(problems.length > 0 ? ['**Problems:**', '', ...problems.map((problem) => `- ${problem}`), ''] : []),
  ].join('\n');
  return { outcome, problems: [...invalid, ...problems], measured, capacity, markdown };
}
