import testStores from '../../test-stores.json' with { type: 'json' };
import type { GeoPoint } from './geo.js';

/** A store of the catalog and one of its products. */
export interface Store {
  slug: string;
  tenantId: string;
  sku: string;
  location: GeoPoint;
}

// The two demonstration stores that never close (apps/catalog-cms/src/seed/stores.json). La Cuchara has a
// timetable: no test buys there.
export const LA_ESPIGA: Store = {
  slug: 'la-espiga',
  tenantId: process.env['DEMO_TENANT_ID'] ?? '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90',
  sku: 'SKU-PAN-YUCA',
  location: { lat: -0.18229, lon: -78.47344 },
};
export const EL_VECINO: Store = {
  slug: 'el-vecino',
  tenantId: '15af634e-0c92-4945-ae39-30f197739a34',
  sku: 'SKU-LECHE-ENTERA',
  location: { lat: -0.1768, lon: -78.476 },
};

/** The stores that only exist with docker-compose.e2e.yml. */
export const TEST_STORES: (Store & { skus: string[] })[] = testStores.map(({ slug, tenantId, location, categories }) => {
  const skus = categories.flatMap(({ products }) => products.map(({ sku }) => sku));
  return { slug, tenantId, location, sku: skus[0] ?? '', skus };
});

function testStore(slug: string): (typeof TEST_STORES)[number] {
  const store = TEST_STORES.find((candidate) => candidate.slug === slug);
  if (!store) throw new Error(`test-stores.json has no ${slug}`);
  return store;
}

/** At the center of REUSE_AREA */
export const REUSE_STORE = testStore('e2e-reuse');
/** At the center of TRACKING_AREA */
export const TRACKING_STORE = testStore('e2e-tracking');
/** Out of reach of every simulated courier */
export const STORE_WITHOUT_COURIERS = testStore('e2e-no-couriers');
/** Without a timetable: closed at any time */
export const CLOSED_STORE = testStore('e2e-closed');
/** Its owner changes the stock by hand, so nothing else buys there */
export const STOCK_STORE = testStore('e2e-stock');
