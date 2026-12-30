'use client';

import { ButtonLink } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { TopBar } from '../ui/top-bar';
import { CartContents, EmptyCartButton, PayLink } from './cart-contents';
import page from './page.module.css';
import { STORES_PATH, storePath } from './paths';
import { useCartView } from './use-cart-view';

/** CUS-08. Opening it reads the prices again. */
export function CartScreen() {
  const view = useCartView({ revalidate: true });
  return (
    <main className={page.screen}>
      <TopBar title="Tu carrito" back={view.slug ? storePath(view.slug) : STORES_PATH}>
        {view.status !== 'empty' && <EmptyCartButton />}
      </TopBar>
      {view.status === 'empty' ? (
        <EmptyState icon="bag" title="Tu carrito está vacío">
          <ButtonLink href={STORES_PATH}>Explorar tiendas</ButtonLink>
        </EmptyState>
      ) : (
        <>
          <div className={page.body}>
            <CartContents view={view} />
          </div>
          <div className={page.foot}>
            <PayLink view={view} />
          </div>
        </>
      )}
    </main>
  );
}
