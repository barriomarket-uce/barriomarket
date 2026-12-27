import type { Metadata } from 'next';
import { Suspense } from 'react';
import { HistoryScreen } from '../../../../merchant/history-screen';
import { SplashScreen } from '../../../../ui/splash-screen';

export const metadata: Metadata = { title: 'Historial del comercio' };

export default function HistoryPage() {
  return (
    <Suspense fallback={<SplashScreen />}>
      <HistoryScreen />
    </Suspense>
  );
}
