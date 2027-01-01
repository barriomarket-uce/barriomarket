import type { Page } from '@playwright/test';
import { cancelButton, charges, isPhone, NEXT_READ, orderToPay, payButton, placeOrder, writeCard } from './customer';
import { expect, signIn, test } from './fixtures';

const APPROVED = '4242424242424242';
const DECLINED = '4000000000000002';
/** Charges, and the gateway never answers: payment-service finds the charge a few seconds later */
const NO_ANSWER = '4000000000000119';
/** Well formed, and not one of the test cards */
const REAL = '4111111111111111';
const RESOLVED = { timeout: 45_000 };

const number = (page: Page) => page.getByLabel('Número de tarjeta de prueba');
/** Next.js has one of its own, outside the screen */
const alerts = (page: Page) => page.getByRole('main').getByRole('alert');
/** In the order of the screen: number, month, year and CVC */
const written = (page: Page) =>
  page.getByRole('group', { name: 'Tarjeta' }).locator('input, select').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value));
const isPaid = (page: Page) => expect(page.getByRole('heading', { name: 'Esperando que la tienda acepte' })).toBeVisible(NEXT_READ);

/** What these tests check does not depend on the size of the screen. */
const onlyOnce = () => test.skip(({ viewport }) => (viewport?.width ?? 0) >= 1024, 'the same in every size');

test('a customer pays on the screen, and the order follows by itself', async ({ page }) => {
  const sent = charges(page);
  const id = await orderToPay(page);
  await expect(page.getByText('Pago simulado: solo valen tarjetas de prueba. No escribas una tarjeta real.')).toBeVisible();
  if (isPhone(page)) {
    // The button stays at the bottom, where the other screens have the navigation. On a desktop it is after the form
    await expect(page.getByRole('navigation', { name: 'Principal' })).toBeHidden();
    await expect(payButton(page)).toBeInViewport({ ratio: 1 });
  }
  await expect(page.getByRole('timer')).toHaveText(/Te quedan 1[45]:\d\d para pagar\./);
  await writeCard(page, { number: APPROVED });
  expect(await written(page)).toEqual(['4242424242424242', '11', '2039', '739']);
  await payButton(page).click();
  await expect(page).toHaveURL(`/cliente/pedido?id=${id}`, NEXT_READ);
  await isPaid(page);
  expect(sent).toHaveLength(1);
  // Nothing leads back to pay it again
  await page.goBack();
  await expect(payButton(page)).toHaveCount(0);
  await page.goto(`/cliente/pago?id=${id}`);
  await expect(page).toHaveURL(`/cliente/pedido?id=${id}`, NEXT_READ);
  expect(sent).toHaveLength(1);
});

test('the card is in the body of its request and nowhere else', async ({ page, context }) => {
  const secrets = [APPROVED, '4242 4242 4242 4242', '11/39', '2039', '"739"'];
  const seen: string[] = [];
  page.on('console', (message) => seen.push(message.text()));
  page.on('request', (request) => {
    seen.push(request.url(), JSON.stringify(request.headers()));
    if (new URL(request.url()).pathname !== '/api/v1/payments') seen.push(request.postData() ?? '');
  });
  page.on('framenavigated', (frame) => seen.push(frame.url()));
  const sent = charges(page);
  await orderToPay(page);
  await writeCard(page, { number: APPROVED });
  const inPage = () =>
    page.evaluate(async () => {
      const databases = await indexedDB.databases();
      const caches = 'caches' in window ? await window.caches.keys() : [];
      return JSON.stringify([{ ...localStorage }, { ...sessionStorage }, databases, caches, document.cookie, location.href, history.state, window.name]);
    });
  // What is chosen in a list is not marked in it
  const attributes = () => page.locator('input, option[selected]').evaluateAll((inputs) => inputs.map((input) => input.outerHTML).join());
  seen.push(await inPage(), await attributes());
  await payButton(page).click();
  await isPaid(page);
  seen.push(await inPage(), JSON.stringify(await context.storageState()), await page.content());
  expect(sent[0]?.postDataJSON()).toMatchObject({ card: { number: APPROVED, expiry: '11/39', cvc: '739' } });
  for (const secret of secrets) expect(seen.filter((text) => text.includes(secret))).toEqual([]);
});

test('a declined card, and then another one', async ({ page }) => {
  const sent = charges(page);
  await orderToPay(page);
  await writeCard(page, { number: DECLINED });
  await payButton(page).click();
  await expect(alerts(page)).toHaveText('Tu tarjeta fue rechazada. No se cobró nada. Prueba con otra.');
  await expect.poll(() => written(page)).toEqual(['', '', '', '']);
  await page.getByRole('button', { name: 'Usar la que termina en 9995: No tiene fondos' }).click();
  await payButton(page).click();
  await expect(alerts(page)).toHaveText('La tarjeta no tiene fondos suficientes. No se cobró nada. Prueba con otra.');
  await writeCard(page, { number: APPROVED });
  await payButton(page).click();
  await isPaid(page);
  expect(sent).toHaveLength(3);
});

test('a paid order that is cancelled shows its refund', async ({ page }) => {
  await orderToPay(page);
  await writeCard(page, { number: APPROVED });
  await payButton(page).click();
  await isPaid(page);
  await cancelButton(page).click();
  const dialog = page.getByRole('dialog', { name: '¿Cancelar tu pedido?' });
  await expect(dialog).toContainText('Te devolvemos el total: $1,60.');
  await dialog.getByRole('button', { name: 'Cancelar pedido' }).click();
  await expect(page.getByText('Pedido cancelado')).toBeVisible(NEXT_READ);
  await expect(page.getByText('Devolvimos $1,60 a tu tarjeta.')).toBeVisible(RESOLVED);
});

test('a number that is not of a test card goes away when it is pasted, and is never sent', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const sent = charges(page);
  await orderToPay(page);
  for (const text of [REAL, '4111 1111 1111 1111', '4111-1111-1111-1111']) {
    await page.evaluate((copied) => navigator.clipboard.writeText(copied), text);
    await number(page).focus();
    await page.keyboard.press('Control+V');
    await expect(alerts(page)).toHaveText('Esa no es una tarjeta de prueba y la borramos. Usa una de las de la lista.');
    await expect(number(page)).toHaveValue('');
    // And the browser does not bring it back
    await page.keyboard.press('Control+Z');
    await expect(number(page)).toHaveValue('');
    expect(await page.content()).not.toMatch(/4111[ -]?1111/);
  }
  await number(page).pressSequentially(REAL);
  await expect(number(page)).toHaveValue('');
  await payButton(page).click();
  expect(sent).toHaveLength(0);
});

test.describe('one charge', () => {
  onlyOnce();

  test('a card that is charged without an answer is followed to its end, also after a reload', async ({ page }) => {
    test.setTimeout(90_000);
    const sent = charges(page);
    const id = await orderToPay(page);
    await writeCard(page, { number: NO_ANSWER });
    await payButton(page).click();
    await expect(page.getByRole('heading', { name: 'Estamos confirmando tu pago' })).toBeVisible(NEXT_READ);
    await expect(payButton(page)).toHaveCount(0);
    await page.reload();
    await expect(page).toHaveURL(`/cliente/pedido?id=${id}`, RESOLVED);
    await isPaid(page);
    expect(sent).toHaveLength(1);
  });

  test('an answer that is lost: it asks before it lets pay again', async ({ page }) => {
    const sent = charges(page);
    await orderToPay(page);
    await page.route('**/api/v1/payments', async (route) => {
      await route.fetch();
      await route.abort('connectionreset');
    });
    await writeCard(page, { number: APPROVED });
    await payButton(page).click();
    await isPaid(page);
    expect(sent).toHaveLength(1);
  });

  test('a request that never arrives: without network there is no form, and nothing is sent when it comes back', async ({ page }) => {
    test.setTimeout(60_000);
    const sent = charges(page);
    await orderToPay(page);
    await writeCard(page, { number: APPROVED });
    await page.route('**/api/v1/payments', (route) => route.abort('internetdisconnected'));
    await page.route('**/api/v1/payments/*', (route) => (sent.length > 0 ? route.abort('internetdisconnected') : route.continue()));
    await payButton(page).click();
    await expect(page.getByText('Sin conexión. Seguimos comprobando: no pagues otra vez.')).toBeVisible();
    await expect(payButton(page)).toHaveCount(0);
    await page.unrouteAll({ behavior: 'wait' });
    await expect(alerts(page)).toHaveText('No encontramos ningún cobro. Puedes intentar de nuevo.', NEXT_READ);
    await expect(number(page)).toHaveValue('');
    expect(sent).toHaveLength(1);
  });

  test('two tabs, and a double click in the second one', async ({ page, otherPage }) => {
    const id = await orderToPay(page);
    const sent = charges(otherPage);
    await signIn(otherPage, 'demo-customer', `/login?volver=${encodeURIComponent(`/cliente/pago?id=${id}`)}`);
    await expect(payButton(otherPage)).toBeVisible(NEXT_READ);
    await writeCard(otherPage, { number: APPROVED });
    await writeCard(page, { number: APPROVED });
    // Before the other one can read that it is paid
    await payButton(page).click();
    await payButton(otherPage).evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    for (const tab of [page, otherPage]) await isPaid(tab);
    expect(sent.length).toBeLessThanOrEqual(1);
  });

  test('a session that is renewed, or that ends, does not send the card again', async ({ page }) => {
    const sent = charges(page);
    const id = await orderToPay(page);
    await page.route('**/api/v1/payments', (route) => route.fulfill({ status: 401 }));
    await writeCard(page, { number: APPROVED });
    await payButton(page).click();
    await expect(alerts(page)).toHaveText('Tu sesión se renovó y el pago no se hizo. Escribe la tarjeta otra vez.');
    await expect(number(page)).toHaveValue('');
    expect(sent).toHaveLength(1);

    const { cognito } = await (await page.request.get('/api/v1/config')).json();
    await page.route(cognito.endpoint, (route) =>
      route.fulfill({ status: 400, contentType: 'application/x-amz-json-1.1', body: '{"__type":"NotAuthorizedException"}' }),
    );
    await writeCard(page, { number: APPROVED });
    await payButton(page).click();
    await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
    await page.unrouteAll({ behavior: 'wait' });
    await page.getByLabel('Usuario o correo').fill('demo-customer');
    await page.getByLabel('Contraseña', { exact: true }).fill(process.env.DEMO_PASSWORD ?? 'barrio-local-1');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expect(page).toHaveURL(`/cliente/pago?id=${id}`);
    await expect(number(page)).toHaveValue('', NEXT_READ);
    expect(sent).toHaveLength(2);
    await writeCard(page, { number: APPROVED });
    await payButton(page).click();
    await isPaid(page);
    expect(sent).toHaveLength(3);
  });
});

test('it is paid with the keyboard alone, from the order', async ({ page }) => {
  const id = await placeOrder(page);
  await page.getByRole('link', { name: 'Pagar $1,60' }).press('Enter');
  await expect(page).toHaveURL(`/cliente/pago?id=${id}`);
  await expect(payButton(page)).toBeVisible(NEXT_READ);
  await number(page).focus();
  // Without digits: the error of each field, and the focus in the first one
  await page.keyboard.press('Enter');
  await expect(alerts(page)).toHaveCount(3);
  await expect(number(page)).toBeFocused();
  await page.keyboard.type(DECLINED);
  await page.keyboard.press('Tab');
  await page.keyboard.type('11');
  await page.keyboard.press('Tab');
  await page.keyboard.type('2039');
  await page.keyboard.press('Tab');
  await page.keyboard.type('739');
  await page.keyboard.press('Tab');
  await expect(payButton(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/^Tu tarjeta fue rechazada/)).toBeVisible();
  await expect(number(page)).toBeFocused();
  await page.keyboard.type(APPROVED);
  await page.keyboard.press('Tab');
  await page.keyboard.type('11');
  await page.keyboard.press('Tab');
  await page.keyboard.type('2039');
  await page.keyboard.press('Tab');
  await page.keyboard.type('739');
  await page.keyboard.press('Enter');
  await isPaid(page);
  if (isPhone(page)) await expect(page.getByRole('link', { name: 'Volver' })).toBeVisible();
});
