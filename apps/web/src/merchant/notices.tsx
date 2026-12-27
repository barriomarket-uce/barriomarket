'use client';

import { shortNumber } from '../orders/order';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button } from '../ui/button';
import { useMerchant } from './merchant';
import styles from './notices.module.css';
import { failureText, needsReview } from './store-actions';

/** Above every screen of the store: the new orders, and the actions that failed in an order that is not open. */
export function Notices() {
  const { alert, board, actions, openId, askingId, openOrder } = useMerchant();
  const arrived = useObservable(alert);
  const { orders } = useObservable(board);
  const records = useObservable(actions);
  const [first] = arrived;

  const failures = [...records].flatMap(([id, record]) => {
    if (id === openId || id === askingId) return [];
    const text = failureText(record, orders.find((order) => order.id === id));
    return text ? [{ id, text, mustReview: needsReview(record) }] : [];
  });

  return (
    <>
      {/* It is always there, or a screen reader would not announce the first order */}
      <div role="status" className={styles.region}>
        {first && (
          <div className={styles.arrived}>
            <b className={styles.text}>{arrived.length === 1 ? `Pedido nuevo ${shortNumber(first)}` : `${arrived.length} pedidos nuevos por aceptar`}</b>
            <Button size="sm" tone="on-brand" onClick={() => openOrder(first)}>
              {arrived.length === 1 ? 'Ver pedido' : 'Ver el primero'}
            </Button>
          </div>
        )}
      </div>
      {failures.map(({ id, text, mustReview }) => (
        <Banner key={id} tone="error" role="alert">
          <span className={styles.failure}>
            <span className={styles.text}>
              <b>{shortNumber(id)}</b> {text}
            </span>
            {mustReview ? (
              <Button size="sm" tone="neutral" onClick={() => void actions.review(id)}>
                Revisar
              </Button>
            ) : (
              <Button size="sm" tone="neutral" onClick={() => actions.dismiss(id)}>
                Entendido
              </Button>
            )}
          </span>
        </Banner>
      ))}
    </>
  );
}
