import { formatMoney } from '../shop/money';
import Link from '../ui/link';
import styles from './cart-bar.module.css';
import { CART_PATH } from './paths';
import type { CartView } from './use-cart-view';

/** The way to the cart, over the stores and their menus. Without prices there is no amount. */
export function CartBar({ view: { units, status, subtotal } }: { view: CartView }) {
  if (units === 0) return null;
  return (
    <Link href={CART_PATH} className={styles.bar}>
      <span>
        <span className={styles.count}>{units}</span>
        Ver carrito
      </span>
      {status === 'ready' && <span>{formatMoney(subtotal)}</span>}
    </Link>
  );
}
