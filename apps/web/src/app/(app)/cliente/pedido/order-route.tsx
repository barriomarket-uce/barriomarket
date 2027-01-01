'use client';

import { useSearchParams } from 'next/navigation';
import { OrderNotFound } from '../../../../customer/order-not-found';
import { OrderScreen } from '../../../../customer/order-screen';
import { wantsDetail } from '../../../../customer/paths';
import { parseOrderId } from '../../../../orders/order';

export function OrderRoute() {
  const query = useSearchParams();
  const id = parseOrderId(query.get('id'));
  return id ? <OrderScreen key={id} id={id} detail={wantsDetail(query)} /> : <OrderNotFound />;
}
