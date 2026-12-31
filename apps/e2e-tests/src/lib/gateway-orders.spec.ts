import { afterEach, expect, it, vi } from 'vitest';
import { fillStock, PRODUCTS } from './gateway-orders.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('fillStock leaves the most units of the twelve products of the store', async () => {
  const fetchFn = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchFn);
  vi.stubEnv('BASE_URL', 'http://kong');
  await fillStock('t');
  expect(new Set(PRODUCTS).size).toBe(12);
  expect(fetchFn.mock.calls.map(([url, init]) => [url, init.method, init.body])).toEqual(
    PRODUCTS.map((sku) => [`http://kong/api/v1/inventory/${sku}`, 'PUT', '{"available":9999}']),
  );
});
