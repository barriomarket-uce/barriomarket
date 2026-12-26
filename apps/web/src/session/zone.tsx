'use client';

import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { SplashScreen } from '../ui/splash-screen';
import { canEnter, DENIED_PATH, LOGIN_PATH, loginReturningTo } from './access';
import { useSession } from './app-session';

/** Shows its content only to the roles of the zone of the current route. */
export function Zone({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { state } = useSession();
  const allowed = state.status === 'signed-in' && canEnter(state.user.roles, pathname);

  useEffect(() => {
    if (allowed) return;
    if (state.status === 'signed-in') router.replace(DENIED_PATH);
    // After signing out on purpose, the next user starts at their own home
    else if (state.ended === 'by-user') router.replace(LOGIN_PATH);
    else router.replace(loginReturningTo(`${pathname}${window.location.search}`));
  }, [allowed, state, pathname, router]);

  return allowed ? children : <SplashScreen />;
}
