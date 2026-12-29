import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { demoTenantId } from '../settings';
import { documentProblems, PRODUCT_RULES, STORE_RULES } from '../validation/document';
import { DAYS } from '../validation/schedule';
import { planStores, SEED_STORES } from './plan';

const TENANT = '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90';
const PHOTOS = join(import.meta.dirname, 'photos');
const stores = planStores(TENANT);
const products = stores.flatMap(({ categories }) => categories.flatMap((category) => category.products));

describe('demonstration stores', () => {
  test('are three, and only La Espiga uses the demonstration tenant', () => {
    expect(stores.map(({ slug }) => slug)).toEqual(['la-espiga', 'el-vecino', 'la-cuchara']);
    expect(stores.filter(({ tenantId }) => tenantId === TENANT).map(({ slug }) => slug)).toEqual(['la-espiga']);
    expect(SEED_STORES.filter(({ tenantId }) => tenantId === null)).toHaveLength(1);
    expect(new Set(stores.map(({ tenantId }) => tenantId)).size).toBe(3);
  });

  test('follow the rules of the editor', () => {
    for (const store of stores) {
      expect(documentProblems(STORE_RULES, { ...store }, true)).toEqual([]);
      for (const category of store.categories) {
        for (const product of category.products) {
          expect(documentProblems(PRODUCT_RULES, { ...product, category: { store } }, true)).toEqual([]);
        }
      }
    }
  });

  test('have 12, 10 and 10 products, with a SKU each', () => {
    expect(stores.map(({ categories }) => categories.flatMap((category) => category.products).length)).toEqual([12, 10, 10]);
    expect(new Set(products.map(({ sku }) => sku)).size).toBe(32);
  });

  test('are inside the dispatch area', () => {
    const area = JSON.parse(readFileSync(join(import.meta.dirname, '../../../e2e-tests/dispatch-area.json'), 'utf8')) as Record<
      'centerLat' | 'centerLon' | 'radiusKm',
      number
    >;
    for (const { slug, location } of stores) {
      const km =
        Math.hypot(location.lat - area.centerLat, (location.lon - area.centerLon) * Math.cos((location.lat * Math.PI) / 180)) * 111.2;
      expect(km, slug).toBeLessThan(area.radiusKm);
    }
  });

  test('La Espiga and the minimarket never close, and the restaurant opens for lunch', () => {
    const [bakery, minimarket, restaurant] = stores;
    for (const { schedule } of [bakery, minimarket]) {
      for (const day of DAYS) expect(schedule[day]).toEqual([{ opensAt: '00:00', closesAt: '24:00' }]);
    }
    expect(restaurant.schedule.monday).toEqual([{ opensAt: '11:00', closesAt: '16:00' }]);
    expect(restaurant.schedule.sunday).toEqual([]);
  });

  test('use every photo, and each one is light', () => {
    const used = [...new Set(products.map(({ photo }) => `${photo}.webp`))].sort();
    expect(readdirSync(PHOTOS).sort()).toEqual(used);
    for (const file of used) {
      expect(existsSync(join(PHOTOS, file)), file).toBe(true);
      expect(statSync(join(PHOTOS, file)).size, file).toBeLessThan(60_000);
    }
  });
});

describe('DEMO_TENANT_ID', () => {
  test('is required and is a UUID', () => {
    expect(demoTenantId({ DEMO_TENANT_ID: TENANT.toUpperCase() })).toBe(TENANT);
    for (const value of [undefined, '', 'demo']) expect(() => demoTenantId({ DEMO_TENANT_ID: value })).toThrow(/DEMO_TENANT_ID/);
  });
});
