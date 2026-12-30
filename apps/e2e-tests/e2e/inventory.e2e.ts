import { beforeAll, describe, expect, it } from 'vitest';
import { signInAt } from '../src/lib/gateway-session.js';
import { sendJson, type ApiResponse, type ProblemDetail } from '../src/lib/http.js';
import { EL_VECINO, LA_ESPIGA } from '../src/lib/stores.js';

// The stock that a merchant sees and adjusts (BM-60), through Kong and with the tokens of the issuer of Compose. No
// order moves it yet (BM-62): reserving, confirming and releasing are in the integration tests of inventory-service.

const GATEWAY = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';
const INVENTORY = '/api/v1/inventory';
/** Of La Espiga. No other case buys it */
const SKU = 'SKU-APLANCHADO';

const USERS = ['demo-owner', 'demo-staff', 'demo-owner-vecino', 'demo-customer', 'demo-courier'] as const;
type User = (typeof USERS)[number];
interface Stock {
  sku: string;
  onHand: number;
  reserved: number;
  available: number;
  updatedAt: string;
}

const tokens = {} as Record<User, string>;

const call = <T>(method: 'GET' | 'PUT', path: string, as?: User, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResponse<T>> =>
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
