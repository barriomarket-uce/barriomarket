import { MOMENTS, type Order } from '../orders/order';
import { MOMENT_NAMES } from '../orders/order-status';
import { formatTime } from './dates';
import styles from './order-timeline.module.css';

/** What happened to an order, with the time that the server saved. */
export function OrderTimeline({ order }: { order: Order }) {
  return (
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
  );
}
