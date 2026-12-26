import Link from '../ui/link';
import type { ReactNode } from 'react';
import { MOMENTS, type Order, shortNumber } from '../orders/order';
import { MOMENT_NAMES, statusView } from '../orders/order-status';
import { STORE } from '../shop/catalog';
import { Banner } from '../ui/banner';
import { formatDay, formatTime } from '../ui/dates';
import { Icon } from '../ui/icon';
import { StatusChip } from '../ui/status-chip';
import { TopBar } from '../ui/top-bar';
import { OrderAmounts } from './order-amounts';
import styles from './order-detail.module.css';
import page from './page.module.css';
import { ORDERS_PATH, SHOP_PATH } from './paths';
import { RepeatButton } from './repeat-button';
import { StoreLogo } from './store-brand';

/** CUS-15: from the moment the store answers. */
export function OrderDetail({ order, notices }: { order: Order; notices: ReactNode }) {
  const { createdAt } = order.dates;
  const { note } = statusView(order.status);
  return (
    <>
      <TopBar title={`Pedido ${shortNumber(order.id)}`} back={ORDERS_PATH} />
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
        <Link href={SHOP_PATH} className={styles.store}>
          <StoreLogo />
          <b className={styles.name}>{STORE.name}</b>
          <Icon name="forward" size={18} />
        </Link>
        <section className={`${page.card} ${page.flat}`} aria-label="Productos y total">
          <OrderAmounts order={order} />
        </section>
        <section className={styles.history} aria-labelledby="historia">
          <h2 id="historia" className={page.overline}>
            Qué pasó
          </h2>
          <ol className={styles.moments}>
            {MOMENTS.map((moment) => {
              const date = order.dates[moment];
              if (!date) return null;
              return (
                <li key={moment} className={styles.moment}>
                  <time className={styles.time} dateTime={date.toISOString()}>
                    {formatTime(date)}
                  </time>
                  <span className={styles.dot} aria-hidden="true" />
                  {MOMENT_NAMES[moment]}
                </li>
              );
            })}
          </ol>
        </section>
        <div className={styles.action}>
          <RepeatButton order={order} />
        </div>
      </div>
    </>
  );
}
