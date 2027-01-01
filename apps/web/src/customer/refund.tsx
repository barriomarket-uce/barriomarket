'use client';

import { useEffect, useState } from 'react';
import type { Order } from '../orders/order';
import { RefundWatcher } from '../payment/refund-watcher';
import { formatMoney } from '../shop/money';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { TextButton } from '../ui/button';
import { useCustomer } from './customer';

/** What happened with the money of an order that is closed, as payment-service tells it. */
export function Refund({ order }: { order: Order }) {
  const { payments } = useCustomer();
  const [watcher] = useState(() => new RefundWatcher((signal) => payments.read(order.id, signal), order.dates.paidAt !== undefined));
  const state = useObservable(watcher);

  useEffect(() => {
    watcher.start();
    return () => watcher.stop();
  }, [watcher]);

  if (state === 'loading' || state === 'no-record') return null;
  const total = formatMoney(order.total);
  if (state === 'failed') {
    return (
      <Banner tone="warning" role="status">
        No pudimos consultar el reembolso. <TextButton onClick={() => watcher.retry()}>Reintentar</TextButton>
      </Banner>
    );
  }
  return (
    <Banner tone="info" role="status">
      {state === 'returning' && `Estamos devolviendo ${total} a tu tarjeta. Se devuelve completo.`}
      {state === 'returned' && `Devolvimos ${total} a tu tarjeta.`}
      {state === 'not-charged' && 'No se cobró nada.'}
      {state === 'unknown' && 'Estamos comprobando tu pago. Si se cobró, se devuelve completo.'}
    </Banner>
  );
}
