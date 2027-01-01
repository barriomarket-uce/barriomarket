import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { advance, cancelButton, changeCatalog, goToCheckout, isPhone, leavePayment, NEXT_READ, openStore, orderButton, orderToPay, payButton, writeCard } from './customer';
import { expect, signIn, test } from './fixtures';
import { expectSoon, LONELY_OWNER, openBoard, orderIn, panelOf, placeWithoutCouriers, showColumn } from './merchant';

/** The serious problems of the screen, which also has to fit in the width of the window. */
async function seriousProblems(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'pixels out of the screen').toBeLessThanOrEqual(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter(({ impact }) => impact === 'serious' || impact === 'critical')
    .map(({ id, nodes }) => ({ id, nodes: nodes.map(({ html, failureSummary }) => `${html} ${failureSummary}`) }));
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test('/login, also with an error', async ({ page }) => {
      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'Hola de nuevo' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await signIn(page, 'nobody');
      await expect(page.getByText('Usuario o contraseña incorrectos.')).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });

    test('board, panel, dialog and history of the store, and /acceso-denegado', async ({ page }) => {
      test.setTimeout(60_000);
      const [failed, fresh] = [await placeWithoutCouriers(), await placeWithoutCouriers()];
      await advance(failed, 'pay', 'accept', 'ready');
      await openBoard(page, LONELY_OWNER);
      await advance(fresh, 'pay');
      await expectSoon(orderIn(page, fresh).getByRole('button', { name: 'Aceptar' }));
      expect(await seriousProblems(page)).toEqual([]);
      await showColumn(page, 'Listos');
      await expectSoon(orderIn(page, failed).getByText('Sin repartidor disponible'));
      expect(await seriousProblems(page)).toEqual([]);
      await showColumn(page, 'Nuevos');
      await orderIn(page, fresh).getByRole('button', { name: /^Ver pedido/ }).click();
      await expect(panelOf(page, fresh)).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await panelOf(page, fresh).getByRole('button', { name: 'Rechazar' }).click();
      for (const reason of ['Sin stock de un producto', 'Otro']) {
        await page.getByRole('radio', { name: reason }).check();
        expect(await seriousProblems(page)).toEqual([]);
      }
      await page.goto(`/comercio?id=${failed}`);
      await expect(panelOf(page, failed).getByText(/La búsqueda terminó/)).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.goto('/comercio/historial');
      await expect(orderIn(page, fresh)).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.goto('/cliente');
      await expect(page.getByText('Acceso denegado', { exact: true })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });

    test('products of the store: every state, its dialog and its warnings', async ({ page }) => {
      const stock = (sku: string, available: number, soldOut = false) => ({ sku, onHand: available + 2, reserved: 2, available, soldOut, updatedAt: '2027-01-01T12:00:00Z' });
      let status = 200;
      await page.route('**/api/v1/inventory', (route) =>
        route.fulfill({ status, json: { items: [stock('SKU-PAN-YUCA', 12), stock('SKU-PAN-AGUA', 0), stock('SKU-PAN-INTEGRAL', 4, true), stock('SKU-CAFE', 3)] } }),
      );
      await page.route('**/api/v1/inventory/*', (route) =>
        route.fulfill({ status: 409, contentType: 'application/problem+json', body: '{"status":409,"code":"STOCK_CHANGED","available":9}' }),
      );
      await changeCatalog(page, '/la-espiga/menu', ({ categories }) => {
        for (const { products } of categories) for (const product of products) if (product.sku === 'SKU-CAFE') product.available = false;
      });
      await openBoard(page);
      await page.getByRole('link', { name: 'Productos' }).click();
      for (const text of ['12 disponibles', 'Sin unidades', /lo marcó la tienda/, /Se cambia en Strapi, no aquí$/, /^Sin stock registrado/]) {
        await expect(page.getByText(text).first()).toBeVisible();
      }
      expect(await seriousProblems(page)).toEqual([]);
      await page.locator('[data-product=SKU-PAN-INTEGRAL]').getByRole('button', { name: /^Ajustar/ }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText(/^Sigue marcado como agotado/)).toBeVisible();
      await dialog.getByLabel('Unidades disponibles para vender').fill('20');
      await dialog.getByRole('button', { name: 'Guardar' }).click();
      await expect(dialog.getByRole('alert')).toContainText('ahora hay 9 (antes 4)');
      expect(await seriousProblems(page)).toEqual([]);
      await dialog.getByRole('button', { name: 'Volver' }).click();
      status = 503;
      await page.reload();
      await expect(page.getByText('No pudimos cargar el stock.')).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });

    test('few units, sold out and a cart with more than what is left', async ({ page }) => {
      await page.route('**/api/v1/inventory/stores/*/availability', (route) => route.fulfill({ json: { items: [{ sku: 'SKU-PAN-YUCA', unitsLeft: 2 }, { sku: 'SKU-CAFE' }] } }));
      await openStore(page);
      await expect(page.getByText('Quedan 2')).toBeVisible();
      await expect(page.getByText('Agotado').first()).toBeVisible();
      for (let taps = 0; taps < 2; taps++) await page.getByRole('button', { name: 'Agregar Pan de yuca' }).click();
      expect(await seriousProblems(page)).toEqual([]);
      await page.unroute('**/api/v1/inventory/stores/*/availability');
      await page.route('**/api/v1/inventory/stores/*/availability', (route) => route.fulfill({ json: { items: [{ sku: 'SKU-PAN-YUCA', unitsLeft: 1 }] } }));
      for (const path of ['/cliente/carrito', '/cliente/confirmar']) {
        await page.goto(path);
        await expect(page.getByText(/^Solo queda 1 de Pan de yuca y pediste 2/)).toBeVisible();
        expect(await seriousProblems(page)).toEqual([]);
      }
    });

    test('store with products in the cart, product sheet, cart and checkout', async ({ page }) => {
      await openStore(page);
      await page.getByRole('button', { name: 'Agregar Pan de yuca' }).click();
      await expect(page.getByRole('link', { name: isPhone(page) ? /Ver carrito/ : /^Ir a pagar/ })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.getByRole('button', { name: /^Café pasado/ }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.keyboard.press('Escape');
      await page.goto('/cliente/carrito');
      await page.getByRole('button', { name: 'Vaciar' }).click();
      await expect(page.getByRole('heading', { name: 'Tu carrito está vacío' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.getByRole('button', { name: 'Deshacer' }).click();
      await expect(page.getByRole('link', { name: /^Ir a pagar/ })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.goto('/cliente/tienda?tienda=la-espiga');
      await goToCheckout(page);
      await page.route('**/api/v1/orders', (route) => route.abort());
      await orderButton(page).click();
      await expect(page.getByRole('button', { name: 'Volver a intentar' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });

    test('stores, closed store, sold-out product, change of store and a cart that cannot be paid', async ({ page }) => {
      await signIn(page, 'demo-customer');
      await expect(page.getByRole('link', { name: /Tienda de prueba: siempre cerrada/ })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.goto('/cliente/tienda?tienda=e2e-closed');
      await expect(page.getByText(/La tienda está cerrada/)).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.getByRole('button', { name: /^Pan de prueba/ }).click();
      await expect(page.getByRole('button', { name: 'Tienda cerrada' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.goto('/cliente/tienda?tienda=no-existe');
      await expect(page.getByRole('heading', { name: 'No encontramos esta tienda' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);

      await page.goto('/cliente/tienda?tienda=la-espiga');
      await page.getByRole('button', { name: 'Agregar Pan de yuca' }).click();
      await page.goto('/cliente/tienda?tienda=el-vecino');
      await page.getByRole('button', { name: 'Agregar Leche entera' }).click();
      await expect(page.getByRole('dialog', { name: '¿Empezar un carrito nuevo?' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.getByRole('button', { name: 'Cancelar' }).click();

      await changeCatalog(page, '/la-espiga/menu', ({ store, categories }) => {
        store.open = false;
        for (const { products } of categories) for (const product of products) product.available = false;
      });
      await page.goto('/cliente/tienda?tienda=la-espiga');
      await expect(page.getByText('Agotado').first()).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.goto('/cliente/carrito');
      await expect(page.getByText(/La tienda no tiene ahora: Pan de yuca/)).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.goto('/cliente/confirmar');
      await expect(page.getByText('No disponible')).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });

    test('order, cancel dialog, detail and history', async ({ page }) => {
      await openStore(page);
      await page.getByRole('button', { name: 'Agregar Pan de yuca' }).click();
      await goToCheckout(page);
      await orderButton(page).click();
      await leavePayment(page);
      expect(await seriousProblems(page)).toEqual([]);
      await cancelButton(page).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Tarda mucho' }).click();
      expect(await seriousProblems(page)).toEqual([]);
      await page.getByRole('dialog').getByRole('button', { name: 'Volver' }).click();
      const id = new URL(page.url()).searchParams.get('id') ?? '';
      await advance(id, 'pay', ['reject', 'Se nos acabó el pan']);
      await expect(page.getByText('La tienda rechazó tu pedido')).toBeVisible(NEXT_READ);
      expect(await seriousProblems(page)).toEqual([]);
      await page.getByRole('link', { name: 'Volver' }).click();
      await expect(page.getByRole('region', { name: 'Anteriores' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });

    test('payment: empty, with errors, declined, in process, without an answer and closed', async ({ page }) => {
      const id = await orderToPay(page);
      await expect(page.getByRole('timer')).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await payButton(page).click();
      await expect(page.getByRole('main').getByRole('alert')).toHaveCount(3);
      expect(await seriousProblems(page)).toEqual([]);
      await writeCard(page, { number: '4000000000000002' });
      await payButton(page).click();
      await expect(page.getByText(/^Tu tarjeta fue rechazada/)).toBeVisible(NEXT_READ);
      expect(await seriousProblems(page)).toEqual([]);
      // The states that end by themselves are held here
      await page.route(`**/api/v1/payments/${id}`, (route) => route.fulfill({ json: { paymentId: 'x', code: 'PAYMENT_IN_PROGRESS' } }));
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Estamos confirmando tu pago' })).toBeVisible(NEXT_READ);
      expect(await seriousProblems(page)).toEqual([]);
      await page.unroute(`**/api/v1/payments/${id}`);
      await page.reload();
      await expect(payButton(page)).toBeVisible(NEXT_READ);
      await page.route('**/api/v1/payments', (route) => route.abort());
      await writeCard(page, { number: '4242424242424242' });
      await payButton(page).click();
      await expect(page.getByRole('heading', { name: 'No sabemos si se cobró' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.unroute('**/api/v1/payments');
      await page.goto(`/cliente/pedido?id=${id}`);
      await cancelButton(page).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Cancelar pedido' }).click();
      await expect(page.getByText('No se cobró nada.')).toBeVisible(NEXT_READ);
      await page.goto(`/cliente/pago?id=${id}`);
      await expect(page.getByRole('heading', { name: 'Este pedido se canceló' })).toBeVisible(NEXT_READ);
      expect(await seriousProblems(page)).toEqual([]);
    });

    test('SHR-01 and SHR-07', async ({ page }) => {
      let fail: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (fail = resolve));
      await page.route('**/api/v1/config', async (route) => {
        await held;
        await route.abort();
      });
      await page.goto('/');
      await expect(page.getByText('Conectando con tu barrio…')).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      fail();
      await expect(page.getByRole('heading', { name: 'Sin conexión' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });
  });
}

test('the sign-in works with the keyboard alone', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Hola de nuevo' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Usuario o correo')).toBeFocused();
  await page.keyboard.type('demo-customer');
  await page.keyboard.press('Tab');
  await page.keyboard.type(process.env.DEMO_PASSWORD ?? 'barrio-local-1');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Mostrar contraseña' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/cliente');
});
