import type { ReactNode } from 'react';
import { AppSessionProvider } from '../../session/app-session';

export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppSessionProvider>{children}</AppSessionProvider>;
}
