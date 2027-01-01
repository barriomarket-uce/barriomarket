'use client';

import { useEffect, useState } from 'react';
import type { Menu, Product } from '../shop/catalog';
import type { Reading } from '../shop/catalog-reader';
import { formatMoney } from '../shop/money';
import { useMenu, useStoreLookup } from '../shop/use-catalog';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button, TextButton } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { ProductPhoto } from '../ui/product-photo';
import { Skeleton } from '../ui/skeleton';
import switches from '../ui/switch.module.css';
import { TextField } from '../ui/text-field';
import { Toast, type ToastMessage } from '../ui/toast';
import { useMerchant } from './merchant';
import { Notices } from './notices';
import page from './page.module.css';
import styles from './products-screen.module.css';
import { StockDialog } from './stock-dialog';
import { availableText, changeText, STILL_SOLD_OUT, stateOf } from './stock-texts';
import { isBusy } from './store-stock';

/** Without accents, as people search: "cafe" finds "Café". */
const plain = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

/** The menu of the store of the user. Undefined if the catalog has no such store. */
function useOwnMenu(): { menu: Reading<Menu> | undefined; retry: () => void } {
  const { catalog, user } = useMerchant();
  const lookup = useStoreLookup(catalog, Infinity)(user.tenantId);
  const slug = lookup.status === 'known' ? lookup.store.slug : undefined;
  const menu = useMenu(catalog, slug, true);
  const { stores } = useObservable(catalog);
  const retry = () => void (slug === undefined ? catalog.readStores(0) : catalog.readMenu(slug, 0));
  if (slug !== undefined) return { menu, retry };
  return { menu: lookup.status === 'loading' ? { status: 'loading' } : stores.status === 'failed' ? { status: 'failed' } : undefined, retry };
}

/** MER-08 and MER-11: what the store sells, and how much is left. Names, prices and photos are changed in Strapi. */
export function ProductsScreen() {
  const { stock } = useMerchant();
  const { menu, retry } = useOwnMenu();
  const { status, stale } = useObservable(stock);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Product>();
  const [toast, setToast] = useState<ToastMessage>();

  useEffect(() => {
    stock.start();
    return () => stock.stop();
  }, [stock]);

  const sell = async (product: Product, isForSale: boolean) => {
    if (!(await stock.setSoldOut(product.id, !isForSale))) return;
    const units = stock.getState().levels.get(product.id)?.available;
    setToast({
      text: !isForSale ? `${product.name} quedó agotado` : units === 0 ? `${product.name} está disponible, pero no tiene unidades` : `${product.name} está disponible`,
    });
  };

  const saved = (product: Product, available: number) => {
    setEditing(undefined);
    const text = `${product.name}: ${availableText(available).toLowerCase()}.`;
    if (!stock.getState().levels.get(product.id)?.soldOut) return setToast({ text });
    // The action also leaves it on the screen for longer
    setToast({ text: `${text} ${STILL_SOLD_OUT}`, action: { label: 'Marcar disponible', run: () => void sell(product, true) } });
  };

  const sections = menu?.status === 'ready' ? menu.value.sections.filter(({ products }) => products.length > 0) : [];
  const found = sections
    .map((section) => ({ ...section, products: section.products.filter(({ name }) => plain(name).includes(plain(search))) }))
    .filter(({ products }) => products.length > 0);

  return (
    <main className={page.screen}>
      <div>
        <h1 className={page.title}>Productos</h1>
        <p className={page.muted}>El nombre, el precio y la foto se cambian en Strapi.</p>
      </div>
      <Notices />
      {menu?.status === 'loading' && <Skeleton rows={6} label="Cargando tus productos" />}
      {menu?.status === 'failed' && (
        <EmptyState icon="no-signal" title="No pudimos cargar tus productos" text="Revisa tu conexión y vuelve a intentar.">
          <Button onClick={retry}>Reintentar</Button>
        </EmptyState>
      )}
      {(menu === undefined || menu.status === 'missing' || (menu.status === 'ready' && sections.length === 0)) && (
        <EmptyState icon="store" title="Tu tienda aún no tiene productos" text="Se agregan en Strapi." />
      )}
      {sections.length > 0 && (
        <>
          {menu?.status === 'ready' && menu.stale && (
            <Banner tone="warning" role="status">
              <Retry text="No pudimos actualizar tus productos. Mostramos lo último que sabemos." onRetry={retry} />
            </Banner>
          )}
          {(status === 'failed' || stale) && (
            <Banner tone="error" role="alert">
              <Retry
                text={status === 'failed' ? 'No pudimos cargar el stock.' : 'No pudimos actualizar el stock. Mostramos lo último que sabemos.'}
                onRetry={() => void stock.read()}
              />
            </Banner>
          )}
          <div className={styles.search}>
            <TextField label="Buscar por nombre" autoComplete="off" value={search} onValue={setSearch} />
          </div>
          {found.length === 0 && <EmptyState icon="search" title="Ningún producto tiene ese nombre" />}
          {found.map(({ id, name, products }) => (
            <section key={id} className={styles.section} aria-labelledby={`seccion-${id}`}>
              <h2 id={`seccion-${id}`} className={styles.heading}>
                {name} <span className={page.muted}>({products.length})</span>
              </h2>
              <ul className={styles.products}>
                {products.map((product) => (
                  <Row
                    key={product.id}
                    product={product}
                    isEditing={editing?.id === product.id}
                    onEdit={() => setEditing(product)}
                    onSell={(isForSale) => void sell(product, isForSale)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      {editing && <StockDialog key={editing.id} product={editing} onSaved={saved} onClose={() => setEditing(undefined)} />}
      <Toast message={toast} onDone={() => setToast(undefined)} />
    </main>
  );
}

function Retry({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className={styles.notice}>
      {text}
      <TextButton onClick={onRetry}>Reintentar</TextButton>
    </div>
  );
}

interface RowProps {
  product: Product;
  /** The dialog says what happens with its change */
  isEditing: boolean;
  onEdit: () => void;
  onSell: (isForSale: boolean) => void;
}

function Row({ product, isEditing, onEdit, onSell }: RowProps) {
  const { stock, roles } = useMerchant();
  const { status, levels, changes } = useObservable(stock);
  const { id, name, price, photoUrl } = product;
  const level = levels.get(id);
  const change = changes.get(id);
  const isReady = status === 'ready';
  const isWaiting = isBusy(change);
  const failure = isEditing ? undefined : changeText(change);
  const state = isReady ? stateOf(product, level) : undefined;
  const isOwner = roles.includes('TENANT_OWNER');
  return (
    <li className={styles.row} data-product={id}>
      <span className={styles.photo}>
        <ProductPhoto url={photoUrl} />
      </span>
      <div className={styles.text}>
        <span className={styles.name}>{name}</span>
        <span className={styles.price}>{formatMoney(price)}</span>
        {status === 'loading' && <span className={page.muted}>Cargando el stock…</span>}
        {state && <span className={state.tone === 'ok' ? styles.ok : styles.off}>{state.text}</span>}
        {state?.detail && <span className={page.muted}>{state.detail}</span>}
      </div>
      {isReady && (
        <div className={styles.controls}>
          {isOwner && (
            <Button size="sm" tone="neutral" disabled={isWaiting} aria-label={level ? `Ajustar ${name}` : `Registrar stock de ${name}`} onClick={onEdit}>
              {level ? 'Ajustar' : 'Registrar stock'}
            </Button>
          )}
          {level && product.available && (
            <button
              type="button"
              role="switch"
              aria-checked={!level.soldOut}
              aria-busy={isWaiting || undefined}
              aria-label={`Disponible: ${name}`}
              disabled={isWaiting}
              className={switches.switch}
              onClick={() => onSell(level.soldOut)}
            >
              Disponible
              <span className={switches.track} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {failure && (
        <div className={styles.change}>
          <Banner tone={change?.step === 'checking' ? 'info' : 'error'} role={change?.step === 'checking' ? 'status' : 'alert'}>
            <div className={styles.notice}>
              {failure}
              {change?.step === 'unchecked' && <TextButton onClick={() => void stock.review(id)}>Revisar</TextButton>}
              {change?.step === 'failed' && <TextButton onClick={() => stock.dismiss(id)}>Entendido</TextButton>}
            </div>
          </Banner>
        </div>
      )}
    </li>
  );
}
