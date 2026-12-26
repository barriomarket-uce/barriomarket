import type { Metadata } from 'next';
import { OrdersScreen } from '../../../../customer/orders-screen';

export const metadata: Metadata = { title: 'Pedidos' };

export default function OrdersPage() {
  return <OrdersScreen />;
}
