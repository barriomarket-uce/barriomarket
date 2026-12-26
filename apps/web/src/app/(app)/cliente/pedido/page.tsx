import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SplashScreen } from '../../../../ui/splash-screen';
import { OrderRoute } from './order-route';

export const metadata: Metadata = { title: 'Tu pedido' };

export default function OrderPage() {
  return (
    <Suspense fallback={<SplashScreen />}>
      <OrderRoute />
    </Suspense>
  );
}
