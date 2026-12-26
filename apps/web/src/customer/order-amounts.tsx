import type { Order } from '../orders/order';
import { formatMoney } from '../shop/money';
import styles from './order-amounts.module.css';

/** Products and amounts as the server stored them. The API gives no amount per line and no subtotal. */
export function OrderAmounts({ order }: { order: Order }) {
  return (
    <div className={styles.amounts}>
      <ul className={styles.lines}>
        {order.lines.map(({ productId, name, quantity, unitPrice }, index) => (
          <li key={`${productId}-${index}`} className={styles.row}>
            <span>
              {quantity} × {name}
            </span>
            <span className={styles.amount}>{formatMoney(unitPrice * quantity)}</span>
          </li>
        ))}
      </ul>
      <dl className={styles.totals}>
        <div className={`${styles.row} ${styles.minor}`}>
          <dt>Envío</dt>
          <dd>{formatMoney(order.deliveryFee)}</dd>
        </div>
        {order.discount > 0 && (
          <div className={`${styles.row} ${styles.minor}`}>
            <dt>Descuento</dt>
            <dd>−{formatMoney(order.discount)}</dd>
          </div>
        )}
        <div className={`${styles.row} ${styles.total}`}>
          <dt>Total</dt>
          <dd>{formatMoney(order.total)}</dd>
        </div>
      </dl>
    </div>
  );
}
