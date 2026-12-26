'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { destinationAfterSignIn, RETURN_PARAM } from '../../../session/access';
import { useSession } from '../../../session/app-session';
import { SignInScreen } from '../../../ui/sign-in-screen';
import { SplashScreen } from '../../../ui/splash-screen';

export function Login() {
  const router = useRouter();
  const requested = useSearchParams().get(RETURN_PARAM);
  const { session, state } = useSession();
  useEffect(() => {
    if (state.status === 'signed-in') router.replace(destinationAfterSignIn(state.user.roles, requested));
  }, [state, requested, router]);

  if (state.status === 'signed-in') return <SplashScreen />;
  return (
    <SignInScreen
      expired={state.ended === 'expired'}
      onSignIn={(username, password) => session.signIn(username, password)}
    />
  );
}
