import type { Locator, Page, TestInfo } from '@playwright/test';
import { signIn as tokenOf } from '../scripts/order.mjs';
import { advance, goToCheckout, isPhone, NEXT_READ, onPayment, openStore, orderButton, payButton, placeIn, SERVER, writeCard } from './customer';
import { expect, signIn, test } from './fixtures';
import { expectSoon, openPanel, shortNumber } from './merchant';

// The stock of a store (MER-08, MER-11) and what its customers see. Everything here happens in e2e-stock, where nobody
// else buys: each size of the screen has its own product, because both run at the same time.

const STORE = 'Tienda de prueba: stock';
const OWNER = 'owner-e2e-stock';
const STAFF = 'staff-e2e-stock';
const PRODUCTS = {
  mobile: { sku: 'SKU-E2E-STOCK-PAN', name: 'Pan de prueba' },
  desktop: { sku: 'SKU-E2E-STOCK-TORTA', name: 'Torta de prueba' },
};
const productOf = ({ project }: TestInfo) => PRODUCTS[project.name as keyof typeof PRODUCTS];

interface Stock {
  sku: string;
  available: number;
  reserved: number;
  soldOut: boolean;
}

async function ask(user: string, method: string, path: string, body?: object): Promise<unknown> {
  const response = await fetch(`${SERVER}/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${await tokenOf(SERVER, user)}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  expect(response.ok, `${method} ${path} answered ${response.status}`).toBe(true);
  return response.status === 204 ? undefined : response.json();
}
const stockOf = async (sku: string) => ((await ask(OWNER, 'GET', '/inventory')) as { items: Stock[] }).items.find((item) => item.sku === sku);
/** The units of a closed order come back with its event. Without this wait, they would reach the next test. */
const untilAvailable = (sku: string, units: number) => expect.poll(async () => (await stockOf(sku))?.available, NEXT_READ).toBe(units);
const cancel = (orderId: string) => ask('demo-customer', 'POST', `/orders/${orderId}/cancellation`, { reason: 'E2E' });

const rowOf = (page: Page, sku: string): Locator => page.locator(`[data-product="${sku}"]`);

async function openProducts(page: Page, user: string): Promise<void> {
  await signIn(page, user);
  await page.getByRole('link', { name: 'Productos' }).click();
  await expect(page).toHaveURL('/comercio/productos');
  await expect(page.getByRole('heading', { level: 1, name: 'Productos' })).toBeVisible();
}

/** The dialog of the owner, with these units written and not sent. */
async function write(page: Page, { sku, name }: { sku: string; name: string }, units: number): Promise<Locator> {
  await rowOf(page, sku).getByRole('button', { name: `Ajustar ${name}` }).click();
  const dialog = page.getByRole('dialog', { name: `Ajustar stock de ${name}` });
  await dialog.getByLabel('Unidades disponibles para vender').fill(String(units));
  return dialog;
}
const save = (dialog: Locator) => dialog.getByRole('button', { name: 'Guardar' });

/** The changes of the stock, as they leave the page. */
function changesSent(page: Page): unknown[] {
  const bodies: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes('/api/v1/inventory/')) bodies.push(request.postDataJSON());
  });
  return bodies;
}

// eslint-disable-next-line no-empty-pattern -- Playwright needs the braces, and no browser is used here
test.beforeEach(async ({}, testInfo) => {
  const { sku } = productOf(testInfo);
  await ask(OWNER, 'PUT', `/inventory/${sku}/sold-out`, { soldOut: false });
  await ask(OWNER, 'PUT', `/inventory/${sku}`, { available: 12 });
});

test('the owner adjusts the units, and the customer buys up to what is left', async ({ page: owner, otherPage: customer }, testInfo) => {
  test.setTimeout(60_000);
  const product = productOf(testInfo);
  const { sku, name } = product;
  await openProducts(owner, OWNER);
  await expect(rowOf(owner, sku).getByText('12 disponibles')).toBeVisible();
  await save(await write(owner, product, 3)).click();
  await expect(owner.getByText(`${name}: 3 disponibles.`)).toBeVisible();
  await expect(rowOf(owner, sku).getByText('3 disponibles')).toBeVisible();

  await openStore(customer, STORE);
  // The product of the other size can have the same units
  await expect(customer.getByRole('listitem').filter({ hasText: name }).getByText('Quedan 3')).toBeVisible();
  const add = customer.getByRole('button', { name: `Agregar ${name}` });
  for (let taps = 0; taps < 4; taps++) await add.click();
  await expect(customer.getByText(`Solo quedan 3 de ${name}`)).toBeVisible();
  await goToCheckout(customer);
  await expect(customer.getByRole('main').getByText(/Solo queda/)).toHaveCount(0);

  // The customer has not read this yet: the server decides
  await save(await write(owner, product, 1)).click();
  await expect(rowOf(owner, sku).getByText('1 disponible', { exact: true })).toBeVisible();
  await orderButton(customer).click();
  await expect(customer.getByRole('alert').filter({ hasText: `Solo queda 1 de ${name} y pediste 3.` })).toBeVisible();
  await customer.reload();
  await expect(customer.getByText(`Solo queda 1 de ${name} y pediste 3.`)).toBeVisible();
  await expect(orderButton(customer)).toBeEnabled();
});

test('the staff marks a product as sold out, the customer sees it, and its units stay', async ({ page: staff, otherPage: customer }, testInfo) => {
  const { sku, name } = productOf(testInfo);
  await openProducts(staff, STAFF);
  const row = rowOf(staff, sku);
  await expect(row.getByText('12 disponibles')).toBeVisible();
  await expect(staff.getByRole('button', { name: /^(Ajustar|Registrar)/ })).toHaveCount(0);
  const toggle = row.getByRole('switch', { name: `Disponible: ${name}` });
  await toggle.click();
  await expect(row.getByText('Agotado · lo marcó la tienda. Conserva 12 unidades')).toBeVisible();

  await openStore(customer, STORE);
  const item = customer.getByRole('listitem').filter({ hasText: name });
  await expect(item.getByText('Agotado')).toBeVisible();
  await expect(item.getByRole('button', { name: `Agregar ${name}` })).toBeDisabled();

  await toggle.click();
  await expect(row.getByText('12 disponibles')).toBeVisible();
  await customer.reload();
  await expect(item.getByRole('button', { name: `Agregar ${name}` })).toBeEnabled();
  await expect(item.getByText('Agotado')).toHaveCount(0);
});

test('new units do not sell a product that is marked: it says so before and after', async ({ page }, testInfo) => {
  const product = productOf(testInfo);
  await ask(STAFF, 'PUT', `/inventory/${product.sku}/sold-out`, { soldOut: true });
  await openProducts(page, OWNER);
  const dialog = await write(page, product, 20);
  const warning = 'Sigue marcado como agotado. Para venderlo, márcalo como disponible.';
  await expect(dialog.getByText(warning)).toBeVisible();
  await save(dialog).click();
  await expect(page.getByText(`${product.name}: 20 disponibles. ${warning}`)).toBeVisible();
  await page.getByRole('button', { name: 'Marcar disponible' }).click();
  await expect(rowOf(page, product.sku).getByText('20 disponibles')).toBeVisible();
});

test('two sessions of the owner over the same product: the second one reads what there is', async ({ page, otherPage }, testInfo) => {
  const product = productOf(testInfo);
  await openProducts(page, OWNER);
  await openProducts(otherPage, OWNER);
  const [first, second] = [await write(page, product, 20), await write(otherPage, product, 30)];
  await save(first).click();
  await expect(first).toHaveCount(0);
  await save(second).click();
  await expect(second.getByRole('alert')).toHaveText('El stock cambió mientras escribías: ahora hay 20 (antes 12). Revisa y guarda de nuevo.');
  await expect(second.getByLabel('Unidades disponibles para vender')).toHaveValue('30');
  expect((await stockOf(product.sku))?.available).toBe(20);
  await save(second).click();
  await expect(second).toHaveCount(0);
  expect((await stockOf(product.sku))?.available).toBe(30);
});

test('an order takes units while the owner writes: they are not given back', async ({ page }, testInfo) => {
  const product = productOf(testInfo);
  await openProducts(page, OWNER);
  const dialog = await write(page, product, 20);
  const before = await stockOf(product.sku);
  const orderId = await placeIn(await tokenOf(SERVER, 'demo-customer'), 'e2e-stock', { lat: 0.003, lon: 0.0025 }, product.sku);
  await save(dialog).click();
  await expect(dialog.getByRole('alert')).toHaveText('El stock cambió mientras escribías: ahora hay 10 (antes 12). Revisa y guarda de nuevo.');
  await save(dialog).click();
  await expect(dialog).toHaveCount(0);
  expect(await stockOf(product.sku)).toMatchObject({ available: 20, reserved: (before?.reserved ?? 0) + 2 });
  await expect(rowOf(page, product.sku).getByText(/apartadas? en pedidos sin pagar/)).toBeVisible();
  await cancel(orderId);
  await untilAvailable(product.sku, 22);
});

test('after a 503 it reads what happened, and repeats nothing by itself', async ({ page }, testInfo) => {
  const product = productOf(testInfo);
  await openProducts(page, OWNER);
  const sent = changesSent(page);
  const unavailable = {
    status: 503,
    headers: { 'Retry-After': '2' },
    contentType: 'application/problem+json',
    body: '{"status":503,"code":"INVENTORY_UNAVAILABLE"}',
  };
  let isSaved = true;
  await page.route(`**/api/v1/inventory/${product.sku}`, async (route) => {
    if (isSaved) await route.fetch();
    await route.fulfill(unavailable);
  });

  const saved = await write(page, product, 20);
  await save(saved).click();
  await expect(saved.getByText('No sabemos si el cambio se guardó. Estamos revisando el stock.')).toBeVisible();
  await expect(save(saved)).toBeDisabled();
  await expect(saved).toHaveCount(0);
  await expect(page.getByText(`${product.name}: 20 disponibles.`)).toBeVisible();

  isSaved = false;
  const lost = await write(page, product, 7);
  await save(lost).click();
  await expect(lost.getByRole('alert')).toHaveText('Revisamos el stock: sigue en 20. Revisa y guarda de nuevo.');
  expect(sent).toEqual([{ available: 20, expectedAvailable: 12 }, { available: 7, expectedAvailable: 20 }]);
  await page.unroute(`**/api/v1/inventory/${product.sku}`);
  await save(lost).click();
  await expect(rowOf(page, product.sku).getByText('7 disponibles')).toBeVisible();
});

test('the staff rejects an order without stock and marks the product with it', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const { sku, name } = productOf(testInfo);
  const id = await placeIn(await tokenOf(SERVER, 'demo-customer'), 'e2e-stock', { lat: 0.003, lon: 0.0025 }, sku);
  await advance(id, 'pay');
  const panel = await openPanel(page, id, STAFF);
  await panel.getByRole('button', { name: 'Rechazar' }).click();
  const dialog = page.getByRole('dialog', { name: `¿Rechazar el pedido ${shortNumber(id)}?` });
  await dialog.getByRole('radio', { name: 'Sin stock de un producto' }).check();
  const mark = dialog.getByRole('checkbox', { name: 'Marcarlos como agotados' });
  await expect(mark).not.toBeChecked();
  await mark.check();
  await dialog.getByRole('button', { name: 'Rechazar pedido' }).click();
  await expectSoon(panel.getByText(`Pedido rechazado: Sin stock de ${name}`));
  await expect(dialog).toHaveCount(0);

  await page.goto('/comercio/productos');
  // The units of the order come back, and nobody can buy them
  await expect(rowOf(page, sku).getByText('Agotado · lo marcó la tienda. Conserva 12 unidades')).toBeVisible({ timeout: 20_000 });
});

test('the order is not rejected and the product is marked: the store reads both', async ({ page }, testInfo) => {
  const { sku, name } = productOf(testInfo);
  const id = await placeIn(await tokenOf(SERVER, 'demo-customer'), 'e2e-stock', { lat: 0.003, lon: 0.0025 }, sku);
  await advance(id, 'pay');
  const panel = await openPanel(page, id, STAFF);
  await page.route('**/rejection', (route) => route.fulfill({ status: 503, headers: { 'Retry-After': '2' }, contentType: 'application/problem+json', body: '{"status":503}' }));
  await panel.getByRole('button', { name: 'Rechazar' }).click();
  const dialog = page.getByRole('dialog', { name: /^¿Rechazar/ });
  await dialog.getByRole('radio', { name: 'Sin stock de un producto' }).check();
  await dialog.getByRole('checkbox', { name: 'Marcarlos como agotados' }).check();
  await dialog.getByRole('button', { name: 'Rechazar pedido' }).click();
  await expect(dialog.getByText(`El pedido no se rechazó, pero ${name} quedó agotado.`)).toBeVisible(NEXT_READ);
  await expect(dialog.getByText(/^No pudimos rechazar el pedido/)).toBeVisible();
  expect((await stockOf(sku))?.soldOut).toBe(true);
  await page.unroute('**/rejection');
  await dialog.getByRole('button', { name: 'Rechazar pedido' }).click();
  await expectSoon(panel.getByText(`Pedido rechazado: Sin stock de ${name}`));
  await untilAvailable(sku, 12);
});

test('a whole purchase while nobody can say what is left', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const { name } = productOf(testInfo);
  let asked = 0;
  await page.route('**/api/v1/inventory/**', (route) => {
    asked += 1;
    return route.fulfill({ status: 503, contentType: 'application/problem+json', body: '{"status":503}' });
  });
  await openStore(page, STORE);
  await page.getByRole('button', { name: `Agregar ${name}` }).click();
  await expect(page.getByText(/Agotado|Queda/)).toHaveCount(0);
  if (!isPhone(page)) await expect(page.getByRole('link', { name: /^Ir a pagar/ })).toBeVisible();
  await goToCheckout(page);
  await orderButton(page).click();
  await onPayment(page);
  await writeCard(page, { number: '4242424242424242' });
  await payButton(page).click();
  await expect(page.getByRole('heading', { name: 'Esperando que la tienda acepte' })).toBeVisible(NEXT_READ);
  expect(asked).toBeGreaterThan(0);
});

test('a customer does not enter the products of the store', async ({ page }) => {
  await signIn(page, 'demo-customer');
  await expect(page).toHaveURL('/cliente');
  await page.goto('/comercio/productos');
  await expect(page).toHaveURL('/acceso-denegado');
});
