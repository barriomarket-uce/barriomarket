import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readableStore } from './store-stock.mjs';

/** A gateway where the stock answers this. */
const gateway = (status, items = [{ sku: 'SKU-PAN-YUCA', available: 3 }]) => async (url, { headers }) => {
  assert.equal(headers.authorization, 'Bearer t');
  const path = new URL(url).pathname;
  if (path === '/api/v1/stores/la-espiga') return Response.json({ tenantId: 't1' });
  assert.equal(path, '/api/v1/inventory/stores/t1/availability');
  return Response.json({ items }, { status });
};

test('gives the store when the customer can read its stock', async () => {
  assert.equal(await readableStore('http://kong', 'Bearer t', gateway(200)), 't1');
});

for (const status of [400, 403, 404, 503]) {
  test(`refuses a stock that answers ${status}`, async () => {
    await assert.rejects(readableStore('http://kong', 'Bearer t', gateway(status)), new RegExp(`answered ${status}`));
  });
}

test('refuses a store without stock', async () => {
  await assert.rejects(readableStore('http://kong', 'Bearer t', gateway(200, [])), /no stock/);
});
