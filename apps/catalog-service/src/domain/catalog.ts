import type { WeeklySchedule } from './schedule.js';

export interface Store {
  slug: string;
  tenantId: string;
  name: string;
  description: string | null;
  neighbourhood: string | null;
  location: { lat: number; lon: number };
  deliveryFee: string;
  schedule: WeeklySchedule;
}

export interface Photo {
  file: string;
  /** Changes when the photo changes, also when the file keeps its name. */
  version: string;
}

export interface Product {
  sku: string;
  name: string;
  description: string | null;
  price: string;
  available: boolean;
  photo: Photo | null;
}

export interface Category {
  id: string;
  name: string;
  products: Product[];
}

/** A store and its menu. */
export interface StoreCatalog {
  store: Store;
  categories: Category[];
}

/** What the editor has published, as separate documents. */
export interface PublishedDocuments {
  stores: (Store & { id: string })[];
  categories: { id: string; name: string; position: number; storeId: string | null }[];
  products: (Product & { categoryId: string | null })[];
}

/** What finds a store without reading all of them. */
export interface CatalogIndex {
  stores: Store[];
  /** SKU to the tenant that sells it. */
  tenantBySku: Record<string, string>;
  photos: string[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'es');

/**
 * Joins the documents. A product without a category, or whose category has no published store, stays out: Strapi
 * keeps them when somebody deletes a category or unpublishes a store (ADR-018).
 */
export function joinCatalog({ stores, categories, products }: PublishedDocuments): StoreCatalog[] {
  const productsOf = (categoryId: string): Product[] =>
    products
      .filter((product) => product.categoryId === categoryId)
      .map(({ sku, name, description, price, available, photo }) => ({ sku, name, description, price, available, photo }))
      .sort(byName);
  const categoriesOf = (storeId: string): Category[] =>
    categories
      .filter((category) => category.storeId === storeId)
      .sort((a, b) => a.position - b.position || byName(a, b))
      .map(({ id, name }) => ({ id, name, products: productsOf(id) }))
      .filter((category) => category.products.length > 0);

  return stores.map(({ id, ...store }) => ({ store, categories: categoriesOf(id) })).sort((a, b) => byName(a.store, b.store));
}

export function indexOf(catalog: readonly StoreCatalog[]): CatalogIndex {
  const sold = catalog.flatMap(({ store, categories }) => productsIn(categories).map((product) => ({ product, tenantId: store.tenantId })));
  return {
    stores: catalog.map(({ store }) => store),
    tenantBySku: Object.fromEntries(sold.map(({ product, tenantId }) => [product.sku, tenantId])),
    photos: [...new Set(sold.flatMap(({ product }) => product.photo?.file ?? []))],
  };
}

export function findProduct({ categories }: StoreCatalog, sku: string): { product: Product; category: Category } | undefined {
  for (const category of categories) {
    const product = category.products.find((candidate) => candidate.sku === sku);
    if (product) return { product, category };
  }
  return undefined;
}

/** The products of a list of SKUs, in its order and without repeating, and the ones that the store does not have. */
export function pickProducts(catalog: StoreCatalog, skus: readonly string[]): { products: Product[]; unknown: string[] } {
  const products: Product[] = [];
  const unknown: string[] = [];
  for (const sku of new Set(skus)) {
    const found = findProduct(catalog, sku);
    if (found) products.push(found.product);
    else unknown.push(sku);
  }
  return { products, unknown };
}

function productsIn(categories: readonly Category[]): Product[] {
  return categories.flatMap(({ products }) => products);
}
