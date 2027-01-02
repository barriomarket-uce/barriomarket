import { mkdirSync, writeFileSync } from 'node:fs';
import { loadConfig } from '../src/lib/config.js';
import { signInAt } from '../src/lib/gateway-session.js';
import { sendJson } from '../src/lib/http.js';
import { pollUntil } from '../src/lib/order-query-client.js';
import { BASELINE } from '../src/purchase/shopper.js';
import { composeSource, snapshotAtRest } from '../src/purchase/snapshot.js';
import { EL_VECINO, LA_ESPIGA, TEST_STORES } from '../src/lib/stores.js';

// Before any case: Strapi loads the stores on its first start, and without them no order can be priced. Then the owners of
// the test stores put their stock, which only the demonstration stores have from the start, and the state is kept for
// the final check (expiry/).

const UNITS = 1000;

const WAIT_MS = 120_000;

async function publishedTenants(url: string): Promise<string[]> {
  const response = await fetch(url).catch(() => undefined);
  if (!response?.ok) return [];
  return ((await response.json()) as { items: { tenantId: string }[] }).items.map(({ tenantId }) => tenantId);
}

async function fillTestStores(): Promise<void> {
  const gateway = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';
  for (const { slug, skus } of TEST_STORES) {
    const headers = { Authorization: `Bearer ${await signInAt(gateway, `owner-${slug}`)}` };
    for (const sku of skus) {
      const { status } = await sendJson('PUT', `${gateway}/api/v1/inventory/${sku}`, headers, { available: UNITS });
      if (status !== 200) throw new Error(`The stock of ${sku} returned ${status}`);
    }
  }
}

export default async function prepareStores(): Promise<void> {
  await waitForCatalog();
  await fillTestStores();
  mkdirSync('reports', { recursive: true });
  writeFileSync(BASELINE, JSON.stringify(await snapshotAtRest(composeSource(loadConfig().kafkaBrokers))));
}

async function waitForCatalog(): Promise<void> {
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
