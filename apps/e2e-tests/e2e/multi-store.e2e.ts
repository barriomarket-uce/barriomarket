import { beforeAll, describe, expect, it } from 'vitest';
import { DISPATCH_AREA } from '../src/lib/config.js';
import { signInAt, tenantOf } from '../src/lib/gateway-session.js';
import { randomPoint, type GeoPoint } from '../src/lib/geo.js';
import { sendJson, type ApiResponse } from '../src/lib/http.js';
import { newOrderRequest } from '../src/lib/order-client.js';
import { pollUntil, type OrderPage, type OrderView } from '../src/lib/order-query-client.js';
import { TrackingClient } from '../src/lib/tracking-client.js';

// One customer in two stores (BM-57), through Kong and with the tokens of the issuer of Compose (web profile):
// the customer sees both orders, each store only its own, and nobody else sees any. The order of El Vecino is
// delivered by the courier-sim of the dispatch area, where the store is.

const GATEWAY = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';
/** The read model is eventually consistent. */
const PROJECTION_TIMEOUT_MS = 10_000;
const DELIVERY_TIMEOUT_MS = 40_000;
const ORDERS = '/api/v1/orders';

interface Store {
  slug: string;
  tenantId: string;
  location: GeoPoint;
}

type User = 'demo-customer' | 'demo-customer-2' | 'demo-owner' | 'demo-owner-vecino';

const tokens = {} as Record<User, string>;
let espiga: Store;
let vecino: Store;
let startedAt: string;
let inEspiga: string;
let inVecino: string;

function send<T>(as: User, method: 'GET' | 'POST', path: string, body?: unknown, headers = {}): Promise<ApiResponse<T>> {
  return sendJson<T>(method, `${GATEWAY}${path}`, { Authorization: `Bearer ${tokens[as]}`, ...headers }, body);
}

async function buy(store: Store, headers = {}): Promise<string> {
  const body = { tenantId: store.tenantId, ...newOrderRequest(store.location, randomPoint(DISPATCH_AREA)) };
  const created = await send<{ orderId: string }>('demo-customer', 'POST', ORDERS, body, headers);
  expect(created.status, `order in ${store.slug}`).toBe(201);
  return created.body?.orderId ?? '';
}

function readOnce(as: User, orderId: string, done: (order: OrderView) => boolean, timeoutMs: number) {
  return pollUntil(
    () => send<OrderView>(as, 'GET', `${ORDERS}/${orderId}`),
    ({ status, body }) => status === 200 && body !== undefined && done(body),
    { timeoutMs },
  );
}

/** The orders since the start of the test, in every page. */
async function list(as: User, headers = {}): Promise<OrderView[]> {
  const orders: OrderView[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ from: startedAt, limit: '100', ...(cursor && { cursor }) });
    const page: ApiResponse<OrderPage> = await send<OrderPage>(as, 'GET', `${ORDERS}?${query}`, undefined, headers);
    expect(page.status, `list of ${as}`).toBe(200);
    orders.push(...(page.body?.items ?? []));
    cursor = page.body?.nextCursor ?? null;
  } while (cursor);
  return orders;
}

const idsOf = (orders: OrderView[]) => orders.map(({ orderId }) => orderId);

/** Reading and following an order that is not theirs. */
async function expectInvisible(as: User, orderId: string): Promise<void> {
  const tracking = new TrackingClient(GATEWAY, { accessToken: tokens[as] });
  expect((await send(as, 'GET', `${ORDERS}/${orderId}`)).status, `${as} reads`).toBe(404);
  expect((await tracking.ticket(orderId)).status, `${as} asks for a ticket`).toBe(404);
  expect((await tracking.track(orderId)).status, `${as} asks for the route`).toBe(404);
  expect(idsOf(await list(as)), `${as} lists`).not.toContain(orderId);
}

beforeAll(async () => {
  for (const user of ['demo-customer', 'demo-customer-2', 'demo-owner', 'demo-owner-vecino'] as const) {
    tokens[user] = await signInAt(GATEWAY, user);
  }
  const stores = (await send<{ items: Store[] }>('demo-customer', 'GET', '/api/v1/stores')).body?.items ?? [];
  const bySlug = (slug: string): Store => {
    const store = stores.find((candidate) => candidate.slug === slug);
    if (!store) throw new Error(`GET /api/v1/stores has no ${slug}`);
    return store;
  };
  espiga = bySlug('la-espiga');
  vecino = bySlug('el-vecino');

  inEspiga = await buy(espiga);
  inVecino = await buy(vecino);
  const first = await readOnce('demo-customer', inEspiga, () => true, PROJECTION_TIMEOUT_MS);
  startedAt = first.body?.createdAt ?? '';
  const second = await readOnce('demo-customer', inVecino, () => true, PROJECTION_TIMEOUT_MS);
  expect([first.status, second.status], 'orders projected').toEqual([200, 200]);
});

describe('A customer in several stores', () => {
  it('(n) the customer, who has no tenant, lists the orders of both stores', async () => {
    expect(() => tenantOf(tokens['demo-customer'])).toThrow('no tenant_id');
    expect(tenantOf(tokens['demo-owner'])).toBe(espiga.tenantId);
    expect(tenantOf(tokens['demo-owner-vecino'])).toBe(vecino.tenantId);

    const orders = await list('demo-customer');
    expect(orders.find(({ orderId }) => orderId === inEspiga)?.tenantId).toBe(espiga.tenantId);
    expect(orders.find(({ orderId }) => orderId === inVecino)?.tenantId).toBe(vecino.tenantId);
  });

  it('(o) each owner lists only their store, and the order of the other one is a 404 for every operation', async () => {
    for (const [owner, own, store, other] of [
      ['demo-owner', inEspiga, espiga, inVecino],
      ['demo-owner-vecino', inVecino, vecino, inEspiga],
    ] as const) {
      const orders = await list(owner);
      expect(idsOf(orders)).toContain(own);
      expect(new Set(orders.map(({ tenantId }) => tenantId))).toEqual(new Set([store.tenantId]));

      await expectInvisible(owner, other);
      for (const step of ['payment-confirmation', 'acceptance', 'ready']) {
        expect((await send(owner, 'POST', `${ORDERS}/${other}/${step}`)).status, `${owner}: ${step}`).toBe(404);
      }
      for (const step of ['rejection', 'cancellation']) {
        expect((await send(owner, 'POST', `${ORDERS}/${other}/${step}`, { reason: 'E2E' })).status, `${owner}: ${step}`).toBe(404);
      }
    }
  });

  it('(p) another customer sees neither of them', async () => {
    for (const orderId of [inEspiga, inVecino]) {
      await expectInvisible('demo-customer-2', orderId);
      const cancellation = await send('demo-customer-2', 'POST', `${ORDERS}/${orderId}/cancellation`, { reason: 'E2E' });
      expect(cancellation.status).toBe(404);
    }
  });

  it('(q) an X-Tenant-Id sent by the client changes nothing', async () => {
    const spoofed = { 'X-Tenant-Id': vecino.tenantId };
    expect(idsOf(await list('demo-customer', spoofed))).toEqual(expect.arrayContaining([inEspiga, inVecino]));
    expect(idsOf(await list('demo-owner', spoofed))).not.toContain(inVecino);
    expect((await send('demo-owner', 'GET', `${ORDERS}/${inVecino}`, undefined, spoofed)).status).toBe(404);
    expect((await send('demo-owner', 'POST', `${ORDERS}/${inVecino}/payment-confirmation`, undefined, spoofed)).status).toBe(404);

    // The store of an order is the one of its body
    const orderId = await buy(espiga, spoofed);
    const order = await readOnce('demo-customer', orderId, () => true, PROJECTION_TIMEOUT_MS);
    expect(order.body?.tenantId).toBe(espiga.tenantId);
    expect((await send('demo-customer', 'POST', `${ORDERS}/${orderId}/cancellation`, { reason: 'E2E' }, spoofed)).status).toBe(204);
  });

  it('(r) El Vecino delivers its order, and the customer cancels the one of La Espiga', { timeout: 90_000 }, async () => {
    for (const step of ['payment-confirmation', 'acceptance', 'ready']) {
      expect((await send('demo-owner-vecino', 'POST', `${ORDERS}/${inVecino}/${step}`)).status, step).toBe(204);
    }
    const delivered = await readOnce('demo-customer', inVecino, ({ status }) => status === 'DELIVERED', DELIVERY_TIMEOUT_MS);
    expect(delivered.body?.status).toBe('DELIVERED');

    for (const user of ['demo-customer', 'demo-owner-vecino'] as const) {
      const route = await new TrackingClient(GATEWAY, { accessToken: tokens[user] }).track(inVecino);
      expect(route.status, `route for ${user}`).toBe(200);
      expect(route.body?.status).toBe('DELIVERED');
    }
    await expectInvisible('demo-owner', inVecino);
    await expectInvisible('demo-customer-2', inVecino);

    expect((await send('demo-customer', 'POST', `${ORDERS}/${inEspiga}/cancellation`, { reason: 'E2E' })).status).toBe(204);
    const cancelled = await readOnce('demo-customer', inEspiga, ({ status }) => status === 'CANCELLED', PROJECTION_TIMEOUT_MS);
    expect(cancelled.body?.status).toBe('CANCELLED');
  });
});
