import type { Page } from '@playwright/test';
import { accessToken, expect, test } from './fixtures';

/** Service, and the operation that proves that its own document is on the screen. */
const APIS = [
  ['auth-tenant-service', '/api/v1/tenants/{tenantId}'],
  ['catalog-service', '/api/v1/stores/{slug}/menu'],
  ['inventory-service', '/api/v1/inventory/{sku}'],
  ['order-command-service', '/api/v1/orders/{orderId}/acceptance'],
  ['order-query-service', '/api/v1/orders/{orderId}'],
  ['payment-service', '/api/v1/payments/{orderId}'],
  ['tracking-service', '/api/v1/tracking/orders/{orderId}/track'],
] as const;

const operation = (page: Page, path: string) => page.locator(`.opblock-summary-path[data-path="${path}"]`).first();

async function choose(page: Page, service: string): Promise<void> {
  await page.getByLabel('Select a definition').selectOption({ label: service });
  await expect(page.locator('.info .title')).toContainText(service);
}

async function authorize(page: Page, token: string): Promise<void> {
  await page.getByRole('button', { name: 'Authorize', exact: true }).click();
  await page.locator('.auth-container input').fill(token);
  await page.locator('.auth-btn-wrapper').getByRole('button', { name: 'Apply credentials' }).click();
  await page.locator('.auth-btn-wrapper').getByRole('button', { name: 'Close' }).click();
}

/** Opens the page on the API of the orders. */
async function openOrders(page: Page): Promise<void> {
  await page.goto('/docs/api');
  await choose(page, 'order-query-service');
}

/** Lists the orders with "Try it out", without filling anything in, and gives the status that the page shows. */
async function listOrders(page: Page): Promise<string> {
  const block = page.locator('.opblock').filter({ has: page.locator('.opblock-summary-path[data-path="/api/v1/orders"]') });
  await block.locator('.opblock-summary-control').click();
  await expect(block.getByText('X-Tenant-Id')).toHaveCount(0);
  await block.getByRole('button', { name: 'Try it out' }).click();
  await block.getByRole('button', { name: 'Execute' }).click();
  return (await block.locator('.live-responses-table .response-col_status').last().innerText()).trim();
}

for (const address of ['/docs/api', '/docs/api/']) {
  test(`${address} shows the seven APIs, from its own address and without errors`, async ({ page, baseURL }) => {
    const errors: string[] = [];
    const elsewhere: string[] = [];
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type())) errors.push(message.text());
    });
    page.on('request', (request) => {
      if (!/^(data|blob):/.test(request.url()) && new URL(request.url()).origin !== new URL(baseURL ?? '').origin) elsewhere.push(request.url());
    });
    await page.goto(address);
    await expect(page).toHaveURL(/\/docs\/api$/);
    for (const [service, path] of APIS) {
      await choose(page, service);
      await expect(operation(page, path)).toBeVisible();
    }
    expect(errors).toEqual([]);
    expect(elsewhere).toEqual([]);
  });
}

test('"Try it out" asks the API of the same address: 401 without a token, 200 with it, and a reload forgets it', async ({ page, request }) => {
  const token = await accessToken(request);
  await openOrders(page);
  expect(await listOrders(page)).toMatch(/^401/);

  await openOrders(page);
  await authorize(page, token);
  const sent = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/v1/orders');
  expect(await listOrders(page)).toMatch(/^200/);
  expect((await sent).headers()['authorization']).toBe(`Bearer ${token}`);
  const stored = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  expect(await stored()).not.toContain(token);

  await page.reload();
  await openOrders(page);
  expect(await listOrders(page)).toMatch(/^401/);
});
