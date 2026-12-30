import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DISPATCH_AREA, loadConfig } from '../src/lib/config.js';
import { EventCollector } from '../src/lib/event-collector.js';
import { signInAt } from '../src/lib/gateway-session.js';
import { randomPoint } from '../src/lib/geo.js';
import { sendJson, type ApiResponse, type ProblemDetail } from '../src/lib/http.js';
import { idempotencyHeader, newOrderRequest, type CreatedOrder } from '../src/lib/order-client.js';
import { pollUntil, type OrderPage, type OrderView } from '../src/lib/order-query-client.js';
import { CLOSED_STORE, LA_ESPIGA } from '../src/lib/stores.js';

// The server decides what an order costs (BM-58), through Kong and with the tokens of the issuer of Compose. The
// other rejections, a sold out product and a catalog that is down, are in the integration tests of
// order-command-service.

const GATEWAY = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';
const ORDERS = '/api/v1/orders';
const PROJECTION_TIMEOUT_MS = 10_000;
const EVENT_TIMEOUT_MS = 10_000;

type User = 'demo-customer' | 'demo-customer-2';
type Created = ApiResponse<CreatedOrder & ProblemDetail & Record<string, unknown>>;

const config = loadConfig();
const tokens = {} as Record<User, string>;
let collector: EventCollector;

const headersOf = (as: User) => ({ Authorization: `Bearer ${tokens[as]}` });
const place = (body: unknown, headers: Record<string, string> = idempotencyHeader(), as: User = 'demo-customer'): Promise<Created> =>
  sendJson('POST', `${GATEWAY}${ORDERS}`, { ...headersOf(as), ...headers }, body);
const newOrder = () => newOrderRequest(randomPoint(DISPATCH_AREA));
const createdEvents = (orderId: string) => collector.eventsForOrder(orderId).filter(({ eventType }) => eventType === 'OrderCreated');

async function read<T>(path: string): Promise<T> {
  const { status, body } = await sendJson<T>('GET', `${GATEWAY}${path}`, headersOf('demo-customer'));
  expect(status, path).toBe(200);
  return body as T;
}

const latestOrder = async () => (await read<OrderPage>(`${ORDERS}?limit=1`)).items[0]?.orderId;

beforeAll(async () => {
  for (const user of ['demo-customer', 'demo-customer-2'] as const) tokens[user] = await signInAt(GATEWAY, user);
  collector = await EventCollector.start({
    brokers: config.kafkaBrokers,
    schemaRegistryUrl: config.schemaRegistryUrl,
    topics: ['order-events'],
    from: 'end',
  });
});

afterAll(async () => {
  await collector?.stop();
});

describe('Orders priced by the server', () => {
  it('(t) an altered price, delivery fee, discount and pickup change neither the order nor its event', async () => {
    const product = await read<{ name: string; price: string }>(`/api/v1/products/${LA_ESPIGA.sku}`);
    const store = await read<{ deliveryFee: string }>(`/api/v1/stores/${LA_ESPIGA.slug}`);
    const honest = newOrder();
    const altered = {
      ...honest,
      lines: [{ productId: LA_ESPIGA.sku, quantity: 2, name: 'Otro', unitPrice: 0.01 }],
      deliveryFee: 0,
      discount: 100,
      pickup: { lat: 0, lon: 0 },
      total: 0.01,
    };
    const created = await place(altered);
    expect(created.status).toBe(201);
    const orderId = created.body?.orderId ?? '';

    const line = { productId: LA_ESPIGA.sku, name: product.name, unitPrice: product.price, quantity: 2 };
    const total = (2 * Number(product.price) + Number(store.deliveryFee)).toFixed(2);
    const { body: saved } = await pollUntil(
      () => sendJson<OrderView>('GET', `${GATEWAY}${ORDERS}/${orderId}`, headersOf('demo-customer')),
      ({ status }) => status === 200,
      { timeoutMs: PROJECTION_TIMEOUT_MS },
    );
    expect(saved).toMatchObject({ lines: [line], deliveryFee: store.deliveryFee, discount: '0.00', total, pickup: LA_ESPIGA.location });

    const event = await collector.waitFor(
      ({ eventType, value }) => eventType === 'OrderCreated' && value['orderId'] === orderId,
      EVENT_TIMEOUT_MS,
      `OrderCreated of order ${orderId}`,
    );
    expect(event.value).toMatchObject({
      lines: [line],
      deliveryFee: store.deliveryFee,
      discount: '0.00',
      total,
      pickupLat: LA_ESPIGA.location.lat,
      pickupLon: LA_ESPIGA.location.lon,
    });
  });

  it('(u) each rejection has its code and creates no order', async () => {
    const before = await latestOrder();
    const order = newOrder();
    const cases = [
      [404, 'STORE_NOT_FOUND', { ...order, tenantId: randomUUID() }],
      [409, 'STORE_CLOSED', newOrderRequest(randomPoint(DISPATCH_AREA), CLOSED_STORE)],
      [409, 'PRODUCTS_UNAVAILABLE', { ...order, lines: [{ productId: 'SKU-UNKNOWN', quantity: 1 }, { productId: LA_ESPIGA.sku, quantity: 1 }] }],
      [400, 'INVALID_REQUEST', { ...order, lines: [{ productId: LA_ESPIGA.sku, quantity: 21 }] }],
    ] as const;
    for (const [status, code, body] of cases) {
      const rejected = await place(body);
      expect([rejected.status, rejected.body?.code]).toEqual([status, code]);
      expect(rejected.contentType).toBe('application/problem+json');
      if (code === 'PRODUCTS_UNAVAILABLE') expect(rejected.body).toMatchObject({ unknownProducts: ['SKU-UNKNOWN'], soldOutProducts: [] });
      // It never opens
      if (code === 'STORE_CLOSED') expect(rejected.body?.['opensAt'] ?? null).toBeNull();
    }
    for (const headers of [{}, idempotencyHeader('not-a-uuid')]) {
      const rejected = await place(order, headers);
      expect([rejected.status, rejected.body?.code]).toEqual([400, 'INVALID_REQUEST']);
    }
    expect(await latestOrder()).toBe(before);
  });

  it('(v) the same key gives the same order, once', async () => {
    const order = newOrder();
    const key = idempotencyHeader();
    const answers = await Promise.all(Array.from({ length: 5 }, () => place(order, key)));
    answers.push(await place(order, key));
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 201));
    const ids = new Set(answers.map(({ body }) => body?.orderId));
    expect(ids.size).toBe(1);
    const [orderId = ''] = [...ids];

    const other = await place(newOrder(), key);
    expect([other.status, other.body?.code]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    // The key is of the customer
    const ofAnother = await place(order, key, 'demo-customer-2');
    expect(ofAnother.status).toBe(201);
    expect(ofAnother.body?.orderId).not.toBe(orderId);

    // The events of a store keep their order: with a later one here, the others would be here too
    const last = (await place(newOrder())).body?.orderId ?? '';
    await pollUntil(async () => createdEvents(last).length, (count) => count > 0, { timeoutMs: EVENT_TIMEOUT_MS });
    expect(createdEvents(last)).toHaveLength(1);
    expect(createdEvents(orderId)).toHaveLength(1);
  });
});
