import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SplashScreen } from '../../../../ui/splash-screen';
import { PaymentRoute } from './payment-route';

export const metadata: Metadata = { title: 'Pagar pedido' };

export default function PaymentPage() {
  return (
    <Suspense fallback={<SplashScreen />}>
      <PaymentRoute />
    </Suspense>
  );
}
