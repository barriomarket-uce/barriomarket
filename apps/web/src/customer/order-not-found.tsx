import { ButtonLink } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import page from './page.module.css';
import { ORDERS_PATH } from './paths';

/** Also for the order of another customer: the API gives the same answer. */
export function OrderNotFound() {
  return (
    <main className={page.screen}>
      <EmptyState icon="search" heading="h1" title="No encontramos este pedido" text="Revisa el enlace o búscalo en tu lista de pedidos.">
        <ButtonLink href={ORDERS_PATH}>Ver mis pedidos</ButtonLink>
      </EmptyState>
    </main>
  );
}
