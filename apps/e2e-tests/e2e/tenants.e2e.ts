import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DISPATCH_AREA, loadConfig } from '../src/lib/config.js';
import { randomPoint } from '../src/lib/geo.js';
import { newOrderRequest, OrderClient, owner } from '../src/lib/order-client.js';
import { pollUntil } from '../src/lib/order-query-client.js';
import { randomPrivateCompanyRuc } from '../src/lib/ruc.js';
import { EL_VECINO } from '../src/lib/stores.js';
import { TenantClient } from '../src/lib/tenant-client.js';

// Suspended tenants across auth-tenant-service, tenant-events (Kafka + Apicurio) and
// order-command-service. The status reaches order asynchronously, so order creation is polled.
// The store is El Vecino, which other files use too: they do not run at the same time, and this one always leaves
// it taking orders.

const STATUS_TIMEOUT_MS = 15_000;
const POLL_MS = 250;

const config = loadConfig();
const tenants = new TenantClient(config.tenantsBaseUrl);
const orders = new OrderClient(config.orderBaseUrl, EL_VECINO.tenantId);

const create = (tenantId = EL_VECINO.tenantId) => orders.create(newOrderRequest(randomPoint(DISPATCH_AREA), { ...EL_VECINO, tenantId }));

/** Creates orders until one answers the expected status (the tenant status is eventually consistent). */
async function createUntil(expected: number) {
  const last = await pollUntil(create, ({ status }) => status === expected, { timeoutMs: STATUS_TIMEOUT_MS, intervalMs: POLL_MS });
  expect(last.status, `POST /api/v1/orders within ${STATUS_TIMEOUT_MS} ms`).toBe(expected);
  return last;
}

async function readTenant() {
  const { status, body } = await tenants.get(EL_VECINO.tenantId, owner(), EL_VECINO.tenantId);
  expect(status, 'GET /api/v1/tenants/{id}').toBe(200);
  if (!body) throw new Error('GET /api/v1/tenants/{id} returned no body');
  return body;
}

/** Active in auth-tenant-service and, a moment later, in order-command-service. */
async function open(): Promise<void> {
  if ((await readTenant()).status !== 'ACTIVE') {
    expect((await tenants.reactivate(EL_VECINO.tenantId)).status, 'POST reactivation').toBe(204);
  }
  await createUntil(201);
}

beforeAll(async () => {
  for (const [name, url] of [
    ['auth-tenant-service', config.tenantsBaseUrl],
    ['order-command-service', config.orderBaseUrl],
  ]) {
    const health = await fetch(`${url}/actuator/health/readiness`).catch(() => undefined);
    if (!health?.ok) throw new Error(`${name} is not ready at ${url}; start the Compose stack first (README.md)`);
  }
  // A run that was cut may have left it suspended
  await open();
});

afterAll(open);

describe('Tenant suspension', () => {
  it('(e) rejects orders of a suspended tenant with 409 and accepts them again after reactivation', async () => {
    const { version } = await readTenant();

    expect((await tenants.suspend(EL_VECINO.tenantId)).status, 'POST suspension').toBe(204);
    const rejected = await createUntil(409);
    expect(rejected.contentType).toBe('application/problem+json');
    expect(rejected.body).toMatchObject({ title: 'Tenant suspended', code: 'STORE_SUSPENDED' });

    expect((await tenants.reactivate(EL_VECINO.tenantId)).status, 'POST reactivation').toBe(204);
    const accepted = await createUntil(201);
    expect(accepted.body?.status).toBe('CREATED');
    expect(await readTenant()).toMatchObject({ status: 'ACTIVE', version: version + 2 });
  });

  it('(s) a new tenant is active, and takes no orders until the catalog has its store', async () => {
    const registered = await tenants.register(`E2E ${randomUUID().slice(0, 8)}`, randomPrivateCompanyRuc(), 'BASIC');
    expect(registered.status, 'POST /api/v1/tenants').toBe(201);
    expect(registered.body?.status).toBe('ACTIVE');

    const rejected = await create(registered.body?.id);
    expect(rejected.status).toBe(404);
    expect(rejected.body?.code).toBe('STORE_NOT_FOUND');
  });
});
