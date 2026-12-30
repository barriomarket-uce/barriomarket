import { afterEach, describe, expect, it, vi } from 'vitest';
import { customer, owner } from './order-client.js';
import { OrderQueryClient, pollUntil } from './order-query-client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const ORDER = { orderId: 'o-1', tenantId: 't-1', customerId: 'c-1', status: 'ASSIGNED', orderVersion: 3, courierId: 'k-1', tripId: 'trip-1', rejectionReason: null, rejectedAt: null };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status === 200 ? 'application/json' : 'application/problem+json' },
  });
}

describe('pollUntil', () => {
  it('returns as soon as the condition holds', async () => {
    let calls = 0;
    const result = await pollUntil(async () => ++calls, (n) => n === 3, { timeoutMs: 1_000, intervalMs: 1 });

    expect(result).toBe(3);
    expect(calls).toBe(3);
  });

  it('returns the last result when the timeout passes', async () => {
    const result = await pollUntil(async () => 'pending', () => false, { timeoutMs: 20, intervalMs: 5 });

    expect(result).toBe('pending');
  });
});

describe('OrderQueryClient', () => {
  it('reads an order with the identity headers', async () => {
    const fetchMock = vi.fn(async () => json(200, ORDER));
    vi.stubGlobal('fetch', fetchMock);

    const response = await new OrderQueryClient('http://query', 't-1').get('o-1', customer('c-1'));

    expect(response.status).toBe(200);
    expect(response.body?.courierId).toBe('k-1');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://query/api/v1/orders/o-1');
    expect(init.method).toBe('GET');
    const headers = init.headers as Record<string, string>;
    expect(headers).not.toHaveProperty('X-Tenant-Id');
    expect(headers['X-User-Id']).toBe('c-1');
    expect(headers['X-User-Groups']).toBe('CUSTOMER');
  });

  it('lists with the query parameters', async () => {
    const fetchMock = vi.fn(async () => json(200, { items: [ORDER], nextCursor: null }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await new OrderQueryClient('http://query', 't-1').list(owner(), { status: 'ASSIGNED', limit: '5' });

    expect(response.body?.items).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://query/api/v1/orders?status=ASSIGNED&limit=5');
    expect((init.headers as Record<string, string>)['X-Tenant-Id']).toBe('t-1');
  });

  it('waits through 404 until the projection reaches the expected state', async () => {
    const responses = [json(404, { status: 404 }), json(200, { ...ORDER, status: 'READY_FOR_PICKUP' }), json(200, ORDER)];
    vi.stubGlobal('fetch', vi.fn(async () => responses.shift() ?? json(200, ORDER)));

    const response = await new OrderQueryClient('http://query', 't-1').waitFor(
      'o-1',
      customer('c-1'),
      (order) => order.status === 'ASSIGNED',
      5_000,
    );

    expect(response.status).toBe(200);
    expect(response.body?.status).toBe('ASSIGNED');
    expect(responses).toHaveLength(0);
  });
});
