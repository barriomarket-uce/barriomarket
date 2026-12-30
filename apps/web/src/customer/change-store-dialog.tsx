import { Button } from '../ui/button';
import dialog from '../ui/dialog.module.css';
import { Modal } from '../ui/modal';

/** What the user has to confirm, because it empties the cart. */
export interface CartChange {
  adding: 'product' | 'order';
  /** Whether the cart is of the same store: only an order replaces it then */
  sameStore: boolean;
  /** Name of the store of the cart, if it is known when the question is asked */
  from?: string;
  run: () => void;
}

/** CUS-08.m1. Nothing changes until the user confirms it. */
export function ChangeStoreDialog({ change, onClose }: { change: CartChange; onClose: () => void }) {
  const { adding, sameStore, from, run } = change;
  return (
    <Modal variant="dialog" title="¿Empezar un carrito nuevo?" onClose={onClose}>
      <p className={dialog.text}>
        {sameStore ? 'Tu carrito ya tiene productos de esta tienda' : <>Tu carrito tiene productos de {from ? <b>{from}</b> : 'otra tienda'}</>}.{' '}
        {adding === 'product' ? 'Si agregas este, lo vaciaremos.' : 'Si repites este pedido, lo vaciaremos.'}
      </p>
      <div className={dialog.actions}>
        <Button size="md" tone="neutral" wide onClick={onClose}>
          Cancelar
        </Button>
        <Button
          size="md"
          wide
          onClick={() => {
            onClose();
            run();
          }}
        >
          Vaciar y agregar
        </Button>
      </div>
    </Modal>
  );
}
