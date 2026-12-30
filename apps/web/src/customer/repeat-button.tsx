'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Order } from '../orders/order';
import { reorder } from '../orders/reorder';
import { findStore } from '../shop/catalog-reader';
import { Button } from '../ui/button';
import { closedText } from '../ui/store-state';
import { useCustomer } from './customer';
import { CART_PATH } from './paths';

const NO_ANSWER = 'No pudimos consultar la tienda. Vuelve a intentar.';
const NO_STORE = 'La tienda de este pedido ya no está disponible.';

/** Fills the cart with the products of an order that its store can sell now. If something fails, the cart stays as it is. */
export function RepeatButton({ order, small = false }: { order: Order; small?: boolean }) {
  const router = useRouter();
  const { catalog, repeatInCart, showToast, setCartNotice } = useCustomer();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Gives what to say when it cannot be repeated */
  async function repeat(): Promise<string | undefined> {
    // The order has the tenant of the store, and its menu is read by the slug
    const stores = await catalog.readStores();
    const found = findStore(catalog.getState(), order.tenantId);
    if (found.status !== 'known') return stores.status === 'ready' ? NO_STORE : NO_ANSWER;
    const menu = await catalog.readMenu(found.store.slug);
    if (menu.status === 'missing') return NO_STORE;
    // A copy that could not be renewed does not say what there is now
    if (menu.status !== 'ready' || menu.stale) return NO_ANSWER;
    const { store } = menu.value;
    if (!store.open) return closedText(store, new Date());
    const { lines, missing } = reorder(order, menu.value);
    if (lines.length === 0) return 'La tienda ya no tiene estos productos.';
    // The user went to another screen meanwhile
    if (!mounted.current) return undefined;
    repeatInCart(store, lines, () => {
      setCartNotice(missing.length > 0 ? `La tienda no tiene ahora: ${missing.join(', ')}.` : undefined);
      router.push(CART_PATH);
    });
    return undefined;
  }

  async function onClick() {
    setBusy(true);
    const problem = await repeat();
    if (!mounted.current) return;
    setBusy(false);
    if (problem) showToast({ text: problem });
  }

  return (
    <Button size="md" tone={small ? 'neutral' : 'primary'} wide={!small} busy={busy} onClick={() => void onClick()}>
      {small ? 'Repetir' : 'Repetir pedido'}
    </Button>
  );
}
