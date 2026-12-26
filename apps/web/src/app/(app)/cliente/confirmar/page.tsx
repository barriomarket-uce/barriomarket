import type { Metadata } from 'next';
import { CheckoutScreen } from '../../../../customer/checkout-screen';

export const metadata: Metadata = { title: 'Confirmar pedido' };

export default function CheckoutPage() {
  return <CheckoutScreen />;
}
