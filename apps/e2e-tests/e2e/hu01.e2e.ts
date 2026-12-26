import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DISPATCH_AREA, loadConfig } from '../src/lib/config.js';
import { EventCollector, type CollectedEvent } from '../src/lib/event-collector.js';
import { randomPoint } from '../src/lib/geo.js';
import { customer, newOrderRequest, OrderClient, type OrderStep } from '../src/lib/order-client.js';
import { OrderQueryClient } from '../src/lib/order-query-client.js';

// HU-01 end to end across order-command-service, Kafka + Apicurio, fleet-dispatch-engine and
// order-query-service, with courier-sim answering the offers. Preconditions in README.md.

const ORDER_EVENTS = 'order-events';
const ORDER_READY = 'order-ready-topic';
const FLEET_EVENTS = 'fleet-events';
const ASSIGNMENT_BUDGET_MS = 5_000;
const EVENT_TIMEOUT_MS = 10_000;
/** Six cycles of the 500 ms outbox relay: long enough for an event that should not exist. */
const QUIET_WINDOW_MS = 3_000;

const config = loadConfig();
const center = { lat: DISPATCH_AREA.centerLat, lon: DISPATCH_AREA.centerLon };

let collector: EventCollector;
let tenantId: string;
let orders: OrderClient;
let reads: OrderQueryClient;

function ofType(events: CollectedEvent[], type: string): CollectedEvent[] {
  return events.filter((event) => event.eventType === type);
}

async function createOrder(): Promise<string> {
  const created = await orders.create(newOrderRequest(center, randomPoint(DISPATCH_AREA)));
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
      (order) => order.status === 'ASSIGNED',
      Math.max(0, readyAt + ASSIGNMENT_BUDGET_MS - Date.now()),
    );
    expect(view.status, 'GET /api/v1/orders/{id} as the customer').toBe(200);
    expect(view.body?.status).toBe('ASSIGNED');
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

    // order-events is keyed by tenantId, so the three events share a partition and keep their order.
    expect(lifecycle.map((event) => event.eventType)).toEqual(['OrderCreated', 'OrderPaid', 'OrderAccepted']);
    expect(new Set(lifecycle.map((event) => event.partition)).size).toBe(1);
    const versions = [...lifecycle, ready].map((event) => Number(event.value['orderVersion']));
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
});
