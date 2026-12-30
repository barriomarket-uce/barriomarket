'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { DEMO_ADDRESSES, findProduct, STORE } from '../shop/catalog';
import { type CheckoutFailure, type FailureReason, newOrder } from '../shop/checkout';
import { formatMoney } from '../shop/money';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button, ButtonLink } from '../ui/button';
import { formatDay, formatTime } from '../ui/dates';
import { EmptyState } from '../ui/empty-state';
import { Icon, type IconName } from '../ui/icon';
import { TextField } from '../ui/text-field';
import { TopBar } from '../ui/top-bar';
import { useCartSummary } from './cart-contents';
import styles from './checkout-screen.module.css';
import { useCustomer } from './customer';
import page from './page.module.css';
import { CART_PATH, orderPath, ORDERS_PATH, SHOP_PATH } from './paths';
import { Totals } from './totals';

/** Limit of the API */
const MAX_REFERENCE = 500;

const FAILURES: Record<FailureReason, string> = {
  invalid: 'No pudimos crear tu pedido. Revisa los datos y vuelve a intentar.',
  closed: 'La tienda está cerrada en este momento. Tu carrito sigue aquí.',
  products: 'La tienda ya no tiene alguno de tus productos. Quítalo del carrito y vuelve a intentar.',
  suspended: 'La tienda no está recibiendo pedidos en este momento. Tu carrito sigue aquí.',
  catalog: 'No pudimos confirmar los precios. Tu pedido no se creó y tu carrito sigue aquí. Vuelve a intentar en unos segundos.',
  'store-unavailable': 'No pudimos consultar la tienda. Tu pedido no se creó y tu carrito sigue aquí. Vuelve a intentar.',
  'not-created': 'Tu pedido no se creó. Espera un momento y vuelve a intentar.',
  unknown: 'No sabemos si tu pedido llegó. Puedes volver a intentar: no se creará dos veces.',
};

const MAY_DUPLICATE = 'No sabemos si tu pedido anterior llegó. Revísalo en Pedidos: si haces este, podrían ser dos.';

function messageOf({ reason, opensAt, productIds = [] }: CheckoutFailure): string {
  if (reason === 'closed' && opensAt) {
    return `La tienda está cerrada. Abre el ${formatDay(opensAt)} a las ${formatTime(opensAt)}. Tu carrito sigue aquí.`;
  }
  const names = productIds.flatMap((id) => findProduct(id)?.name ?? []);
  if (reason === 'products' && names.length > 0) {
    return `La tienda ya no tiene: ${names.join(', ')}. Quítalo del carrito y vuelve a intentar.`;
  }
  return FAILURES[reason];
}

/** CUS-09. */
export function CheckoutScreen() {
  const router = useRouter();
  const { cart, checkout, setCartNotice } = useCustomer();
  const { items, subtotal } = useCartSummary();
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

  async function submit() {
    if (!order) return;
    const created = await checkout.submit(order);
    if (!created) return;
    setCartNotice(undefined);
    if (mounted.current) router.replace(created.orderId ? orderPath(created.orderId) : ORDERS_PATH);
  }

  if (items.length === 0 && !busy) {
    return (
      <main className={page.screen}>
        <TopBar title="Confirmar pedido" back={SHOP_PATH} />
        <EmptyState icon="bag" title="Tu carrito está vacío">
          <ButtonLink href={SHOP_PATH}>Ir a la tienda</ButtonLink>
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
          <PaymentOption icon="store" name="Pago de demostración" text="Lo confirma la tienda" available />
          <PaymentOption icon="card" name="Tarjeta" text="Próximamente" />
          <PaymentOption icon="cash" name="Efectivo" text="Próximamente" />
        </fieldset>

        <section className={page.card} aria-labelledby="resumen">
          <h2 id="resumen" className={page.overline}>
            Resumen
          </h2>
          <ul className={styles.lines}>
            {items.map(({ product, quantity, amount }) => (
              <li key={product.id} className={styles.line}>
                <span>
                  {quantity} × {product.name}
                </span>
                <span>{formatMoney(amount)}</span>
              </li>
            ))}
          </ul>
          <Totals subtotal={subtotal} />
        </section>
      </div>

      <div className={page.foot}>
        {state.status === 'failed' && (isRetry || !isUncertain) && (
          <Banner tone="error" role="alert">
            {messageOf(state)}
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
        <Button wide tone={mayDuplicate ? 'neutral' : 'primary'} busy={busy} onClick={submit}>
          {isRetry ? 'Volver a intentar' : `Hacer pedido · ${formatMoney(subtotal + STORE.deliveryFee)}`}
        </Button>
      </div>
    </main>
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
