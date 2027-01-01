import { type CartItem, type CartLine, itemsOf, unitsIn } from '../shop/cart';
import type { Store } from '../shop/catalog';
import type { Cents } from '../shop/money';
import { useUnitsLeft } from '../shop/use-availability';
import { useMenu } from '../shop/use-catalog';
import { useObservable } from '../state/use-observable';
import { useCustomer } from './customer';

export interface CartViewItem extends CartItem {
  /** What its store has, when it is known and few. It only informs: it never stops the payment */
  unitsLeft?: number;
}

export interface CartView {
  /** empty: there is no cart. The others are of the menu of its store: without it there are no names and no prices */
  status: 'empty' | 'loading' | 'failed' | 'missing' | 'ready';
  lines: readonly CartLine[];
  units: number;
  slug?: string;
  store?: Store;
  items: CartViewItem[];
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
  /** Reads again what is left */
  readUnits: () => void;
}

/** The cart, with the names, prices and availability that its store has now. */
export function useCartView({ revalidate = false } = {}): CartView {
  const { cart, catalog, availability } = useCustomer();
  const { store: ref, lines } = useObservable(cart);
  const menu = useMenu(catalog, ref?.slug, revalidate);
  const unitsLeft = useUnitsLeft(availability, ref?.tenantId);
  const ready = menu.status === 'ready' ? menu : undefined;
  const store = ready?.value.store;
  const items = (ready ? itemsOf(lines, ready.value, (id) => catalog.nameOf(id)) : []).map((item) => ({
    ...item,
    unitsLeft: item.problem ? undefined : unitsLeft(item.productId),
  }));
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
    readUnits: () => {
      if (ref) void availability.read(ref.tenantId, 0);
    },
  };
}
