'use client';

import { useState } from 'react';
import { CANCELLATION_REASONS } from '../orders/customer-cancellation';
import type { Order } from '../orders/order';
import type { ActionFailure, OrderAction } from '../orders/order-action';
import { formatMoney } from '../shop/money';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button } from '../ui/button';
import styles from '../ui/dialog.module.css';
import { Modal } from '../ui/modal';

export const CANCELLATION_MESSAGES: Record<ActionFailure, string> = {
  changed: 'La tienda ya aceptó tu pedido y no se puede cancelar.',
  'trip-started': 'Tu pedido ya está en camino y no se puede cancelar.',
  conflict: 'Tu pedido cambió mientras lo cancelabas. Todavía puedes cancelarlo: vuelve a intentar.',
  unknown: 'No tuvimos confirmación y tu pedido sigue activo. Vuelve a cancelarlo para completar la cancelación.',
  unchecked: 'No sabemos si tu pedido se canceló. Vamos a revisarlo antes de volver a intentar.',
  unavailable: 'No pudimos cancelar tu pedido y sigue activo. Vuelve a intentar en unos segundos.',
  forbidden: 'Tu cuenta no puede cancelar este pedido.',
  refused: 'No pudimos cancelar tu pedido. Espera un momento y vuelve a intentar.',
};

interface CancelDialogProps {
  cancellation: OrderAction;
  order: Order;
  /** False when the store accepted while the dialog was open */
  cancellable: boolean;
  onClose: () => void;
}

/** CUS-12.m1. payment-service gives the money back by itself, and the whole of it. */
export function CancelDialog({ cancellation, order, cancellable, onClose }: CancelDialogProps) {
  const state = useObservable(cancellation);
  const [reason, setReason] = useState<string>();
  const busy = state.step === 'sending';
  const failure = !cancellable && !busy ? 'changed' : state.step === 'failed' ? state.reason : undefined;
  const isTooEarly = state.step === 'failed' && state.waiting;

  return (
    <Modal variant="dialog" title="¿Cancelar tu pedido?" onClose={onClose}>
      {failure !== 'changed' && (
        <>
          <p className={styles.text}>
            Puedes cancelarlo mientras la tienda no lo acepte.{' '}
            {order.status === 'PAID'
              ? `Te devolvemos el total: ${formatMoney(order.total)}.`
              : 'Si un pago está en camino, se devuelve completo.'}
          </p>
          <fieldset className={styles.reasons} disabled={busy}>
            <legend>Motivo (opcional)</legend>
            {CANCELLATION_REASONS.map((option) => (
              <button
                key={option}
                type="button"
                className={styles.reason}
                aria-pressed={option === reason}
                onClick={() => setReason(option === reason ? undefined : option)}
              >
                {option}
              </button>
            ))}
          </fieldset>
        </>
      )}
      {failure && (
        <Banner tone="error" role="alert">
          {CANCELLATION_MESSAGES[failure]}
        </Banner>
      )}
      <div className={styles.actions}>
        <Button size="md" tone="neutral" wide onClick={onClose}>
          Volver
        </Button>
        {failure !== 'changed' && (
          <Button size="md" tone="danger" wide busy={busy} disabled={isTooEarly} onClick={() => void cancellation.confirm(reason)}>
            {failure === 'unchecked' ? 'Revisar' : 'Cancelar pedido'}
          </Button>
        )}
      </div>
    </Modal>
  );
}
