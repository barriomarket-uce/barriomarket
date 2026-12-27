'use client';

import Link from '../ui/link';
import { useState } from 'react';
import { MAX_QUANTITY } from '../shop/cart';
import { type Product, SECTIONS, STORE } from '../shop/catalog';
import { formatMoney } from '../shop/money';
import { ButtonLink } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Icon } from '../ui/icon';
import { ProductArt } from '../ui/product-art';
import { CartContents, EmptyCartButton, useCartSummary } from './cart-contents';
import { useCustomer } from './customer';
import { CART_PATH, CHECKOUT_PATH } from './paths';
import { ProductSheet } from './product-sheet';
import { storeBrand, StoreLogo } from '../ui/store-brand';
import styles from './store-screen.module.css';
import { useSectionInView } from './use-section-in-view';

/** CUS-06, and CUS-07 over it. On a computer, the cart is next to the menu. */
export function StoreScreen() {
  const { cart, showToast } = useCustomer();
  const { items, count, subtotal } = useCartSummary();
  const [open, setOpen] = useState<Product>();
  const section = useSectionInView();

  function addOne(product: Product) {
    if (cart.quantityOf(product.id) >= MAX_QUANTITY) return showToast({ text: `El máximo es ${MAX_QUANTITY} por producto` });
    cart.add(product.id);
    showToast({ text: `Agregado: ${product.name}` });
  }

  return (
    <main className={`${storeBrand} ${styles.screen}`}>
      <div className={styles.menu}>
        <div className={styles.cover} aria-hidden="true">
          <Wheat />
        </div>
        <div className={styles.store}>
          <StoreLogo size="medium" />
          <div className={styles.about}>
            <h1 className={styles.name}>{STORE.name}</h1>
            <p className={styles.data}>
              {STORE.neighbourhood} · envío {formatMoney(STORE.deliveryFee)}
            </p>
            <p className={styles.demo}>Catálogo de demostración</p>
          </div>
        </div>
        <nav className={styles.tabs} aria-label="Secciones del menú">
          {SECTIONS.map(({ id, name }) => (
            <a key={id} href={`#${id}`} className={styles.tab} aria-current={id === section ? 'true' : undefined}>
              {name}
            </a>
          ))}
        </nav>
        {SECTIONS.map((section) => (
          <section key={section.id} id={section.id} className={styles.section} aria-labelledby={`${section.id}-titulo`}>
            <h2 id={`${section.id}-titulo`} className={styles.heading}>
              {section.name}
            </h2>
            <ul className={styles.products}>
              {section.products.map((product) => (
                <li key={product.id} className={styles.row}>
                  <button type="button" className={styles.product} aria-haspopup="dialog" onClick={() => setOpen(product)}>
                    <span className={styles.text}>
                      <span className={styles.title}>{product.name}</span>
                      <span className={styles.description}>{product.description}</span>
                      <span className={styles.title}>{formatMoney(product.price)}</span>
                    </span>
                    <ProductArt drawing={product.drawing} />
                  </button>
                  <button type="button" className={styles.add} aria-label={`Agregar ${product.name}`} onClick={() => addOne(product)}>
                    <Icon name="plus" size={18} stroke={2.6} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <aside className={styles.panel} aria-label="Tu carrito">
        <div className={styles.panelHead}>
          <h2 className={styles.heading}>Tu carrito</h2>
          {items.length > 0 && <EmptyCartButton />}
        </div>
        {items.length > 0 ? (
          <>
            <CartContents />
            <ButtonLink href={CHECKOUT_PATH} wide>
              Ir a pagar · {formatMoney(subtotal + STORE.deliveryFee)}
            </ButtonLink>
          </>
        ) : (
          <EmptyState icon="bag" title="Tu carrito está vacío" text="Agrega algo del menú para empezar." />
        )}
      </aside>

      {count > 0 && (
        <Link href={CART_PATH} className={styles.cartBar}>
          <span>
            <span className={styles.count}>{count}</span>
            Ver carrito
          </span>
          <span>{formatMoney(subtotal)}</span>
        </Link>
      )}
      {open && <ProductSheet product={open} mode="add" onClose={() => setOpen(undefined)} />}
    </main>
  );
}

/** Own drawing of the cover. */
function Wheat() {
  return (
    <svg className={styles.wheat} viewBox="0 0 120 120">
      <path d="M60 116V30" />
      {[34, 50, 66, 82].map((y) => (
        <path key={y} d={`M60 ${y + 14}c-14-1-20-9-20-20 12 0 20 7 20 20zM60 ${y + 14}c14-1 20-9 20-20-12 0-20 7-20 20z`} />
      ))}
      <path d="M60 32c-8-8-8-18 0-28 8 10 8 20 0 28z" />
    </svg>
  );
}
