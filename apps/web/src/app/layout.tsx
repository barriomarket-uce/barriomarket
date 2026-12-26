import '@fontsource-variable/bricolage-grotesque/wght.css';
import '@fontsource-variable/nunito-sans/wght.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '../styles/tokens.css';
import '../styles/base.css';

export const metadata: Metadata = {
  title: { default: 'BarrioMarket', template: '%s · BarrioMarket' },
  description: 'Del barrio, a tu puerta',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
