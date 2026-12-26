'use client';

import '../styles/tokens.css';
import '../styles/base.css';
import { Button } from '../ui/button';
import { MessageScreen } from '../ui/message-screen';

/** A failure of the app itself. The one of Next.js has inline styles, which the CSP blocks. */
export default function GlobalError() {
  return (
    <html lang="es">
      <body>
        <title>Algo no salió bien · BarrioMarket</title>
        <MessageScreen icon="no-signal" title="Algo no salió bien" text="La página tuvo un problema. Vuelve a cargarla.">
          <Button onClick={() => window.location.reload()}>Volver a cargar</Button>
        </MessageScreen>
      </body>
    </html>
  );
}
