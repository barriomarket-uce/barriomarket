import type { GeoPoint } from '../shop/catalog';
import type { TrackPoint } from '../tracking/messages';
import { metersBetween } from './geo';

const MAX_DURATION_MS = 2_000;
/** After such a gap the courier goes at once to where they are now */
const MAX_GAP_MS = 10_000;

export interface CourierPlace {
  here: GeoPoint;
  /** The way already travelled. It ends where the courier is drawn, never ahead */
  trail: GeoPoint[];
  isMoving: boolean;
}

const between = (a: GeoPoint, b: GeoPoint, part: number): GeoPoint => ({
  lat: a.lat + (b.lat - a.lat) * part,
  lon: a.lon + (b.lon - a.lon) * part,
});

/** Where to draw the courier between two positions: always forward along the route, for 2 s at most. */
export class CourierMotion {
  private points: readonly TrackPoint[] = [];
  /** The movement starts here, once everything up to fromTs has been travelled */
  private from: GeoPoint | undefined;
  private fromTs = -1;
  private startedAt = 0;
  private duration = 0;

  /** points is the whole route, in order. animated is false for who prefers no motion. */
  update(points: readonly TrackPoint[], now: number, animated: boolean): void {
    const target = points.at(-1);
    if (!target) return;
    const before = this.points.at(-1);
    if (before && target.ts > before.ts) {
      const { here, reached } = this.travelled(now);
      this.from = here;
      this.fromTs = reached;
      this.startedAt = now;
      this.duration = Math.min(target.ts - before.ts, MAX_DURATION_MS);
    }
    if (!before || !animated || target.ts - before.ts > MAX_GAP_MS) {
      this.from = target;
      this.fromTs = target.ts;
    }
    this.points = points;
  }

  /** Undefined until there is a position. */
  at(now: number): CourierPlace | undefined {
    if (!this.from) return undefined;
    const { here, reached } = this.travelled(now);
    return {
      here,
      trail: [...this.points.filter(({ ts }) => ts <= reached), here],
      isMoving: reached < (this.points.at(-1)?.ts ?? -1),
    };
  }

  private travelled(now: number): { here: GeoPoint; reached: number } {
    let here = this.from ?? { lat: 0, lon: 0 };
    let reached = this.fromTs;
    const ahead = this.points.filter(({ ts }) => ts > reached);
    const part = Math.min(1, Math.max(0, (now - this.startedAt) / this.duration));
    let left = part * ahead.reduce((sum, point, i) => sum + metersBetween(ahead[i - 1] ?? here, point), 0);
    for (const point of ahead) {
      const length = metersBetween(here, point);
      if (part < 1 && length > left) return { here: between(here, point, left / length), reached };
      left -= length;
      here = point;
      reached = point.ts;
    }
    return { here, reached };
  }
}
