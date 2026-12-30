import { createHmac, timingSafeEqual } from 'node:crypto';

/** How far the clock of a notice can be from ours, in any direction. */
const TOLERANCE_MS = 5 * 60 * 1000;

/** libs/contracts/http/catalog-change-notice.md */
export function isSigned(key: string, body: string, timestamp: unknown, signature: unknown, now: Date): boolean {
  if (typeof timestamp !== 'string' || !/^\d{1,12}$/.test(timestamp) || typeof signature !== 'string') return false;
  if (Math.abs(now.getTime() - Number(timestamp) * 1000) > TOLERANCE_MS) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex')}`);
  const received = Buffer.from(signature);
  return received.length === expected.length && timingSafeEqual(received, expected);
}
