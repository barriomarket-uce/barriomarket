'use client';

import { useState } from 'react';
import { type Cancellation, CANCELLATION_REASONS, type CancellationFailure } from '../orders/cancellation';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button } from '../ui/button';
import { Modal } from '../ui/modal';
import styles from './dialog.module.css';

export const CANCELLATION_MESSAGES: Record<CancellationFailure, string> = {
  accepted: 'La tienda ya aceptó tu pedido y no se puede cancelar.',
  conflict: 'Tu pedido cambió mientras lo cancelabas. Todavía puedes cancelarlo: vuelve a intentar.',
  unknown: 'No tuvimos respuesta y tu pedido sigue activo. Puedes volver a intentar.',
  unchecked: 'No sabemos si tu pedido se canceló. Vamos a revisarlo antes de volver a intentar.',
  refused: 'No pudimos cancelar tu pedido. Espera un momento y vuelve a intentar.',
};

interface CancelDialogProps {
  cancellation: Cancellation;
  /** False when the store accepted while the dialog was open */
  cancellable: boolean;
  onClose: () => void;
}

/** CUS-12.m1. It promises no refund: payment-service does not exist. */
export function CancelDialog({ cancellation, cancellable, onClose }: CancelDialogProps) {
  const state = useObservable(cancellation);
  const [reason, setReason] = useState<string>();
  const busy = state.step === 'sending';
  const failure = !cancellable && !busy ? 'accepted' : state.step === 'failed' ? state.reason : undefined;

  return (
    <Modal variant="dialog" title="¿Cancelar tu pedido?" onClose={onClose}>
      {failure !== 'accepted' && (
        <>
          <p className={styles.text}>Puedes cancelarlo mientras la tienda no lo acepte.</p>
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
        {failure !== 'accepted' && (
          <Button size="md" tone="danger" wide busy={busy} onClick={() => void cancellation.confirm(reason)}>
            {failure === 'unchecked' ? 'Revisar' : 'Cancelar pedido'}
          </Button>
        )}
      </div>
    </Modal>
  );
}
