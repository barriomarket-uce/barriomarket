'use client';

import { useEffect, useState } from 'react';
import { type Order, shortNumber } from '../orders/order';
import { isStoreActionPossible, isWithoutCourier } from '../orders/order-status';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button } from '../ui/button';
import dialog from '../ui/dialog.module.css';
import { Modal } from '../ui/modal';
import { TextArea } from '../ui/text-field';
import { useMerchant } from './merchant';
import styles from './reason-dialog.module.css';
import { MAX_REASON, productNames, REASON_LABELS, type ReasonId, reasonsFor, reasonText } from './reasons';
import { marksText } from './stock-marks';
import { useStoreOrder } from './use-store-order';

const TEXTS = {
  reject: { title: 'Rechazar', confirm: 'Rechazar pedido' },
  cancel: { title: 'Cancelar', confirm: 'Cancelar pedido' },
};

interface ReasonDialogProps {
  action: 'reject' | 'cancel';
  /** As it was when the dialog opened */
  asked: Order;
  onClose: () => void;
}

/**
 * MER-04, to reject and to cancel. Marking the products as sold out is another request, to another service: each one
 * can fail without the other, and then the dialog says both. It does not mention the refund and the stock, which the
 * services give back by themselves.
 */
export function ReasonDialog({ action, asked, onClose }: ReasonDialogProps) {
  const { actions, board, seen, stock, marks } = useMerchant();
  useObservable(board);
  const last = useObservable(seen);
  const known = [last?.id === asked.id ? last : undefined, board.find(asked.id)];
  const order = known.reduce<Order>((newest, other) => (other && other.version >= newest.version ? other : newest), asked);
  const { working, failure, mustReview, isDisabled } = useStoreOrder(order);
  const record = useObservable(actions).get(asked.id);

  const products = productNames(asked);
  const [id, setId] = useState<ReasonId>();
  // With one product there is nothing to choose
  const [missing, setMissing] = useState<readonly string[]>(products.length === 1 ? products : []);
  const [isMarking, setMarking] = useState(false);
  const [text, setText] = useState('');
  const [hasSent, setSent] = useState(false);
  const reason = reasonText({ id, products: missing, text });

  const marked = marksText(useObservable(marks).get(asked.id) ?? [], record, useObservable(stock).changes);

  const step = record?.action === action ? record.state.step : undefined;
  const isDone = hasSent && (step === 'confirming' || step === 'idle');
  useEffect(() => {
    if (isDone) onClose();
  }, [isDone, onClose]);

  const isOver = !isStoreActionPossible(action, order) && working === undefined;
  const isFinal = record?.state.step === 'failed' && ['changed', 'trip-started', 'forbidden'].includes(record.state.reason);
  const canSend = !isOver && !(hasSent && isFinal);

  const send = () => {
    if (mustReview) return void actions.review(asked.id);
    if (reason === undefined) return;
    setSent(true);
    // Both at once: without inventory-service, an order can still be rejected
    void actions.run(action, order, reason);
    if (id === 'stock' && isMarking) {
      const products = new Map(asked.lines.filter(({ name }) => missing.includes(name)).map((line) => [line.productId, line.name]));
      void marks.mark(asked.id, [...products].map(([sku, name]) => ({ sku, name })));
    }
  };

  return (
    <Modal variant="dialog" title={`¿${TEXTS[action].title} el pedido ${shortNumber(asked.id)}?`} onClose={onClose}>
      {canSend && (
        <>
          <fieldset className={styles.options} disabled={working !== undefined || mustReview}>
            <legend className="visually-hidden">Motivo</legend>
            {reasonsFor(isWithoutCourier(asked)).map((option) => (
              <label key={option} className={styles.option}>
                <input type="radio" name="reason" className={styles.mark} checked={id === option} onChange={() => setId(option)} />
                {REASON_LABELS[option]}
              </label>
            ))}
          </fieldset>
          {id === 'stock' && (
            <fieldset className={styles.products} disabled={working !== undefined || mustReview}>
              <legend className="visually-hidden">Productos sin stock</legend>
              {products.map((name) => (
                <label key={name} className={styles.product}>
                  <input
                    type="checkbox"
                    className={styles.mark}
                    checked={missing.includes(name)}
                    onChange={({ target }) =>
                      // In the order of the products, not of the clicks
                      setMissing(products.filter((other) => (other === name ? target.checked : missing.includes(other))))
                    }
                  />
                  {name}
                </label>
              ))}
              <label className={`${styles.product} ${styles.marking}`}>
                <input type="checkbox" className={styles.mark} checked={isMarking} onChange={({ target }) => setMarking(target.checked)} />
                Marcarlos como agotados
              </label>
            </fieldset>
          )}
          {id === 'other' && (
            <TextArea
              label="Motivo"
              value={text}
              maxLength={MAX_REASON}
              required
              disabled={working !== undefined || mustReview}
              onValue={setText}
            />
          )}
          <p className={styles.hint}>
            {reason ? (
              <>
                El cliente leerá: <b>«{reason}»</b>
              </>
            ) : (
              'El cliente leerá el motivo.'
            )}
          </p>
        </>
      )}
      {hasSent && failure && (
        <Banner tone="error" role="alert">
          {failure}
        </Banner>
      )}
      {hasSent && marked && (
        <Banner tone="error" role="alert">
          {marked}
        </Banner>
      )}
      {isOver && !(hasSent && failure) && (
        <Banner tone="error" role="alert">
          El pedido cambió mientras lo atendías y esto ya no se puede hacer.
        </Banner>
      )}
      <div className={dialog.actions}>
        <Button size="md" tone="neutral" wide onClick={onClose}>
          Volver
        </Button>
        {canSend && (
          <Button
            size="md"
            tone="danger"
            wide
            busy={working !== undefined}
            disabled={!mustReview && (reason === undefined || isDisabled(action))}
            onClick={send}
          >
            {mustReview ? 'Revisar' : TEXTS[action].confirm}
          </Button>
        )}
      </div>
    </Modal>
  );
}
