import { parseUuid } from '../api/uuid';
import { type Cents, parseAmount } from './money';

/** What identifies a store: the slug reads its menu, and the tenant receives its orders. */
export interface StoreRef {
  slug: string;
  tenantId: string;
}

export interface Store extends StoreRef {
  name: string;
  neighbourhood?: string;
  deliveryFee: Cents;
  open: boolean;
  /** Next opening. Missing when it is open, or when it has no opening hours */
  opensAt?: Date;
}

export interface Product {
  /** Its SKU: carts and orders refer to it */
  id: string;
  name: string;
  description?: string;
  price: Cents;
  /** False when it is sold out */
  available: boolean;
  /** Path on the server of the API */
  photoUrl?: string;
}

export interface Section {
  id: string;
  name: string;
  products: readonly Product[];
}

export interface Menu {
  store: Store;
  sections: readonly Section[];
}

/** The answer is not the one of the contract. */
export class InvalidCatalogError extends Error {
  override name = 'InvalidCatalogError';
}

const SLUG = /^(?=.{1,255}$)[a-z0-9]+(-[a-z0-9]+)*$/;
const PHOTO = /^\/api\/v1\/catalog\/photos\/[^/]+$/;

/** Identifier of a store, or undefined when it cannot be one. */
export function parseSlug(value: unknown): string | undefined {
  return typeof value === 'string' && SLUG.test(value) ? value : undefined;
}

type Raw = Record<string, unknown>;
const raw = (value: unknown): Raw => (typeof value === 'object' && value !== null ? (value as Raw) : {});
const optionalText = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new InvalidCatalogError(`Without a valid ${name}`);
  return value;
}

function flag(value: unknown, name: string): boolean {
  return required(typeof value === 'boolean' ? value : undefined, name);
}

function amount(value: unknown, name: string): Cents {
  try {
    return parseAmount(String(value));
  } catch (error) {
    throw new InvalidCatalogError(`Without a valid ${name}`, { cause: error });
  }
}

function list<T>(value: unknown, name: string, parse: (item: Raw) => T): T[] {
  return required(Array.isArray(value) ? value : undefined, name).map((item) => parse(raw(item)));
}

function parseStore(store: Raw): Store {
  const opensAt = new Date(optionalText(store['opensAt']) ?? NaN);
  return {
    slug: required(parseSlug(store['slug']), 'slug'),
    tenantId: required(parseUuid(store['tenantId']), 'tenantId'),
    name: required(optionalText(store['name']), 'name'),
    neighbourhood: optionalText(store['neighbourhood']),
    deliveryFee: amount(store['deliveryFee'], 'deliveryFee'),
    open: flag(store['open'], 'open'),
    opensAt: Number.isNaN(opensAt.getTime()) ? undefined : opensAt,
  };
}

function parseProduct(product: Raw): Product {
  const photoUrl = optionalText(product['photoUrl']);
  return {
    id: required(optionalText(product['sku']), 'sku'),
    name: required(optionalText(product['name']), 'name'),
    description: optionalText(product['description']),
    price: amount(product['price'], 'price'),
    available: flag(product['available'], 'available'),
    photoUrl: photoUrl && PHOTO.test(photoUrl) ? photoUrl : undefined,
  };
}

/** GET /stores */
export function parseStores(body: unknown): Store[] {
  return list(raw(body)['items'], 'items', parseStore);
}

/** GET /stores/{slug}/menu */
export function parseMenu(body: unknown): Menu {
  const menu = raw(body);
  return {
    store: parseStore(raw(menu['store'])),
    sections: list(menu['categories'], 'categories', (category) => ({
      id: required(optionalText(category['id']), 'id'),
      name: required(optionalText(category['name']), 'name'),
      products: list(category['products'], 'products', parseProduct),
    })),
  };
}

export const productsOf = (menu: Menu): Product[] => menu.sections.flatMap(({ products }) => products);

/** The open ones first; the rest of the order is the one of the API. */
export const openFirst = (stores: readonly Store[]): Store[] => [...stores].sort((a, b) => Number(b.open) - Number(a.open));
