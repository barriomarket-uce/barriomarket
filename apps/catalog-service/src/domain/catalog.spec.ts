import { describe, expect, test } from 'vitest';
import { documents, ESPIGA, VECINO } from '../../test/support/documents.js';
import { findProduct, indexOf, joinCatalog, pickProducts } from './catalog.js';
import { toMoney } from './money.js';

describe('catalog', () => {
  test('stores and products by name, and categories by position', () => {
    const [vecino, espiga] = joinCatalog(documents());
    expect([vecino.store.slug, espiga.store.slug]).toEqual(['el-vecino', 'la-espiga']);
    expect(espiga.categories.map(({ name, products }) => [name, products.map(({ sku }) => sku)])).toEqual([
      ['Panes', ['SKU-AGOTADO', 'SKU-PAN']],
      ['Tortas', ['SKU-TORTA']],
    ]);
    // Sold out is not the same as absent
    expect(espiga.categories[0].products[0].available).toBe(false);
  });

  test('what has no published store or no category stays out', () => {
    const source = documents();
    source.stores = source.stores.filter(({ slug }) => slug !== 'el-vecino');
    source.categories.push({ id: 'orphan', name: 'Sin tienda', position: 1, storeId: null }, { id: 'empty', name: 'Vacía', position: 3, storeId: 'store-la-espiga' });
    source.products.push(
      { ...source.products[0], sku: 'SKU-SIN-CATEGORIA', categoryId: null },
      { ...source.products[0], sku: 'SKU-CATEGORIA-BORRADA', categoryId: 'deleted' },
      { ...source.products[0], sku: 'SKU-SIN-TIENDA', categoryId: 'orphan' },
    );
    const catalog = joinCatalog(source);
    const index = indexOf(catalog);
    expect(catalog.map(({ categories }) => categories.map(({ id }) => id))).toEqual([['breads', 'cakes']]);
    expect(index.tenantBySku).toEqual({ 'SKU-AGOTADO': ESPIGA, 'SKU-PAN': ESPIGA, 'SKU-TORTA': ESPIGA });
    expect(index.photos).toEqual(['sku-agotado.webp', 'sku-pan.webp', 'sku-torta.webp']);
  });

  test('the index finds the store of a SKU, and lists a shared photo once', () => {
    const source = documents();
    source.products[1].photo = source.products[0].photo;
    source.products[2].photo = null;
    const index = indexOf(joinCatalog(source));
    expect(index.tenantBySku['SKU-ARROZ']).toBe(VECINO);
    expect(index.photos).toEqual(['sku-arroz.webp', 'sku-pan.webp']);
  });

  test('finds products in the order of the request, without repeating', () => {
    const espiga = joinCatalog(documents())[1];
    expect(findProduct(espiga, 'SKU-TORTA')?.category.name).toBe('Tortas');
    expect(findProduct(espiga, 'SKU-ARROZ')).toBeUndefined();
    const { products, unknown } = pickProducts(espiga, ['SKU-TORTA', 'SKU-ARROZ', 'SKU-PAN', 'SKU-TORTA', 'NADA', 'NADA']);
    expect(products.map(({ sku }) => sku)).toEqual(['SKU-TORTA', 'SKU-PAN']);
    expect(unknown).toEqual(['SKU-ARROZ', 'NADA']);
  });
});

test('money has 2 decimals', () => {
  expect([0, 0.9, 1.1, 4.5, 12, '3.25', 1234.05].map(toMoney)).toEqual(['0.00', '0.90', '1.10', '4.50', '12.00', '3.25', '1234.05']);
  for (const value of [null, undefined, '', ' ', 'x', Number.NaN, Infinity, -1]) expect(() => toMoney(value)).toThrow('Not an amount');
});
