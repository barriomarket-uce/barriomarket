import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { demoTenantId, testStoresFile } from '../settings';
import { documentProblems, PRODUCT_RULES, STORE_RULES } from '../validation/document';
import { DAYS } from '../validation/schedule';
import { planStores, SEED_STORES, type SeedStore } from './plan';

const TENANT = '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90';
const E2E = join(import.meta.dirname, '../../../e2e-tests');
const PHOTOS = join(import.meta.dirname, 'photos');
const stores = planStores(TENANT);
const products = stores.flatMap(({ categories }) => categories.flatMap((category) => category.products));

function expectRules(stores: readonly SeedStore[]) {
  for (const store of stores) {
    expect(documentProblems(STORE_RULES, { ...store }, true)).toEqual([]);
    for (const category of store.categories) {
      for (const product of category.products) {
        expect(documentProblems(PRODUCT_RULES, { ...product, category: { store } }, true)).toEqual([]);
      }
    }
  }
}

describe('demonstration stores', () => {
  test('are three, and only La Espiga uses the demonstration tenant', () => {
    expect(stores.map(({ slug }) => slug)).toEqual(['la-espiga', 'el-vecino', 'la-cuchara']);
    expect(stores.filter(({ tenantId }) => tenantId === TENANT).map(({ slug }) => slug)).toEqual(['la-espiga']);
    expect(SEED_STORES.filter(({ tenantId }) => tenantId === null)).toHaveLength(1);
    expect(new Set(stores.map(({ tenantId }) => tenantId)).size).toBe(3);
  });

  test('follow the rules of the editor', () => {
    expectRules(stores);
  });

  test('have 12, 10 and 10 products, with a SKU each', () => {
    expect(stores.map(({ categories }) => categories.flatMap((category) => category.products).length)).toEqual([12, 10, 10]);
    expect(new Set(products.map(({ sku }) => sku)).size).toBe(32);
  });

  test('are inside the dispatch area', () => {
    const area = JSON.parse(readFileSync(join(E2E, 'dispatch-area.json'), 'utf8')) as Record<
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

describe('test stores', () => {
  const file = join(E2E, 'test-stores.json');
  const all = planStores(TENANT, file);
  const tests = all.slice(SEED_STORES.length);
  const area = (name: string) => {
    const { centerLat, centerLon } = JSON.parse(readFileSync(join(E2E, name), 'utf8')) as Record<string, number>;
    return { lat: centerLat, lon: centerLon };
  };

  test('are added only when their file is given', () => {
    expect(testStoresFile({})).toBeUndefined();
    expect(testStoresFile({ TEST_STORES_FILE: ' ' })).toBeUndefined();
    expect(testStoresFile({ TEST_STORES_FILE: file })).toBe(file);
    expect(tests.map(({ slug }) => slug)).toEqual(['e2e-reuse', 'e2e-tracking', 'e2e-no-couriers', 'e2e-closed', 'e2e-stock']);
    expect(all.slice(0, SEED_STORES.length)).toEqual(stores);
  });

  test('follow the rules of the editor, with their own tenants and SKUs', () => {
    expectRules(tests);
    expect(new Set(all.map(({ tenantId }) => tenantId)).size).toBe(all.length);
    const skus = all.flatMap(({ categories }) => categories.flatMap((category) => category.products.map(({ sku }) => sku)));
    expect(new Set(skus).size).toBe(skus.length);
    for (const { categories } of tests) {
      for (const { photo } of categories.flatMap((category) => category.products)) expect(existsSync(join(PHOTOS, `${photo}.webp`)), photo).toBe(true);
    }
  });

  test('are where the simulated couriers of each test are, and never close, except the closed one', () => {
    const [reuse, tracking, , closed] = tests;
    expect(reuse.location).toEqual(area('reuse-area.json'));
    expect(tracking.location).toEqual(area('tracking-area.json'));
    for (const { slug, schedule } of tests) {
      for (const day of DAYS) expect(schedule[day], slug).toEqual(slug === closed.slug ? [] : [{ opensAt: '00:00', closesAt: '24:00' }]);
    }
  });
});

describe('DEMO_TENANT_ID', () => {
  test('is required and is a UUID', () => {
    expect(demoTenantId({ DEMO_TENANT_ID: TENANT.toUpperCase() })).toBe(TENANT);
    for (const value of [undefined, '', 'demo']) expect(() => demoTenantId({ DEMO_TENANT_ID: value })).toThrow(/DEMO_TENANT_ID/);
  });
});
