'use client';

import { useSearchParams } from 'next/navigation';
import { OrderNotFound } from '../../../../customer/order-not-found';
import { PaymentScreen } from '../../../../customer/payment-screen';
import { parseOrderId } from '../../../../orders/order';

export function PaymentRoute() {
  const id = parseOrderId(useSearchParams().get('id'));
  return id ? <PaymentScreen key={id} id={id} /> : <OrderNotFound />;
}
