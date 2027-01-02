import type { Locator, Page, Request } from '@playwright/test';
import { signIn as tokenOf } from '../scripts/order.mjs';
import { isPhone, NEXT_READ, ownerOf, placeIn, SERVER } from './customer';
import { expect, signIn } from './fixtures';

/** Of the store of placeWithoutCouriers */
export const LONELY_OWNER = 'owner-e2e-no-couriers';
export const LONELY_STAFF = 'staff-e2e-no-couriers';

type StoreUser = ReturnType<typeof ownerOf> | 'demo-staff' | 'staff-e2e-stock' | typeof LONELY_STAFF;
type Column = 'Nuevos' | 'Preparando' | 'Listos';

export const shortNumber = (id: string) => `#${id.slice(0, 8)}`;

export async function openBoard(page: Page, user: StoreUser = 'demo-owner'): Promise<void> {
  await signIn(page, user);
  await expect(page.getByRole('heading', { level: 1, name: 'Pedidos' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Nuevos' })).toBeVisible();
}

/** Goes to the address of the order, as a link would do. */
export async function openPanel(page: Page, id: string, user: StoreUser = ownerOf(id)): Promise<Locator> {
  await signIn(page, user, `/login?volver=${encodeURIComponent(`/comercio?id=${id}`)}`);
  return panelOf(page, id);
}

export const panelOf = (page: Page, id: string) => page.getByRole('dialog', { name: `Pedido ${shortNumber(id)}` });

/**
 * The 503 of a change that nobody confirmed, which has no code. With stored, the change reaches the service before: the
 * answer is the only thing that is lost.
 */
export async function loseTheAnswer(page: Page, action: string, { stored }: { stored: boolean }): Promise<void> {
  await page.route(`**/${action}`, async (route) => {
    if (stored) expect((await route.fetch()).status()).toBe(204);
    await route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      headers: { 'Retry-After': '2' },
      body: JSON.stringify({ title: 'Not confirmed', status: 503 }),
    });
  });
}

/** The order in the board or in the history. The store is shared by every test, so each one looks for its own. */
export const orderIn = (page: Page, id: string) => page.locator(`[data-order="${id}"]`);

/** On a phone there is one column at a time. */
export async function showColumn(page: Page, column: Column): Promise<void> {
  if (isPhone(page)) await page.getByRole('group', { name: 'Columna que se muestra' }).getByRole('button', { name: column }).click();
}

/** An order of demo-customer in a store of its own, LONELY_OWNER, where no courier can take it. */
export async function placeWithoutCouriers(): Promise<string> {
  return placeIn(await tokenOf(SERVER, 'demo-customer'), 'e2e-no-couriers', { lat: 0.003, lon: 0.0025 });
}

/**
 * Waits until the read side has these orders. A list that is read once would miss the ones that come later.
 * One request at a time: Kong allows 100 per second, and the other tests share them.
 */
export async function untilRead(ids: string[], status: string): Promise<void> {
  for (const id of ids) {
    const headers = { Authorization: `Bearer ${await tokenOf(SERVER, ownerOf(id))}` };
    const read = async () => {
      const response = await fetch(`${SERVER}/api/v1/orders/${id}`, { headers });
      return response.ok ? ((await response.json()) as { status: string }).status : response.status;
    };
    await expect.poll(read, NEXT_READ).toBe(status);
  }
}

/**
 * Leaves this order alone among the paid ones that the page reads: the orders of the other tests would ring too.
 * The rest of the answer is the real one. Gives how to stop, for the end of the test: a read that is on its way when
 * the page closes would fail it.
 */
export async function onlyPaid(page: Page, id: string): Promise<() => Promise<void>> {
  await page.route(/\/api\/v1\/orders\?status=PAID&/, async (route) => {
    const response = await route.fetch();
    const { items } = (await response.json()) as { items: { orderId: string }[] };
    await route.fulfill({ response, json: { items: items.filter(({ orderId }) => orderId === id), nextCursor: null } });
  });
  return () => page.unrouteAll({ behavior: 'wait' });
}

/** Counts what the browser really plays, from the next load of the page. Gives when each sound started, in ms. */
export async function listen(page: Page): Promise<() => Promise<number[]>> {
  await page.addInitScript(() => {
    const starts: number[] = [];
    Object.assign(window, { soundStarts: starts });
    const { start } = OscillatorNode.prototype;
    OscillatorNode.prototype.start = function (when) {
      starts.push(performance.now());
      start.call(this, when);
    };
  });
  // Each sound has two notes, that start together
  return async () => (await page.evaluate(() => (window as unknown as { soundStarts: number[] }).soundStarts)).filter((_, index) => index % 2 === 0);
}

/** The requests for an action on an order, as they leave the page. */
export function actionsSent(page: Page, action: string): Request[] {
  const requests: Request[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith(`/${action}`)) requests.push(request);
  });
  return requests;
}

export const expectSoon = (locator: Locator) => expect(locator).toBeVisible(NEXT_READ);
