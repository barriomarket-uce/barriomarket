import { advance, cancelButton, findInOrders, NEXT_READ, openStore, orderOfAnotherCustomer, placeOrder, unpaid } from './customer';
import { expect, test } from './fixtures';
import { actionsSent, loseTheAnswer } from './merchant';

test('the store confirms the payment and accepts, and the screen changes by itself', async ({ page }) => {
  const id = await placeOrder(page);
  await expect(cancelButton(page)).toBeVisible();
  await advance(id, 'pay');
  await expect(page.getByRole('heading', { name: 'Esperando que la tienda acepte' })).toBeVisible(NEXT_READ);
  await advance(id, 'accept');
  await expect(page.getByText('La tienda está preparando tu pedido')).toBeVisible(NEXT_READ);
  await expect(page.getByText('Preparando', { exact: true })).toBeVisible();
  await expect(cancelButton(page)).toHaveCount(0);
  await expect(page.locator('[aria-live=polite]').getByText('Tu pedido cambió: Preparando')).toHaveCount(1);
  await page.getByRole('link', { name: 'Ver detalle del pedido' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'La tienda aceptó' })).toBeVisible();
});

test('a customer cancels an order and finds it in "Anteriores"', async ({ page }) => {
  const id = await placeOrder(page);
  await cancelButton(page).click();
  const dialog = page.getByRole('dialog', { name: '¿Cancelar tu pedido?' });
  await dialog.getByRole('button', { name: 'Me equivoqué' }).click();
  await dialog.getByRole('button', { name: 'Cancelar pedido' }).click();
  await expect(page.getByText('Pedido cancelado: Me equivoqué')).toBeVisible(NEXT_READ);
  await page.getByRole('link', { name: 'Volver' }).click();
  await findInOrders(page, id);
  await expect(page.getByRole('region', { name: 'Anteriores' }).getByRole('listitem').filter({ hasText: `#${id.slice(0, 8)}` })).toContainText('Cancelado');
});

test('a cancellation that was stored although its answer is a 503: the order says so, and nobody blames the store', async ({ page }) => {
  await placeOrder(page);
  const sent = actionsSent(page, 'cancellation');
  await loseTheAnswer(page, 'cancellation', { stored: true });
  await cancelButton(page).click();
  const dialog = page.getByRole('dialog', { name: '¿Cancelar tu pedido?' });
  await dialog.getByRole('button', { name: 'Tarda mucho' }).click();
  await dialog.getByRole('button', { name: 'Cancelar pedido' }).click();
  await expect(page.getByText('Pedido cancelado: Tarda mucho')).toBeVisible(NEXT_READ);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('La tienda ya aceptó tu pedido y no se puede cancelar.')).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test('the store rejects, and the customer reads the reason', async ({ page }) => {
  const id = await placeOrder(page);
  await advance(id, 'pay', ['reject', 'Se nos acabó la harina']);
  await expect(page.getByText('La tienda rechazó tu pedido: Se nos acabó la harina')).toBeVisible(NEXT_READ);
  await expect(page.getByText('Rechazado', { exact: true }).first()).toBeVisible();
});

test('the store accepts while the cancel dialog is open: 409 with its message', async ({ page }) => {
  const id = await placeOrder(page);
  await advance(id, 'pay');
  await expect(page.getByRole('heading', { name: 'Esperando que la tienda acepte' })).toBeVisible(NEXT_READ);
  await cancelButton(page).click();
  const dialog = page.getByRole('dialog', { name: '¿Cancelar tu pedido?' });

  // The page does not learn of the acceptance by its own reads until the 409 arrives
  let release: () => void = () => undefined;
  const refused = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/v1/orders/${id}`, async (route) => {
    await refused;
    await route.continue().catch(() => undefined);
  });
  await advance(id, 'accept');
  const answer = page.waitForResponse((response) => response.url().endsWith('/cancellation'));
  await dialog.getByRole('button', { name: 'Cancelar pedido' }).click();
  expect((await answer).status()).toBe(409);
  release();
  await expect(dialog.getByText('La tienda ya aceptó tu pedido y no se puede cancelar.')).toBeVisible(NEXT_READ);
  await expect(dialog.getByRole('button', { name: 'Cancelar pedido' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await expect(page.getByText('Preparando', { exact: true })).toBeVisible();
});

test('a reload keeps the order', async ({ page }) => {
  const id = await placeOrder(page);
  await page.reload();
  await expect(page).toHaveURL(`/cliente/pedido?id=${id}`);
  await expect(unpaid(page)).toBeVisible(NEXT_READ);
});

test('an id that is not one, or the order of another customer, is not found', async ({ page }) => {
  await openStore(page);
  const notFound = page.getByRole('heading', { name: 'No encontramos este pedido' });
  const reads: string[] = [];
  page.on('request', (request) => request.url().includes('/api/v1/orders/') && reads.push(request.url()));
  for (const id of ['7', '../tenants']) {
    await page.goto(`/cliente/pedido?id=${encodeURIComponent(id)}`);
    await expect(notFound).toBeVisible();
  }
  expect(reads).toEqual([]);
  await page.goto(`/cliente/pedido?id=${await orderOfAnotherCustomer(page)}`);
  await expect(notFound).toBeVisible(NEXT_READ);
  await page.getByRole('link', { name: 'Ver mis pedidos' }).click();
  await expect(page).toHaveURL('/cliente/pedidos');
});
