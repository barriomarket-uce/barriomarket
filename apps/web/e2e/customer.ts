import { randomUUID } from 'node:crypto';
import type { Locator, Page, Request } from '@playwright/test';
import { moveOrder, payOrder, signIn as tokenOf } from '../scripts/order.mjs';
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
  'el-vecino': { sku: 'SKU-LECHE-ENTERA', owner: 'demo-owner-vecino' },
  'e2e-tracking': { sku: 'SKU-E2E-TRACKING-PAN', owner: 'owner-e2e-tracking' },
  /** Far from every simulated courier */
  'e2e-no-couriers': { sku: 'SKU-E2E-NO-COURIERS-PAN', owner: 'owner-e2e-no-couriers' },
  /** Its units change by hand. Each size of the screen has its own product there (products.spec.ts) */
  'e2e-stock': { sku: 'SKU-E2E-STOCK-PAN', owner: 'owner-e2e-stock' },
} as const;
type StoreSlug = keyof typeof STORES;

/** The owners of the orders that are not of La Espiga, the store of most tests. */
const owners = new Map<string, (typeof STORES)[StoreSlug]['owner']>();
export const isOf = (orderId: string, slug: StoreSlug) => owners.set(orderId, STORES[slug].owner);
export const ownerOf = (orderId: string) => owners.get(orderId) ?? 'demo-owner';

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;

/** From the list of stores, as a customer does it. */
export async function openStore(page: Page, name = 'Panadería La Espiga'): Promise<void> {
  await signIn(page, 'demo-customer');
  await page.getByRole('main').getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** An order in "Pedidos". The other tests place orders of the same customer meanwhile, so it can be in a later page. */
export async function findInOrders(page: Page, orderId: string): Promise<Locator> {
  const order = page.getByRole('listitem').filter({ hasText: `#${orderId.slice(0, 8)}` });
  await expect(async () => {
    const more = page.getByRole('button', { name: 'Ver más' });
    if (!(await order.isVisible()) && (await more.isVisible())) await more.click({ timeout: 2_000 });
    await expect(order).toBeVisible({ timeout: 2_000 });
  }).toPass();
  return order;
}

/** The answer of the catalog, changed. Without a change, it is down. */
export async function changeCatalog(page: Page, path: string, change?: (body: MenuBody) => unknown): Promise<void> {
  await page.route(`**/api/v1/stores${path}`, async (route) => {
    if (!change) return route.fulfill({ status: 503, contentType: 'application/problem+json', body: '{"status":503}' });
    const response = await route.fetch();
    const body = (await response.json()) as MenuBody;
    change(body);
    await route.fulfill({ response, json: body });
  });
}

/** What the tests change of GET /stores and of GET /stores/{slug}/menu */
export interface MenuBody {
  items: { slug: string; name: string; open: boolean; opensAt: string | null }[];
  store: { open: boolean; opensAt: string | null };
  categories: { products: { sku: string; available: boolean; photoUrl: string | null }[] }[];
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
export const payButton = (page: Page) => page.getByRole('button', { name: /^Pagar \$/ });
export const unpaid = (page: Page) => page.getByRole('heading', { name: 'Falta pagar tu pedido' });
export const cancelButton = (page: Page) => page.getByRole('button', { name: 'Cancelar pedido' });

/** The marker of the courier, whose place changes with each position. */
export const courierMarker = (page: Page) => page.locator('[data-map=courier]');

/** After "Hacer pedido": the screen where the order is paid. Gives the id of the order. */
export async function onPayment(page: Page): Promise<string> {
  await expect(page).toHaveURL(/\/cliente\/pago\?id=/);
  await expect(payButton(page)).toBeVisible(NEXT_READ);
  return new URL(page.url()).searchParams.get('id') ?? '';
}

/** From the payment to the order, which still waits for it. */
export async function leavePayment(page: Page): Promise<string> {
  const id = await onPayment(page);
  await page.getByRole('link', { name: 'Volver' }).click();
  await expect(page).toHaveURL(`/cliente/pedido?id=${id}`);
  await expect(unpaid(page)).toBeVisible(NEXT_READ);
  return id;
}

/** Buys two "Pan de yuca", and the screen to pay them stays open. */
export async function orderToPay(page: Page): Promise<string> {
  await openStore(page);
  const add = page.getByRole('button', { name: 'Agregar Pan de yuca' });
  await add.click();
  await add.click();
  await goToCheckout(page);
  await orderButton(page).click();
  return onPayment(page);
}

/** The same order, without paying it: its screen stays open. */
export async function placeOrder(page: Page): Promise<string> {
  await orderToPay(page);
  return leavePayment(page);
}

export interface WrittenCard {
  number: string;
  month?: string;
  year?: string;
  cvc?: string;
}

/** Key by key, as a person does it. */
export async function writeCard(page: Page, { number, month = '11', year = '2039', cvc = '739' }: WrittenCard): Promise<void> {
  await page.getByLabel('Número de tarjeta de prueba').pressSequentially(number);
  await page.getByRole('combobox', { name: 'Mes' }).selectOption(month);
  await page.getByRole('combobox', { name: 'Año' }).selectOption(year);
  await page.getByLabel('CVC').pressSequentially(cvc);
}

/** The requests that carry a card, as they leave the page. */
export function charges(page: Page): Request[] {
  const requests: Request[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/payments') requests.push(request);
  });
  return requests;
}

/** demo-customer pays and the store does the rest, through the API and each one with their own token. */
export async function advance(orderId: string, ...steps: ('pay' | 'accept' | 'ready' | ['reject', string])[]): Promise<void> {
  const token = await tokenOf(SERVER, ownerOf(orderId));
  for (const step of steps) {
    if (step === 'pay') await payOrder(SERVER, await tokenOf(SERVER, 'demo-customer'), orderId);
    else if (Array.isArray(step)) await moveOrder(SERVER, token, step[0], orderId, step[1]);
    else await moveOrder(SERVER, token, step, orderId);
  }
}

/** An order of the customer of the token, delivered that far from the store. */
export async function placeIn(token: string, slug: StoreSlug, offset: Place, sku: string = STORES[slug].sku): Promise<string> {
  const store = await fetch(`${SERVER}/api/v1/stores/${slug}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(store.status, `${slug}: is docker-compose.e2e.yml running?`).toBe(200);
  const { tenantId, location } = (await store.json()) as { tenantId: string; location: Place };
  const created = await fetch(`${SERVER}/api/v1/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify({
      tenantId,
      lines: [{ productId: sku, quantity: 2 }],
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
