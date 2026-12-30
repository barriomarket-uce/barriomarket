'use client';

import { openFirst, type Store } from '../shop/catalog';
import { formatMoney } from '../shop/money';
import { useStores } from '../shop/use-catalog';
import { useNow } from '../state/use-now';
import { Banner } from '../ui/banner';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import Link from '../ui/link';
import { Skeleton } from '../ui/skeleton';
import { StoreLogo } from '../ui/store-brand';
import { StoreState } from '../ui/store-state';
import { TopBar } from '../ui/top-bar';
import { CartBar } from './cart-bar';
import { useCustomer } from './customer';
import { storePath } from './paths';
import styles from './stores-screen.module.css';
import { useCartView } from './use-cart-view';

/** CUS-05, which is also the start of the customer: with three stores there is nothing else to choose from. */
export function StoresScreen() {
  const { catalog } = useCustomer();
  const stores = useStores(catalog);
  const cart = useCartView();
  const now = useNow();
  return (
    <main className={styles.screen}>
      <TopBar title="Tiendas" />
      <div className={styles.body}>
        {stores.status === 'loading' && <Skeleton rows={3} label="Cargando las tiendas" />}
        {(stores.status === 'failed' || stores.status === 'missing') && (
          <EmptyState icon="no-signal" title="No pudimos cargar las tiendas" text="Revisa tu conexión y vuelve a intentar.">
            <Button onClick={() => void catalog.readStores(0)}>Reintentar</Button>
          </EmptyState>
        )}
        {stores.status === 'ready' && stores.stale && (
          <Banner tone="warning" role="status">
            No pudimos actualizar las tiendas. Mostramos lo último que sabemos.
          </Banner>
        )}
        {stores.status === 'ready' && stores.value.length === 0 && <EmptyState icon="store" title="Aún no hay tiendas en tu zona" />}
        {stores.status === 'ready' && stores.value.length > 0 && (
          <ul className={styles.list}>
            {openFirst(stores.value).map((store) => (
              <li key={store.slug}>
                <StoreCard store={store} now={now} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <CartBar view={cart} />
    </main>
  );
}

function StoreCard({ store, now }: { store: Store; now: Date }) {
  const { slug, name, neighbourhood, deliveryFee, open } = store;
  return (
    <Link href={storePath(slug)} className={open ? styles.store : `${styles.store} ${styles.closed}`}>
      <span className={styles.logo}>
        <StoreLogo of={{ status: 'known', store }} size="medium" />
      </span>
      <span className={styles.text}>
        <span className={styles.name}>{name}</span>
        <span className={styles.data}>
          {neighbourhood && `${neighbourhood} · `}envío {formatMoney(deliveryFee)}
        </span>
        <StoreState store={store} now={now} />
      </span>
    </Link>
  );
}
