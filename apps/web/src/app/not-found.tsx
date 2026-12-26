import type { Metadata } from 'next';
import { ButtonLink } from '../ui/button';
import { MessageScreen } from '../ui/message-screen';

export const metadata: Metadata = { title: 'Página no encontrada' };

export default function NotFound() {
  return (
    <MessageScreen icon="search" title="No encontramos esta página" text="Revisa la dirección o vuelve al inicio.">
      <ButtonLink href="/">Ir al inicio</ButtonLink>
    </MessageScreen>
  );
}
