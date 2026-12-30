import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { HttpError, NetworkError } from '../api/errors';
import { type GeoPoint, metersBetween } from '../map/geo';
import { InvalidCatalogError, openFirst, parseMenu, parseSlug, parseStores } from './catalog';
import { CatalogApi } from './catalog-api';
import { DEMO_ADDRESSES } from './demo-addresses';
import { aStore, menuJson, productJson, storeJson, YUCA } from './testing';

const readJson = (path: string) => JSON.parse(readFileSync(join(process.cwd(), path), 'utf8')) as unknown;

describe('the answers of the catalog', () => {
  test('are read with the amounts in cents, and without the nulls', () => {
    expect(parseMenu(menuJson(storeJson({ open: false, opensAt: '2026-12-31T16:00:00Z' }), [YUCA, productJson('A', 'Otro', '10.05', { available: false })]))).toEqual({
      store: {
        slug: 'la-espiga',
        tenantId: '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90',
        name: 'Panadería La Espiga',
        neighbourhood: 'Batán Alto',
        deliveryFee: 90,
        open: false,
        opensAt: new Date('2026-12-31T16:00:00Z'),
      },
      sections: [
        {
          id: 'c1',
          name: 'Todo',
          products: [
            { id: 'SKU-PAN-YUCA', name: 'Pan de yuca', description: 'Recién horneado', price: 35, available: true, photoUrl: '/api/v1/catalog/photos/yuca.webp?v=1' },
            { id: 'A', name: 'Otro', price: 1005, available: false },
          ],
        },
      ],
    });
  });

  test.each([
    ['slug', '../x'],
    ['slug', null],
    ['tenantId', 'la-espiga'],
    ['name', ''],
    ['deliveryFee', 0.9],
    ['deliveryFee', null],
    ['open', 'true'],
  ])('a store with this %s is not valid: %s', (name, value) => {
    expect(() => parseStores({ items: [storeJson({ [name]: value })] })).toThrow(InvalidCatalogError);
  });

  test.each([
    ['sku', ''],
    ['name', null],
    ['price', '1.5'],
    ['price', '-1.00'],
    ['available', null],
  ])('a product with this %s is not valid: %s', (name, value) => {
    expect(() => parseMenu(menuJson(storeJson(), [{ ...YUCA, [name]: value }]))).toThrow(InvalidCatalogError);
  });

  test.each([undefined, null, [], {}, { items: null }, { items: [null] }])('something else is not a list of stores: %j', (body) => {
    expect(() => parseStores(body)).toThrow(InvalidCatalogError);
  });

  test('what is optional and wrong is left out', () => {
    expect(aStore({ opensAt: 'soon', neighbourhood: 7 })).toMatchObject({ opensAt: undefined, neighbourhood: undefined });
    for (const photoUrl of ['https://other.example/a.webp', '//other.example/a.webp', '/api/v1/catalog/photos/../orders', 'javascript:alert(1)']) {
      expect(parseMenu(menuJson(storeJson(), [{ ...YUCA, photoUrl }])).sections[0]?.products[0]?.photoUrl).toBeUndefined();
    }
  });

  test('only a slug can be one', () => {
    expect(['la-espiga', 'a', 'x1-2'].map(parseSlug)).toEqual(['la-espiga', 'a', 'x1-2']);
    for (const text of [null, '', 'La-Espiga', '../orders', 'a--b', 'a/b', 'a?b', 'a'.repeat(256)]) expect(parseSlug(text)).toBeUndefined();
  });

  test('the open stores go first, in the order of the API', () => {
    const stores = [aStore({ slug: 'a', open: false }), aStore({ slug: 'b' }), aStore({ slug: 'c', open: false }), aStore({ slug: 'd' })];
    expect(openFirst(stores).map(({ slug }) => slug)).toEqual(['b', 'd', 'a', 'c']);
  });
});

describe('catalog api', () => {
  const request = vi.fn<(path: string) => Promise<Response>>();
  const api = new CatalogApi({ request });

  test('reads the stores and the menu of one', async () => {
    request.mockResolvedValueOnce(Response.json({ items: [storeJson()] })).mockResolvedValueOnce(Response.json(menuJson()));
    expect(await api.stores()).toHaveLength(1);
    expect((await api.menu('la-espiga'))?.store.name).toBe('Panadería La Espiga');
    expect(request.mock.calls.map(([path]) => path)).toEqual(['/api/v1/stores', '/api/v1/stores/la-espiga/menu']);
  });

  test('only a 404 says that a store does not exist', async () => {
    request.mockRejectedValueOnce(new HttpError(404));
    expect(await api.menu('x')).toBeUndefined();
    for (const error of [new HttpError(503), new NetworkError('x')]) {
      request.mockRejectedValueOnce(error);
      await expect(api.menu('x')).rejects.toBe(error);
    }
  });
});

test('the stores of the seed and the addresses are in the dispatch area, less than 3 km from each other', () => {
  const area = readJson('../e2e-tests/dispatch-area.json') as Record<'centerLat' | 'centerLon' | 'radiusKm', number>;
  const seed = readJson('../catalog-cms/src/seed/stores.json') as { slug: string; location: GeoPoint }[] | { stores: { slug: string; location: GeoPoint }[] };
  const stores = Array.isArray(seed) ? seed : seed.stores;
  const points = [...stores, ...DEMO_ADDRESSES].map(({ location }) => location);
  expect(points).toHaveLength(6);
  for (const point of points) {
    expect(metersBetween(point, { lat: area.centerLat, lon: area.centerLon })).toBeLessThan(area.radiusKm * 1_000);
    for (const other of points) expect(metersBetween(point, other)).toBeLessThan(3_000);
  }
});
