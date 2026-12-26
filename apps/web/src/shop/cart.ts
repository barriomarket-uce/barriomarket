import { Observable } from '../state/observable';
import { findProduct, type Product } from './catalog';
import type { Cents } from './money';

export const MAX_QUANTITY = 20;
const KEY_PREFIX = 'bm.cart.';

export interface CartLine {
  productId: string;
  quantity: number;
}

export interface CartItem {
  product: Product;
  quantity: number;
  amount: Cents;
}

export interface CartSummary {
  items: CartItem[];
  /** Units, not products */
  count: number;
  subtotal: Cents;
}

/** Names and prices always come from the catalog, never from the storage. */
export function summaryOf(lines: readonly CartLine[]): CartSummary {
  const items = lines.flatMap(({ productId, quantity }) => {
    const product = findProduct(productId);
    return product ? [{ product, quantity, amount: product.price * quantity }] : [];
  });
  return {
    items,
    count: items.reduce((sum, { quantity }) => sum + quantity, 0),
    subtotal: items.reduce((sum, { amount }) => sum + amount, 0),
  };
}

/** Only what can be bought: known products, once each, from 1 to MAX_QUANTITY. */
export function cleanLines(value: unknown): CartLine[] {
  if (!Array.isArray(value)) return [];
  const quantities = new Map<string, number>();
  for (const line of value as Partial<CartLine>[]) {
    const { productId, quantity } = line ?? {};
    if (typeof productId !== 'string' || !findProduct(productId) || !Number.isInteger(quantity) || Number(quantity) < 1) continue;
    quantities.set(productId, Math.min((quantities.get(productId) ?? 0) + Number(quantity), MAX_QUANTITY));
  }
  return [...quantities].map(([productId, quantity]) => ({ productId, quantity }));
}

function read(storage: Storage, key: string): CartLine[] {
  try {
    return cleanLines(JSON.parse(storage.getItem(key) ?? '[]'));
  } catch {
    return [];
  }
}

/** Cart of a user in this tab. order-command-service has no drafts. */
export class Cart extends Observable<readonly CartLine[]> {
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
    return this.getState().find((line) => line.productId === productId)?.quantity ?? 0;
  }

  add(productId: string, quantity = 1): void {
    this.setQuantity(productId, this.quantityOf(productId) + quantity);
  }

  /** 0 removes the product. */
  setQuantity(productId: string, quantity: number): void {
    const line = { productId, quantity: Math.min(quantity, MAX_QUANTITY) };
    const lines = this.getState();
    this.replace(this.quantityOf(productId) > 0 ? lines.map((old) => (old.productId === productId ? line : old)) : [...lines, line]);
  }

  /** Also gives back what was removed. */
  replace(lines: readonly CartLine[]): void {
    const clean = cleanLines(lines);
    if (clean.length > 0) this.storage.setItem(this.key, JSON.stringify(clean));
    else this.storage.removeItem(this.key);
    this.change(clean);
  }

  clear(): void {
    this.replace([]);
  }
}

/** When a user signs out, nothing of any cart stays in the tab. */
export function forgetCarts(storage: Storage): void {
  Object.keys(storage)
    .filter((key) => key.startsWith(KEY_PREFIX))
    .forEach((key) => storage.removeItem(key));
}
