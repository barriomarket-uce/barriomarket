import { afterEach, describe, expect, it, vi } from 'vitest';
import { customer, newOrderRequest, OrderClient, owner } from './order-client.js';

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
    const client = new OrderClient('http://orders', 'tenant-1');

    const response = await client.create(newOrderRequest({ lat: 3, lon: 4 }, { tenantId: 'tenant-1', sku: 'SKU-1' }), customer('customer-1'));

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ orderId: 'o-1', status: 'CREATED' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://orders/api/v1/orders');
    const headers = init.headers as Record<string, string>;
    expect(headers, 'a customer has no tenant').not.toHaveProperty('X-Tenant-Id');
    expect(headers['X-User-Id']).toBe('customer-1');
    expect(headers['X-User-Groups']).toBe('CUSTOMER');
    expect(headers).not.toHaveProperty('X-Customer-Id');
    expect(headers['X-Correlation-Id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    // No price and no place of pickup: they are of the server
    expect(JSON.parse(init.body as string)).toEqual({
      tenantId: 'tenant-1',
      lines: [{ productId: 'SKU-1', quantity: 2 }],
      deliveryAddress: { street: 'Av. Amazonas N24-03', reference: 'E2E', lat: 3, lon: 4 },
    });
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
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Tenant-Id']).toBe('tenant-1');
    expect(headers['X-User-Id']).toBe('e2e-owner');
    expect(headers['X-User-Groups']).toBe('TENANT_OWNER');
  });

  it('sends the identity given for the call', async () => {
    const fetchMock = stubFetch(403, 'application/problem+json', '{"status":403,"title":"Forbidden"}');

    const response = await new OrderClient('http://orders', 't').step('o-1', 'acceptance', {
      userId: 'staff-1',
      groups: ['TENANT_STAFF', 'COURIER'],
    });

    expect(response.status).toBe(403);
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers['X-User-Id']).toBe('staff-1');
    expect(headers['X-User-Groups']).toBe('TENANT_STAFF,COURIER');
    expect(owner().groups).toEqual(['TENANT_OWNER']);
  });

  it('sends the cancellation reason', async () => {
    const fetchMock = stubFetch(204, '', '');
    await new OrderClient('http://orders', 't').cancel('o-1', 'changed my mind');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://orders/api/v1/orders/o-1/cancellation');
    expect(JSON.parse(init.body as string)).toEqual({ reason: 'changed my mind' });
    expect((init.headers as Record<string, string>)['X-User-Groups']).toBe('CUSTOMER');
  });

  it('sends the rejection reason as the merchant staff', async () => {
    const fetchMock = stubFetch(204, '', '');
    await new OrderClient('http://orders', 't').reject('o-1', 'out of stock');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://orders/api/v1/orders/o-1/rejection');
    expect(JSON.parse(init.body as string)).toEqual({ reason: 'out of stock' });
    expect((init.headers as Record<string, string>)['X-User-Groups']).toBe('TENANT_STAFF');
  });

  it('returns no body for 204', async () => {
    stubFetch(204, '', '');
    const response = await new OrderClient('http://orders', 't').step('o-1', 'acceptance');
    expect(response).toEqual({ status: 204, contentType: '', body: undefined });
  });
});
