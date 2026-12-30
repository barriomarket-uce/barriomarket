import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SplashScreen } from '../../../../ui/splash-screen';
import { StoreRoute } from './store-route';

export const metadata: Metadata = { title: 'Tienda' };

export default function StorePage() {
  return (
    <Suspense fallback={<SplashScreen />}>
      <StoreRoute />
    </Suspense>
  );
}
