import { randomUUID } from 'node:crypto';
import type { Page, Request } from '@playwright/test';
import { moveOrder, signIn as tokenOf } from '../scripts/order.mjs';
import { expect, signIn } from './fixtures';

/** The page reads the order every 5 s, and the read side needs a moment. */
export const NEXT_READ = { timeout: 15_000 };

export const SERVER = process.env.WEB_URL ?? 'http://localhost:8088';

interface Place {
  lat: number;
  lon: number;
}

/** The stores of these tests. The e2e ones are in apps/e2e-tests/test-stores.json. */
const STORES = {
  'la-espiga': { sku: 'SKU-PAN-YUCA', owner: 'demo-owner' },
  'e2e-tracking': { sku: 'SKU-E2E-TRACKING-PAN', owner: 'owner-e2e-tracking' },
  /** Far from every simulated courier */
  'e2e-no-couriers': { sku: 'SKU-E2E-NO-COURIERS-PAN', owner: 'owner-e2e-no-couriers' },
} as const;
type StoreSlug = keyof typeof STORES;

/** The owners of the orders of placeIn. The other orders come from the page, which only has La Espiga. */
const owners = new Map<string, (typeof STORES)[StoreSlug]['owner']>();
export const ownerOf = (orderId: string) => owners.get(orderId) ?? 'demo-owner';

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;

export async function openStore(page: Page): Promise<void> {
  await signIn(page, 'demo-customer');
  await expect(page.getByRole('heading', { level: 1, name: 'Panadería La Espiga' })).toBeVisible();
}

export async function goToCheckout(page: Page): Promise<void> {
  if (isPhone(page)) {
    await page.getByRole('link', { name: /Ver carrito/ }).click();
    await expect(page).toHaveURL(/\/cliente\/carrito$/);
  }
  await page.getByRole('link', { name: /^Ir a pagar/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Confirmar pedido' })).toBeVisible();
}

export const orderButton = (page: Page) => page.getByRole('button', { name: /^Hacer pedido/ });
export const cancelButton = (page: Page) => page.getByRole('button', { name: 'Cancelar pedido' });

/** The marker of the courier, whose place changes with each position. */
export const courierMarker = (page: Page) => page.locator('[data-map=courier]');

/** Buys two "Pan de yuca" and gives the id of the order, whose screen stays open. */
export async function placeOrder(page: Page): Promise<string> {
  await openStore(page);
  const add = page.getByRole('button', { name: 'Agregar Pan de yuca' });
  await add.click();
  await add.click();
  await goToCheckout(page);
  await orderButton(page).click();
  await expect(page).toHaveURL(/\/cliente\/pedido\?id=/);
  await expect(page.getByRole('heading', { name: 'Esperando la confirmación del pago' })).toBeVisible(NEXT_READ);
  return new URL(page.url()).searchParams.get('id') ?? '';
}

/** The store acts through the API, with its own token. */
export async function asStore(orderId: string, ...steps: ('pay' | 'accept' | 'ready' | ['reject', string])[]): Promise<void> {
  const token = await tokenOf(SERVER, ownerOf(orderId));
  for (const step of steps) {
    if (Array.isArray(step)) await moveOrder(SERVER, token, step[0], orderId, step[1]);
    else await moveOrder(SERVER, token, step, orderId);
  }
}

/** An order of the customer of the token, delivered that far from the store. */
export async function placeIn(token: string, slug: StoreSlug, offset: Place): Promise<string> {
  const store = await fetch(`${SERVER}/api/v1/stores/${slug}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(store.status, `${slug}: is docker-compose.e2e.yml running?`).toBe(200);
  const { tenantId, location } = (await store.json()) as { tenantId: string; location: Place };
  const created = await fetch(`${SERVER}/api/v1/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify({
      tenantId,
      lines: [{ productId: STORES[slug].sku, quantity: 2 }],
      deliveryAddress: { street: 'E2E', lat: location.lat + offset.lat, lon: location.lon + offset.lon },
    }),
  });
  expect(created.status).toBe(201);
  const { orderId } = (await created.json()) as { orderId: string };
  owners.set(orderId, STORES[slug].owner);
  return orderId;
}

/** Waits until the store can read it, so a 404 for the customer is not only a late projection. */
export async function orderOfAnotherCustomer(page: Page): Promise<string> {
  const orderId = await placeIn(await tokenOf(SERVER, 'demo-customer-2'), 'la-espiga', { lat: 0, lon: 0 });
  const headers = { Authorization: `Bearer ${await tokenOf(SERVER, 'demo-owner')}` };
  await expect.poll(async () => (await page.request.get(`/api/v1/orders/${orderId}`, { headers })).status(), NEXT_READ).toBe(200);
  return orderId;
}

/** The requests that create an order, as they leave the page. */
export function creations(page: Page): Request[] {
  const requests: Request[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/orders') requests.push(request);
  });
  return requests;
}
