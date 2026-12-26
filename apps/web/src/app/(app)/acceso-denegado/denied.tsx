'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { LOGIN_PATH } from '../../../session/access';
import { useSession } from '../../../session/app-session';
import { DeniedScreen } from '../../../ui/denied-screen';
import { SplashScreen } from '../../../ui/splash-screen';

export function Denied() {
  const router = useRouter();
  const { session, state } = useSession();
  useEffect(() => {
    if (state.status === 'signed-out') router.replace(LOGIN_PATH);
  }, [state, router]);
  if (state.status === 'signed-out') return <SplashScreen />;
  return <DeniedScreen roles={state.user.roles} onSignOut={() => void session.signOut()} />;
}
