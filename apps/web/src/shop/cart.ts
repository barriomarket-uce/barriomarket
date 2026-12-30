import { parseUuid } from '../api/uuid';
import type { NewOrder } from '../orders/orders-api';
import { Observable } from '../state/observable';
import { type Menu, parseSlug, type Product, productsOf, type StoreRef } from './catalog';
import type { Cents } from './money';
import { ATTEMPT_PREFIX } from './order-attempt';

export const MAX_QUANTITY = 20;
const KEY_PREFIX = 'bm.cart.';

export interface CartLine {
  productId: string;
  quantity: number;
}

/** All the lines are of one store. Without lines there is no store. */
export interface CartState {
  store?: StoreRef;
  lines: readonly CartLine[];
}

const EMPTY: CartState = { lines: [] };

export interface CartItem {
  productId: string;
  /** Missing when the product is gone and this page never read it */
  name?: string;
  quantity: number;
  /** Missing when the store does not sell it any more */
  product?: Product;
  /** Why it cannot be bought */
  problem?: 'sold-out' | 'gone';
  /** 0 when it cannot be bought */
  amount: Cents;
}

/** The lines as the menu of now has them. Names and prices never come from the storage. */
export function itemsOf(lines: readonly CartLine[], menu: Menu, nameOf: (productId: string) => string | undefined): CartItem[] {
  const products = new Map(productsOf(menu).map((product) => [product.id, product]));
  return lines.map(({ productId, quantity }) => {
    const product = products.get(productId);
    if (!product) return { productId, name: nameOf(productId), quantity, problem: 'gone', amount: 0 };
    if (!product.available) return { productId, name: product.name, quantity, product, problem: 'sold-out', amount: 0 };
    return { productId, name: product.name, quantity, product, amount: product.price * quantity };
  });
}

/** Units, not products */
export const unitsIn = (lines: readonly CartLine[]): number => lines.reduce((sum, { quantity }) => sum + quantity, 0);

/** Products once each, from 1 to MAX_QUANTITY. Only the menu knows which ones can be bought. */
export function cleanLines(value: unknown): CartLine[] {
  if (!Array.isArray(value)) return [];
  const quantities = new Map<string, number>();
  for (const line of value as Partial<CartLine>[]) {
    const { productId, quantity } = line ?? {};
    if (typeof productId !== 'string' || productId === '' || !Number.isInteger(quantity) || Number(quantity) < 1) continue;
    quantities.set(productId, Math.min((quantities.get(productId) ?? 0) + Number(quantity), MAX_QUANTITY));
  }
  return [...quantities].map(([productId, quantity]) => ({ productId, quantity }));
}

/** Anything else is an empty cart, also the list of lines without a store that this app stored before BM-59. */
function parseCart(value: unknown): CartState {
  const { store, lines } = (value ?? {}) as { store?: Partial<StoreRef>; lines?: unknown };
  const slug = parseSlug(store?.slug);
  const tenantId = parseUuid(store?.tenantId);
  const clean = cleanLines(lines);
  return slug && tenantId && clean.length > 0 ? { store: { slug, tenantId }, lines: clean } : EMPTY;
}

function read(storage: Storage, key: string): CartState {
  try {
    return parseCart(JSON.parse(storage.getItem(key) ?? 'null'));
  } catch {
    return EMPTY;
  }
}

/** Cart of a user in this tab. order-command-service has no drafts. */
export class Cart extends Observable<CartState> {
  private readonly key: string;

  constructor(
    private readonly storage: Storage,
    username: string,
  ) {
    const key = KEY_PREFIX + username;
    super(read(storage, key));
    this.key = key;
  }

  quantityOf(productId: string): number {
    return this.getState().lines.find((line) => line.productId === productId)?.quantity ?? 0;
  }

  /** Whether something of this store can be added without losing what there is. */
  accepts({ tenantId }: Pick<StoreRef, 'tenantId'>): boolean {
    const { store } = this.getState();
    return store === undefined || store.tenantId === tenantId;
  }

  /** False, and no change, when the cart is of another store: the user must decide it first. */
  add(store: StoreRef, productId: string, quantity = 1): boolean {
    if (!this.accepts(store)) return false;
    this.replace(store, [...this.getState().lines, { productId, quantity }]);
    return true;
  }

  /** Of a product that is there. From 1 to MAX_QUANTITY; to take it out, remove. */
  setQuantity(productId: string, quantity: number): void {
    const { store, lines } = this.getState();
    if (store) this.replace(store, lines.map((line) => (line.productId === productId ? { productId, quantity } : line)));
  }

  /** Removes a product, or all of them, and returns how to undo it without losing later changes. */
  remove(productId?: string): () => void {
    const before = this.getState();
    const { store } = before;
    if (!store) return () => undefined;
    const removed = productId === undefined ? before.lines : before.lines.filter((line) => line.productId === productId);
    this.replace(store, before.lines.filter((line) => !removed.includes(line)));
    const after = this.getState();
    return () => {
      // A cart of another store started meanwhile: they never mix
      if (!this.accepts(store)) return;
      const now = this.getState();
      this.replace(store, now === after ? before.lines : [...now.lines, ...removed]);
    };
  }

  /** Starts again with these lines, of this store. */
  replace({ slug, tenantId }: StoreRef, lines: readonly CartLine[]): void {
    const clean = cleanLines(lines);
    const state = clean.length > 0 ? { store: { slug, tenantId }, lines: clean } : EMPTY;
    if (state.store) this.storage.setItem(this.key, JSON.stringify(state));
    else this.storage.removeItem(this.key);
    this.change(state);
  }

  /** Takes out what was ordered, and only that: what was added meanwhile stays. */
  take({ tenantId, lines: ordered }: Pick<NewOrder, 'tenantId' | 'lines'>): void {
    // From the storage: if the user signed out meanwhile there is no cart there, and it must not come back
    const { store, lines } = read(this.storage, this.key);
    if (!store) return this.change(EMPTY);
    if (store.tenantId !== tenantId) return;
    const quantities = new Map(ordered.map(({ productId, quantity }) => [productId, quantity]));
    this.replace(store, lines.map((line) => ({ ...line, quantity: line.quantity - (quantities.get(line.productId) ?? 0) })));
  }
}

/** When a user signs out, nothing of any cart, or of an order without an answer, stays in the tab. */
export function forgetCarts(storage: Storage): void {
  Object.keys(storage)
    .filter((key) => key.startsWith(KEY_PREFIX) || key.startsWith(ATTEMPT_PREFIX))
    .forEach((key) => storage.removeItem(key));
}
