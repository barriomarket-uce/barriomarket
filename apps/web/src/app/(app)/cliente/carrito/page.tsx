import type { Metadata } from 'next';
import { CartScreen } from '../../../../customer/cart-screen';

export const metadata: Metadata = { title: 'Tu carrito' };

export default function CartPage() {
  return <CartScreen />;
}
