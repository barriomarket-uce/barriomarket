import { type ReactNode, Suspense } from 'react';
import { MerchantProvider } from '../../../merchant/merchant';
import { MerchantShell } from '../../../merchant/shell';
import { Zone } from '../../../session/zone';
import { SplashScreen } from '../../../ui/splash-screen';

export default function MerchantLayout({ children }: { children: ReactNode }) {
  return (
    <Zone>
      {/* The query of the address, which has the open order, is not known until the page is in the browser */}
      <Suspense fallback={<SplashScreen />}>
        <MerchantProvider>
          <MerchantShell>{children}</MerchantShell>
        </MerchantProvider>
      </Suspense>
    </Zone>
  );
}
