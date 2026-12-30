import { type ReactNode, useEffect, useRef, useState } from 'react';
import { distanceText, metersBetween } from '../map/geo';
import { LazyMap, MapAttribution } from '../map/lazy-map';
import type { Covered } from '../map/map-view';
import { type Order, shortNumber } from '../orders/order';
import { DELIVERY_STEPS, deliveryStep, preparationText } from '../orders/order-status';
import { READ_SIDE_DELAYS_MS, readUntil } from '../orders/read-until';
import type { StoreLookup } from '../shop/catalog-reader';
import { useObservable } from '../state/use-observable';
import { TrackingFeed, type TrackingState } from '../tracking/tracking-feed';
import { ButtonLink } from '../ui/button';
import { formatTimeWithSeconds } from '../ui/dates';
import { Icon } from '../ui/icon';
import Link from '../ui/link';
import { StatusChip } from '../ui/status-chip';
import { StoreName } from '../ui/store-brand';
import { useTracking } from './use-tracking';
import styles from './order-tracking.module.css';
import { orderPath, ORDERS_PATH } from './paths';

const IN_TRANSIT = 'IN_TRANSIT';
/** Width that the zoom buttons take on a large screen */
const ZOOM_BUTTONS = 68;

interface OrderTrackingProps {
  order: Order;
  store: StoreLookup;
  notices: ReactNode;
  /** Reads the order now */
  refresh: () => Promise<Order | undefined>;
}

/** CUS-12: from the moment the store accepts until the order arrives. The courier is on the map while in transit. */
export function OrderTracking({ order, store, notices, refresh }: OrderTrackingProps) {
  const tracking = useTracking();
  const [feed] = useState(
    () =>
      new TrackingFeed(order.id, tracking.liveUrl, {
        ticket: (signal) => tracking.ticket(order.id, signal),
        track: (signal, after) => tracking.track(order.id, signal, after),
        isStillInTransit: async () => {
          const last = await readUntil(refresh, ({ status }) => status !== IN_TRANSIT, READ_SIDE_DELAYS_MS);
          // Without an answer nothing says that it is over
          return last === undefined || last.status === IN_TRANSIT;
        },
      }),
  );
  const { status, points } = useObservable(feed);
  const [isFollowing, setFollowing] = useState(true);
  const screen = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);

  const isInTransit = order.status === IN_TRANSIT;
  useEffect(() => {
    if (!isInTransit) return;
    feed.start();
    return () => feed.stop();
  }, [feed, isInTransit]);

  const covered = (): Covered => {
    const nothing = { top: 0, right: 0, bottom: 0, left: 0 };
    if (!screen.current || !top.current || !tools.current || !sheet.current) return nothing;
    const all = screen.current.getBoundingClientRect();
    const panel = sheet.current.getBoundingClientRect();
    const bottom = all.bottom - tools.current.getBoundingClientRect().top;
    // At the side on a large screen, and at the bottom on a phone
    if (panel.left > all.left + all.width / 2) return { ...nothing, right: all.right - panel.left, bottom, left: ZOOM_BUTTONS };
    return { ...nothing, top: top.current.getBoundingClientRect().bottom - all.top, bottom };
  };

  const step = deliveryStep(order.status) ?? 0;
  const courier = points.at(-1);
  return (
    <div ref={screen} className={styles.screen} data-full-map>
      <div className={styles.map}>
        <LazyMap
          label="Mapa del pedido"
          store={order.pickup}
          destination={order.dropoff}
          points={points}
          isStale={status === 'lost' || status === 'failed'}
          isFollowing={isFollowing}
          covered={covered}
          layout={`${order.status} ${courier !== undefined}`}
          onUserMove={() => setFollowing(false)}
        />
      </div>
      <div className={styles.over}>
        <div ref={top} className={styles.top}>
          <div className={styles.bar}>
            <Link href={ORDERS_PATH} className={`${styles.glass} ${styles.back}`} aria-label="Volver">
              <Icon name="back" size={22} />
            </Link>
            <div className={`${styles.glass} ${styles.title}`}>
              <div className={styles.names}>
                <h1 className={styles.number}>Pedido {shortNumber(order.id)}</h1>
                <p className={styles.store}>
                  <StoreName of={store} />
                </p>
              </div>
              <StatusChip status={order.status} />
            </div>
          </div>
          {notices}
          {/* Always there, so that a screen reader says it when it appears */}
          <p role="status" className={styles.connection}>
            {isInTransit && status === 'lost' && <span className={`${styles.glass} ${styles.pill}`}>Actualizando…</span>}
          </p>
        </div>
        <div ref={tools} className={styles.tools}>
          {!isFollowing && (
            <button type="button" className={`${styles.glass} ${styles.center}`} onClick={() => setFollowing(true)}>
              <Icon name="locate" size={18} />
              Centrar
            </button>
          )}
          <MapAttribution />
        </div>
        <section ref={sheet} className={`${styles.glass} ${styles.sheet}`} aria-label="Estado de la entrega">
          <Progress order={order} status={status} courier={courier} />
          <ol className={styles.steps}>
            {DELIVERY_STEPS.map((name, i) => (
              <li
                key={name}
                className={i < step ? `${styles.step} ${styles.done}` : i === step ? `${styles.step} ${styles.now}` : styles.step}
                aria-current={i === step ? 'step' : undefined}
              >
                {name}
              </li>
            ))}
          </ol>
          <ButtonLink href={orderPath(order.id, 'detail')} tone="neutral" size="md" wide>
            Ver detalle del pedido
          </ButtonLink>
        </section>
      </div>
    </div>
  );
}

/** The same as the map, in text. It is not a live region: a screen reader would say every position. */
function Progress({ order, status, courier }: { order: Order; status: TrackingState['status']; courier?: TrackingState['points'][number] }) {
  if (order.status !== IN_TRANSIT) return <p className={styles.text}>{preparationText(order)}</p>;
  if (status === 'finished') return <p className={styles.text}>Confirmando la entrega…</p>;
  const isUnavailable = status === 'failed';
  if (!courier) {
    return <p className={styles.text}>{isUnavailable ? 'Tu pedido va en camino' : 'Esperando la ubicación del repartidor'}</p>;
  }
  const seen = new Date(courier.ts);
  return (
    <div>
      <p className={styles.text}>{order.dropoff ? distanceText(metersBetween(courier, order.dropoff)) : 'Tu pedido va en camino'}</p>
      <p className={styles.seen}>
        Última posición: <time dateTime={seen.toISOString()}>{formatTimeWithSeconds(seen)}</time>
      </p>
      {isUnavailable && <p className={styles.seen}>No podemos seguir al repartidor en vivo. El estado de tu pedido se sigue actualizando.</p>}
    </div>
  );
}
