import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signInAt } from '../src/lib/gateway-session.js';
import { sendJson, type ApiResponse, type ProblemDetail } from '../src/lib/http.js';
import { idempotencyHeader, newOrderRequest } from '../src/lib/order-client.js';
import { pollUntil } from '../src/lib/order-query-client.js';
import { EL_VECINO, LA_ESPIGA, STOCK_STORE } from '../src/lib/stores.js';

// The stock that a merchant sees and changes (BM-60, BM-63), and what its customers see, through Kong and with the tokens of the issuer of Compose. What the
// orders do to it is in purchase.e2e.ts.

const GATEWAY = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';
const INVENTORY = '/api/v1/inventory';
/** Of La Espiga. No other case buys it */
const SKU = 'SKU-APLANCHADO';

const USERS = ['demo-owner', 'demo-staff', 'demo-owner-vecino', 'demo-customer', 'demo-courier', 'owner-e2e-stock', 'staff-e2e-stock'] as const;
type User = (typeof USERS)[number];
interface Stock {
  sku: string;
  onHand: number;
  reserved: number;
  available: number;
  soldOut: boolean;
  updatedAt: string;
}

const tokens = {} as Record<User, string>;

const call = <T>(method: 'GET' | 'POST' | 'PUT', path: string, as?: User, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResponse<T>> =>
  sendJson<T>(method, `${GATEWAY}${path}`, { ...(as ? { Authorization: `Bearer ${tokens[as]}` } : {}), ...headers }, body);
const adjust = (available: unknown, as: User | undefined = 'demo-owner', sku = SKU, headers = {}) =>
  call<Stock & ProblemDetail & { code?: string }>('PUT', `${INVENTORY}/${encodeURIComponent(sku)}`, as, { available }, headers);

async function stockOf(as: User, headers = {}): Promise<Stock[]> {
  const { status, body } = await call<{ items: Stock[] }>('GET', INVENTORY, as, undefined, headers);
  expect(status, as).toBe(200);
  return body?.items ?? [];
}
const product = async (sku = SKU): Promise<Stock> => {
  const found = (await stockOf('demo-owner')).find((item) => item.sku === sku);
  if (!found) throw new Error(`${sku} has no stock`);
  return found;
};

beforeAll(async () => {
  for (const user of USERS) tokens[user] = await signInAt(GATEWAY, user);
});

describe('Inventory', () => {
  it('(w) the owner and the staff read the stock of their store, and nobody else does', async () => {
    const stock = await stockOf('demo-owner');
    expect(stock.map(({ sku }) => sku)).toEqual(expect.arrayContaining([LA_ESPIGA.sku, SKU]));
    expect((await stockOf('demo-staff')).map(({ sku }) => sku)).toEqual(stock.map(({ sku }) => sku));
    for (const item of stock) expect(item.available, item.sku).toBe(item.onHand - item.reserved);

    for (const user of ['demo-customer', 'demo-courier'] as const) {
      expect((await call('GET', INVENTORY, user)).status, user).toBe(403);
      expect((await adjust(5, user)).status, user).toBe(403);
    }
    expect((await adjust(5, 'demo-staff')).status).toBe(403);
    expect((await call('GET', INVENTORY)).status).toBe(401);
  });

  it('(x) each owner sees and changes only their store, whatever the request says', async () => {
    const before = await product();
    const other = await stockOf('demo-owner-vecino', { 'X-Tenant-Id': LA_ESPIGA.tenantId });
    expect(other.map(({ sku }) => sku)).toContain(EL_VECINO.sku);
    expect(other.map(({ sku }) => sku)).not.toContain(LA_ESPIGA.sku);

    // The SKU of La Espiga in the store of El Vecino: another row, which no order can reach
    const adjusted = await adjust(0, 'demo-owner-vecino', SKU, { 'X-Tenant-Id': LA_ESPIGA.tenantId });
    expect([adjusted.status, adjusted.body?.available]).toEqual([200, 0]);
    expect(await product()).toEqual(before);
  });

  it('(y) the owner sets the units for sale, from 0 to 9999, and repeating it changes nothing', async () => {
    const { available, reserved } = await product();
    try {
      for (const units of [0, 9999, 37, 37]) {
        const { status, body } = await adjust(units);
        expect([status, body?.available, body?.reserved, body?.onHand]).toEqual([200, units, reserved, reserved + units]);
      }
      for (const units of [-1, 10_000, 1.5, 'many', null]) {
        const { status, body } = await adjust(units);
        expect([status, body?.code], String(units)).toEqual([400, 'INVALID_REQUEST']);
      }
      expect((await adjust(1, 'demo-owner', 'S'.repeat(65))).status).toBe(400);
      expect((await product()).available).toBe(37);
    } finally {
      await adjust(available);
    }
  });
});

describe('Sold out, and what is left for a customer', () => {
  const PRODUCT = STOCK_STORE.sku;
  const LEFT = `${INVENTORY}/stores/${STOCK_STORE.tenantId}/availability`;
  type Changed = Stock & ProblemDetail & { code?: string };
  const mark = (soldOut: unknown, as: User | undefined = 'staff-e2e-stock', sku = PRODUCT) => call<Changed>('PUT', `${INVENTORY}/${sku}/sold-out`, as, { soldOut });
  const set = (available: number, expectedAvailable?: number) => call<Changed>('PUT', `${INVENTORY}/${PRODUCT}`, 'owner-e2e-stock', { available, expectedAvailable });
  const now = async () => (await stockOf('staff-e2e-stock')).find(({ sku }) => sku === PRODUCT);
  const order = (quantity: number) =>
    call<{ orderId: string; code?: string; shortages?: unknown }>(
      'POST',
      '/api/v1/orders',
      'demo-customer',
      { ...newOrderRequest(STOCK_STORE.location, STOCK_STORE), lines: [{ productId: PRODUCT, quantity }] },
      idempotencyHeader(),
    );
  async function left(): Promise<number | undefined | 'missing'> {
    const { status, body } = await call<{ items: { sku: string; unitsLeft?: number }[] }>('GET', LEFT, 'demo-customer');
    expect(status).toBe(200);
    const found = body?.items.find(({ sku }) => sku === PRODUCT);
    return found ? found.unitsLeft : 'missing';
  }

  beforeEach(async () => {
    expect((await mark(false)).status).toBe(200);
    expect((await set(10)).status).toBe(200);
  });

  it('(ak) each route is only for its groups, and a store changes only its own products', async () => {
    const answers = async (request: (as: User | undefined) => Promise<ApiResponse<unknown>>) => {
      const statuses: number[] = [];
      for (const user of ['owner-e2e-stock', 'staff-e2e-stock', 'demo-customer', 'demo-courier'] as const) statuses.push((await request(user)).status);
      return statuses;
    };
    expect(await answers((as) => mark(false, as)), 'owner, staff, customer, courier').toEqual([200, 200, 403, 403]);
    expect(await answers((as) => call('GET', LEFT, as)), 'owner, staff, customer, courier').toEqual([403, 403, 200, 403]);
    expect((await call('PUT', `${INVENTORY}/${PRODUCT}/sold-out`, undefined, { soldOut: true })).status).toBe(401);
    expect((await call('GET', LEFT)).status).toBe(401);

    const other = await mark(true, 'demo-owner');
    expect([other.status, other.body?.code]).toEqual([404, 'STOCK_NOT_REGISTERED']);
    expect((await now())?.soldOut).toBe(false);
    expect((await mark('yes')).status).toBe(400);
  });

  it('(al) a product that is marked cannot be ordered, keeps its units, and sells them again without the mark', async () => {
    const reserved = await order(2);
    expect(reserved.status).toBe(201);
    const before = await now();
    const marked = await mark(true);
    expect([marked.body?.soldOut, marked.body?.available]).toEqual([true, 8]);
    expect(await left()).toBe(0);
    const refused = await order(1);
    expect([refused.status, refused.body?.code, refused.body?.shortages]).toEqual([409, 'INSUFFICIENT_STOCK', [{ productId: PRODUCT, requested: 1, available: 0 }]]);

    // Units that come in do not take the mark away
    expect((await set(4, 8)).body?.soldOut).toBe(true);
    expect(await left()).toBe(0);
    await mark(false);
    expect(await now()).toMatchObject({ available: 4, reserved: before?.reserved, soldOut: false });
    expect(await left()).toBe(4);
    const again = await order(1);
    expect(again.status).toBe(201);
    for (const { body } of [reserved, again]) expect((await call('POST', `/api/v1/orders/${body?.orderId}/cancellation`, 'demo-customer', { reason: 'E2E' })).status).toBe(204);
    // Their units come back with the events, and would change the ones of the next case
    expect((await pollUntil(now, (stock) => stock?.available === 6, { timeoutMs: 20_000, intervalMs: 250 }))?.available).toBe(6);
  });

  it('(am) of two changes over the same units, one is refused with the units that there are', async () => {
    const answers = await Promise.all([set(20, 10), set(30, 10)]);
    const [saved, refused] = answers[0].status === 200 ? answers : [answers[1], answers[0]];
    expect([saved.status, refused.status]).toEqual([200, 409]);
    expect([refused.body?.code, refused.body?.available]).toEqual(['STOCK_CHANGED', saved.body?.available]);
    expect((await now())?.available).toBe(saved.body?.available);
    expect(await left()).toBeUndefined();
  });
});
