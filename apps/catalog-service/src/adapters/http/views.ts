import type { Category, Product, Store, StoreCatalog } from '../../domain/catalog.js';
import { DAYS, openingAt, toLocalIso } from '../../domain/schedule.js';

export const PHOTOS_PATH = '/api/v1/catalog/photos';

/** The answers of openapi.yaml. open and opensAt are calculated here, in every answer, and never saved. */
export function storeSummary(store: Store, now: Date) {
  const { open, opensAt } = openingAt(store.schedule, now);
  const { slug, tenantId, name, description, neighbourhood, location, deliveryFee } = store;
  return {
    slug,
    tenantId,
    name,
    description,
    neighbourhood,
    location,
    deliveryFee,
    open,
    opensAt: opensAt && toLocalIso(opensAt),
  };
}

export function storeDetail(store: Store, now: Date) {
  // Monday first, as in the panel
  const week = [...DAYS.slice(1), DAYS[0]];
  return { ...storeSummary(store, now), schedule: Object.fromEntries(week.map((day) => [day, store.schedule[day]])) };
}

export function menu({ store, categories }: StoreCatalog, now: Date) {
  return {
    store: storeSummary(store, now),
    categories: categories.map(({ id, name, products }) => ({ id, name, products: products.map(product) })),
  };
}

export function productDetail(store: Store, category: Category, item: Product, now: Date) {
  return { ...product(item), category: { id: category.id, name: category.name }, store: storeSummary(store, now) };
}

function product({ sku, name, description, price, available, photo }: Product) {
  // A photo that is replaced can keep its name: v changes with it, so the browsers can keep each address for a year
  return {
    sku,
    name,
    description,
    price,
    available,
    photoUrl: photo && `${PHOTOS_PATH}/${encodeURIComponent(photo.file)}?v=${photo.version}`,
  };
}
