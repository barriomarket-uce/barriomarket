import { useEffect, useState } from 'react';
import { LazyMap, MapAttribution } from '../map/lazy-map';
import type { Order } from '../orders/order';
import type { TrackPoint } from '../tracking/messages';
import { mergePoints } from '../tracking/track';
import { useTracking } from './use-tracking';
import styles from './delivered-route.module.css';

/** The last positions are saved 1 or 2 s after the delivery */
const SAVED_AFTER_MS = 3_000;
const RECENT_MS = 60_000;

/** The way that a delivered order made. Without it, the detail is complete all the same. */
export function DeliveredRoute({ order }: { order: Order }) {
  const tracking = useTracking();
  const [points, setPoints] = useState<readonly TrackPoint[]>([]);
  const { id, pickup, dropoff } = order;
  const deliveredAt = order.dates.deliveredAt?.getTime() ?? 0;

  useEffect(() => {
    const abort = new AbortController();
    const load = (after?: number) =>
      tracking.track(id, abort.signal, after).then(
        (saved) => {
          if (!abort.signal.aborted) setPoints((known) => mergePoints(known, saved));
          return saved.at(-1)?.ts;
        },
        () => undefined,
      );
    let timer: ReturnType<typeof setTimeout> | undefined;
    void load().then((last) => {
      if (!abort.signal.aborted && Date.now() - deliveredAt < RECENT_MS) timer = setTimeout(() => void load(last), SAVED_AFTER_MS);
    });
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [tracking, id, deliveredAt]);

  if (points.length === 0) return null;
  return (
    <section className={styles.route} aria-label="Recorrido">
      <LazyMap label="Mapa con el recorrido de la entrega" store={pickup} destination={dropoff} points={points} isStale={false} isStatic />
      <div className={styles.attribution}>
        <MapAttribution />
      </div>
    </section>
  );
}
