'use client';

import { SessionScreen } from '../ui/session-screen';
import { useSession } from './app-session';

export function ZoneHome() {
  const { session, state } = useSession();
  if (state.status !== 'signed-in') return null;
  return <SessionScreen user={state.user} onSignOut={() => void session.signOut()} />;
}
