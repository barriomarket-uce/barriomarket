// The store is in Ecuador: everyone sees its time, whatever the clock of the device says
const ZONE = { timeZone: 'America/Guayaquil' } as const;
const day = new Intl.DateTimeFormat('es-EC', { ...ZONE, day: 'numeric', month: 'short' });
const time = new Intl.DateTimeFormat('es-EC', { ...ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const seconds = new Intl.DateTimeFormat('es-EC', { ...ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** "26 dic" */
export const formatDay = (date: Date): string => day.format(date);
/** "12:43" */
export const formatTime = (date: Date): string => time.format(date);
/** When a store opens again: "a las 11:00" today, and "el 31 dic a las 11:00" any other day of Ecuador. */
export function formatOpening(opensAt: Date, now: Date): string {
  const isToday = startOfDay(opensAt).getTime() === startOfDay(now).getTime();
  return isToday ? `a las ${formatTime(opensAt)}` : `el ${formatDay(opensAt)} a las ${formatTime(opensAt)}`;
}

/** "hace 6 min". The clock of the device can be behind the one of the server: that is not the future. */
export function formatAge(since: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - since.getTime()) / 60_000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return `hace ${days} ${days === 1 ? 'día' : 'días'}`;
}

/** Midnight in Ecuador, which has no daylight saving time, that many days before the one of now. */
export function startOfDay(now: Date, daysBefore = 0): Date {
  const offset = 5 * 3_600_000;
  const local = new Date(now.getTime() - offset);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - daysBefore) + offset);
}

/** "12:43:05" */
export const formatTimeWithSeconds = (date: Date): string => seconds.format(date);
