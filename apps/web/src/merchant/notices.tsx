'use client';

import { shortNumber } from '../orders/order';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button } from '../ui/button';
import { useMerchant } from './merchant';
import styles from './notices.module.css';
import { marksText } from './stock-marks';
import { failureText, needsReview } from './store-actions';

/**
 * Above every screen of the store: the orders to accept, the actions that failed in an order that is not open, and the
 * products that were to be marked as sold out with an order.
 */
export function Notices() {
  const { waiting, board, actions, marks, stock, openId, askingId, openOrder } = useMerchant();
  const { orders } = useObservable(board);
  const records = useObservable(actions);
  const { changes } = useObservable(stock);
  const products = [...useObservable(marks)].flatMap(([id, marked]) => {
    const text = id === askingId ? undefined : marksText(marked, records.get(id), changes);
    return text ? [{ id, text }] : [];
  });
  const [first] = waiting;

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
            <b className={styles.text}>{waiting.length === 1 ? `Pedido por aceptar ${shortNumber(first.id)}` : `${waiting.length} pedidos por aceptar`}</b>
            <Button size="sm" tone="on-brand" onClick={() => openOrder(first.id)}>
              {waiting.length === 1 ? 'Ver pedido' : 'Ver el primero'}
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
      {products.map(({ id, text }) => (
        <Banner key={`${id} productos`} tone="error" role="alert">
          <span className={styles.failure}>
            <span className={styles.text}>
              <b>{shortNumber(id)}</b> {text}
            </span>
            <Button size="sm" tone="neutral" onClick={() => marks.dismiss(id)}>
              Entendido
            </Button>
          </span>
        </Banner>
      ))}
    </>
  );
}
