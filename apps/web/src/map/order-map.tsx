'use client';

import 'leaflet/dist/leaflet.css';
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import { type Covered, type MapContent, MapView } from './map-view';
import styles from './order-map.module.css';

export interface OrderMapProps extends MapContent {
  isStatic?: boolean;
  isFollowing?: boolean;
  /** What the panels over the map cover, measured when it is needed */
  covered?: () => Covered;
  onUserMove?: () => void;
  /** Another value means that the panels may have changed their size */
  layout?: string;
  /** For screen readers. The screen says the same as the map in text */
  label: string;
}

const NOTHING: Covered = { top: 0, right: 0, bottom: 0, left: 0 };

/** The map of an order. It brings Leaflet, so the screens use LazyMap. */
export function OrderMap({ store, destination, points, isStale, isStatic = false, isFollowing = true, covered, onUserMove, layout, label }: OrderMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const view = useRef<MapView>(undefined);
  const measure = useEffectEvent(() => covered?.() ?? NOTHING);
  const moved = useEffectEvent(() => onUserMove?.());

  useLayoutEffect(() => {
    if (!container.current) return;
    const map = new MapView(container.current, { isStatic, covered: () => measure(), onUserMove: () => moved() });
    view.current = map;
    return () => map.remove();
  }, [isStatic]);

  useEffect(() => view.current?.update({ store, destination, points, isStale }), [isStatic, store, destination, points, isStale]);
  useEffect(() => view.current?.follow(isFollowing), [isStatic, isFollowing, layout]);

  return <div ref={container} className={styles.map} role={isStatic ? 'img' : 'region'} aria-label={label} />;
}
