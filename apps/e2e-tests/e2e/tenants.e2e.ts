import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { DISPATCH_AREA, loadConfig } from '../src/lib/config.js';
import { randomPoint } from '../src/lib/geo.js';
import { customer, newOrderRequest, OrderClient, type ApiResponse, type CreatedOrder } from '../src/lib/order-client.js';
import { randomPrivateCompanyRuc } from '../src/lib/ruc.js';
import { TenantClient } from '../src/lib/tenant-client.js';

// Suspended tenants across auth-tenant-service, tenant-events (Kafka + Apicurio) and
// order-command-service. The status reaches order asynchronously, so order creation is polled.

const STATUS_TIMEOUT_MS = 15_000;
const POLL_MS = 250;

const config = loadConfig();
const center = { lat: DISPATCH_AREA.centerLat, lon: DISPATCH_AREA.centerLon };
const tenants = new TenantClient(config.tenantsBaseUrl);

/** Creates orders until one answers the expected status (the tenant status is eventually consistent). */
async function createUntil(orders: OrderClient, expected: number): Promise<ApiResponse<CreatedOrder>> {
  const deadline = Date.now() + STATUS_TIMEOUT_MS;
  let last: ApiResponse<CreatedOrder> | undefined;
  while (Date.now() < deadline) {
    last = await orders.create(newOrderRequest(center, randomPoint(DISPATCH_AREA)), customer());
    if (last.status === expected) return last;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error(`POST /api/v1/orders did not answer ${expected} within ${STATUS_TIMEOUT_MS} ms (last: ${last?.status})`);
}

beforeAll(async () => {
  for (const [name, url] of [
    ['auth-tenant-service', config.tenantsBaseUrl],
    ['order-command-service', config.orderBaseUrl],
  ]) {
    const health = await fetch(`${url}/actuator/health/readiness`).catch(() => undefined);
    if (!health?.ok) throw new Error(`${name} is not ready at ${url}; start the Compose stack first (README.md)`);
  }
});

describe('Tenant suspension', () => {
  it('(e) rejects orders of a suspended tenant with 409 and accepts them again after reactivation', async () => {
    const registered = await tenants.register(`E2E ${randomUUID().slice(0, 8)}`, randomPrivateCompanyRuc(), 'BASIC');
    expect(registered.status, 'POST /api/v1/tenants').toBe(201);
    const tenantId = registered.body?.id;
    if (!tenantId) throw new Error('POST /api/v1/tenants returned no id');
    expect(registered.body?.status).toBe('ACTIVE');
    const orders = new OrderClient(config.orderBaseUrl, tenantId);

    await createUntil(orders, 201);

    expect((await tenants.suspend(tenantId)).status, 'POST suspension').toBe(204);
    const rejected = await createUntil(orders, 409);
    expect(rejected.contentType).toBe('application/problem+json');
    expect((rejected.body as { title?: string } | undefined)?.title).toBe('Tenant suspended');

    expect((await tenants.reactivate(tenantId)).status, 'POST reactivation').toBe(204);
    const accepted = await createUntil(orders, 201);
    expect(accepted.body?.status).toBe('CREATED');

    const tenant = await tenants.get(tenantId, { userId: 'e2e-owner', groups: ['TENANT_OWNER'] }, tenantId);
    expect(tenant.body).toMatchObject({ status: 'ACTIVE', version: 2 });
  });
});
