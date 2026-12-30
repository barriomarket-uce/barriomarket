import { type Cents, formatMoney } from '../shop/money';
import styles from './cart-contents.module.css';

/** Of an order that does not exist yet. Once it is created, its totals are the ones of the server. */
export function Totals({ subtotal, deliveryFee }: { subtotal: Cents; deliveryFee: Cents }) {
  return (
    <dl className={styles.totals}>
      <div className={styles.total}>
        <dt>Subtotal</dt>
        <dd>{formatMoney(subtotal)}</dd>
      </div>
      <div className={styles.total}>
        <dt>Envío</dt>
        <dd>{formatMoney(deliveryFee)}</dd>
      </div>
      <div className={`${styles.total} ${styles.final}`}>
        <dt>Total</dt>
        <dd>{formatMoney(subtotal + deliveryFee)}</dd>
      </div>
    </dl>
  );
}
