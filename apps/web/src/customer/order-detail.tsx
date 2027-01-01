import Link from '../ui/link';
import type { ReactNode } from 'react';
import { type Order, shortNumber } from '../orders/order';
import { deliveryStep, isClosed, statusView } from '../orders/order-status';
import type { StoreLookup } from '../shop/catalog-reader';
import { Banner } from '../ui/banner';
import { formatDay, formatTime } from '../ui/dates';
import { Icon } from '../ui/icon';
import { OrderAmounts } from '../ui/order-amounts';
import { OrderTimeline } from '../ui/order-timeline';
import { StatusChip } from '../ui/status-chip';
import { StoreLogo, StoreName } from '../ui/store-brand';
import { TopBar } from '../ui/top-bar';
import { DeliveredRoute } from './delivered-route';
import styles from './order-detail.module.css';
import page from './page.module.css';
import { orderPath, ORDERS_PATH, storePath } from './paths';
import { Refund } from './refund';
import { RepeatButton } from './repeat-button';

/** CUS-15: once the order is over, and before that when the user asks for it from the map. */
export function OrderDetail({ order, store, notices }: { order: Order; store: StoreLookup; notices: ReactNode }) {
  const { createdAt } = order.dates;
  const { note } = statusView(order.status);
  const hasMap = deliveryStep(order.status) !== undefined;
  const storeRow = (
    <>
      <StoreLogo of={store} />
      <b className={styles.name}>
        <StoreName of={store} />
      </b>
    </>
  );
  return (
    <>
      <TopBar title={`Pedido ${shortNumber(order.id)}`} back={hasMap ? orderPath(order.id) : ORDERS_PATH} />
      <div className={page.body}>
        {notices}
        <div className={styles.status}>
          <StatusChip status={order.status} />
          {note && <b>{note}</b>}
          {createdAt && (
            <span className={`${page.muted} ${styles.date}`}>
              {formatDay(createdAt)} · {formatTime(createdAt)}
            </span>
          )}
        </div>
        {order.status === 'REJECTED' && (
          <Banner tone="error">La tienda rechazó tu pedido{order.rejectionReason ? `: ${order.rejectionReason}` : '.'}</Banner>
        )}
        {order.status === 'CANCELLED' && (
          <Banner tone="error">Pedido cancelado{order.cancellationReason ? `: ${order.cancellationReason}` : '.'}</Banner>
        )}
        {isClosed(order.status) && <Refund order={order} />}
        {order.status === 'DELIVERED' && <DeliveredRoute order={order} />}
        {store.status === 'known' ? (
          <Link href={storePath(store.store.slug)} className={styles.store}>
            {storeRow}
            <Icon name="forward" size={18} />
          </Link>
        ) : (
          <div className={styles.store}>{storeRow}</div>
        )}
        <section className={`${page.card} ${page.flat}`} aria-label="Productos y total">
          <OrderAmounts order={order} />
        </section>
        <section className={styles.history} aria-labelledby="historia">
          <h2 id="historia" className={page.overline}>
            Qué pasó
          </h2>
          <OrderTimeline order={order} />
        </section>
        <div className={styles.action}>
          <RepeatButton order={order} />
        </div>
      </div>
    </>
  );
}
