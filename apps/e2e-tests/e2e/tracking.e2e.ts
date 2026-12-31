import { beforeAll, describe, expect, it } from 'vitest';
import { loadConfig, TRACKING_AREA, TRACKING_COURIER_ID } from '../src/lib/config.js';
import { randomPoint } from '../src/lib/geo.js';
import { customer, identityHeaders, newOrderRequest, OrderClient, staff } from '../src/lib/order-client.js';
import { OrderQueryClient, pollUntil } from '../src/lib/order-query-client.js';
import { payUntilPaid } from '../src/lib/payment-client.js';
import { TRACKING_STORE } from '../src/lib/stores.js';
import { liveLatencies, TRACKING_SUBPROTOCOL, TrackingClient, type TrackingSession } from '../src/lib/tracking-client.js';

// HU-02: the live position, from the telemetry of courier-sim over MQTT to the WebSocket of the client.
// A courier-sim of its own drives the only courier of the tracking area, with legs of 10 s and telemetry
// every second. After the delivery, the route comes from DynamoDB. Preconditions in README.md.

/** From ready to the pickup: the assignment and one leg of 10 s, with margin. */
const PICKUP_TIMEOUT_MS = 30_000;
/** From the pickup to the end: one leg of 10 s and the relay of TripCompleted, with margin. */
const END_TIMEOUT_MS = 30_000;
/** The history is written in batches, at most a second apart; the rest is margin. */
const HISTORY_TIMEOUT_MS = 10_000;
/** Of the ten of the leg. The rest is margin for the ticket and the connection. */
const MIN_POSITIONS = 4;

const config = loadConfig();

async function endOf(session: TrackingSession): Promise<number | 'timeout'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), END_TIMEOUT_MS);
  });
  try {
    return await Promise.race([session.closed, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

beforeAll(async () => {
  const health = await fetch(`${config.trackingBaseUrl}/health/ready`).catch(() => undefined);
  if (!health?.ok) {
    throw new Error(`tracking-service is not ready at ${config.trackingBaseUrl}; start the Compose stack first (README.md)`);
  }
});

describe('HU-02 live tracking', () => {
  it('(j) shows the courier live and then the route, to the customer and the store and to nobody else', { timeout: 90_000 }, async () => {
    const { tenantId } = TRACKING_STORE;
    const orders = new OrderClient(config.orderBaseUrl, tenantId);
    const reads = new OrderQueryClient(config.orderQueryBaseUrl, tenantId);
    const tracking = new TrackingClient(config.trackingBaseUrl, tenantId);

    const created = await orders.create(newOrderRequest(randomPoint(TRACKING_AREA), TRACKING_STORE));
    expect(created.status, 'POST /api/v1/orders').toBe(201);
    const orderId = created.body?.orderId ?? '';

    const early = await tracking.ticket(orderId, customer());
    // The read model may not have the order yet
    expect([404, 409], 'ticket before the pickup').toContain(early.status);
    await payUntilPaid({ payments: config.paymentBaseUrl, orders: config.orderQueryBaseUrl, headers: identityHeaders(customer(), tenantId) }, orderId);
    for (const step of ['acceptance', 'ready'] as const) {
      expect((await orders.step(orderId, step)).status, `POST ${step}`).toBe(204);
    }

    // 409 until the pickup; 503 if the trip is not in the read model yet
    const issued = await pollUntil(
      () => tracking.ticket(orderId, customer()),
      (response) => response.status === 201,
      { timeoutMs: PICKUP_TIMEOUT_MS, intervalMs: 200 },
    );
    expect(issued.status, 'ticket of the customer').toBe(201);
    const ticket = issued.body?.ticket ?? '';

    const stranger = await tracking.ticket(orderId, customer('e2e-other-customer'));
    expect(stranger.status, 'ticket of another customer of the store').toBe(404);
    expect(stranger.body?.ticket).toBeUndefined();
    const byStaff = await tracking.ticket(orderId, staff());
    expect(byStaff.status, 'ticket of the staff').toBe(201);

    const sessions = await Promise.all([tracking.connect(ticket), tracking.connect(byStaff.body?.ticket ?? '')]);
    try {
      expect(await tracking.handshakeStatus(ticket), 'second use of the ticket').toBe(401);

      const view = await reads.get(orderId, customer());
      expect(view.body?.courierId).toBe(TRACKING_COURIER_ID);
      const tripId = view.body?.tripId;
      expect(tripId).toBeTruthy();

      const codes = await Promise.all(sessions.map(endOf));
      for (const [index, session] of sessions.entries()) {
        const who = index === 0 ? 'customer' : 'staff';
        expect(codes[index], `close code of the ${who}`).toBe(1000);
        expect(session.protocol).toBe(TRACKING_SUBPROTOCOL);
        const messages = session.messages.map(({ message }) => message);
        const positions = messages.slice(0, -1);
        expect(messages.at(-1)).toEqual({ type: 'ended', orderId, tripId });
        expect(positions.length, `positions of the ${who}`).toBeGreaterThanOrEqual(MIN_POSITIONS);
        for (const position of positions) {
          expect(position).toMatchObject({ type: 'position', orderId, tripId });
          expect(Object.keys(position)).not.toContain('courierId');
          expect(Object.keys(position)).not.toContain('battery');
        }
        const times = positions.map((position) => position.ts ?? 0);
        expect(times, 'increasing ts').toEqual([...new Set(times)].sort((a, b) => a - b));

        // Reported, not checked: the measurement of REQ-15 is BM-50
        const latencies = liveLatencies(session.messages).sort((a, b) => a - b);
        console.log(
          `[tracking] ${who}: ${positions.length} positions, latency ms min ${latencies[0]}, ` +
            `median ${latencies[Math.floor(latencies.length / 2)]}, max ${latencies.at(-1)}`,
        );
      }

      const late = await tracking.ticket(orderId, customer());
      expect(late.status, 'ticket after the end').toBe(409);
      expect(late.body?.orderStatus).toBe('DELIVERED');

      const received = [
        ...new Set(sessions.flatMap((s) => s.messages.filter(({ message }) => message.type === 'position').map(({ message }) => message.ts ?? 0))),
      ];
      for (const [who, identity] of [['customer', customer()], ['staff', staff()]] as const) {
        const route = await pollUntil(
          () => tracking.track(orderId, identity),
          // The ticket learns the end from Redis; the route, from the read model, which may be behind
          ({ body }) => body?.status === 'DELIVERED' && received.every((ts) => body?.points?.some((point) => point.ts === ts)),
          { timeoutMs: HISTORY_TIMEOUT_MS, intervalMs: 200 },
        );
        expect(route.status, `route for the ${who}`).toBe(200);
        expect(route.body).toMatchObject({ orderId, tripId, status: 'DELIVERED', nextAfter: null });
        const saved = route.body?.points?.map((point) => point.ts) ?? [];
        expect(saved, `route for the ${who}: every position received live`).toEqual(expect.arrayContaining(received));
        expect(saved, 'route in order of ts').toEqual([...new Set(saved)].sort((a, b) => a - b));
      }
      const hidden = await tracking.track(orderId, customer('e2e-other-customer'));
      expect(hidden.status, 'route for another customer of the store').toBe(404);
      expect(hidden.body?.points).toBeUndefined();
    } finally {
      for (const session of sessions) session.close();
    }
  });
});
