'use client';

import { useSearchParams } from 'next/navigation';
import { OrderNotFound, OrderScreen } from '../../../../customer/order-screen';
import { parseOrderId } from '../../../../orders/order';

export function OrderRoute() {
  const id = parseOrderId(useSearchParams().get('id'));
  return id ? <OrderScreen key={id} id={id} /> : <OrderNotFound />;
}
