import type { Page, Request } from '@playwright/test';
import { moveOrder, signIn as storeToken } from '../scripts/order.mjs';
import { expect, signIn } from './fixtures';

/** The page reads the order every 5 s, and the read side needs a moment. */
export const NEXT_READ = { timeout: 15_000 };

const SERVER = process.env.WEB_URL ?? 'http://localhost:8088';
/** Without Kong, as in apps/e2e-tests: the local issuer has only one customer. */
const ORDER_SERVICE = process.env.ORDER_BASE_URL ?? 'http://localhost:8081';
const DEMO_TENANT = process.env.DEMO_TENANT_ID ?? '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90';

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
export async function asStore(orderId: string, ...steps: ('pay' | 'accept' | ['reject', string])[]): Promise<void> {
  const token = await storeToken(SERVER, 'demo-owner');
  for (const step of steps) {
    if (Array.isArray(step)) await moveOrder(SERVER, token, step[0], orderId, step[1]);
    else await moveOrder(SERVER, token, step, orderId);
  }
}

/** Waits until the store can read it, so a 404 for the customer is not only a late projection. */
export async function orderOfAnotherCustomer(page: Page): Promise<string> {
  const point = { lat: -0.1807, lon: -78.4678 };
  const created = await page.request.post(`${ORDER_SERVICE}/api/v1/orders`, {
    headers: { 'X-Tenant-Id': DEMO_TENANT, 'X-User-Id': 'another-customer', 'X-User-Groups': 'CUSTOMER' },
    data: {
      lines: [{ productId: 'SKU-E2E', name: 'Pan', unitPrice: 1, quantity: 1 }],
      deliveryFee: 1,
      discount: 0,
      pickup: point,
      deliveryAddress: { street: 'E2E', ...point },
    },
  });
  const { orderId } = (await created.json()) as { orderId: string };
  const headers = { Authorization: `Bearer ${await storeToken(SERVER, 'demo-owner')}` };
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
