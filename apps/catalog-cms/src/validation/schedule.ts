import { isMissing, type Problem } from './problem';

/**
 * Weekly schedule in America/Guayaquil, which has no daylight saving time. A slot belongs to one day: 24 hours
 * are 00:00 to 24:00, and a night that goes past midnight is one slot on each day. A day without slots is closed.
 */
export const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

const MIDNIGHT = 24 * 60;

/** Minutes since 00:00, or undefined when the text is not HH:mm. Only a closing time can be 24:00. */
export function minutesOf(value: unknown, closing: boolean): number | undefined {
  if (closing && value === '24:00') return MIDNIGHT;
  const match = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : undefined;
}

export function scheduleProblems(schedule: Record<string, unknown>, complete: boolean): Problem[] {
  return DAYS.flatMap((day) => {
    const slots = schedule[day];
    return Array.isArray(slots) ? dayProblems(day, slots as Record<string, unknown>[], complete) : [];
  });
}

function dayProblems(day: string, slots: Record<string, unknown>[], complete: boolean): Problem[] {
  const problems: Problem[] = [];
  const valid: { index: number; opens: number; closes: number }[] = [];

  slots.forEach((slot, index) => {
    const time = (field: 'opensAt' | 'closesAt', hint: string) => {
      if (isMissing(slot[field])) {
        if (complete) problems.push({ path: [day, String(index), field], message: 'Es obligatorio.' });
        return undefined;
      }
      const minutes = minutesOf(slot[field], field === 'closesAt');
      if (minutes === undefined) problems.push({ path: [day, String(index), field], message: hint });
      return minutes;
    };
    const opens = time('opensAt', 'Debe tener el formato HH:mm, de 00:00 a 23:59.');
    const closes = time('closesAt', 'Debe tener el formato HH:mm, de 00:01 a 24:00.');
    if (opens === undefined || closes === undefined) return;
    if (closes <= opens) {
      problems.push({
        path: [day, String(index), 'closesAt'],
        message: 'Debe ser posterior a la apertura. Si pasa de la medianoche, cierra a las 24:00 y sigue en el día siguiente.',
      });
      return;
    }
    valid.push({ index, opens, closes });
  });

  valid.sort((a, b) => a.opens - b.opens);
  let lastClose = 0;
  for (const { index, opens, closes } of valid) {
    if (opens < lastClose) {
      problems.push({ path: [day, String(index), 'opensAt'], message: 'Se solapa con otro tramo del mismo día.' });
    }
    lastClose = Math.max(lastClose, closes);
  }
  return problems;
}
