import { readFileSync } from 'node:fs';
import type { DAYS } from '../validation/schedule';
import seed from './stores.json';

export interface SeedProduct {
  sku: string;
  name: string;
  description: string;
  /** US dollars, VAT included */
  price: number;
  /** File of the photos folder, without its extension. Some products share one */
  photo: string;
}

export interface SeedCategory {
  name: string;
  products: SeedProduct[];
}

export interface SeedStore {
  slug: string;
  /** null: the demonstration tenant, which changes with every AWS account */
  tenantId: string | null;
  name: string;
  description: string;
  neighbourhood: string;
  location: { lat: number; lon: number };
  deliveryFee: number;
  schedule: Record<(typeof DAYS)[number], { opensAt: string; closesAt: string }[]>;
  categories: SeedCategory[];
}

export const SEED_STORES: readonly SeedStore[] = seed;

/**
 * The stores to create, each with its tenant.
 * @param testStoresFile more stores, with the format of the seed, for the automated tests
 */
export function planStores(demoTenantId: string, testStoresFile?: string): (SeedStore & { tenantId: string })[] {
  const testStores = testStoresFile ? (JSON.parse(readFileSync(testStoresFile, 'utf8')) as SeedStore[]) : [];
  return [...SEED_STORES, ...testStores].map((store) => ({ ...store, tenantId: store.tenantId ?? demoTenantId }));
}
