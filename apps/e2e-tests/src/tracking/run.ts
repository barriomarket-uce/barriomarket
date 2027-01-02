// Live tracking latency (HU-02, BM-50), run by scripts/academy/tracking-latency.sh, which starts courier-sim in this
// computer: with one clock, the ts of the telemetry and the arrival at the client can be compared.
//   1. Leaves 9,999 units of each product, and takes ORDERS orders to IN_TRANSIT. For each one, the customer asks for a ticket and opens the WebSocket
//      through Kong, like the web app.
//   2. Keeps every position until the trip ends, and then reads the whole route with GET …/track.
// LIMITS of evaluate.ts decide.
// Environment: ORDERS, LEG_MS and INTERVAL_MS (the ones of courier-sim), BASE_URL, GATEWAY (tunnel or balancer),
// COGNITO_ENDPOINT, COGNITO_CLIENT_ID, PROD_LOAD_CUSTOMER_* and PROD_LOAD_OWNER_* (never printed), RUN_ID and REPORT_DIR.
// Exit code: 0 passed, 1 failed, 2 not valid (the port-forward failed: run it again).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import area from '../../dispatch-area.json' with { type: 'json' };
import { acceptedOrder, acceptedOrders, call, fillStock, orderOf, sleep } from '../lib/gateway-orders.js';
import { listOrdersSince, required, signIn, tenantOf } from '../lib/gateway-session.js';
import { randomPoint } from '../lib/geo.js';
import { pollUntil, type OrderView } from '../lib/order-query-client.js';
import { TrackingClient, type TrackingSession } from '../lib/tracking-client.js';
import { evaluate, type Delivery } from './evaluate.js';

const REQUESTS_PER_SECOND = 40;
const POLL_MS = 500;
/** Room for the assignment and the end of each leg. */
const MARGIN_MS = 30_000;
/** The history is written in the background (BM-47). */
const HISTORY_MS = 10_000;
const ROUND_TRIPS = 20;

const log = (text: string) => console.log(`[tracking] ${text}`);

/** Without a token, Kong answers 401 and does not ask any service. */
async function roundTrip(baseUrl: string): Promise<number> {
  const startedAt = performance.now();
  const response = await fetch(`${baseUrl}/api/v1/orders`);
  await response.text();
  if (response.status !== 401) throw new Error(`Without a token, /api/v1/orders returned ${response.status}, expected 401`);
  return performance.now() - startedAt;
}

async function main(): Promise<number> {
  const baseUrl = required('BASE_URL');
  const count = Number(required('ORDERS'));
  const legMs = Number(required('LEG_MS'));
  const tokens = {
    customer: await signIn(required('PROD_LOAD_CUSTOMER_USERNAME'), required('PROD_LOAD_CUSTOMER_PASSWORD')),
    owner: await signIn(required('PROD_LOAD_OWNER_USERNAME'), required('PROD_LOAD_OWNER_PASSWORD')),
  };
  await fillStock(tokens.owner);
  const roundTripsMs: number[] = [];
  for (let i = 0; i < ROUND_TRIPS; i += 1) roundTripsMs.push(await roundTrip(baseUrl));

  // The clock of the server may differ from this one: the ids tell which orders are of the run
  const from = new Date(Date.now() - 5 * 60_000).toISOString();
  const ids = await acceptedOrders(count, REQUESTS_PER_SECOND, () => acceptedOrder(tokens, orderOf(tenantOf(tokens.owner), randomPoint(area))));
  for (const id of ids) await call(`/api/v1/orders/${id}/ready`, tokens.owner, 204);
  log(`${count} orders ready; the couriers need ${legMs / 1000} s to reach the store`);

  const client = new TrackingClient(baseUrl, { accessToken: tokens.customer });
  const sessions = new Map<string, TrackingSession>();
  const deadline = Date.now() + legMs + MARGIN_MS;
  while (sessions.size < count && Date.now() < deadline) {
    const orders = await listOrdersSince<OrderView>(baseUrl, tokens.owner, from);
    const next = orders.filter(({ orderId, status }) => status === 'IN_TRANSIT' && ids.includes(orderId) && !sessions.has(orderId));
    await Promise.all(
      next.map(async ({ orderId }) => {
        const { status, body } = await client.ticket(orderId);
        // tracking-service learns of the pickup by its own way: 409 or 503 until then
        if (status === 409 || status === 503) return;
        if (body?.ticket === undefined) throw new Error(`The ticket returned ${status}`);
        sessions.set(orderId, await client.connect(body.ticket));
      }),
    );
    await sleep(POLL_MS);
  }
  log(`${sessions.size} of ${count} connections open; waiting for the deliveries`);

  const timeout = sleep(legMs + MARGIN_MS).then(() => undefined);
  const deliveries: Delivery[] = await Promise.all(
    [...sessions].map(async ([orderId, session]) => {
      const closeCode = await Promise.race([session.closed, timeout]);
      session.close();
      let previous = -1;
      const isWhole = (times: number[]) => {
        const settled = times.length === previous;
        previous = times.length;
        return settled && times.length > 0;
      };
      const routeTimes = await pollUntil(() => client.routeTimes(orderId), isWhole, { timeoutMs: HISTORY_MS, intervalMs: 2000 });
      return { orderId, messages: session.messages, closeCode, routeTimes };
    }),
  );

  const verdict = evaluate({ orders: count, deliveries, legMs, intervalMs: Number(required('INTERVAL_MS')), tunnel: required('GATEWAY') === 'tunnel', roundTripsMs });
  console.log(`\n${verdict.markdown}`);
  const directory = required('REPORT_DIR');
  writeFileSync(join(directory, 'tracking-latency.md'), `${verdict.markdown}\n`);
  writeFileSync(join(directory, 'tracking-latency.json'), JSON.stringify({ gateway: required('GATEWAY'), ...verdict, markdown: undefined, deliveries }, null, 2));
  return { passed: 0, failed: 1, invalid: 2 }[verdict.outcome];
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
