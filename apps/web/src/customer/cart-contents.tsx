'use client';

import { useRef, useState } from 'react';
import { type CartItem, MAX_QUANTITY } from '../shop/cart';
import { formatMoney } from '../shop/money';
import { useObservable } from '../state/use-observable';
import { useNow } from '../state/use-now';
import { Banner } from '../ui/banner';
import { Button, ButtonLink, TextButton } from '../ui/button';
import { closedText } from '../ui/store-state';
import { EmptyState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import { Stepper } from '../ui/stepper';
import { StoreLogo } from '../ui/store-brand';
import styles from './cart-contents.module.css';
import { useCustomer } from './customer';
import { CHECKOUT_PATH, STORES_PATH } from './paths';
import { ProductSheet } from './product-sheet';
import { Totals } from './totals';
import { shortageText, unitsLeftText } from './units-left';
import type { CartView } from './use-cart-view';

const PROBLEMS = { 'sold-out': 'Agotado', gone: 'La tienda ya no lo vende' } as const;
const UNKNOWN_PRODUCT = 'Un producto que la tienda ya no vende';

/** Lines and totals of the cart, for its screen and for the panel of the store. */
export function CartContents({ view }: { view: CartView }) {
  const { cart, showToast, cartNotice, setCartNotice } = useCustomer();
  const { status, store, items, subtotal, lines, retry } = view;
  const [editingId, setEditing] = useState<string>();
  const region = useRef<HTMLDivElement>(null);
  const editing = items.find(({ productId, problem }) => productId === editingId && !problem);

  function change({ productId, name }: CartItem, quantity: number) {
    if (quantity > 0) return cart.setQuantity(productId, quantity);
    const undo = cart.remove(productId);
    // The button that had the focus is gone
    region.current?.focus();
    showToast({ text: name ? `Quitaste ${name}` : 'Quitaste un producto', action: { label: 'Deshacer', run: undo } });
  }

  if (status === 'loading') return <Skeleton rows={Math.min(lines.length, 5)} label="Cargando tu carrito" />;
  if (status === 'failed') {
    return (
      <EmptyState icon="no-signal" title="No pudimos consultar la tienda" text="Tus productos siguen guardados.">
        <Button onClick={retry}>Reintentar</Button>
      </EmptyState>
    );
  }
  if (!store) {
    return (
      <EmptyState icon="store" title="Esta tienda ya no está disponible" text="Tus productos siguen guardados, pero ahora no se pueden pedir.">
        <ButtonLink href={STORES_PATH}>Explorar tiendas</ButtonLink>
      </EmptyState>
    );
  }
  return (
    <div className={styles.cart} ref={region} tabIndex={-1} role="group" aria-label="Productos del carrito">
      {cartNotice && (
        <Banner tone="warning" role="status">
          <div className={styles.notice}>
            {cartNotice}
            <TextButton onClick={() => setCartNotice(undefined)}>Entendido</TextButton>
          </div>
        </Banner>
      )}
      <CartWarnings view={view} />
      <div className={styles.store}>
        <StoreLogo of={{ status: 'known', store }} />
        <b>{store.name}</b>
      </div>
      <ul className={styles.lines}>
        {items.map((item) => {
          const { productId, name = UNKNOWN_PRODUCT, quantity, amount, problem, unitsLeft = MAX_QUANTITY } = item;
          if (problem) {
            return (
              <li key={productId} className={styles.line}>
                <div className={`${styles.product} ${styles.unavailable}`}>
                  <span className={styles.name}>{name}</span>
                  <span className={styles.problem}>{PROBLEMS[problem]}</span>
                </div>
                <TextButton onClick={() => change(item, 0)}>
                  Quitar <span className="visually-hidden">{name}</span>
                </TextButton>
              </li>
            );
          }
          return (
            <li key={productId} className={styles.line}>
              <button type="button" className={styles.product} aria-haspopup="dialog" onClick={() => setEditing(productId)}>
                <span className={styles.name}>{name}</span>
                <span className={styles.amount}>{formatMoney(amount)}</span>
                {unitsLeft < quantity && <span className={styles.problem}>{unitsLeftText(unitsLeft, 'Solo ')}</span>}
              </button>
              <Stepper name={name} value={quantity} max={Math.min(MAX_QUANTITY, Math.max(unitsLeft, quantity))} removable onChange={(value) => change(item, value)} />
            </li>
          );
        })}
      </ul>
      {items.length > 0 && <Totals subtotal={subtotal} deliveryFee={store.deliveryFee} />}
      {editing?.product && (
        <ProductSheet store={store} product={editing.product} unitsLeft={editing.unitsLeft} mode="edit" onClose={() => setEditing(undefined)} />
      )}
    </div>
  );
}

interface CartWarningsProps {
  view: CartView;
  /** Something else on the screen already says it, or it may be about the units of an order that did arrive */
  withoutUnits?: boolean;
}

/** Why the cart cannot be paid now, or why its prices may be old. What is left only warns: the server decides. */
export function CartWarnings({ view: { store, stale, blocked, items, retry }, withoutUnits = false }: CartWarningsProps) {
  const now = useNow();
  if (!store) return null;
  const shortages = items.flatMap(({ name = UNKNOWN_PRODUCT, quantity, unitsLeft }) =>
    !withoutUnits && unitsLeft !== undefined && unitsLeft < quantity ? shortageText(name, quantity, unitsLeft) : [],
  );
  const names = items.flatMap(({ problem, name = UNKNOWN_PRODUCT }) => (problem ? name : []));
  return (
    <>
      {stale && (
        <Banner tone="warning" role="status">
          <div className={styles.notice}>
            No pudimos actualizar los precios. Mostramos lo último que sabemos.
            <TextButton onClick={retry}>Reintentar</TextButton>
          </div>
        </Banner>
      )}
      {blocked === 'closed' && (
        <Banner tone="warning" role="status">
          <div className={styles.notice}>
            {closedText(store, now)} Tu carrito sigue aquí.
            <TextButton onClick={retry}>Actualizar</TextButton>
          </div>
        </Banner>
      )}
      {names.length > 0 && (
        <Banner tone="warning" role="status">
          La tienda no tiene ahora: {names.join(', ')}. Para hacer un pedido nuevo, quítalo del carrito.
        </Banner>
      )}
      {shortages.length > 0 && (
        <Banner tone="warning" role="status">
          {shortages.join(' ')} Cambia tu carrito o intenta el pedido: la tienda lo confirma en ese momento.
        </Banner>
      )}
    </>
  );
}

/** The way to the checkout. An order that may have arrived can always be repeated there, whatever the menu says now. */
export function PayLink({ view: { canPay, total } }: { view: CartView }) {
  const { cart, checkout } = useCustomer();
  useObservable(checkout);
  if (canPay) {
    return (
      <ButtonLink href={CHECKOUT_PATH} wide>
        Ir a pagar · {formatMoney(total)}
      </ButtonLink>
    );
  }
  if (checkout.isUnresolved(cart)) {
    return (
      <ButtonLink href={CHECKOUT_PATH} wide>
        Revisar tu pedido
      </ButtonLink>
    );
  }
  return (
    <Button wide disabled>
      Ir a pagar
    </Button>
  );
}

/** "Vaciar", with the way back. */
export function EmptyCartButton() {
  const { cart, showToast } = useCustomer();
  return (
    <TextButton
      onClick={() => {
        const undo = cart.remove();
        showToast({ text: 'Vaciaste tu carrito', action: { label: 'Deshacer', run: undo } });
      }}
    >
      Vaciar
    </TextButton>
  );
}
