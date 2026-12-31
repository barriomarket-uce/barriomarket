import type { ReactNode } from 'react';
import { type Order, shortNumber, unitsOf } from '../orders/order';
import { statusView } from '../orders/order-status';
import type { StoreLookup } from '../shop/catalog-reader';
import { Button } from '../ui/button';
import { Icon } from '../ui/icon';
import { OrderAmounts } from '../ui/order-amounts';
import { StatusChip } from '../ui/status-chip';
import { StoreLogo, StoreName } from '../ui/store-brand';
import { TopBar } from '../ui/top-bar';
import styles from './order-waiting.module.css';
import page from './page.module.css';
import { ORDERS_PATH } from './paths';

interface OrderWaitingProps {
  order: Order;
  store: StoreLookup;
  notices: ReactNode;
  cancelling: boolean;
  onCancel: () => void;
}

/** CUS-11: until the store accepts. Without countdown: the API of the orders does not say until when it can be paid. */
export function OrderWaiting({ order, store, notices, cancelling, onCancel }: OrderWaitingProps) {
  const units = unitsOf(order);
  return (
    <>
      <TopBar title={`Pedido ${shortNumber(order.id)}`} back={ORDERS_PATH} heading={false} />
      <div className={`${page.body} ${styles.body}`}>
        {notices}
        <span className={styles.pulse}>
          <StoreLogo of={store} size="large" />
        </span>
        <p className={styles.store}>
          <StoreName of={store} />
        </p>
        <StatusChip status={order.status} />
        <h1 className={styles.title}>{cancelling ? 'Cancelando…' : statusView(order.status).note}</h1>
        <p className={styles.text}>
          {cancelling
            ? 'Estamos esperando la confirmación.'
            : order.status === 'CREATED'
              ? 'Si no se paga en 15 minutos, se cancela solo. Esta pantalla cambia sola.'
              : 'Esta pantalla cambia sola cuando la tienda responda.'}
        </p>
        <details className={`${page.card} ${page.flat} ${styles.summary}`}>
          <summary className={styles.toggle}>
            Ver pedido ({units} {units === 1 ? 'producto' : 'productos'})
            <Icon name="down" size={18} />
          </summary>
          <OrderAmounts order={order} />
        </details>
        {!cancelling && (
          <div className={styles.action}>
            <Button size="md" tone="danger-outline" wide onClick={onCancel}>
              Cancelar pedido
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
