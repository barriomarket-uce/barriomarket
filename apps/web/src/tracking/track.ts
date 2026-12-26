import type { TrackPoint } from './messages';

/** Both lists in order of ts, each moment once. Gives the first list itself when the second adds nothing. */
export function mergePoints(known: readonly TrackPoint[], more: readonly TrackPoint[]): readonly TrackPoint[] {
  const moments = new Set(known.map(({ ts }) => ts));
  const added = more.filter(({ ts }) => !moments.has(ts) && moments.add(ts));
  return added.length === 0 ? known : [...known, ...added].sort((a, b) => a.ts - b.ts);
}
