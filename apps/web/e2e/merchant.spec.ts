import type { Page } from '@playwright/test';
import { advance, cancelButton, isPhone, NEXT_READ, placeOrder } from './customer';
import { expect, signIn, test } from './fixtures';
import { actionsSent, expectSoon, listen, LONELY_OWNER, LONELY_STAFF, loseTheAnswer, onlyPaid, openBoard, openPanel, orderIn, panelOf, placeWithoutCouriers, showColumn, shortNumber, untilRead } from './merchant';

test('the store takes an order from the payment to the courier, and the customer sees each change', async ({ page, otherPage: store }) => {
  test.setTimeout(60_000);
  await openBoard(store);
  const id = await placeOrder(page);
  const card = orderIn(store, id);
  await expect(card.getByText(/1 producto|2 productos/)).toBeVisible(NEXT_READ);

  await expect(card.getByRole('button', { name: /pago|Aceptar/ })).toHaveCount(0);

  await advance(id, 'pay');
  await expectSoon(page.getByRole('heading', { name: 'Esperando que la tienda acepte' }));
  await expect(store.getByText(/^(Pedido|\d+ pedidos) por aceptar/)).toBeVisible(NEXT_READ);
  await expect(store).toHaveTitle(/^\(\d+\) Pedidos del comercio/);
  await expect(card.getByText('Total con envío')).toBeVisible();

  await card.getByRole('button', { name: 'Aceptar' }).click();
  await expectSoon(page.getByText('La tienda está preparando tu pedido'));
  await showColumn(store, 'Preparando');
  await card.getByRole('button', { name: 'Listo' }).click();
  await expect(page.getByText(/^(Buscando repartidor…|Un repartidor va a la tienda|Va hacia tu dirección|Entregado)$/).first()).toBeVisible(NEXT_READ);

  // With the simulator it can be on the board for a few seconds only, but its date stays
  await store.goto(`/comercio?id=${id}`);
  const moments = panelOf(store, id).getByRole('listitem');
  for (const moment of ['Pago confirmado', 'La tienda aceptó', 'Listo para retirar', 'Repartidor asignado']) {
    await expect(moments.filter({ hasText: moment })).toContainText(/\d\d:\d\d/, { timeout: 20_000 });
  }
});

test('staff rejects with a reason that the customer reads, and may not cancel', async ({ page, otherPage: store }) => {
  const id = await placeOrder(page);
  const panel = await openPanel(store, id, 'demo-staff');
  await expectSoon(panel.getByText('Esperando el pago del cliente'));
  await expect(panel.getByRole('button', { name: /pago|Cancelar/ })).toHaveCount(0);

  await advance(id, 'pay');
  await expectSoon(panel.getByRole('button', { name: 'Rechazar' }));
  await expect(panel.getByRole('button', { name: /pago|Cancelar/ })).toHaveCount(0);
  if (isPhone(store)) await panel.getByRole('button', { name: 'Rechazar' }).click();
  else await store.keyboard.press('r');
  const dialog = store.getByRole('dialog', { name: `¿Rechazar el pedido ${shortNumber(id)}?` });
  await dialog.getByRole('radio', { name: 'Sin stock de un producto' }).check();
  await expect(dialog.getByRole('checkbox', { name: 'Pan de yuca' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Rechazar pedido' }).click();
  await expectSoon(panel.getByText('Pedido rechazado: Sin stock de Pan de yuca'));
  await expect(dialog).toHaveCount(0);
  await expectSoon(page.getByText('La tienda rechazó tu pedido: Sin stock de Pan de yuca'));
});

test('the customer cancels while the store has the order open: 409 with its message', async ({ page, otherPage: store }) => {
  const id = await placeOrder(page);
  await advance(id, 'pay');
  const panel = await openPanel(store, id);
  await expectSoon(panel.getByRole('button', { name: 'Aceptar' }));

  // The store does not learn of the cancellation by its own reads until the 409 arrives
  let release: () => void = () => undefined;
  const refused = new Promise<void>((resolve) => (release = resolve));
  await store.route(`**/api/v1/orders/${id}`, async (route) => {
    await refused;
    await route.continue().catch(() => undefined);
  });
  await cancelButton(page).click();
  const asking = page.getByRole('dialog');
  await asking.getByRole('button', { name: 'Tarda mucho' }).click();
  await asking.getByRole('button', { name: 'Cancelar pedido' }).click();
  await expectSoon(page.getByText('Pedido cancelado: Tarda mucho'));

  const answer = store.waitForResponse((response) => response.url().endsWith('/acceptance'));
  await panel.getByRole('button', { name: 'Aceptar' }).click();
  expect((await answer).status()).toBe(409);
  release();
  await expectSoon(panel.getByText('El pedido se canceló mientras lo atendías: Tarda mucho'));
  await expect(panel.getByRole('button', { name: 'Aceptar' })).toHaveCount(0);
});

test('without a courier: the search is over, staff reads who can cancel, and the owner cancels', async ({ page, otherPage: staff }) => {
  const id = await placeWithoutCouriers();
  await advance(id, 'pay', 'accept', 'ready');
  const panelOfStaff = await openPanel(staff, id, LONELY_STAFF);
  await expectSoon(panelOfStaff.getByText('Sin repartidor disponible. La búsqueda terminó y no se repite. El dueño del comercio puede cancelar el pedido.'));
  await expect(panelOfStaff.getByRole('button', { name: 'Cancelar pedido' })).toHaveCount(0);

  await openBoard(page, LONELY_OWNER);
  await showColumn(page, 'Listos');
  await expectSoon(orderIn(page, id).getByText('Sin repartidor disponible'));
  await orderIn(page, id).getByRole('button', { name: `Ver pedido ${shortNumber(id)}` }).click();
  const panel = panelOf(page, id);
  await expect(panel.getByText('Sin repartidor disponible. La búsqueda terminó y no se repite. Puedes cancelar el pedido.')).toBeVisible();
  await panel.getByRole('button', { name: 'Cancelar pedido' }).click();
  const dialog = page.getByRole('dialog', { name: `¿Cancelar el pedido ${shortNumber(id)}?` });
  await dialog.getByRole('radio', { name: 'Sin repartidor disponible' }).check();
  await dialog.getByRole('button', { name: 'Cancelar pedido' }).click();
  await expectSoon(panel.getByText('Pedido cancelado: Sin repartidor disponible'));
  await expectSoon(panelOfStaff.getByText('Pedido cancelado: Sin repartidor disponible'));
});

test('without a courier, the customer reads that the store decides', async ({ page }) => {
  const id = await placeWithoutCouriers();
  await advance(id, 'pay', 'accept', 'ready');
  await signIn(page, 'demo-customer', `/login?volver=${encodeURIComponent(`/cliente/pedido?id=${id}`)}`);
  await expectSoon(page.getByText('No encontramos un repartidor para tu pedido. La tienda decidirá qué hacer con él.'));
});

test('to cancel: 503 lets the owner repeat it, and "Trip already started" does not', async ({ page }) => {
  const id = await placeWithoutCouriers();
  await advance(id, 'pay', 'accept', 'ready');
  const panel = await openPanel(page, id);
  const problem = (status: number, title: string, headers = {}, code?: string) => ({
    status,
    contentType: 'application/problem+json',
    headers,
    body: JSON.stringify({ title, status, code }),
  });
  const answers = [problem(503, 'Dispatch unavailable', { 'Retry-After': '2' }, 'DISPATCH_UNAVAILABLE'), problem(409, 'Trip already started')];
  await page.route('**/cancellation', (route) => route.fulfill(answers.shift()));

  await panel.getByRole('button', { name: 'Cancelar pedido' }).click();
  const dialog = page.getByRole('dialog', { name: /^¿Cancelar/ });
  await dialog.getByRole('radio', { name: 'Otro' }).check();
  await dialog.getByRole('textbox', { name: 'Motivo' }).fill('Se fue la luz');
  const confirm = dialog.getByRole('button', { name: 'Cancelar pedido' });
  await confirm.click();
  await expect(dialog.getByRole('alert')).toContainText('El pedido no cambió.');
  await expect(confirm).toBeDisabled();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog.getByRole('alert')).toHaveText('El repartidor ya retiró este pedido y no se puede cancelar.');
  await expect(confirm).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await expect(panel.getByRole('alert')).toHaveText('El repartidor ya retiró este pedido y no se puede cancelar.');
  await expect(panel.getByRole('button', { name: 'Cancelar pedido' })).toHaveCount(0);
});

test('a change that was stored although its answer is a 503: the store reads it, and nothing is sent twice', async ({ page }) => {
  const id = await placeWithoutCouriers();
  await advance(id, 'pay');
  await openBoard(page, LONELY_OWNER);
  const sent = actionsSent(page, 'acceptance');
  await loseTheAnswer(page, 'acceptance', { stored: true });
  await orderIn(page, id).getByRole('button', { name: 'Aceptar' }).click();
  await showColumn(page, 'Preparando');
  await expectSoon(orderIn(page, id).getByRole('button', { name: 'Listo' }));
  await expect(orderIn(page, id).getByRole('button', { name: 'Listo' })).toBeEnabled();
  await expect(page.getByText(/^No pudimos aceptar el pedido/)).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test('a cancellation that nobody confirmed, and the order is still active: it asks to repeat it, and that ends it', async ({ page }) => {
  const id = await placeWithoutCouriers();
  await advance(id, 'pay', 'accept', 'ready');
  const panel = await openPanel(page, id);
  // The reason is offered only when the search is over
  await expectSoon(panel.getByText(/^Sin repartidor disponible/));
  const sent = actionsSent(page, 'cancellation');
  await loseTheAnswer(page, 'cancellation', { stored: false });
  await panel.getByRole('button', { name: 'Cancelar pedido' }).click();
  const dialog = page.getByRole('dialog', { name: /^¿Cancelar/ });
  await dialog.getByRole('radio', { name: 'Sin repartidor disponible' }).check();
  const confirm = dialog.getByRole('button', { name: 'Cancelar pedido' });
  await confirm.click();
  await expectSoon(dialog.getByText('No pudimos cancelar el pedido. No tuvimos confirmación y sigue activo. Vuelve a cancelarlo para completar la cancelación.'));
  expect(sent).toHaveLength(1);
  await page.unroute('**/cancellation');
  await confirm.click();
  await expectSoon(panel.getByText('Pedido cancelado: Sin repartidor disponible'));
  expect(sent).toHaveLength(2);
});

test('a double click on "Aceptar" sends one request', async ({ page }) => {
  const id = await placeWithoutCouriers();
  await advance(id, 'pay');
  await openBoard(page, LONELY_OWNER);
  const sent = actionsSent(page, 'acceptance');
  await orderIn(page, id).getByRole('button', { name: 'Aceptar' }).dblclick();
  await showColumn(page, 'Preparando');
  await expectSoon(orderIn(page, id).getByRole('button', { name: 'Listo' }));
  expect(sent).toHaveLength(1);
});

test('the panel is in the address: a reload keeps it and Back closes it', async ({ page }) => {
  const id = await placeWithoutCouriers();
  await openBoard(page, LONELY_OWNER);
  await orderIn(page, id).getByRole('button', { name: `Ver pedido ${shortNumber(id)}` }).click();
  await expect(page).toHaveURL(`/comercio?id=${id}`);
  await page.reload();
  await expect(panelOf(page, id).getByText('Esperando el pago del cliente')).toBeVisible();
  await page.goBack();
  await expect(panelOf(page, id)).toHaveCount(0);
  await expect(page).toHaveURL('/comercio');
  await orderIn(page, id).getByRole('button', { name: `Ver pedido ${shortNumber(id)}` }).click();
  await expect(panelOf(page, id)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panelOf(page, id)).toHaveCount(0);
  await expect(page).toHaveURL('/comercio');
});

/** Playwright counts as a gesture, so the browser never blocks its pages: the sound starts as in a page that it does. */
const blockSound = (page: Page) =>
  page.addInitScript(() => {
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor() {
        super();
        void this.suspend();
      }
    };
  });
const blockedNote = (page: Page) => page.getByText('El navegador no deja sonar la alerta hasta que hagas clic en esta página.');

test('an order that is paid in its panel is silent there, and rings every 10 s once the panel closes', async ({ page }) => {
  test.setTimeout(60_000);
  const id = await placeWithoutCouriers();
  await untilRead([id], 'CREATED');
  const stopFilter = await onlyPaid(page, id);
  const sounds = await listen(page);
  const panel = await openPanel(page, id);
  await advance(id, 'pay');
  await expectSoon(panel.getByRole('button', { name: 'Aceptar' }));
  // Two whole reads of the board with the order paid
  for (let read = 0; read < 2; read++) await page.waitForResponse(/status=ASSIGNED/);
  expect(await sounds()).toEqual([]);

  await panel.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.getByText(`Pedido por aceptar ${shortNumber(id)}`)).toBeVisible();
  await expect.poll(async () => (await sounds()).length, { timeout: 3_000 }).toBe(1);
  await expect.poll(async () => (await sounds()).length, { timeout: 12_000 }).toBe(2);
  const [first = 0, second = 0] = await sounds();
  expect(second - first).toBeGreaterThan(9_500);
  await stopFilter();
});

test('an order that was already paid rings after a reload, as soon as the browser allows it', async ({ page }) => {
  test.setTimeout(60_000);
  const id = await placeWithoutCouriers();
  await advance(id, 'pay');
  await untilRead([id], 'PAID');
  await openBoard(page, LONELY_OWNER);
  const stopFilter = await onlyPaid(page, id);
  const sounds = await listen(page);
  await blockSound(page);
  await page.reload();
  await expect(page.getByText(`Pedido por aceptar ${shortNumber(id)}`)).toBeVisible();
  await expect(blockedNote(page)).toBeVisible();
  expect(await sounds()).toEqual([]);
  await page.getByRole('heading', { level: 1, name: 'Pedidos' }).click();
  await expect(blockedNote(page)).toHaveCount(0);
  await expect.poll(async () => (await sounds()).length, { timeout: 11_000 }).toBe(1);
  await stopFilter();
});

test('the sound says that it waits for a gesture, and the switch is remembered', async ({ page }) => {
  await openBoard(page);
  await blockSound(page);
  await page.reload();
  const blocked = blockedNote(page);
  await expect(blocked).toBeVisible();
  await page.getByRole('heading', { level: 1, name: 'Pedidos' }).click();
  await expect(blocked).toHaveCount(0);
  const sound = page.getByRole('switch', { name: 'Alerta sonora' });
  await expect(sound).toBeChecked();
  await sound.click();
  await page.reload();
  await expect(sound).not.toBeChecked();
  await expect(blocked).toHaveCount(0);
});

test('history: "Ver más", filters and reload', async ({ page }) => {
  test.setTimeout(60_000);
  // More than a page. The first one is the oldest
  const oldest = await placeWithoutCouriers();
  const rejected = await placeWithoutCouriers();
  const newer = await Promise.all(Array.from({ length: 20 }, placeWithoutCouriers));
  await advance(rejected, 'pay', ['reject', 'Mucha demanda']);
  await untilRead([oldest, ...newer], 'CREATED');
  await untilRead([rejected], 'REJECTED');

  await signIn(page, LONELY_OWNER);
  await page.getByRole('link', { name: 'Historial' }).click();
  await expect(page).toHaveURL('/comercio/historial');
  await page.getByRole('button', { name: 'Hoy' }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(orderIn(page, oldest)).toHaveCount(0);
  // The other tests place orders too
  await expect(async () => {
    await page.getByRole('button', { name: 'Ver más' }).click({ timeout: 2_000 });
    await expect(orderIn(page, oldest)).toBeVisible({ timeout: 2_000 });
  }).toPass();

  await page.getByRole('button', { name: 'Rechazados' }).click();
  await expect(orderIn(page, rejected)).toContainText('Rechazado');
  await expect(orderIn(page, oldest)).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL('/comercio/historial?rango=hoy&estado=REJECTED');
  await expect(page.getByRole('button', { name: 'Rechazados' })).toHaveAttribute('aria-pressed', 'true');
  await orderIn(page, rejected).getByRole('button').click();
  await expect(panelOf(page, rejected).getByText('Pedido rechazado: Mucha demanda')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/comercio/historial?rango=hoy&estado=REJECTED');
  await page.getByRole('button', { name: 'Cancelados' }).click();
  await expect(orderIn(page, rejected)).toHaveCount(0);
});

test('a customer does not enter the history of the store', async ({ page }) => {
  await signIn(page, 'demo-customer');
  await expect(page).toHaveURL('/cliente');
  await page.goto('/comercio/historial');
  await expect(page).toHaveURL('/acceso-denegado');
});
