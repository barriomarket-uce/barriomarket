import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SplashScreen } from '../../../ui/splash-screen';
import { Login } from './login';

export const metadata: Metadata = { title: 'Iniciar sesión' };

export default function LoginPage() {
  return (
    <Suspense fallback={<SplashScreen />}>
      <Login />
    </Suspense>
  );
}
