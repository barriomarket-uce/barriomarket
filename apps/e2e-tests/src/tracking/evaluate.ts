// Limits and report of the live tracking latency (HU-02, BM-50). Pure: run.ts opens the connections.
import { percentile } from '../lib/percentile.js';
import { liveLatencies, type ReceivedMessage } from '../lib/tracking-client.js';

/** Written before the first measure (docs/PROGRESS.md, BM-50). */
export const LIMITS = {
  /** HU-02: from the ts of the telemetry to the arrival at the client. */
  p95Ms: 300,
  samples: 400,
  samplesPerConnection: 15,
  receivedRate: 0.95,
  /** Points of the route, against the duration of the delivery and the time between positions. */
  routeRate: 0.9,
  routeGapMs: 3000,
} as const;

/** The trip finished. Any other code is a connection that was cut. */
const TRIP_FINISHED = 1000;
/** The connection ended without a close message: the network, or the port-forward. */
const NO_CLOSE_MESSAGE = 1006;

/** One order in transit, with the connection of its customer. */
export interface Delivery {
  orderId: string;
  messages: ReceivedMessage[];
  /** undefined: the connection was still open when the run stopped waiting. */
  closeCode: number | undefined;
  /** ts of every point of GET …/track. */
  routeTimes: number[];
}

export interface Observation {
  /** Orders of the run: each one must have a connection. */
  orders: number;
  deliveries: Delivery[];
  /** Duration of the delivery and time between positions of courier-sim. */
  legMs: number;
  intervalMs: number;
  /** Kong is behind a port-forward: a connection without a close message says nothing about the service. */
  tunnel: boolean;
  /** Round trips of a request that Kong answers by itself, for context. */
  roundTripsMs: number[];
}

export interface Verdict {
  outcome: 'passed' | 'failed' | 'invalid';
  problems: string[];
  latency: { p50: number; p95: number; p99: number; max: number; samples: number };
  expected: number;
  received: number;
  cut: number;
  markdown: string;
}

const percent = (rate: number) => `${(rate * 100).toFixed(1)} %`;
const ms = (value: number) => (Number.isNaN(value) ? '—' : `${Math.round(value)} ms`);

/** Positions of the route after the one sent on connecting, and how many of them arrived live. */
export function deliveredOf({ messages, routeTimes }: Pick<Delivery, 'messages' | 'routeTimes'>): { expected: number; received: number } {
  const positions = messages.filter(({ message }) => message.type === 'position').map(({ message }) => message.ts ?? Number.NaN);
  const first = positions[0];
  if (first === undefined) return { expected: routeTimes.length, received: 0 };
  const live = new Set(positions.slice(1));
  const expected = routeTimes.filter((ts) => ts > first);
  return { expected: expected.length, received: expected.filter((ts) => live.has(ts)).length };
}

/** Longest time without a point in the route. */
export function longestGap(times: readonly number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted.reduce((gap, ts, i) => (i === 0 ? 0 : Math.max(gap, ts - (sorted[i - 1] as number))), 0);
}

export function evaluate({ orders, deliveries, legMs, intervalMs, tunnel, roundTripsMs }: Observation): Verdict {
  const problems: string[] = [];
  const latencies = deliveries.map(({ messages }) => liveLatencies(messages));
  const all = latencies.flat();
  const latency = { p50: percentile(0.5, all), p95: percentile(0.95, all), p99: percentile(0.99, all), max: percentile(1, all), samples: all.length };

  if (deliveries.length < orders) problems.push(`${orders - deliveries.length} of ${orders} orders had no connection`);
  if (all.length < LIMITS.samples) problems.push(`${all.length} positions, too few to decide (minimum ${LIMITS.samples})`);
  const short = latencies.filter(({ length }) => length < LIMITS.samplesPerConnection).length;
  if (short > 0) problems.push(`${short} connections with less than ${LIMITS.samplesPerConnection} positions`);
  if (!(latency.p95 < LIMITS.p95Ms)) problems.push(`p95 of ${ms(latency.p95)} (limit < ${LIMITS.p95Ms} ms)`);

  const counts = deliveries.map(deliveredOf);
  const expected = counts.reduce((sum, count) => sum + count.expected, 0);
  const received = counts.reduce((sum, count) => sum + count.received, 0);
  if (!(received / expected >= LIMITS.receivedRate)) problems.push(`${received} of ${expected} positions arrived (minimum ${percent(LIMITS.receivedRate)})`);

  const cut = deliveries.filter(({ closeCode }) => closeCode !== TRIP_FINISHED);
  const lostByTunnel = tunnel ? cut.filter(({ closeCode }) => closeCode === NO_CLOSE_MESSAGE).length : 0;
  if (cut.length > 0) problems.push(`${cut.length} connections cut (${cut.map(({ closeCode }) => closeCode ?? 'never closed').join(', ')})`);

  const wanted = Math.floor(legMs / intervalMs) * LIMITS.routeRate;
  const routes = deliveries.map(({ routeTimes }) => ({ points: routeTimes.length, gap: longestGap(routeTimes) }));
  const incomplete = routes.filter(({ points, gap }) => points < wanted || gap > LIMITS.routeGapMs).length;
  if (incomplete > 0) problems.push(`${incomplete} routes incomplete in the history (minimum ${Math.ceil(wanted)} points, without a gap over ${LIMITS.routeGapMs / 1000} s)`);

  const outcome = lostByTunnel > 0 ? 'invalid' : problems.length > 0 ? 'failed' : 'passed';
  const markdown = [
    `### Live tracking latency, HU-02 — ${{ passed: 'passed', failed: 'FAILED', invalid: 'NOT VALID' }[outcome]}`,
    '',
    '| Measure | Value | Limit |',
    '|---|---|---|',
    `| p50 | ${ms(latency.p50)} | |`,
    `| p95 | ${ms(latency.p95)} | < ${LIMITS.p95Ms} ms |`,
    `| p99 | ${ms(latency.p99)} | |`,
    `| Slowest | ${ms(latency.max)} | |`,
    `| Live positions measured | ${all.length} in ${deliveries.length} connections | ≥ ${LIMITS.samples}, ≥ ${LIMITS.samplesPerConnection} in each |`,
    `| Expected positions that arrived | ${received} of ${expected} (${percent(received / expected)}) | ≥ ${percent(LIMITS.receivedRate)} |`,
    `| Connections cut | ${cut.length} | 0 |`,
    `| Route in the history | ${Math.min(...routes.map(({ points }) => points))} points or more, longest gap ${ms(Math.max(...routes.map(({ gap }) => gap)))} | ≥ ${Math.ceil(wanted)} points, ≤ ${LIMITS.routeGapMs} ms |`,
    '',
    `- Measured in the client, from the \`ts\` that the courier writes to the arrival of the position. The two are in this computer, with one clock. It includes the way to the broker, the services and the way back, through ${tunnel ? 'two port-forwards' : 'the balancer, and a port-forward to the broker'}.`,
    '- The position that the server sends on connecting is not counted.',
    `- For context, a request that Kong answers by itself takes ${ms(percentile(0.5, roundTripsMs))} (p95 ${ms(percentile(0.95, roundTripsMs))}) by the same way. It is not subtracted.`,
    '- `tracking_e2e_latency_ms`, measured in the server, is **not valid** here: it compares the clock of this computer with the one of the node.',
    '',
    ...(lostByTunnel > 0 ? [`**Not valid:** ${lostByTunnel} connections ended without a close message behind a port-forward. Run it again.`, ''] : []),
    ...(problems.length > 0 ? ['**Problems:**', '', ...problems.map((problem) => `- ${problem}`), ''] : []),
  ].join('\n');
  return { outcome, problems, latency, expected, received, cut: cut.length, markdown };
}
