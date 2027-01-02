// Concurrent assignment (HU-01, BM-50), run by scripts/academy/assignment-burst.sh, which starts more couriers than
// orders, and some that reject every offer. Four rounds, each one after the deliveries of the last: three of 30 orders,
// which decide the p99 together, and one of 60, which only tells the capacity with one store. In a round:
//   1. Creates, pays and accepts the orders, at 40 requests/s.
//   2. Marks all of them as ready at once. It is one request for each, under the 100 requests/s of Kong (ADR-010).
//   3. Waits for the couriers and the deliveries, and reads dispatch_assignment_seconds before and after.
// LIMITS of evaluate.ts decide.
// Environment: BASE_URL, GATEWAY, FLEET_METRICS_URLS (one per pod), COGNITO_ENDPOINT, COGNITO_CLIENT_ID,
// PROD_LOAD_CUSTOMER_* and PROD_LOAD_OWNER_* (never printed), RUN_ID and REPORT_DIR.
// Exit code: 0 passed, 1 failed, 2 not valid (a pod restarted, or a port-forward failed: run it again).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import area from '../../dispatch-area.json' with { type: 'json' };
import { acceptedOrder, acceptedOrders, fillStock, orderOf, sleep, type Tokens } from '../lib/gateway-orders.js';
import { listOrdersSince, required, signIn, tenantOf } from '../lib/gateway-session.js';
import { randomPoint } from '../lib/geo.js';
import { addHistograms, counterValue, histogramSince, parseHistogram, type Histogram } from '../lib/histogram.js';
import { pollUntil, type OrderView } from '../lib/order-query-client.js';
import { urlList } from '../load/prod-observation.js';
import { evaluate, LIMITS, type Round, type RoundKind } from './evaluate.js';

const ROUNDS: { kind: RoundKind; size: number }[] = [
  { kind: 'measured', size: 30 },
  { kind: 'measured', size: 30 },
  { kind: 'measured', size: 30 },
  { kind: 'capacity', size: 60 },
];
const PREPARATION_RATE = 40;
/** Kong counts by the second of its clock: the burst does not share one with the preparation. */
const PAUSE_MS = 1500;
const DELIVERED_WITHIN_MS = 60_000;
const POLL_MS = 1000;
const METRIC = 'dispatch_assignment_seconds';

const log = (text: string) => console.log(`[burst] ${text}`);

/** The port-forward to a pod failed: it says nothing about the assignment. */
class NotValid extends Error {}

/** The metrics of each pod, in the order of FLEET_METRICS_URLS. */
async function scrape(): Promise<string[]> {
  return Promise.all(
    urlList(required('FLEET_METRICS_URLS')).map(async (url) => {
      const response = await fetch(url).catch((error: unknown) => {
        throw new NotValid(`A pod of fleet-dispatch-engine does not answer: ${error instanceof Error ? error.message : String(error)}`);
      });
      if (!response.ok) throw new Error(`The metrics returned ${response.status}`);
      return response.text();
    }),
  );
}

/** What every pod counted since then, or undefined if one of them restarted. */
function assignmentsSince(before: string[], after: string[]): Histogram | undefined {
  const pods = after.map((text, i) => {
    const now = parseHistogram(text, METRIC);
    if (now === undefined) throw new Error(`${METRIC} is not in the metrics`);
    return histogramSince(parseHistogram(before[i] ?? '', METRIC), now);
  });
  return pods.some((pod) => pod === undefined) ? undefined : addHistograms(pods as Histogram[]);
}

const rejectionsOf = (pods: string[]) => pods.reduce((sum, text) => sum + counterValue(text, 'dispatch_offers_total', { outcome: 'rejected' }), 0);

async function runRound(kind: RoundKind, size: number, tokens: Tokens): Promise<Round> {
  const baseUrl = required('BASE_URL');
  // The clock of the server may differ from this one: the ids tell which orders are of the round
  const from = new Date(Date.now() - 5 * 60_000).toISOString();
  const orderIds = await acceptedOrders(size, PREPARATION_RATE, () => acceptedOrder(tokens, orderOf(tenantOf(tokens.owner), randomPoint(area))));
  await sleep(PAUSE_MS);
  const before = await scrape();
  const startedAt = performance.now();
  const statuses = await Promise.all(
    orderIds.map(async (id) => {
      const response = await fetch(`${baseUrl}/api/v1/orders/${id}/ready`, { method: 'POST', headers: { Authorization: `Bearer ${tokens.owner}` } });
      await response.text();
      return response.status;
    }),
  );
  log(`${size} orders marked as ready in ${Math.round(performance.now() - startedAt)} ms`);

  const own = new Set(orderIds);
  const read = async () => (await listOrdersSince<OrderView>(baseUrl, tokens.owner, from)).filter(({ orderId }) => own.has(orderId));
  const every = (field: 'assignedAt' | 'deliveredAt') => (orders: OrderView[]) => orders.length === size && orders.every((order) => order[field] !== null);
  const assigned = await pollUntil(read, every('assignedAt'), { timeoutMs: LIMITS.assignedWithinMs, intervalMs: POLL_MS });
  const after = await scrape();
  // An order that got its courier after the limit stays without one in the report
  const late = new Set(assigned.filter(({ assignedAt }) => assignedAt === null).map(({ orderId }) => orderId));
  const delivered = await pollUntil(read, every('deliveredAt'), { timeoutMs: DELIVERED_WITHIN_MS, intervalMs: POLL_MS });
  const orders = delivered.map((order) => (late.has(order.orderId) ? { ...order, courierId: null, assignedAt: null } : order));
  const rejections = rejectionsOf(after) - rejectionsOf(before);
  log(`${orders.filter(({ courierId }) => courierId !== null).length} of ${size} with a courier, ${rejections} offers rejected`);
  return { kind, orderIds, statuses, histogram: assignmentsSince(before, after), rejections, orders };
}

async function main(): Promise<number> {
  const tokens = {
    customer: await signIn(required('PROD_LOAD_CUSTOMER_USERNAME'), required('PROD_LOAD_CUSTOMER_PASSWORD')),
    owner: await signIn(required('PROD_LOAD_OWNER_USERNAME'), required('PROD_LOAD_OWNER_PASSWORD')),
  };
  // Each run sells 300 units of one product, and the store starts with 1,000
  await fillStock(tokens.owner);
  const rounds: Round[] = [];
  for (const [index, { kind, size }] of ROUNDS.entries()) {
    log(`Round ${index + 1} of ${ROUNDS.length} (${kind}): ${size} orders`);
    rounds.push(await runRound(kind, size, tokens));
  }

  const verdict = evaluate(rounds);
  console.log(`\n${verdict.markdown}`);
  const directory = required('REPORT_DIR');
  writeFileSync(join(directory, 'assignment-burst.md'), `${verdict.markdown}\n`);
  writeFileSync(join(directory, 'assignment-burst.json'), JSON.stringify({ gateway: required('GATEWAY'), ...verdict, markdown: undefined, rounds }, null, 2));
  return { passed: 0, failed: 1, invalid: 2 }[verdict.outcome];
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    // "fetch failed" says nothing without its cause, like the connection that was closed
    console.error(error instanceof Error ? [error.message, error.cause].filter(Boolean).join(': ') : error);
    process.exit(error instanceof NotValid ? 2 : 1);
  },
);
