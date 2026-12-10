import { afterEach, describe, expect, it, vi } from 'vitest';
import { newOrderRequest, OrderClient } from './order-client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(status: number, contentType: string, body: string) {
  const fetchMock = vi.fn(async () => new Response(body === '' ? null : body, { status, headers: { 'content-type': contentType } }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('OrderClient', () => {
  it('posts the order with the identity headers and parses the response', async () => {
    const fetchMock = stubFetch(201, 'application/json', '{"orderId":"o-1","status":"CREATED"}');
    const client = new OrderClient('http://orders', 'tenant-1', 'customer-1');

    const response = await client.create(newOrderRequest({ lat: 1, lon: 2 }, { lat: 3, lon: 4 }));

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ orderId: 'o-1', status: 'CREATED' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://orders/api/v1/orders');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Tenant-Id']).toBe('tenant-1');
    expect(headers['X-Customer-Id']).toBe('customer-1');
    expect(headers['X-Correlation-Id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(init.body as string).pickup).toEqual({ lat: 1, lon: 2 });
  });

  it('posts a step without a body and parses a problem detail', async () => {
    const fetchMock = stubFetch(409, 'application/problem+json', '{"status":409,"title":"Conflict"}');
    const client = new OrderClient('http://orders', 'tenant-1');

    const response = await client.step('o-1', 'ready');

    expect(response.status).toBe(409);
    expect(response.contentType).toBe('application/problem+json');
    expect(response.body?.status).toBe(409);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://orders/api/v1/orders/o-1/ready');
    expect(init.body).toBeUndefined();
  });

  it('sends the cancellation reason', async () => {
    const fetchMock = stubFetch(204, '', '');
    await new OrderClient('http://orders', 't').cancel('o-1', 'changed my mind');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://orders/api/v1/orders/o-1/cancellation');
    expect(JSON.parse(init.body as string)).toEqual({ reason: 'changed my mind' });
  });

  it('returns no body for 204', async () => {
    stubFetch(204, '', '');
    const response = await new OrderClient('http://orders', 't').step('o-1', 'acceptance');
    expect(response).toEqual({ status: 204, contentType: '', body: undefined });
  });
});
