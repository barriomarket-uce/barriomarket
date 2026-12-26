import type { ReactNode } from 'react';
import { CustomerProvider } from '../../../customer/customer';
import { Shell } from '../../../customer/shell';
import { Zone } from '../../../session/zone';

export default function CustomerLayout({ children }: { children: ReactNode }) {
  return (
    <Zone>
      <CustomerProvider>
        <Shell>{children}</Shell>
      </CustomerProvider>
    </Zone>
  );
}
