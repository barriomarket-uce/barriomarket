import { TENANT_ID } from '../orders/testing';
import { type Menu, parseMenu, parseStores, type Store } from './catalog';

type Json = Record<string, unknown>;

/** La Espiga, as catalog-service answers it. */
export function storeJson(changes: Json = {}): Json {
  return {
    slug: 'la-espiga',
    tenantId: TENANT_ID,
    name: 'Panadería La Espiga',
    description: null,
    neighbourhood: 'Batán Alto',
    location: { lat: -0.18229, lon: -78.47344 },
    deliveryFee: '0.90',
    open: true,
    opensAt: null,
    ...changes,
  };
}

export const EL_VECINO = {
  slug: 'el-vecino',
  tenantId: '15af634e-0c92-4945-ae39-30f197739a34',
  name: 'Minimarket El Vecino',
  neighbourhood: 'Iñaquito',
  deliveryFee: '1.25',
};

export function productJson(sku: string, name: string, price: string, changes: Json = {}): Json {
  return { sku, name, description: null, price, available: true, photoUrl: null, ...changes };
}

export const YUCA = productJson('SKU-PAN-YUCA', 'Pan de yuca', '0.35', { description: 'Recién horneado', photoUrl: '/api/v1/catalog/photos/yuca.webp?v=1' });
export const COFFEE = productJson('SKU-CAFE', 'Café pasado', '1.00');
export const MILK = productJson('SKU-LECHE-ENTERA', 'Leche entera', '1.05');

export function menuJson(store: Json = storeJson(), products: Json[] = [YUCA, COFFEE]): Json {
  return { store, categories: [{ id: 'c1', name: 'Todo', products }] };
}

export const aStore = (changes: Json = {}): Store => parseStores({ items: [storeJson(changes)] })[0] as Store;
export const aMenu = (store?: Json, products?: Json[]): Menu => parseMenu(menuJson(store, products));
