import L from 'leaflet';
import type { GeoPoint } from '../shop/catalog';
import type { TrackPoint } from '../tracking/messages';
import { CourierMotion } from './courier-motion';
import styles from './order-map.module.css';
import { TILE_OPTIONS, TILE_URL } from './tiles';

/** What the map shows. */
export interface MapContent {
  store?: GeoPoint;
  destination?: GeoPoint;
  points: readonly TrackPoint[];
  /** The last position may not be where the courier is */
  isStale: boolean;
}

/** Pixels of each side of the map that something covers. */
export type Covered = Record<'top' | 'right' | 'bottom' | 'left', number>;

export interface MapOptions {
  /** Nobody can move it, and the courier is not there any more */
  isStatic: boolean;
  covered: () => Covered;
  /** The user moved or zoomed it */
  onUserMove: () => void;
}

const MAX_FRAME_ZOOM = 17;
/** Room for the largest marker */
const MARGIN = 28;

const latLng = ({ lat, lon }: GeoPoint): L.LatLngTuple => [lat, lon];
const prefersNoMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The Leaflet map of an order, with its own markers. Without React: OrderMap gives it what to show. */
export class MapView {
  private readonly map: L.Map;
  private readonly motion = new CourierMotion();
  private readonly markers = new Map<string, L.Marker>();
  private readonly route: L.Polyline;
  private content: MapContent = { points: [], isStale: false };
  private isFollowing = true;
  private isOwnMove = false;
  private frameRequest = 0;

  constructor(
    container: HTMLElement,
    private readonly options: MapOptions,
  ) {
    const isInteractive = !options.isStatic;
    const animated = isInteractive && !prefersNoMotion();
    this.map = L.map(container, {
      // The screen shows it where nothing covers it
      attributionControl: false,
      zoomControl: false,
      zoomAnimation: animated,
      fadeAnimation: animated,
      markerZoomAnimation: animated,
      inertia: animated,
      dragging: isInteractive,
      touchZoom: isInteractive,
      doubleClickZoom: isInteractive,
      scrollWheelZoom: isInteractive,
      boxZoom: isInteractive,
      keyboard: isInteractive,
    });
    if (isInteractive) L.control.zoom({ position: 'topleft', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(this.map);
    L.tileLayer(TILE_URL, TILE_OPTIONS).addTo(this.map);
    this.route = L.polyline([], { className: styles.route, interactive: false });
    this.map.on('movestart', () => {
      if (!this.isOwnMove) options.onUserMove();
    });
    this.map.on('resize', () => this.isFollowing && this.frame());
  }

  update(content: MapContent): void {
    this.content = content;
    this.motion.update(content.points, performance.now(), !this.options.isStatic && !prefersNoMotion());
    this.mark('store', content.store);
    this.mark('destination', content.destination);
    this.draw();
  }

  /** While it follows, everything stays in the part of the map that nothing covers. */
  follow(isFollowing: boolean): void {
    this.isFollowing = isFollowing;
    if (isFollowing) this.frame();
  }

  remove(): void {
    cancelAnimationFrame(this.frameRequest);
    this.map.remove();
  }

  private draw(): void {
    cancelAnimationFrame(this.frameRequest);
    const place = this.motion.at(performance.now());
    if (!place) return;
    this.route.setLatLngs(place.trail.map(latLng));
    if (!this.options.isStatic) {
      this.mark('courier', place.here);
      this.markers.get('courier')?.getElement()?.classList.toggle(styles.stale ?? 'stale', this.content.isStale);
      if (this.isFollowing && !this.isInSight(place.here)) this.frame();
    }
    if (!this.map.hasLayer(this.route)) {
      this.route.addTo(this.map);
      this.route.getElement()?.setAttribute('data-map', 'route');
    }
    if (place.isMoving) this.frameRequest = requestAnimationFrame(() => this.draw());
  }

  private mark(name: 'store' | 'destination' | 'courier', point: GeoPoint | undefined): void {
    if (!point) return;
    const marker = this.markers.get(name);
    if (marker) {
      marker.setLatLng(latLng(point));
      return;
    }
    // The size and the drawing are in the CSS
    const icon = L.divIcon({ className: styles[name], iconSize: undefined });
    const added = L.marker(latLng(point), { icon, interactive: false, keyboard: false, zIndexOffset: name === 'courier' ? 1_000 : 0 });
    this.markers.set(name, added);
    // Leaflet needs a view before it can place anything
    if (!this.hasView()) this.frame();
    added.addTo(this.map);
    added.getElement()?.setAttribute('data-map', name);
    if (this.isFollowing) this.frame();
  }

  private hasView(): boolean {
    try {
      return !!this.map.getCenter();
    } catch {
      return false;
    }
  }

  private isInSight({ lat, lon }: GeoPoint): boolean {
    const { x, y } = this.map.latLngToContainerPoint([lat, lon]);
    const { topLeft, bottomRight } = this.room();
    const size = this.map.getSize();
    return x >= topLeft.x && y >= topLeft.y && x <= size.x - bottomRight.x && y <= size.y - bottomRight.y;
  }

  /** Space to leave on each side. Something always stays free, also on a very small screen. */
  private room(): { topLeft: L.Point; bottomRight: L.Point } {
    const { top, right, bottom, left } = this.options.covered();
    const { x, y } = this.map.getSize();
    const side = (first: number, second: number, size: number): [number, number] => {
      const part = Math.min(1, (size * 0.7) / (first + second + 2 * MARGIN));
      return [(first + MARGIN) * part, (second + MARGIN) * part];
    };
    const [l, r] = side(left, right, x);
    const [t, b] = side(top, bottom, y);
    return { topLeft: L.point(l, t), bottomRight: L.point(r, b) };
  }

  private frame(): void {
    const { store, destination, points } = this.content;
    const places = [store, destination, ...(this.options.isStatic ? points : points.slice(-1))].filter((place) => place !== undefined);
    if (places.length === 0) return;
    const { topLeft, bottomRight } = this.room();
    this.isOwnMove = true;
    this.map.fitBounds(L.latLngBounds(places.map(latLng)), {
      paddingTopLeft: topLeft,
      paddingBottomRight: bottomRight,
      maxZoom: MAX_FRAME_ZOOM,
      animate: false,
    });
    this.isOwnMove = false;
  }
}
