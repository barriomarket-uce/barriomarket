// The store is in Ecuador: everyone sees its time, whatever the clock of the device says
const ZONE = { timeZone: 'America/Guayaquil' } as const;
const day = new Intl.DateTimeFormat('es-EC', { ...ZONE, day: 'numeric', month: 'short' });
const time = new Intl.DateTimeFormat('es-EC', { ...ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const seconds = new Intl.DateTimeFormat('es-EC', { ...ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** "26 dic" */
export const formatDay = (date: Date): string => day.format(date);
/** "12:43" */
export const formatTime = (date: Date): string => time.format(date);
/** "12:43:05" */
export const formatTimeWithSeconds = (date: Date): string => seconds.format(date);
