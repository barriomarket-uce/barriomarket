'use client';

import { lazy, Suspense } from 'react';
import styles from './lazy-map.module.css';
import type { OrderMapProps } from './order-map';
import { ATTRIBUTION } from './tiles';

// Leaflet comes only with the first map. If it cannot be loaded, the screen goes on with a plain background
const OrderMap = lazy<React.ComponentType<OrderMapProps>>(() =>
  import('./order-map').then(
    (module) => ({ default: module.OrderMap }),
    () => ({ default: () => null }),
  ),
);

export function LazyMap(props: OrderMapProps) {
  return (
    <div className={styles.frame}>
      <Suspense fallback={null}>
        <OrderMap {...props} />
      </Suspense>
    </div>
  );
}

/** It must always be in sight next to the map, so each screen puts it where nothing covers it. */
export function MapAttribution() {
  return (
    <a className={styles.attribution} href={ATTRIBUTION.href} target="_blank" rel="noopener noreferrer">
      {ATTRIBUTION.text}
    </a>
  );
}
