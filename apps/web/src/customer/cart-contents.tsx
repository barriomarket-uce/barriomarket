'use client';

import { useRef, useState } from 'react';
import { MAX_QUANTITY, summaryOf } from '../shop/cart';
import { type Product, STORE } from '../shop/catalog';
import { formatMoney } from '../shop/money';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { TextButton } from '../ui/button';
import { Stepper } from '../ui/stepper';
import styles from './cart-contents.module.css';
import { useCustomer } from './customer';
import { ProductSheet } from './product-sheet';
import { StoreLogo } from '../ui/store-brand';
import { Totals } from './totals';

export function useCartSummary() {
  const { cart } = useCustomer();
  return summaryOf(useObservable(cart));
}

/** Lines and totals of the cart, for its screen and for the panel of the store. */
export function CartContents() {
  const { cart, showToast, cartNotice, setCartNotice } = useCustomer();
  const { items, subtotal } = useCartSummary();
  const [editing, setEditing] = useState<Product>();
  const region = useRef<HTMLDivElement>(null);

  function change(product: Product, quantity: number) {
    if (quantity > 0) return cart.setQuantity(product.id, quantity);
    const undo = cart.remove(product.id);
    // The button that had the focus is gone
    region.current?.focus();
    showToast({ text: `Quitaste ${product.name}`, action: { label: 'Deshacer', run: undo } });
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
      <div className={styles.store}>
        <StoreLogo />
        <b>{STORE.name}</b>
      </div>
      <ul className={styles.lines}>
        {items.map(({ product, quantity, amount }) => (
          <li key={product.id} className={styles.line}>
            <button type="button" className={styles.product} aria-haspopup="dialog" onClick={() => setEditing(product)}>
              <span className={styles.name}>{product.name}</span>
              <span className={styles.amount}>{formatMoney(amount)}</span>
            </button>
            <Stepper name={product.name} value={quantity} max={MAX_QUANTITY} removable onChange={(value) => change(product, value)} />
          </li>
        ))}
      </ul>
      {items.length > 0 && <Totals subtotal={subtotal} />}
      {editing && <ProductSheet product={editing} mode="edit" onClose={() => setEditing(undefined)} />}
    </div>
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
