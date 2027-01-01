import { parseUuid } from '../api/uuid';
import type { GeoPoint } from '../map/geo';
import { monotonicNow } from '../state/monotonic';
import { type Cents, parseAmount } from '../shop/money';

export interface OrderLine {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: Cents;
}

/** The moments that the API dates, in the order in which they happen. */
export const MOMENTS = [
  'createdAt',
  'paidAt',
  'acceptedAt',
  'readyAt',
  'assignedAt',
  'inTransitAt',
  'deliveredAt',
  'cancelledAt',
  'rejectedAt',
] as const;
export type Moment = (typeof MOMENTS)[number];

/** Order of order-query-service. */
export interface Order {
  id: string;
  /** Its store. Missing if the answer has none that can be read: the order is shown all the same */
  tenantId?: string;
  /** Any text: a status that this version does not know must not break a screen */
  status: string;
  version: number;
  lines: OrderLine[];
  deliveryFee: Cents;
  discount: Cents;
  total: Cents;
  /** Where the store is. Missing while the read side does not know it */
  pickup?: GeoPoint;
  dropoff?: GeoPoint;
  /** The last search ended without a courier. It does not change the status */
  dispatchFailed: boolean;
  cancellationReason?: string;
  rejectionReason?: string;
  /** It was cancelled because nobody paid it in time */
  paymentExpired?: boolean;
  /** Until when it can be paid, as monotonicNow: the service says how long is left, not the clock of the device */
  payBy?: number;
  dates: Partial<Record<Moment, Date>>;
}

/** The answer is not the one of the contract. */
export class InvalidOrderError extends Error {
  override name = 'InvalidOrderError';
}

/** Order id from the address bar, or undefined when it cannot be one. */
export function parseOrderId(text: string | null): string | undefined {
  return parseUuid(text);
}

/** What people read and say: the first 8 characters. */
export function shortNumber(id: string): string {
  return `#${id.slice(0, 8)}`;
}

export function unitsOf(order: Order): number {
  return order.lines.reduce((sum, { quantity }) => sum + quantity, 0);
}

/** A point of the map, or undefined when it is not one. */
export function parsePoint(value: unknown): GeoPoint | undefined {
  const { lat, lon } = (value ?? {}) as Partial<Record<keyof GeoPoint, unknown>>;
  if (typeof lat !== 'number' || typeof lon !== 'number' || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return undefined;
  return { lat, lon };
}

/** Why order-command-service cancels an order by itself. The people write any other reason. */
const PAYMENT_EXPIRED = 'PAYMENT_EXPIRED';
const PLATFORM_REASONS: Record<string, string> = {
  [PAYMENT_EXPIRED]: 'No se pagó a tiempo',
  RESERVATION_LOST: 'Las unidades ya no estaban reservadas. El pago se devuelve completo',
};

const cancellationText = (reason?: string) =>
  reason !== undefined && Object.hasOwn(PLATFORM_REASONS, reason) ? PLATFORM_REASONS[reason] : reason;

const payBy = (seconds: unknown) => (typeof seconds === 'number' && seconds >= 0 ? monotonicNow() + seconds * 1_000 : undefined);

export function parseOrder(value: unknown): Order {
  const raw = (value ?? {}) as Record<string, unknown>;
  const text = (name: string) => (typeof raw[name] === 'string' && raw[name] !== '' ? raw[name] : undefined);
  const id = parseOrderId(text('orderId') ?? null);
  const status = text('status');
  if (!id || !status || typeof raw['orderVersion'] !== 'number' || !Array.isArray(raw['lines'])) {
    throw new InvalidOrderError('Not an order');
  }
  const dates: Order['dates'] = {};
  for (const moment of MOMENTS) {
    const date = new Date(text(moment) ?? NaN);
    if (!Number.isNaN(date.getTime())) dates[moment] = date;
  }
  try {
    return {
      id,
      tenantId: parseUuid(raw['tenantId']),
      status,
      version: raw['orderVersion'],
      lines: (raw['lines'] as Record<string, unknown>[]).map((line) => ({
        productId: String(line['productId']),
        name: String(line['name']),
        quantity: Number(line['quantity']),
        unitPrice: parseAmount(String(line['unitPrice'])),
      })),
      deliveryFee: parseAmount(String(raw['deliveryFee'])),
      discount: parseAmount(String(raw['discount'])),
      total: parseAmount(String(raw['total'])),
      pickup: parsePoint(raw['pickup']),
      dropoff: parsePoint(raw['dropoff']),
      dispatchFailed: typeof raw['dispatchFailure'] === 'object' && raw['dispatchFailure'] !== null,
      cancellationReason: cancellationText(text('cancellationReason')),
      rejectionReason: text('rejectionReason'),
      paymentExpired: text('cancellationReason') === PAYMENT_EXPIRED,
      payBy: payBy(raw['paymentTimeLeftSeconds']),
      dates,
    };
  } catch (error) {
    throw new InvalidOrderError('Not an order', { cause: error });
  }
}
