import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProblemDetail } from './http.js';
import { owner } from './order-client.js';
import { globalAdmin, TenantClient } from './tenant-client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(status: number, contentType: string, body: string) {
  const fetchMock = vi.fn(async () => new Response(body === '' ? null : body, { status, headers: { 'content-type': contentType } }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function call(fetchMock: ReturnType<typeof stubFetch>): [string, RequestInit, Record<string, string>] {
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return [url, init, init.headers as Record<string, string>];
}

describe('TenantClient', () => {
  it('registers as GLOBAL_ADMIN without a tenant header', async () => {
    const fetchMock = stubFetch(201, 'application/json', '{"id":"t-1","status":"ACTIVE"}');

    const response = await new TenantClient('http://tenants').register('La Esquina', '1790011674001', 'BASIC');

    expect(response.status).toBe(201);
    expect(response.body?.id).toBe('t-1');
    const [url, init, headers] = call(fetchMock);
    expect(url).toBe('http://tenants/api/v1/tenants');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ tradeName: 'La Esquina', ruc: '1790011674001', plan: 'BASIC' });
    expect(headers['X-User-Groups']).toBe('GLOBAL_ADMIN');
    expect(headers).not.toHaveProperty('X-Tenant-Id');
    expect(headers['X-Correlation-Id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('suspends and reactivates without a body', async () => {
    const fetchMock = stubFetch(204, '', '');
    const client = new TenantClient('http://tenants');

    await client.suspend('t-1');
    await client.reactivate('t-1', globalAdmin('admin-2'));

    const [suspendUrl, suspendInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [reactivateUrl, reactivateInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(suspendUrl).toBe('http://tenants/api/v1/tenants/t-1/suspension');
    expect(suspendInit.body).toBeUndefined();
    expect(reactivateUrl).toBe('http://tenants/api/v1/tenants/t-1/reactivation');
    expect((reactivateInit.headers as Record<string, string>)['X-User-Id']).toBe('admin-2');
  });

  it('reads a tenant with the caller tenant header', async () => {
    const fetchMock = stubFetch(404, 'application/problem+json', '{"status":404,"title":"Tenant not found"}');

    const response = await new TenantClient('http://tenants').get('t-2', owner(), 't-1');

    expect(response.status).toBe(404);
    expect((response.body as ProblemDetail | undefined)?.title).toBe('Tenant not found');
    const [url, init, headers] = call(fetchMock);
    expect(url).toBe('http://tenants/api/v1/tenants/t-2');
    expect(init.method).toBe('GET');
    expect(headers['X-Tenant-Id']).toBe('t-1');
    expect(headers['X-User-Groups']).toBe('TENANT_OWNER');
  });
});
