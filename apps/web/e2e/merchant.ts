import type { Locator, Page, Request } from '@playwright/test';
import { signIn as tokenOf } from '../scripts/order.mjs';
import { isPhone, NEXT_READ, placeIn, SERVER, WITHOUT_COURIERS } from './customer';
import { expect, signIn } from './fixtures';

type StoreUser = 'demo-owner' | 'demo-staff';
type Column = 'Nuevos' | 'Preparando' | 'Listos';

export const shortNumber = (id: string) => `#${id.slice(0, 8)}`;

export async function openBoard(page: Page, user: StoreUser = 'demo-owner'): Promise<void> {
  await signIn(page, user);
  await expect(page.getByRole('heading', { level: 1, name: 'Pedidos' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Nuevos' })).toBeVisible();
}

/** Goes to the address of the order, as a link would do. */
export async function openPanel(page: Page, id: string, user: StoreUser = 'demo-owner'): Promise<Locator> {
  await signIn(page, user, `/login?volver=${encodeURIComponent(`/comercio?id=${id}`)}`);
  return panelOf(page, id);
}

export const panelOf = (page: Page, id: string) => page.getByRole('dialog', { name: `Pedido ${shortNumber(id)}` });

/** The order in the board or in the history. The store is shared by every test, so each one looks for its own. */
export const orderIn = (page: Page, id: string) => page.locator(`[data-order="${id}"]`);

/** On a phone there is one column at a time. */
export async function showColumn(page: Page, column: Column): Promise<void> {
  if (isPhone(page)) await page.getByRole('group', { name: 'Columna que se muestra' }).getByRole('button', { name: column }).click();
}

/** An order of demo-customer where no courier can take it. */
export async function placeWithoutCouriers(): Promise<string> {
  const { lat, lon } = WITHOUT_COURIERS;
  return placeIn(await tokenOf(SERVER, 'demo-customer'), WITHOUT_COURIERS, { lat: lat + 0.003, lon: lon + 0.0025 });
}

/**
 * Waits until the read side has these orders. A list that is read once would miss the ones that come later.
 * One request at a time: Kong allows 100 per second, and the other tests share them.
 */
export async function untilRead(ids: string[], status: string): Promise<void> {
  const headers = { Authorization: `Bearer ${await tokenOf(SERVER, 'demo-owner')}` };
  for (const id of ids) {
    const read = async () => {
      const response = await fetch(`${SERVER}/api/v1/orders/${id}`, { headers });
      return response.ok ? ((await response.json()) as { status: string }).status : response.status;
    };
    await expect.poll(read, NEXT_READ).toBe(status);
  }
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
