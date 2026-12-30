import { asStore, changeCatalog, creations, findInOrders, goToCheckout, isOf, NEXT_READ, openStore, orderButton } from './customer';
import { expect, signIn, test } from './fixtures';

const CUCHARA_TENANT = 'e9fad6d5-9f32-41c7-8c14-1e9bfb309843';
const cart = '/cliente/carrito';

test('the stores have their data, the open ones first, and there is no test catalog in the page', async ({ page }) => {
  await signIn(page, 'demo-customer');
  await expect(page.getByRole('heading', { level: 1, name: 'Tiendas' })).toBeVisible();
  const cards = page.getByRole('main').getByRole('listitem');
  await expect(cards.filter({ hasText: 'Panadería La Espiga' })).toContainText('envío $0,90Abierto');
  await expect(cards.filter({ hasText: 'Minimarket El Vecino' })).toContainText('envío $1,25Abierto');
  await expect(cards.filter({ hasText: 'Almuerzos La Cuchara' })).toContainText('envío $1,50');
  await expect(cards.filter({ hasText: 'siempre cerrada' })).toContainText('Cerrado');
  const isOpen = (await cards.allTextContents()).map((text) => /Abierto$/.test(text));
  expect(isOpen).toEqual([...isOpen].sort((a, b) => Number(b) - Number(a)));
  await expect(page.getByText('Catálogo de demostración')).toHaveCount(0);
});

test('a customer buys in El Vecino, whose owner takes the order, and sees its name everywhere', async ({ page }) => {
  await openStore(page, 'Minimarket El Vecino');
  await page.getByRole('button', { name: 'Agregar Leche entera' }).click();
  await page.getByRole('button', { name: 'Agregar Leche entera' }).click();
  await goToCheckout(page);
  await expect(page.getByRole('main')).toContainText('Subtotal$2,10Envío$1,25Total$3,35');
  await page.getByRole('button', { name: 'Hacer pedido · $3,35' }).click();
  await expect(page.getByRole('heading', { name: 'Esperando la confirmación del pago' })).toBeVisible(NEXT_READ);
  const name = page.getByRole('main').getByText('Minimarket El Vecino');
  await expect(name).toBeVisible();
  const id = new URL(page.url()).searchParams.get('id') ?? '';
  isOf(id, 'el-vecino');
  await asStore(id, 'pay', 'accept');
  await expect(page.getByText('La tienda está preparando tu pedido')).toBeVisible(NEXT_READ);
  await expect(name).toBeVisible();
  await page.getByRole('link', { name: 'Ver detalle del pedido' }).click();
  await expect(page.getByRole('main').getByRole('link', { name: 'Minimarket El Vecino' })).toHaveAttribute('href', '/cliente/tienda?tienda=el-vecino');
  await page.goto('/cliente/pedidos');
  await expect(await findInOrders(page, id)).toContainText('Minimarket El Vecino');
});

test('the cart is of one store: another one asks first, and only "Vaciar y agregar" changes it', async ({ page }) => {
  await openStore(page);
  await page.getByRole('button', { name: 'Agregar Pan de yuca' }).click();
  await page.goto('/cliente/tienda?tienda=el-vecino');
  const add = page.getByRole('button', { name: 'Agregar Leche entera' });
  const dialog = page.getByRole('dialog', { name: '¿Empezar un carrito nuevo?' });
  const stored = () => page.evaluate(() => sessionStorage.getItem('bm.cart.demo-customer'));
  const before = await stored();
  await add.click();
  await expect(dialog).toContainText('Tu carrito tiene productos de Panadería La Espiga. Si agregas este, lo vaciaremos.');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toBeHidden();
  expect(await stored()).toBe(before);
  await add.click();
  await dialog.getByRole('button', { name: 'Vaciar y agregar' }).click();
  await page.goto(cart);
  await expect(page.getByRole('main')).toContainText('Minimarket El Vecino');
  await expect(page.getByRole('main')).toContainText('Subtotal$1,05Envío$1,25Total$2,30');
  await expect(page.getByText('Pan de yuca')).toHaveCount(0);
});

test('a closed store shows its menu, says why and adds nothing', async ({ page }) => {
  await openStore(page, 'Tienda de prueba: siempre cerrada');
  await expect(page.getByText('La tienda está cerrada. Puedes ver el menú, pero no agregar productos.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Agregar Pan de prueba' })).toBeDisabled();
  await page.getByRole('button', { name: /^Pan de prueba/ }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Tienda cerrada' })).toBeDisabled();
});

test('the store is in the address: a reload keeps it, and one that does not exist says it', async ({ page }) => {
  await openStore(page, 'Minimarket El Vecino');
  await page.reload();
  await expect(page).toHaveURL('/cliente/tienda?tienda=el-vecino');
  await expect(page.getByRole('heading', { level: 1, name: 'Minimarket El Vecino' })).toBeVisible();
  const reads: string[] = [];
  page.on('request', (request) => request.url().includes('/menu') && reads.push(new URL(request.url()).pathname));
  for (const slug of ['no-existe', '../orders', '']) {
    await page.goto(`/cliente/tienda?tienda=${encodeURIComponent(slug)}`);
    await expect(page.getByRole('heading', { name: 'No encontramos esta tienda' })).toBeVisible();
  }
  // What cannot be a store never reaches the API
  expect(reads).toEqual(['/api/v1/stores/no-existe/menu']);
  await page.getByRole('link', { name: 'Explorar tiendas' }).click();
  await expect(page).toHaveURL('/cliente');
});

test('a photo is loaded through Kong, and one that fails leaves the drawing without moving the page', async ({ page }) => {
  await openStore(page);
  const row = (name: string) => page.getByRole('main').getByRole('listitem').filter({ hasText: name });
  const photo = row('Pan de yuca').locator('img').first();
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
  const box = await row('Pan de yuca').first().boundingBox();

  let fail: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (fail = resolve));
  await page.route('**/api/v1/catalog/photos/**', async (route) => {
    await held;
    await route.abort();
  });
  await page.goto('/cliente/tienda?tienda=la-espiga');
  await expect(photo).toBeAttached();
  expect(await row('Pan de yuca').first().boundingBox()).toEqual(box);
  fail();
  await expect(row('Pan de yuca').first().locator('svg[data-fallback]')).toBeVisible();
  expect(await row('Pan de yuca').first().boundingBox()).toEqual(box);
});

test('a product that is sold out is marked in the menu and in the cart, and must be taken out to pay', async ({ page }) => {
  await openStore(page);
  await page.getByRole('button', { name: 'Agregar Pan de yuca' }).click();
  await page.getByRole('button', { name: 'Agregar Café pasado' }).click();
  await changeCatalog(page, '/la-espiga/menu', ({ categories }) => {
    for (const { products } of categories) for (const product of products) if (product.sku === 'SKU-CAFE') product.available = false;
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Agregar Café pasado' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Café pasado.*Agotado/ })).toBeVisible();
  await page.goto(cart);
  await expect(page.getByText(/La tienda no tiene ahora: Café pasado/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ir a pagar' })).toBeDisabled();
  await page.getByRole('button', { name: 'Quitar Café pasado' }).click();
  await expect(page.getByRole('link', { name: 'Ir a pagar · $1,25' })).toBeVisible();
});

test('without the catalog the cart is kept and the orders are there, with a neutral name', async ({ page }) => {
  await openStore(page);
  await page.getByRole('button', { name: 'Agregar Pan de yuca' }).click();
  await goToCheckout(page);
  await orderButton(page).click();
  await expect(page.getByRole('heading', { name: 'Esperando la confirmación del pago' })).toBeVisible(NEXT_READ);
  const id = new URL(page.url()).searchParams.get('id') ?? '';
  await page.goto('/cliente/tienda?tienda=la-espiga');
  await page.getByRole('button', { name: 'Agregar Pan de yuca' }).click();

  await changeCatalog(page, '');
  await changeCatalog(page, '/la-espiga/menu');
  await page.goto('/cliente');
  await expect(page.getByRole('heading', { name: 'No pudimos cargar las tiendas' })).toBeVisible();
  await page.goto(cart);
  await expect(page.getByText('Tus productos siguen guardados.')).toBeVisible();
  await page.goto('/cliente/pedidos');
  const order = await findInOrders(page, id);
  await expect(order.getByText('Tienda', { exact: true })).toBeVisible();
  await expect(order).not.toContainText('La Espiga');
  await page.unroute('**/api/v1/stores/la-espiga/menu');
  await page.goto(cart);
  await expect(page.getByRole('link', { name: 'Ir a pagar · $1,25' })).toBeVisible();
});

/**
 * La Cuchara opens from 11:00 to 16:00, and the tests run at any time. So its answers say that it is open, and the order
 * is answered here: the server would reject it at other hours. What is checked is what the page sends.
 */
test('a customer buys in La Cuchara while it is open', async ({ page }) => {
  await changeCatalog(page, '', ({ items }) => {
    for (const store of items) if (store.slug === 'la-cuchara') Object.assign(store, { open: true, opensAt: null });
  });
  await changeCatalog(page, '/la-cuchara/menu', ({ store }) => void Object.assign(store, { open: true, opensAt: null }));
  await page.route('**/api/v1/orders', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 201, json: { orderId: '1a2b3c4d-0000-4000-8000-000000000001', status: 'CREATED' } })
      : route.continue(),
  );
  const requests = creations(page);
  await openStore(page, 'Almuerzos La Cuchara');
  await page.getByRole('button', { name: 'Agregar Almuerzo completo' }).click();
  await goToCheckout(page);
  await page.getByRole('button', { name: 'Hacer pedido · $5,25' }).click();
  await expect(page).toHaveURL('/cliente/pedido?id=1a2b3c4d-0000-4000-8000-000000000001');
  expect(requests.map((request) => request.postDataJSON())).toEqual([
    expect.objectContaining({ tenantId: CUCHARA_TENANT, lines: [{ productId: 'SKU-ALMUERZO-COMPLETO', quantity: 1 }] }),
  ]);
});

test('each owner sees the name of their store', async ({ page, otherPage }) => {
  await signIn(page, 'demo-owner-vecino');
  await expect(page.getByRole('banner')).toContainText('Minimarket El Vecino');
  await signIn(otherPage, 'demo-owner');
  await expect(otherPage.getByRole('banner')).toContainText('Panadería La Espiga');
});
