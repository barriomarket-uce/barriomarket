'use client';

import { useEffect, useState } from 'react';
import { customerCancellation } from '../orders/customer-cancellation';
import { isCancellableByCustomer, statusView } from '../orders/order-status';
import { OrderWatcher } from '../orders/order-watcher';
import { useStoreLookup } from '../shop/use-catalog';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { ButtonLink } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import { TopBar } from '../ui/top-bar';
import { CancelDialog, CANCELLATION_MESSAGES } from './cancel-dialog';
import { useCustomer } from './customer';
import { OrderDetail } from './order-detail';
import { OrderTracking } from './order-tracking';
import { orderView } from './order-view';
import { OrderWaiting } from './order-waiting';
import page from './page.module.css';
import { ORDERS_PATH } from './paths';

/** Follows an order while the screen is open and chooses the view of its status: CUS-11, CUS-12 or CUS-15. */
export function OrderScreen({ id, detail = false }: { id: string; detail?: boolean }) {
  const { orders, catalog } = useCustomer();
  const storeOf = useStoreLookup(catalog);
  const [{ watcher, cancellation }] = useState(() => {
    const watcher = new OrderWatcher((signal) => orders.get(id, signal));
    const cancellation = customerCancellation(
      (reason) => orders.cancel(id, reason),
      () => watcher.refresh(),
    );
    return { watcher, cancellation };
  });
  const watched = useObservable(watcher);
  const cancelling = useObservable(cancellation);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    watcher.start();
    return () => watcher.stop();
  }, [watcher]);

  if (watched.status === 'not-found') return <OrderNotFound />;
  if (watched.status !== 'ready') {
    return (
      <main className={page.screen}>
        <TopBar title="Tu pedido" back={ORDERS_PATH} />
        <div className={page.body}>
          {watched.status === 'unavailable' && (
            <Banner tone="warning" role="status">
              No pudimos cargar tu pedido. Lo intentaremos de nuevo en unos segundos.
            </Banner>
          )}
          <Skeleton rows={3} label="Buscando tu pedido" />
        </div>
      </main>
    );
  }

  const { order, stale, changed } = watched;
  const { label, note, phase } = statusView(order.status);
  const cancellable = isCancellableByCustomer(order.status);
  // 204: until the read side shows it
  const isCancelling = cancelling.step === 'confirming' && phase !== 'final';
  const announcement = isCancelling ? 'Cancelando tu pedido' : changed ? `Tu pedido cambió: ${label}${note ? `. ${note}` : ''}` : '';

  const ask = () => {
    cancellation.open();
    setAsking(true);
  };
  const notices = (
    <>
      {stale && (
        <Banner tone="warning" role="status">
          No pudimos actualizar tu pedido. Mostramos lo último que sabemos.
        </Banner>
      )}
      {!asking && cancelling.step === 'failed' && phase !== 'final' && (
        <Banner tone="error" role="alert">
          {CANCELLATION_MESSAGES[cancelling.reason]}
        </Banner>
      )}
    </>
  );

  const view = orderView(order.status, detail);
  const store = storeOf(order.tenantId);
  return (
    <main className={view === 'map' ? undefined : page.screen}>
      {/* It says each change once: the text is the same while the status is */}
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
      {view === 'waiting' && <OrderWaiting order={order} store={store} notices={notices} cancelling={isCancelling} onCancel={ask} />}
      {view === 'map' && <OrderTracking order={order} store={store} notices={notices} refresh={() => watcher.refresh()} />}
      {view === 'detail' && <OrderDetail order={order} store={store} notices={notices} />}
      {asking && !isCancelling && phase !== 'final' && (
        <CancelDialog
          cancellation={cancellation}
          cancellable={cancellable}
          onClose={() => {
            cancellation.open();
            setAsking(false);
          }}
        />
      )}
    </main>
  );
}

/** Also for the order of another customer: the API gives the same answer. */
export function OrderNotFound() {
  return (
    <main className={page.screen}>
      <EmptyState icon="search" heading="h1" title="No encontramos este pedido" text="Revisa el enlace o búscalo en tu lista de pedidos.">
        <ButtonLink href={ORDERS_PATH}>Ver mis pedidos</ButtonLink>
      </EmptyState>
    </main>
  );
}
