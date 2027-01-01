'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Order } from '../orders/order';
import { isClosed, statusView } from '../orders/order-status';
import { OrderWatcher } from '../orders/order-watcher';
import { type TimeToPay, useReadWhile, useTimeToPay } from '../orders/time-left';
import { keepsCard, OrderPayment, type PaymentNotice, type PaymentState } from '../payment/order-payment';
import type { Card } from '../payment/test-cards';
import { formatMoney } from '../shop/money';
import { useStoreLookup } from '../shop/use-catalog';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { ButtonLink } from '../ui/button';
import { Icon, type IconName } from '../ui/icon';
import { Skeleton } from '../ui/skeleton';
import { StoreLogo, StoreName } from '../ui/store-brand';
import { TopBar } from '../ui/top-bar';
import { CardForm } from './card-form';
import { useCustomer } from './customer';
import { OrderNotFound } from './order-not-found';
import page from './page.module.css';
import { orderPath, STORES_PATH } from './paths';
import styles from './payment-screen.module.css';
import { Refund } from './refund';
import { TimeLeft } from './time-to-pay';

const NOTICES: Record<PaymentNotice, string> = {
  declined: 'Tu tarjeta fue rechazada. No se cobró nada. Prueba con otra.',
  'no-funds': 'La tarjeta no tiene fondos suficientes. No se cobró nada. Prueba con otra.',
  'not-completed': 'El pago no se completó y no se cobró nada. Puedes intentar de nuevo.',
  'test-only': 'Esa no es una tarjeta de prueba. No se cobró nada.',
  'expired-card': 'Revisa el vencimiento: la tarjeta está vencida. No se cobró nada.',
  unavailable: 'No pudimos procesar el pago. No se cobró nada. Vuelve a intentar en unos segundos.',
  'not-sent': 'No pudimos conectarnos y tu pago no se envió. Revisa tu conexión y vuelve a intentar.',
  session: 'Tu sesión se renovó y el pago no se hizo. Escribe la tarjeta otra vez.',
  forbidden: 'Tu cuenta no puede pagar este pedido.',
  refused: 'No pudimos procesar el pago. No se cobró nada.',
  'no-charge': 'No encontramos ningún cobro. Puedes intentar de nuevo.',
};

/** When what is normal, half a second, is over by far */
const SLOW_MS = 15_000;

/** CUS-10. The order exists already: it is paid here, as many times as the cards need, until it is paid or closed. */
export function PaymentScreen({ id }: { id: string }) {
  const router = useRouter();
  const { orders, payments } = useCustomer();
  const [{ watcher, payment }] = useState(() => ({
    watcher: new OrderWatcher((signal) => orders.get(id, signal)),
    payment: new OrderPayment(id, payments),
  }));
  const watched = useObservable(watcher);
  const state = useObservable(payment);
  const order = watched.status === 'ready' ? watched.order : undefined;
  const readAgain = () => watcher.refresh();
  const time = useTimeToPay(order ?? {}, readAgain);
  const isPaid = order !== undefined && order.status !== 'CREATED' && !isClosed(order.status);

  useEffect(() => {
    watcher.start();
    payment.start();
    const shown = (event: PageTransitionEvent) => event.persisted && payment.reopen();
    window.addEventListener('pageshow', shown);
    return () => {
      window.removeEventListener('pageshow', shown);
      watcher.stop();
      payment.stop();
    };
  }, [watcher, payment]);

  // The payment is over: what follows is for the order to say
  useReadWhile(order?.status === 'CREATED' && ['charged', 'returned', 'closed'].includes(state.step), readAgain);

  // "Atrás" does not come back to pay what is paid
  useEffect(() => {
    if (isPaid) router.replace(orderPath(id));
  }, [isPaid, router, id]);

  if (watched.status === 'not-found' || state.step === 'not-found') return <OrderNotFound />;

  async function pay(card: Card): Promise<boolean> {
    await payment.pay(card);
    return keepsCard(payment.getState());
  }

  const isUnread = watched.status === 'unavailable' || (state.step === 'checking' && state.failing);
  return (
    <main className={page.screen}>
      <TopBar title="Pagar pedido" back={orderPath(id)} />
      <div className={page.body}>
        {order ? (
          <PaymentView order={order} state={state} time={time} isPaid={isPaid} onPay={pay} />
        ) : (
          <Skeleton rows={3} label="Buscando tu pedido" />
        )}
        {isUnread && (
          <Banner tone="warning" role="status">
            No pudimos consultar tu pago. Lo intentaremos de nuevo en unos segundos.
          </Banner>
        )}
      </div>
    </main>
  );
}

interface PaymentViewProps {
  order: Order;
  state: PaymentState;
  time: TimeToPay;
  isPaid: boolean;
  onPay: (card: Card) => Promise<boolean>;
}

/** What is known about the charge goes first, and the time and the status of the order, after it. */
function PaymentView({ order, state, time, isPaid, onPay }: PaymentViewProps) {
  if (isPaid || state.step === 'charged') {
    // A charge that arrived late, for an order that had just been closed
    if (isClosed(order.status)) return <Closed order={order} />;
    return <Charged key="charged" order={order} />;
  }
  if (state.step === 'processing') {
    return (
      <Outcome key="processing" icon="clock" working title="Estamos confirmando tu pago">
        <p className={styles.text}>No pagues otra vez. Esta pantalla cambia sola cuando tengamos el resultado.</p>
      </Outcome>
    );
  }
  if (state.step === 'uncertain') {
    return (
      <Outcome key="uncertain" icon={state.offline ? 'no-signal' : 'clock'} working title="No sabemos si se cobró">
        <p className={styles.text} role="status">
          {state.offline ? 'Sin conexión. Seguimos comprobando: no pagues otra vez.' : 'Lo estamos comprobando. No pagues otra vez.'}
        </p>
      </Outcome>
    );
  }
  const isSending = state.step === 'sending';
  if (!isSending && (isClosed(order.status) || state.step === 'returned' || state.step === 'closed')) {
    return <Closed order={order} state={state} isLate={time.isOver} />;
  }
  if (state.step === 'checking') return <Skeleton rows={3} label="Consultando tu pago" />;
  if (!isSending && time.isOver) {
    return (
      <Outcome key="over" icon="clock" working title="Se acabó el tiempo">
        <p className={styles.text}>Estamos comprobando tu pedido…</p>
      </Outcome>
    );
  }
  const notice = state.step === 'form' ? state.notice : undefined;
  return (
    <>
      <PaymentHead order={order} time={time} />
      <Banner tone="warning">Pago simulado: solo valen tarjetas de prueba. No escribas una tarjeta real.</Banner>
      {notice && (
        <Banner tone="error" role="alert">
          {NOTICES[notice]}
        </Banner>
      )}
      <CardForm
        action={`Pagar ${formatMoney(order.total)}`}
        busy={isSending}
        disabled={state.step === 'form' && state.waiting === true}
        onPay={onPay}
      />
    </>
  );
}

function PaymentHead({ order, time }: { order: Order; time: TimeToPay }) {
  const { catalog } = useCustomer();
  const store = useStoreLookup(catalog)(order.tenantId);
  return (
    <section className={page.card} aria-label="Total a pagar">
      <div className={styles.head}>
        <StoreLogo of={store} />
        <span className={styles.store}>
          <StoreName of={store} />
        </span>
        <b className={styles.total}>{formatMoney(order.total)}</b>
      </div>
      <p className={`${page.muted} ${styles.time}`}>
        <TimeLeft time={time} />
      </p>
    </section>
  );
}

function Charged({ order }: { order: Order }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Outcome icon="check" title="Pago aprobado">
      <p className={styles.text} role="status">
        {slow ? 'Tu pago está hecho. El pedido tarda en actualizarse: no pagues otra vez.' : 'Estamos avisando a la tienda…'}
      </p>
      {slow && <ButtonLink href={orderPath(order.id)}>Ver pedido</ButtonLink>}
    </Outcome>
  );
}

/** Nothing can be paid any more. What was charged is given back, and payment-service says so. */
function Closed({ order, state, isLate = false }: { order: Order; state?: PaymentState; isLate?: boolean }) {
  const isFree = state?.step === 'closed' && state.reason === 'nothing-to-pay';
  const isRejected = order.status === 'REJECTED' || (state?.step === 'closed' && state.reason === 'rejected');
  const title = isFree
    ? 'Este pedido no tiene nada que pagar'
    : isRejected
      ? 'La tienda rechazó este pedido'
      : order.paymentExpired || isLate
        ? 'Se acabó el tiempo para pagar'
        : 'Este pedido se canceló';
  // The title says the other ones
  const reason = order.status === 'CANCELLED' && !order.paymentExpired ? order.cancellationReason : undefined;
  return (
    <Outcome key="closed" icon="bag" title={title}>
      {!isFree && (
        <>
          {reason && <p className={styles.text}>{reason}.</p>}
          <p className={styles.text}>{statusView(order.status).phase === 'final' ? 'Ya no se puede pagar.' : 'Ya no se puede pagar. Estamos actualizando tu pedido.'}</p>
          <Refund order={order} />
        </>
      )}
      <div className={styles.actions}>
        <ButtonLink href={orderPath(order.id)} wide>
          Ver pedido
        </ButtonLink>
        <ButtonLink href={STORES_PATH} tone="neutral" wide>
          Explorar tiendas
        </ButtonLink>
      </div>
    </Outcome>
  );
}

/** A result that takes the place of the form, and so the focus: the button that had it is gone. */
function Outcome({ icon, title, working = false, children }: { icon: IconName; title: string; working?: boolean; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [title]);
  return (
    <div className={styles.outcome}>
      <span className={working ? `${styles.picture} ${styles.working}` : styles.picture}>
        <Icon name={icon} size={50} stroke={1.6} />
      </span>
      <h2 ref={heading} tabIndex={-1} className={styles.title}>
        {title}
      </h2>
      {children}
    </div>
  );
}
