'use client';

import { STORE } from '../shop/catalog';
import { formatMoney } from '../shop/money';
import { ButtonLink } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { TopBar } from '../ui/top-bar';
import { CartContents, EmptyCartButton, useCartSummary } from './cart-contents';
import page from './page.module.css';
import { CHECKOUT_PATH, SHOP_PATH } from './paths';

/** CUS-08. */
export function CartScreen() {
  const { items, subtotal } = useCartSummary();
  const isEmpty = items.length === 0;
  return (
    <main className={page.screen}>
      <TopBar title="Tu carrito" back={SHOP_PATH}>
        {!isEmpty && <EmptyCartButton />}
      </TopBar>
      {isEmpty ? (
        <EmptyState icon="bag" title="Tu carrito está vacío">
          <ButtonLink href={SHOP_PATH}>Ir a la tienda</ButtonLink>
        </EmptyState>
      ) : (
        <>
          <div className={page.body}>
            <CartContents />
          </div>
          <div className={page.foot}>
            <ButtonLink href={CHECKOUT_PATH} wide>
              Ir a pagar · {formatMoney(subtotal + STORE.deliveryFee)}
            </ButtonLink>
          </div>
        </>
      )}
    </main>
  );
}
