import { type CartItem, type CartLine, itemsOf, unitsIn } from '../shop/cart';
import type { Store } from '../shop/catalog';
import type { Cents } from '../shop/money';
import { useMenu } from '../shop/use-catalog';
import { useObservable } from '../state/use-observable';
import { useCustomer } from './customer';

export interface CartView {
  /** empty: there is no cart. The others are of the menu of its store: without it there are no names and no prices */
  status: 'empty' | 'loading' | 'failed' | 'missing' | 'ready';
  lines: readonly CartLine[];
  units: number;
  slug?: string;
  store?: Store;
  items: CartItem[];
  subtotal: Cents;
  /** With the delivery */
  total: Cents;
  /** The last read failed: the prices are the ones of before */
  stale: boolean;
  /** Why it cannot be paid, when the menu is there */
  blocked?: 'closed' | 'products';
  canPay: boolean;
  /** Reads the menu again */
  retry: () => void;
}

/** The cart, with the names, prices and availability that its store has now. */
export function useCartView({ revalidate = false } = {}): CartView {
  const { cart, catalog } = useCustomer();
  const { store: ref, lines } = useObservable(cart);
  const menu = useMenu(catalog, ref?.slug, revalidate);
  const ready = menu.status === 'ready' ? menu : undefined;
  const store = ready?.value.store;
  const items = ready ? itemsOf(lines, ready.value, (id) => catalog.nameOf(id)) : [];
  const subtotal = items.reduce((sum, { amount }) => sum + amount, 0);
  const blocked = store && !store.open ? 'closed' : items.some(({ problem }) => problem) ? 'products' : undefined;
  return {
    status: ref ? menu.status : 'empty',
    lines,
    units: unitsIn(lines),
    slug: ref?.slug,
    store,
    items,
    subtotal,
    total: subtotal + (store?.deliveryFee ?? 0),
    stale: ready?.stale ?? false,
    blocked,
    canPay: ready !== undefined && blocked === undefined,
    retry: () => {
      if (ref) void catalog.readMenu(ref.slug, 0);
    },
  };
}
