import type { ReactNode } from 'react';
import { type Order, shortNumber, unitsOf } from '../orders/order';
import { statusView } from '../orders/order-status';
import { useTimeToPay } from '../orders/time-left';
import type { StoreLookup } from '../shop/catalog-reader';
import { formatMoney } from '../shop/money';
import { Button, ButtonLink } from '../ui/button';
import { Icon } from '../ui/icon';
import { OrderAmounts } from '../ui/order-amounts';
import { StatusChip } from '../ui/status-chip';
import { StoreLogo, StoreName } from '../ui/store-brand';
import { TopBar } from '../ui/top-bar';
import styles from './order-waiting.module.css';
import page from './page.module.css';
import { ORDERS_PATH, paymentPath } from './paths';
import { TimeLeft } from './time-to-pay';

interface OrderWaitingProps {
  order: Order;
  store: StoreLookup;
  notices: ReactNode;
  cancelling: boolean;
  onCancel: () => void;
  readAgain: () => Promise<unknown>;
}

/** CUS-11: until the store accepts, and before that, until it is paid. */
export function OrderWaiting({ order, store, notices, cancelling, onCancel, readAgain }: OrderWaitingProps) {
  const units = unitsOf(order);
  const time = useTimeToPay(order, readAgain);
  const isPayable = order.status === 'CREATED' && !cancelling && !time.isOver;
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
          {cancelling && 'Estamos esperando la confirmación.'}
          {isPayable && (
            <>
              <TimeLeft time={time} /> Si no se paga a tiempo, se cancela solo.
            </>
          )}
          {!cancelling && time.isOver && 'Se acabó el tiempo para pagar. Estamos comprobando tu pedido…'}
          {!cancelling && order.status !== 'CREATED' && 'Esta pantalla cambia sola cuando la tienda responda.'}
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
            {isPayable && (
              <ButtonLink href={paymentPath(order.id)} wide>
                Pagar {formatMoney(order.total)}
              </ButtonLink>
            )}
            <Button size="md" tone="danger-outline" wide onClick={onCancel}>
              Cancelar pedido
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
