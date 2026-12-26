'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { homeOf, LOGIN_PATH } from '../../session/access';
import { useSession } from '../../session/app-session';
import { SplashScreen } from '../../ui/splash-screen';

/** SHR-01 decides the first screen. */
export default function StartPage() {
  const router = useRouter();
  const { state } = useSession();
  useEffect(() => {
    router.replace(state.status === 'signed-in' ? homeOf(state.user.roles) : LOGIN_PATH);
  }, [state, router]);
  return <SplashScreen />;
}
