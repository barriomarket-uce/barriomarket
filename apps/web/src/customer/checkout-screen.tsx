'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { type CheckoutFailure, type FailureReason, newOrder, type Shortage } from '../shop/checkout';
import { DEMO_ADDRESSES } from '../shop/demo-addresses';
import { formatMoney } from '../shop/money';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button, ButtonLink, TextButton } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import { Icon, type IconName } from '../ui/icon';
import { closedText } from '../ui/store-state';
import { TextField } from '../ui/text-field';
import { TopBar } from '../ui/top-bar';
import { CartWarnings } from './cart-contents';
import styles from './checkout-screen.module.css';
import { useCustomer } from './customer';
import page from './page.module.css';
import { CART_PATH, orderPath, ORDERS_PATH, STORES_PATH } from './paths';
import { Totals } from './totals';
import { type CartView, useCartView } from './use-cart-view';

/** Limit of the API */
const MAX_REFERENCE = 500;

const FAILURES: Record<FailureReason, string> = {
  invalid: 'No pudimos crear tu pedido. Revisa los datos y vuelve a intentar.',
  closed: 'La tienda está cerrada en este momento. Tu carrito sigue aquí.',
  products: 'La tienda ya no tiene alguno de tus productos. Quítalo del carrito y vuelve a intentar.',
  stock: 'La tienda no tiene suficientes unidades de alguno de tus productos. Cambia las cantidades y vuelve a intentar.',
  suspended: 'La tienda no está recibiendo pedidos en este momento. Tu carrito sigue aquí.',
  catalog: 'No pudimos confirmar los precios. Tu pedido no se creó y tu carrito sigue aquí. Vuelve a intentar en unos segundos.',
  inventory:
    'No pudimos confirmar si hay unidades. Tu pedido no se creó y tu carrito sigue aquí. Vuelve a intentar en unos segundos.',
  'not-created': 'Tu pedido no se creó. Espera un momento y vuelve a intentar.',
  unknown: 'No sabemos si tu pedido llegó. Puedes volver a intentar: no se creará dos veces.',
};

const MAY_DUPLICATE = 'No sabemos si tu pedido anterior llegó. Revísalo en Pedidos: si haces este, podrían ser dos.';

/** The answers after which the menu that this page has is not the one of the store any more. */
const MENU_CHANGED: readonly FailureReason[] = ['closed', 'products', 'suspended'];

function shortageText({ requested, available }: Shortage, name: string): string {
  if (available === 0) return `Se agotó ${name}.`;
  return `${available === 1 ? 'Solo queda' : 'Solo quedan'} ${available} de ${name} y pediste ${requested}.`;
}

function messageOf({ reason, opensAt, productIds = [], shortages = [] }: CheckoutFailure, nameOf: (id: string) => string | undefined): string {
  if (reason === 'closed' && opensAt) return `${closedText({ opensAt }, new Date())} Tu carrito sigue aquí.`;
  const names = productIds.flatMap((id) => nameOf(id) ?? []);
  if (reason === 'products' && names.length > 0 && names.length === productIds.length) {
    return `La tienda ya no tiene: ${names.join(', ')}. Quítalo del carrito y vuelve a intentar.`;
  }
  const missing = shortages.flatMap((shortage) => {
    const name = nameOf(shortage.productId);
    return name ? [shortageText(shortage, name)] : [];
  });
  if (reason === 'stock' && missing.length > 0 && missing.length === shortages.length) {
    return `${missing.join(' ')} Cambia tu carrito y vuelve a intentar.`;
  }
  return FAILURES[reason];
}

/** CUS-09. */
export function CheckoutScreen() {
  const router = useRouter();
  const { cart, catalog, checkout, setCartNotice } = useCustomer();
  // Opening it reads the prices again. Confirming reads nothing more: the store of the cart is already known
  const view = useCartView({ revalidate: true });
  const state = useObservable(checkout);
  // After a reload, what was sent: with another address the retry would be another order
  const [addressId, setAddressId] = useState(
    () => (DEMO_ADDRESSES.find(({ street }) => street === checkout.lastOrder?.street) ?? DEMO_ADDRESSES[0])?.id,
  );
  const [reference, setReference] = useState(() => checkout.lastOrder?.reference ?? '');
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    checkout.open();
    return () => {
      mounted.current = false;
    };
  }, [checkout]);

  const busy = state.status === 'sending' || state.status === 'created';
  const address = DEMO_ADDRESSES.find(({ id }) => id === addressId);
  const order = address && newOrder(cart, address, reference);
  const mayDuplicate = !busy && order !== undefined && checkout.mayDuplicate(order);
  const isUncertain = state.status === 'failed' && state.reason === 'unknown';
  // With another content it is a new order, whatever happened with the one of before
  const isRetry = isUncertain && !mayDuplicate;
  // A retry sends what was sent, and the first one may have arrived: what the catalog says now does not matter
  const canSubmit = isRetry || view.canPay;
  // What the cart already says is not said twice
  const isSaid = state.status === 'failed' && view.blocked === state.reason;

  async function submit() {
    if (!order) return;
    const created = await checkout.submit(order);
    if (!created) {
      const result = checkout.getState();
      if (result.status === 'failed' && MENU_CHANGED.includes(result.reason)) view.retry();
      return;
    }
    setCartNotice(undefined);
    if (mounted.current) router.replace(created.orderId ? orderPath(created.orderId) : ORDERS_PATH);
  }

  if (view.status === 'empty' && !busy) {
    return (
      <main className={page.screen}>
        <TopBar title="Confirmar pedido" back={STORES_PATH} />
        <EmptyState icon="bag" title="Tu carrito está vacío">
          <ButtonLink href={STORES_PATH}>Explorar tiendas</ButtonLink>
        </EmptyState>
      </main>
    );
  }

  return (
    <main className={page.screen} aria-busy={busy}>
      <TopBar title="Confirmar pedido" back={CART_PATH} />
      <div className={page.body}>
        <fieldset className={page.card} disabled={busy}>
          <legend className={styles.legend}>
            <span className={page.overline}>Entrega</span>
          </legend>
          <p className={page.muted}>Direcciones de demostración</p>
          {DEMO_ADDRESSES.map(({ id, label, street }) => (
            <label key={id} className={styles.option}>
              <input type="radio" name="address" className={styles.radio} checked={id === addressId} onChange={() => setAddressId(id)} />
              <Icon name="pin" size={22} />
              <span className={styles.text}>
                <b>{label}</b>
                <span className={page.muted}>{street}</span>
              </span>
            </label>
          ))}
          <TextField
            label="Referencia (opcional)"
            name="reference"
            autoComplete="off"
            placeholder="Ej.: casa esquinera, portón verde"
            maxLength={MAX_REFERENCE}
            value={reference}
            onValue={setReference}
          />
        </fieldset>

        <fieldset className={page.card} disabled={busy}>
          <legend className={styles.legend}>
            <span className={page.overline}>Pago</span>
          </legend>
          <PaymentOption icon="store" name="Pago de demostración" text="Todavía no se paga desde aquí. Sin pago, el pedido se cancela en 15 minutos" available />
          <PaymentOption icon="card" name="Tarjeta" text="Próximamente" />
          <PaymentOption icon="cash" name="Efectivo" text="Próximamente" />
        </fieldset>

        <section className={page.card} aria-labelledby="resumen">
          <h2 id="resumen" className={page.overline}>
            Resumen
          </h2>
          <Summary view={view} />
        </section>
      </div>

      <div className={page.foot}>
        <CartWarnings view={view} />
        {(view.blocked === 'products' || (state.status === 'failed' && state.reason === 'stock')) && !isRetry && (
          <ButtonLink href={CART_PATH} tone="neutral" wide>
            Ir al carrito
          </ButtonLink>
        )}
        {state.status === 'failed' && (isRetry || !isUncertain) && !isSaid && (
          <Banner tone="error" role="alert">
            {messageOf(state, (id) => catalog.nameOf(id))}
          </Banner>
        )}
        {mayDuplicate && (
          <Banner tone="error" role="alert">
            {MAY_DUPLICATE}
          </Banner>
        )}
        {(isUncertain || mayDuplicate) && (
          <ButtonLink href={ORDERS_PATH} wide>
            Ver mis pedidos
          </ButtonLink>
        )}
        <Button wide tone={mayDuplicate ? 'neutral' : 'primary'} busy={busy} disabled={!canSubmit} onClick={() => void submit()}>
          {isRetry ? 'Volver a intentar' : view.canPay ? `Hacer pedido · ${formatMoney(view.total)}` : 'Hacer pedido'}
        </Button>
      </div>
    </main>
  );
}

/** With the prices of now. Without them, how many products there are. */
function Summary({ view: { status, units, store, items, subtotal, blocked, retry } }: { view: CartView }) {
  if (status === 'loading') return <Skeleton rows={1} label="Cargando los precios" />;
  if (!store) {
    return (
      <>
        <p>
          {units} {units === 1 ? 'producto' : 'productos'}
        </p>
        <Banner tone="warning" role="status">
          <div className={styles.notice}>
            {status === 'missing'
              ? 'Esta tienda ya no está disponible. Tus productos siguen guardados.'
              : 'No pudimos consultar los precios. Tus productos siguen guardados.'}
            {status === 'failed' && <TextButton onClick={retry}>Reintentar</TextButton>}
          </div>
        </Banner>
      </>
    );
  }
  return (
    <>
      <ul className={styles.lines}>
        {items.map(({ productId, name = 'Un producto que la tienda ya no vende', quantity, amount, problem }) => (
          <li key={productId} className={styles.line}>
            <span>
              {quantity} × {name}
            </span>
            <span>{problem ? 'No disponible' : formatMoney(amount)}</span>
          </li>
        ))}
      </ul>
      {/* Without some of the products it would be the total of another order */}
      {blocked !== 'products' && <Totals subtotal={subtotal} deliveryFee={store.deliveryFee} />}
    </>
  );
}

function PaymentOption({ icon, name, text, available = false }: { icon: IconName; name: string; text: string; available?: boolean }) {
  return (
    <label className={available ? styles.option : `${styles.option} ${styles.unavailable}`}>
      <input type="radio" name="payment" className={styles.radio} checked={available} disabled={!available} readOnly />
      <Icon name={icon} size={22} />
      <span className={styles.text}>
        <b>{name}</b>
        <span className={page.muted}>{text}</span>
      </span>
    </label>
  );
}
