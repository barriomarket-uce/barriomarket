import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DISPATCH_AREA, loadConfig, REUSE_AREA, REUSE_COURIER_ID, type DispatchArea } from '../src/lib/config.js';
import { EventCollector, type CollectedEvent } from '../src/lib/event-collector.js';
import { randomPoint } from '../src/lib/geo.js';
import { customer, newOrderRequest, OrderClient, type OrderStep } from '../src/lib/order-client.js';
import { OrderQueryClient, type OrderView } from '../src/lib/order-query-client.js';

// HU-01 end to end across order-command-service, Kafka + Apicurio, fleet-dispatch-engine and
// order-query-service, with courier-sim answering the offers and driving each trip up to the delivery.
// A second courier-sim runs the only courier of the reuse area, for case (h). Preconditions in README.md.

const ORDER_EVENTS = 'order-events';
const ORDER_READY = 'order-ready-topic';
const FLEET_EVENTS = 'fleet-events';
const ASSIGNMENT_BUDGET_MS = 5_000;
const EVENT_TIMEOUT_MS = 10_000;
/** Six cycles of the 500 ms outbox relay: long enough for an event that should not exist. */
const QUIET_WINDOW_MS = 3_000;
/** From ready to DELIVERED in the read model: two simulated legs of 3 s plus the relays, with margin. */
const DELIVERY_TIMEOUT_MS = 25_000;
/** Statuses of an order with a courier. The trip goes on while a test reads, at the pace of courier-sim. */
const WITH_COURIER = ['ASSIGNED', 'IN_TRANSIT', 'DELIVERED'];
/** What the trip adds to order-events after the assignment, in this order. */
const TRIP_PROGRESS = ['OrderInTransit', 'OrderDelivered'];

const config = loadConfig();

let collector: EventCollector;
let tenantId: string;
let orders: OrderClient;
let reads: OrderQueryClient;

function ofType(events: CollectedEvent[], type: string): CollectedEvent[] {
  return events.filter((event) => event.eventType === type);
}

async function createOrder(area: DispatchArea = DISPATCH_AREA): Promise<string> {
  const center = { lat: area.centerLat, lon: area.centerLon };
  const created = await orders.create(newOrderRequest(center, randomPoint(area)));
  expect(created.status, 'POST /api/v1/orders').toBe(201);
  const orderId = created.body?.orderId;
  if (!orderId) throw new Error('POST /api/v1/orders returned no orderId');
  return orderId;
}

async function advance(orderId: string, ...steps: OrderStep[]): Promise<void> {
  for (const step of steps) {
    const response = await orders.step(orderId, step);
    expect(response.status, `POST ${step}`).toBe(204);
  }
}

async function waitForOrderEvent(orderId: string, topic: string, type: string): Promise<CollectedEvent> {
  return collector.waitFor(
    (event) => event.topic === topic && event.eventType === type && event.value['orderId'] === orderId,
    EVENT_TIMEOUT_MS,
    `${type} of order ${orderId} on ${topic}`,
  );
}

/** Takes a new order from CREATED to DELIVERED and returns what the customer reads at the end. */
async function deliverOrder(area?: DispatchArea): Promise<OrderView> {
  const orderId = await createOrder(area);
  await advance(orderId, 'payment-confirmation', 'acceptance', 'ready');
  const view = await reads.waitFor(orderId, customer(), (order) => order.status === 'DELIVERED', DELIVERY_TIMEOUT_MS);
  expect(view.status, 'GET /api/v1/orders/{id} as the customer').toBe(200);
  expect(view.body?.status).toBe('DELIVERED');
  if (!view.body) throw new Error(`GET of order ${orderId} returned no body`);
  return view.body;
}

beforeAll(async () => {
  const health = await fetch(`${config.orderBaseUrl}/actuator/health/readiness`).catch(() => undefined);
  if (!health?.ok) {
    throw new Error(`order-command-service is not ready at ${config.orderBaseUrl}; start the Compose stack first (README.md)`);
  }
  const queryHealth = await fetch(`${config.orderQueryBaseUrl}/actuator/health/readiness`).catch(() => undefined);
  if (!queryHealth?.ok) {
    throw new Error(`order-query-service is not ready at ${config.orderQueryBaseUrl}; start the Compose stack first (README.md)`);
  }
});

beforeEach(async () => {
  // A new tenant per case: no case depends on data written by another one.
  tenantId = randomUUID();
  orders = new OrderClient(config.orderBaseUrl, tenantId);
  reads = new OrderQueryClient(config.orderQueryBaseUrl, tenantId);
  collector = await EventCollector.start({
    brokers: config.kafkaBrokers,
    schemaRegistryUrl: config.schemaRegistryUrl,
    topics: [ORDER_EVENTS, ORDER_READY, FLEET_EVENTS],
    from: 'end',
  });
});

afterEach(async () => {
  await collector?.stop();
});

describe('HU-01 order to courier assignment', () => {
  it('(a) assigns a courier in under 5 s and publishes the order events in order', async () => {
    const orderId = await createOrder();
    await advance(orderId, 'payment-confirmation', 'acceptance', 'ready');
    const readyAt = Date.now();

    const assigned = await collector.waitFor(
      (event) => event.topic === FLEET_EVENTS && event.eventType === 'CourierAssigned' && event.value['orderId'] === orderId,
      ASSIGNMENT_BUDGET_MS,
      `CourierAssigned of order ${orderId}`,
    );
    expect(assigned.receivedAt - readyAt).toBeLessThan(ASSIGNMENT_BUDGET_MS);
    expect(assigned.value['courierId']).toEqual(expect.stringMatching(/^sim-courier-\d{3}$/));

    // BM-34: the read model shows the assignment to the customer within the same 5 s budget (eventual
    // consistency: poll), and another customer of the tenant gets 404, not 403.
    const view = await reads.waitFor(
      orderId,
      customer(),
      (order) => WITH_COURIER.includes(order.status),
      Math.max(0, readyAt + ASSIGNMENT_BUDGET_MS - Date.now()),
    );
    expect(view.status, 'GET /api/v1/orders/{id} as the customer').toBe(200);
    expect(WITH_COURIER).toContain(view.body?.status);
    expect(Date.parse(view.body?.assignedAt ?? '')).toBe(Number(assigned.value['occurredAt']));
    expect(view.body?.courierId).toBe(assigned.value['courierId']);
    expect(view.body?.customerId).toBe(customer().userId);
    expect(Date.now() - readyAt).toBeLessThan(ASSIGNMENT_BUDGET_MS);
    const stranger = await reads.get(orderId, customer('e2e-other-customer'));
    expect(stranger.status, 'GET by another customer').toBe(404);

    const ready = await waitForOrderEvent(orderId, ORDER_READY, 'OrderReadyForPickup');
    await waitForOrderEvent(orderId, ORDER_EVENTS, 'OrderAccepted');
    const lifecycle = collector
      .eventsForOrder(orderId)
      .filter((event) => event.topic === ORDER_EVENTS)
      .sort((a, b) => a.offset - b.offset);

    // order-events is keyed by tenantId, so the events share a partition and keep their order. The
    // three events before the assignment are fixed; how many the trip has added by now depends on
    // courier-sim.
    const beforeReady = lifecycle.slice(0, 3);
    const progress = lifecycle.slice(3);
    expect(beforeReady.map((event) => event.eventType)).toEqual(['OrderCreated', 'OrderPaid', 'OrderAccepted']);
    expect(progress.map((event) => event.eventType)).toEqual(TRIP_PROGRESS.slice(0, progress.length));
    expect(new Set(lifecycle.map((event) => event.partition)).size).toBe(1);
    const versions = [...beforeReady, ready, ...progress].map((event) => Number(event.value['orderVersion']));
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    expect(new Set(versions).size).toBe(versions.length);

    for (const event of [...lifecycle, ready, assigned]) {
      expect(event.key, `${event.eventType} key`).toBe(tenantId);
      expect(event.value['tenantId']).toBe(tenantId);
      // BM-31: orderId follows the life cycle of the order in every event of both services.
      expect(event.headers['orderId'], `${event.eventType} orderId header`).toBe(orderId);
    }

    // BM-31: CourierAssigned belongs to the request that marked the order ready and is caused by
    // OrderReadyForPickup.
    expect(ready.headers['correlationId'], 'OrderReadyForPickup correlationId').toBeTruthy();
    expect(assigned.headers['correlationId']).toBe(ready.headers['correlationId']);
    expect(assigned.headers['causationId']).toBe(ready.headers['eventId']);
    expect(ready.headers['eventId']).toBe(ready.value['eventId']);
  });

  it('(b) cancels an order and rejects marking it ready with 409', async () => {
    const orderId = await createOrder();
    const cancellation = await orders.cancel(orderId, 'E2E: customer changed their mind');
    expect(cancellation.status, 'POST cancellation').toBe(204);

    const cancelled = await waitForOrderEvent(orderId, ORDER_EVENTS, 'OrderCancelled');
    expect(cancelled.key).toBe(tenantId);

    const ready = await orders.step(orderId, 'ready');
    expect(ready.status).toBe(409);
    expect(ready.contentType).toContain('application/problem+json');
    expect(ready.body?.status).toBe(409);
  });

  it('(c) rejects ready without acceptance with 409 and publishes no event', async () => {
    const orderId = await createOrder();
    await advance(orderId, 'payment-confirmation');
    // The events of the valid steps are already out before the invalid request.
    await waitForOrderEvent(orderId, ORDER_EVENTS, 'OrderPaid');

    const ready = await orders.step(orderId, 'ready');
    expect(ready.status).toBe(409);
    expect(ready.contentType).toContain('application/problem+json');
    expect(ready.body?.status).toBe(409);

    await new Promise((resolve) => setTimeout(resolve, QUIET_WINDOW_MS));
    const events = collector.eventsForOrder(orderId);
    expect(events.map((event) => event.eventType).sort()).toEqual(['OrderCreated', 'OrderPaid']);
    expect(ofType(events, 'OrderReadyForPickup')).toHaveLength(0);
  });

  it('(d) rejects a step outside the caller groups with 403 and keeps other tenants out with 404', async () => {
    const orderId = await createOrder();

    const byCustomer = await orders.step(orderId, 'payment-confirmation', customer());
    expect(byCustomer.status, 'CUSTOMER on payment-confirmation').toBe(403);
    expect(byCustomer.contentType).toContain('application/problem+json');

    const otherTenant = new OrderClient(config.orderBaseUrl, randomUUID());
    expect((await otherTenant.step(orderId, 'payment-confirmation')).status, 'owner of another tenant').toBe(404);

    await new Promise((resolve) => setTimeout(resolve, QUIET_WINDOW_MS));
    expect(collector.eventsForOrder(orderId).map((event) => event.eventType)).toEqual(['OrderCreated']);
  });

  // (e) is the suspended tenant, in tenants.e2e.ts
  it('(f) lets the staff reject a paid order and shows the reason to the customer', async () => {
    const reason = 'E2E: out of stock';
    const orderId = await createOrder();
    await advance(orderId, 'payment-confirmation');
    const rejection = await orders.reject(orderId, reason);
    expect(rejection.status, 'POST rejection as TENANT_STAFF').toBe(204);

    const rejected = await waitForOrderEvent(orderId, ORDER_EVENTS, 'OrderRejected');
    expect(rejected.key).toBe(tenantId);
    expect(rejected.value['reason']).toBe(reason);
    expect(Number(rejected.value['orderVersion'])).toBe(2);
    expect(rejected.headers['orderId']).toBe(orderId);

    const view = await reads.waitFor(orderId, customer(), (order) => order.status === 'REJECTED', EVENT_TIMEOUT_MS);
    expect(view.status, 'GET /api/v1/orders/{id} as the customer').toBe(200);
    expect(view.body?.status).toBe('REJECTED');
    expect(view.body?.rejectionReason).toBe(reason);
    expect(view.body?.rejectedAt).toBeTruthy();

    const acceptance = await orders.step(orderId, 'acceptance');
    expect(acceptance.status).toBe(409);
    expect(acceptance.contentType).toContain('application/problem+json');
    expect(acceptance.body?.status).toBe(409);
  });

  it('(g) takes an order from CREATED to DELIVERED and shows every date to the customer', async () => {
    const order = await deliverOrder();

    const dates = [
      order.createdAt,
      order.paidAt,
      order.acceptedAt,
      order.readyAt,
      order.assignedAt,
      order.inTransitAt,
      order.deliveredAt,
    ].map((date) => Date.parse(date ?? ''));
    expect(dates.every((date) => Number.isFinite(date)), `dates ${dates.join(', ')}`).toBe(true);
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
    // CREATED is version 0; ASSIGNED takes version 4 without an event of its own
    expect(order.orderVersion).toBe(6);
    expect(order.courierId).toEqual(expect.stringMatching(/^sim-courier-\d{3}$/));

    const ready = await waitForOrderEvent(order.orderId, ORDER_READY, 'OrderReadyForPickup');
    const assigned = await waitForOrderEvent(order.orderId, FLEET_EVENTS, 'CourierAssigned');
    const started = await waitForOrderEvent(order.orderId, FLEET_EVENTS, 'TripStarted');
    const completed = await waitForOrderEvent(order.orderId, FLEET_EVENTS, 'TripCompleted');
    const inTransit = await waitForOrderEvent(order.orderId, ORDER_EVENTS, 'OrderInTransit');
    const delivered = await waitForOrderEvent(order.orderId, ORDER_EVENTS, 'OrderDelivered');
    for (const event of [assigned, started, completed]) {
      expect(event.value['tripId'], `${event.eventType} tripId`).toBe(order.tripId);
      expect(event.value['courierId'], `${event.eventType} courierId`).toBe(order.courierId);
    }
    for (const event of [assigned, started, completed, inTransit, delivered]) {
      expect(event.key, `${event.eventType} key`).toBe(tenantId);
      expect(event.headers['orderId'], `${event.eventType} orderId header`).toBe(order.orderId);
      expect(event.headers['correlationId'], `${event.eventType} correlationId`).toBe(ready.headers['correlationId']);
    }
    expect(Date.parse(order.inTransitAt ?? '')).toBe(Number(inTransit.value['occurredAt']));
    expect(Date.parse(order.deliveredAt ?? '')).toBe(Number(delivered.value['occurredAt']));
    const events = collector.eventsForOrder(order.orderId);
    for (const type of ['CourierAssigned', 'TripStarted', 'TripCompleted', ...TRIP_PROGRESS]) {
      expect(ofType(events, type), type).toHaveLength(1);
    }
  });

  it('(h) gives another trip to the courier that delivered the previous one', async () => {
    // The second order is created once the first one reads DELIVERED: by then the courier is free.
    const first = await deliverOrder(REUSE_AREA);
    const second = await deliverOrder(REUSE_AREA);

    expect(first.courierId).toBe(REUSE_COURIER_ID);
    expect(second.courierId).toBe(REUSE_COURIER_ID);
    expect(second.tripId).toBeTruthy();
    expect(second.tripId).not.toBe(first.tripId);
    for (const order of [first, second]) {
      const assigned = await waitForOrderEvent(order.orderId, FLEET_EVENTS, 'CourierAssigned');
      expect(assigned.value['courierId']).toBe(REUSE_COURIER_ID);
      expect(assigned.value['tripId']).toBe(order.tripId);
    }
  });
});
