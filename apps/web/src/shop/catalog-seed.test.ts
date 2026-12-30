import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { SECTIONS, STORE } from './catalog';

interface SeedStore {
  slug: string;
  name: string;
  neighbourhood: string;
  location: { lat: number; lon: number };
  deliveryFee: number;
  categories: { name: string; products: { sku: string; name: string; description: string; price: number; photo: string }[] }[];
}

// Both exist until the web reads its catalog from catalog-service (BM-59), which removes this file
test('Strapi starts with the store of the web', () => {
  const path = join(process.cwd(), '../catalog-cms/src/seed/stores.json');
  const store = (JSON.parse(readFileSync(path, 'utf8')) as SeedStore[]).find(({ slug }) => slug === 'la-espiga');
  const cents = (dollars: number) => Math.round(dollars * 100);

  expect(store).toMatchObject({ name: STORE.name, neighbourhood: STORE.neighbourhood, location: STORE.location });
  expect(cents(store?.deliveryFee ?? 0)).toBe(STORE.deliveryFee);
  expect(
    store?.categories.map(({ name, products }) => ({
      name,
      products: products.map(({ sku, photo, price, ...product }) => ({ ...product, id: sku, price: cents(price), drawing: photo })),
    })),
  ).toEqual(SECTIONS.map(({ name, products }) => ({ name, products })));
});
