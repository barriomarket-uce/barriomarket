'use client';

import { useState } from 'react';
import { type Product, productsOf, type Store } from '../shop/catalog';
import { formatMoney } from '../shop/money';
import { useUnitsLeft } from '../shop/use-availability';
import { useMenu } from '../shop/use-catalog';
import { useNow } from '../state/use-now';
import { Banner } from '../ui/banner';
import { Button, ButtonLink, TextButton } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Icon } from '../ui/icon';
import Link from '../ui/link';
import { ProductPhoto } from '../ui/product-photo';
import { Skeleton } from '../ui/skeleton';
import { storeBrand, StoreLogo } from '../ui/store-brand';
import { closedText, StoreState } from '../ui/store-state';
import { TopBar } from '../ui/top-bar';
import { CartBar } from './cart-bar';
import { CartContents, EmptyCartButton, PayLink } from './cart-contents';
import { useCustomer } from './customer';
import page from './page.module.css';
import { STORES_PATH } from './paths';
import { ProductSheet } from './product-sheet';
import styles from './store-screen.module.css';
import { unitsLeftText } from './units-left';
import { useCartView } from './use-cart-view';
import { useSectionInView } from './use-section-in-view';

const anchorOf = (sectionId: string) => `seccion-${sectionId}`;

/** CUS-06, and CUS-07 over it. On a computer, the cart is next to the menu. */
export function StoreScreen({ slug }: { slug: string }) {
  const { catalog, availability, addToCart } = useCustomer();
  const menu = useMenu(catalog, slug);
  // Apart from the menu, which does not wait for it
  const unitsLeft = useUnitsLeft(availability, menu.status === 'ready' ? menu.value.store.tenantId : undefined);
  const cart = useCartView();
  const now = useNow();
  const [openId, setOpen] = useState<string>();
  const sections = menu.status === 'ready' ? menu.value.sections.filter(({ products }) => products.length > 0) : [];
  const current = useSectionInView(sections.map(({ id }) => anchorOf(id)));

  if (menu.status === 'missing') return <StoreNotFound />;
  if (menu.status !== 'ready') {
    return (
      <main className={page.screen}>
        <TopBar title="Tienda" back={STORES_PATH} />
        <div className={page.body}>
          {menu.status === 'loading' ? (
            <Skeleton rows={6} label="Cargando la tienda" />
          ) : (
            <EmptyState icon="no-signal" title="No pudimos cargar la tienda" text="Revisa tu conexión y vuelve a intentar.">
              <Button onClick={() => void catalog.readMenu(slug, 0)}>Reintentar</Button>
            </EmptyState>
          )}
        </div>
      </main>
    );
  }

  const { store } = menu.value;
  // As the menu of now has it: it can be read again while the sheet is open
  const open = productsOf(menu.value).find(({ id }) => id === openId);
  const refresh = () => void catalog.readMenu(slug, 0);
  return (
    <main className={`${storeBrand} ${styles.screen}`}>
      <div className={styles.menu}>
        <div className={styles.cover}>
          <Link href={STORES_PATH} className={styles.back} aria-label="Volver">
            <Icon name="back" size={22} />
          </Link>
          <span className={styles.picture}>
            <Icon name="store" size={150} stroke={0.8} />
          </span>
        </div>
        <div className={styles.store}>
          <StoreLogo of={{ status: 'known', store }} size="medium" />
          <div className={styles.about}>
            <h1 className={styles.name}>{store.name}</h1>
            <p className={styles.data}>
              {store.neighbourhood && `${store.neighbourhood} · `}envío {formatMoney(store.deliveryFee)}
            </p>
            <StoreState store={store} now={now} />
          </div>
        </div>
        {(!store.open || menu.stale) && (
          <div className={styles.notice}>
            <Banner tone="warning" role="status">
              <div className={styles.noticeText}>
                {store.open
                  ? 'No pudimos actualizar el menú. Mostramos lo último que sabemos.'
                  : `${closedText(store, now)} Puedes ver el menú, pero no agregar productos.`}
                <TextButton onClick={refresh}>Actualizar</TextButton>
              </div>
            </Banner>
          </div>
        )}
        {sections.length === 0 ? (
          <EmptyState icon="store" title="Esta tienda aún no tiene productos" />
        ) : (
          <nav className={styles.tabs} aria-label="Secciones del menú">
            {sections.map(({ id, name }) => (
              <a key={id} href={`#${anchorOf(id)}`} className={styles.tab} aria-current={anchorOf(id) === current ? 'true' : undefined}>
                {name}
              </a>
            ))}
          </nav>
        )}
        {sections.map(({ id, name, products }) => (
          <section key={id} id={anchorOf(id)} className={styles.section} aria-labelledby={`${anchorOf(id)}-titulo`}>
            <h2 id={`${anchorOf(id)}-titulo`} className={styles.heading}>
              {name}
            </h2>
            <ul className={styles.products}>
              {products.map((product) => (
                <Row
                  key={product.id}
                  store={store}
                  product={product}
                  unitsLeft={unitsLeft(product.id)}
                  onOpen={() => setOpen(product.id)}
                  onAdd={() => addToCart(store, product)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

      <aside className={styles.panel} aria-label="Tu carrito">
        <div className={styles.panelHead}>
          <h2 className={styles.heading}>Tu carrito</h2>
          {cart.status !== 'empty' && <EmptyCartButton />}
        </div>
        {cart.status === 'empty' ? (
          <EmptyState icon="bag" title="Tu carrito está vacío" text="Agrega algo del menú para empezar." />
        ) : (
          <>
            <CartContents view={cart} />
            <PayLink view={cart} />
          </>
        )}
      </aside>

      <div className={styles.bar}>
        <CartBar view={cart} />
      </div>
      {open && <ProductSheet store={store} product={open} unitsLeft={unitsLeft(open.id)} mode="add" onClose={() => setOpen(undefined)} />}
    </main>
  );
}

interface RowProps {
  store: Store;
  product: Product;
  unitsLeft?: number;
  onOpen: () => void;
  onAdd: () => void;
}

function Row({ store, product, unitsLeft, onOpen, onAdd }: RowProps) {
  const { name, description, price, photoUrl } = product;
  const left = product.available ? unitsLeft : 0;
  const canAdd = store.open && left !== 0;
  return (
    <li className={canAdd ? styles.row : `${styles.row} ${styles.unavailable}`}>
      <button type="button" className={styles.product} aria-haspopup="dialog" onClick={onOpen}>
        <span className={styles.text}>
          <span className={styles.title}>{name}</span>
          {description && <span className={styles.description}>{description}</span>}
          <span className={styles.title}>{formatMoney(price)}</span>
          {left !== undefined && <span className={left === 0 ? styles.soldOut : styles.fewLeft}>{unitsLeftText(left)}</span>}
        </span>
        <span className={styles.photo}>
          <ProductPhoto url={photoUrl} />
        </span>
      </button>
      <button type="button" className={styles.add} aria-label={`Agregar ${name}`} disabled={!canAdd} onClick={onAdd}>
        <Icon name="plus" size={18} stroke={2.6} />
      </button>
    </li>
  );
}

/** Also when the address has something that cannot be a store. */
export function StoreNotFound() {
  return (
    <main className={page.screen}>
      <EmptyState icon="search" heading="h1" title="No encontramos esta tienda" text="Revisa el enlace o búscala en la lista de tiendas.">
        <ButtonLink href={STORES_PATH}>Explorar tiendas</ButtonLink>
      </EmptyState>
    </main>
  );
}
