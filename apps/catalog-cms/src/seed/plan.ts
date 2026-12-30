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

/** The stores to create, each with its tenant. */
export function planStores(demoTenantId: string): (SeedStore & { tenantId: string })[] {
  return SEED_STORES.map((store) => ({ ...store, tenantId: store.tenantId ?? demoTenantId }));
}
