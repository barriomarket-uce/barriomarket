import { creations, goToCheckout, isPhone, NEXT_READ, openStore, orderButton, placeOrder } from './customer';
import { expect, signIn, test } from './fixtures';

const add = 'Agregar Pan de yuca';

test('a customer buys: store, product, cart, checkout and a pending order', async ({ page }) => {
  await openStore(page);
  await expect(page.getByText('Catálogo de demostración')).toBeVisible();
  await page.getByRole('button', { name: /^Torta de chocolate/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Torta de chocolate' });
  await sheet.getByRole('button', { name: 'Uno más de Torta de chocolate' }).click();
  await sheet.getByRole('button', { name: 'Agregar · $5,00' }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: add }).click();
  await goToCheckout(page);

  await expect(page.getByRole('main')).toContainText('Subtotal$5,35Envío$0,90Total$6,25');
  for (const name of ['Tarjeta', 'Efectivo']) await expect(page.getByRole('radio', { name })).toBeDisabled();
  await page.getByRole('radio', { name: /Oficina/ }).check();
  await page.getByLabel('Referencia (opcional)').fill('Portón verde');
  const requests = creations(page);
  await page.getByRole('button', { name: 'Hacer pedido · $6,25' }).click();

  await expect(page).toHaveURL(/\/cliente\/pedido\?id=/);
  await expect(page.getByRole('heading', { name: 'Esperando la confirmación del pago' })).toBeVisible(NEXT_READ);
  await expect(page.getByText('Pendiente', { exact: true })).toBeVisible();
  await page.getByText('Ver pedido (3 productos)').click();
  await expect(page.getByRole('main')).toContainText('Total$6,25');
  expect(requests).toHaveLength(1);
  expect(requests[0]?.postDataJSON()).toMatchObject({ discount: 0, deliveryFee: 0.9, deliveryAddress: { reference: 'Portón verde' } });
  expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual(['bm.refresh-token']);
});

test('without an answer, it warns, keeps the cart and sends nothing else', async ({ page }) => {
  await openStore(page);
  await page.getByRole('button', { name: add }).click();
  await goToCheckout(page);
  const requests = creations(page);
  let orderId = '';
  // The order arrives, and its answer is lost
  await page.route('**/api/v1/orders', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    orderId = (await (await route.fetch()).json()).orderId;
    await route.abort('connectionreset');
  });
  await orderButton(page).click();
  await expect(page.getByRole('main')).toContainText('No sabemos si tu pedido llegó. Revísalo en Pedidos antes de volver a intentar.');
  await page.getByRole('link', { name: 'Volver' }).click();
  await expect(page.getByRole('main').getByRole('button', { name: /^Pan de yuca/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Volver a intentar' })).toBeVisible();
  await page.getByRole('link', { name: 'Ver mis pedidos' }).click();
  await expect(async () => {
    await page.getByRole('button', { name: 'Actualizar' }).click();
    await expect(page.locator(`a[href$="id=${orderId}"]`)).toBeVisible({ timeout: 1_000 });
  }).toPass(NEXT_READ);
  expect(requests).toHaveLength(1);
});

test('without the store it sends no order, keeps the cart and can try again', async ({ page }) => {
  await openStore(page);
  await page.getByRole('button', { name: add }).click();
  await goToCheckout(page);
  const requests = creations(page);
  await page.route('**/api/v1/stores/la-espiga', (route) => route.fulfill({ status: 503, json: { status: 503 } }));
  await orderButton(page).click();
  await expect(page.getByRole('main')).toContainText('No pudimos consultar la tienda. Tu pedido no se creó y tu carrito sigue aquí.');
  expect(requests).toHaveLength(0);
  await page.unroute('**/api/v1/stores/la-espiga');
  await page.getByRole('button', { name: /^(Hacer pedido|Volver a intentar)/ }).click();
  await expect(page).toHaveURL(/\/cliente\/pedido\?id=/);
  expect(requests).toHaveLength(1);
});

test('two taps on "Hacer pedido" create one order', async ({ page }) => {
  await openStore(page);
  await page.getByRole('button', { name: add }).click();
  await goToCheckout(page);
  const requests = creations(page);
  // In the same turn, before React can disable the button
  await orderButton(page).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page).toHaveURL(/\/cliente\/pedido\?id=/);
  await expect(page.getByRole('heading', { name: 'Esperando la confirmación del pago' })).toBeVisible(NEXT_READ);
  expect(requests).toHaveLength(1);
});

test('the cart survives a reload, a removed product can come back, and signing out empties it', async ({ page }) => {
  await openStore(page);
  await page.getByRole('button', { name: add }).click();
  await page.reload();
  if (isPhone(page)) await page.getByRole('link', { name: /Ver carrito/ }).click();
  const line = page.getByRole('main').getByRole('group', { name: 'Productos del carrito' }).getByRole('button', { name: /^Pan de yuca/ });
  await expect(line).toBeVisible();
  await page.getByRole('button', { name: 'Quitar Pan de yuca' }).click();
  await expect(page.getByRole('heading', { name: 'Tu carrito está vacío' })).toBeVisible();
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(line).toBeVisible();

  // Also from a screen outside the zone
  await page.goto('/comercio');
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL('/login');
  expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual([]);
});

test('the product sheet keeps the focus, closes with Escape and gives the focus back', async ({ page }) => {
  await openStore(page);
  const product = page.getByRole('button', { name: /^Café pasado/ });
  await product.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Café pasado' });
  await expect(sheet).toBeVisible();
  for (let tab = 0; tab < 8; tab++) {
    await page.keyboard.press('Tab');
    // Between the last and the first control, the focus is in the browser, never in the page behind
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('dialog'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(product).toBeFocused();
});

test('an order is placed from an insecure origin too', async ({ page, baseURL }) => {
  const origin = `http://barriomarket.test:${new URL(baseURL ?? '').port}`;
  await signIn(page, 'demo-customer', `${origin}/login`);
  await page.getByRole('button', { name: add }).click();
  await goToCheckout(page);
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  await orderButton(page).click();
  await expect(page.getByRole('heading', { name: 'Esperando la confirmación del pago' })).toBeVisible(NEXT_READ);
});

test('an order can be repeated, and it asks before replacing a cart', async ({ page }) => {
  await placeOrder(page);
  await cancelOrder();
  await page.getByRole('button', { name: 'Repetir pedido' }).click();
  await expect(page).toHaveURL('/cliente/carrito');
  await expect(page.getByRole('main')).toContainText('Subtotal$0,70');
  await page.goBack();
  await page.getByRole('button', { name: 'Repetir pedido' }).click();
  const dialog = page.getByRole('dialog', { name: '¿Reemplazar tu carrito?' });
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Repetir pedido' }).click();
  await dialog.getByRole('button', { name: 'Reemplazar' }).click();
  await expect(page).toHaveURL('/cliente/carrito');

  async function cancelOrder() {
    await page.getByRole('button', { name: 'Cancelar pedido' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancelar pedido' }).click();
    await expect(page.getByText('Pedido cancelado')).toBeVisible(NEXT_READ);
  }
});

test('the tab of the menu follows the section', async ({ page }) => {
  await openStore(page);
  const tab = (name: string) => page.getByRole('navigation', { name: 'Secciones del menú' }).getByRole('link', { name });
  await expect(tab('Panes')).toHaveAttribute('aria-current', 'true');
  await tab('Combos').click();
  await expect(tab('Combos')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('heading', { level: 2, name: 'Combos' })).toBeInViewport();
  await expect(tab('Panes')).not.toHaveAttribute('aria-current');
});
