/** Opening hours. All the stores are in continental Ecuador, whose offset has not changed since 1993. */
const OFFSET_MINUTES = -5 * 60;
const OFFSET = '-05:00';
const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

/** In the order of Date.getUTCDay(). */
export const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export type Day = (typeof DAYS)[number];

/** From opensAt, included, to closesAt, not included. The end of the day is 24:00. */
export interface Slot {
  opensAt: string;
  closesAt: string;
}
export type WeeklySchedule = Readonly<Record<Day, readonly Slot[]>>;

export interface Opening {
  open: boolean;
  /** Next opening. Null when it is open, and when it has no opening hours. */
  opensAt: Date | null;
}

/** A slot that ends at 24:00 and another that starts at 00:00 of the next day have no gap between them. */
export function openingAt(schedule: WeeklySchedule, now: Date): Opening {
  const local = new Date(now.getTime() + OFFSET_MINUTES * MINUTE_MS);
  const today = local.getUTCDay();
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (schedule[DAYS[today]].some((slot) => minutesOf(slot.opensAt) <= minute && minute < minutesOf(slot.closesAt))) {
    return { open: true, opensAt: null };
  }
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - OFFSET_MINUTES * MINUTE_MS;
  // Up to the same day of the next week, which may have only a slot earlier than now
  for (let days = 0; days <= 7; days += 1) {
    const starts = schedule[DAYS[(today + days) % 7]]
      .map(({ opensAt }) => days * DAY_MINUTES + minutesOf(opensAt))
      .filter((start) => start > minute);
    if (starts.length > 0) return { open: false, opensAt: new Date(midnight + Math.min(...starts) * MINUTE_MS) };
  }
  return { open: false, opensAt: null };
}

/** 2026-12-30T07:00:00-05:00 */
export function toLocalIso(instant: Date): string {
  return new Date(instant.getTime() + OFFSET_MINUTES * MINUTE_MS).toISOString().slice(0, 19) + OFFSET;
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}
