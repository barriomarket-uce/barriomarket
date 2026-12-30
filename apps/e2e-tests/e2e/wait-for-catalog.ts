import { loadConfig } from '../src/lib/config.js';
import { pollUntil } from '../src/lib/order-query-client.js';
import { EL_VECINO, LA_ESPIGA, TEST_STORES } from '../src/lib/stores.js';

// Before any case: Strapi loads the stores on its first start, and without them no order can be priced.

const WAIT_MS = 120_000;

async function publishedTenants(url: string): Promise<string[]> {
  const response = await fetch(url).catch(() => undefined);
  if (!response?.ok) return [];
  return ((await response.json()) as { items: { tenantId: string }[] }).items.map(({ tenantId }) => tenantId);
}

export default async function waitForCatalog(): Promise<void> {
  const url = `${loadConfig().catalogBaseUrl}/api/v1/stores`;
  const missingFrom = (published: string[], stores = [LA_ESPIGA, EL_VECINO, ...TEST_STORES]) =>
    stores.filter(({ tenantId }) => !published.includes(tenantId)).map(({ slug }) => slug);
  const published = await pollUntil(
    () => publishedTenants(url),
    // The stores are loaded together. With the demonstration ones only, the rest will not come
    (tenants) => missingFrom(tenants, [LA_ESPIGA, EL_VECINO]).length === 0,
    { timeoutMs: WAIT_MS, intervalMs: 1_000 },
  );
  const missing = missingFrom(published);
  if (missing.length > 0) {
    throw new Error(`${url} does not have ${missing.join(', ')}. Start the stack with -f deploy/compose/docker-compose.e2e.yml too (README.md)`);
  }
}
