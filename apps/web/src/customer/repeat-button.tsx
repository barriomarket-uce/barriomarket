'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Order } from '../orders/order';
import { reorder } from '../orders/reorder';
import { Button } from '../ui/button';
import dialog from '../ui/dialog.module.css';
import { Modal } from '../ui/modal';
import { useCustomer } from './customer';
import { CART_PATH } from './paths';

/** Fills the cart with the products of an order that are still sold, and asks before replacing another cart. */
export function RepeatButton({ order, small = false }: { order: Order; small?: boolean }) {
  const router = useRouter();
  const { cart, showToast, setCartNotice } = useCustomer();
  const [asking, setAsking] = useState(false);

  function fill() {
    const { lines, missing } = reorder(order);
    cart.replace(lines);
    setCartNotice(missing.length > 0 ? `Ya no está en el catálogo: ${missing.join(', ')}.` : undefined);
    router.push(CART_PATH);
  }

  function repeat() {
    if (reorder(order).lines.length === 0) showToast({ text: 'Estos productos ya no están en el catálogo' });
    else if (cart.getState().length > 0) setAsking(true);
    else fill();
  }

  return (
    <>
      <Button size="md" tone={small ? 'neutral' : 'primary'} wide={!small} onClick={repeat}>
        {small ? 'Repetir' : 'Repetir pedido'}
      </Button>
      {asking && (
        <Modal variant="dialog" title="¿Reemplazar tu carrito?" onClose={() => setAsking(false)}>
          <p className={dialog.text}>Tu carrito ya tiene productos. Si repites este pedido, los reemplazaremos.</p>
          <div className={dialog.actions}>
            <Button size="md" tone="neutral" wide onClick={() => setAsking(false)}>
              Volver
            </Button>
            <Button size="md" wide onClick={fill}>
              Reemplazar
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
