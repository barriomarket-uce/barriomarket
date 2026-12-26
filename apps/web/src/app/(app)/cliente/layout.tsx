import type { ReactNode } from 'react';
import { Zone } from '../../../session/zone';

export default function CustomerLayout({ children }: { children: ReactNode }) {
  return <Zone>{children}</Zone>;
}
