import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillStock, payOrder, PRODUCTS } from './gateway-orders.js';

const ORDER = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const fetchFn = vi.fn();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The answers of the payments and of the order, in turn. The last one repeats. */
function answering(payments: Response[], orders: Response[]): void {
  const take = (list: Response[]) => (list.length > 1 ? list.shift() : list[0])?.clone();
  fetchFn.mockImplementation(async (url: string) => take(url.endsWith('/payments') ? payments : orders));
}
const asked = (path: string) => fetchFn.mock.calls.filter(([url]) => String(url).endsWith(path)).length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchFn.mockReset());
  vi.stubEnv('BASE_URL', 'http://kong');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('payOrder', () => {
  it('repeats the 404 of a new order and waits until it is paid', async () => {
    answering([json(404, {}), json(201, {})], [json(404, {}), json(200, { status: 'CREATED' }), json(200, { status: 'PAID' })]);
    const paid = payOrder('t', ORDER);
    await vi.advanceTimersByTimeAsync(5_000);
    await paid;
    expect([asked('/payments'), asked(`/orders/${ORDER}`)]).toEqual([2, 3]);
  });

  it.each([
    ['a payment that is refused', [json(402, { code: 'CARD_DECLINED' })], [], '/api/v1/payments returned 402 CARD_DECLINED, expected 201'],
    ['a payment that never reaches the order', [json(201, {})], [json(200, { status: 'CREATED' })], 'is CREATED after its payment'],
    ['an order that was cancelled', [json(201, {})], [json(200, { status: 'CANCELLED' })], 'is CANCELLED after its payment'],
    ['a limit of requests', [json(201, {})], [json(429, {})], 'returned 429'],
  ])('fails with %s', async (_, payments, orders, message) => {
    answering(payments, orders);
    const failed = expect(payOrder('t', ORDER)).rejects.toThrow(message);
    await vi.advanceTimersByTimeAsync(40_000);
    await failed;
  });
});

it('fillStock leaves the most units of the twelve products of the store', async () => {
  fetchFn.mockImplementation(async () => json(200, {}));
  await fillStock('t');
  expect(new Set(PRODUCTS).size).toBe(12);
  expect(fetchFn.mock.calls.map(([url, init]) => [url, init.method, init.body])).toEqual(
    PRODUCTS.map((sku) => [`http://kong/api/v1/inventory/${sku}`, 'PUT', '{"available":9999}']),
  );
});
