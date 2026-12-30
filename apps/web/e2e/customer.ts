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
  const token = await tokenOf(SERVER, 'demo-owner');
  for (const step of steps) {
    if (Array.isArray(step)) await moveOrder(SERVER, token, step[0], orderId, step[1]);
    else await moveOrder(SERVER, token, step, orderId);
  }
}

/** An order in La Espiga of the owner of the token, in another place than the store. */
export async function placeIn(token: string, pickup: Place, dropoff: Place): Promise<string> {
  const store = await fetch(`${SERVER}/api/v1/stores/la-espiga`, { headers: { Authorization: `Bearer ${token}` } });
  expect(store.status).toBe(200);
  const { tenantId } = (await store.json()) as { tenantId: string };
  const created = await fetch(`${SERVER}/api/v1/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId,
      lines: [{ productId: 'SKU-PAN-YUCA', name: 'Pan de yuca', unitPrice: '0.35', quantity: 2 }],
      deliveryFee: '0.90',
      discount: 0,
      pickup,
      deliveryAddress: { street: 'E2E', ...dropoff },
    }),
  });
  expect(created.status).toBe(201);
  return ((await created.json()) as { orderId: string }).orderId;
}

/** Far from every simulated courier (dispatch-area, reuse-area and tracking-area of apps/e2e-tests). */
export const WITHOUT_COURIERS = { lat: -0.1, lon: -78.55 };

/** Waits until the store can read it, so a 404 for the customer is not only a late projection. */
export async function orderOfAnotherCustomer(page: Page): Promise<string> {
  const point = { lat: -0.1807, lon: -78.4678 };
  const orderId = await placeIn(await tokenOf(SERVER, 'demo-customer-2'), point, point);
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
