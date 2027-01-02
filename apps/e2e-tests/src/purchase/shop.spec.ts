import { afterEach, expect, it, vi } from 'vitest';
import { Shop, type Attempt } from './shop.js';

afterEach(() => vi.unstubAllGlobals());

/** A store that fails the first request of each step, and remembers the rest. */
function gateway() {
  const seen = new Set<string>();
  const keys = new Map<string, number>();
  const status = new Map<string, string>();
  const requests: { path: string; token: string | null }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    const headers = new Headers(init.headers);
    requests.push({ path, token: headers.get('authorization') });
    const reply = (code: number, body: unknown = {}) => new Response(code === 204 ? null : JSON.stringify(body), { status: code, headers: { 'Content-Type': 'application/json' } });
    if (init.method === 'GET') return reply(200, { status: status.get(path.split('/')[2] ?? '') });
    const key = headers.get('idempotency-key') ?? '';
    const attempt = `${path} ${key}${path === '/payments' ? String(init.body) : ''}`;
    const isFirst = !seen.has(attempt);
    seen.add(attempt);
    if (path === '/orders') {
      if (!keys.has(key)) keys.set(key, keys.size + 1);
      if (isFirst) throw new TypeError('fetch failed');
      return reply(201, { orderId: `o${keys.get(key)}` });
    }
    if (isFirst) {
      // The rejection is done, and its answer is lost
      if (path.endsWith('/rejection')) status.set(path.split('/')[2] ?? '', 'REJECTED');
      return reply(503, {});
    }
    if (path.endsWith('/rejection')) return reply(409, {});
    return reply(path === '/payments' ? 201 : 204);
  });
  return { keys, requests };
}

const options = { gateway: 'http://kong', tokens: { customer: 'c', merchant: 'm' }, ordersPerSecond: 200, retryMs: 1, patienceMs: 2_000 };

it('each customer repeats until the order is closed, always with the same key', async () => {
  const { keys, requests } = gateway();
  const attempts: Attempt[] = [];
  const shop = new Shop({ ...options, accepts: true, onAttempt: (attempt) => attempts.push(attempt) });
  await shop.open(200);
  await shop.close();

  expect(shop.failures).toEqual([]);
  expect(shop.created.length).toBeGreaterThan(5);
  expect(new Set(shop.created).size).toBe(shop.created.length);
  expect(keys.size).toBe(shop.created.length);
  expect(new Set(attempts.map(({ step }) => step))).toEqual(new Set(['create', 'pay', 'accept', 'reject', 'cancel']));
  expect(attempts.filter(({ status }) => status === undefined)).toHaveLength(shop.created.length);
  for (const { path, token } of requests) expect(token).toBe(/acceptance|rejection/.test(path) ? 'Bearer m' : 'Bearer c');
});

it('tells what a customer got when nothing works in time', async () => {
  vi.stubGlobal('fetch', async () => new Response('{"code":"X"}', { status: 503, headers: { 'Content-Type': 'application/json' } }));
  const shop = new Shop({ ...options, patienceMs: 20, maxPending: 1 });
  await shop.open(50);
  await shop.close();
  expect(shop.created).toEqual([]);
  expect(shop.failures[0]).toContain('the last one was: orders 503 X');
});

it('stop() closes the door', async () => {
  gateway();
  const shop = new Shop(options);
  const open = shop.open();
  shop.stop();
  await open;
  await shop.close();
  expect(shop.created.length).toBeLessThanOrEqual(1);
});
