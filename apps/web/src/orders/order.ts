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
  /** Any text: a status that this version does not know must not break a screen */
  status: string;
  version: number;
  lines: OrderLine[];
  deliveryFee: Cents;
  discount: Cents;
  total: Cents;
  cancellationReason?: string;
  rejectionReason?: string;
  dates: Partial<Record<Moment, Date>>;
}

/** The answer is not the one of the contract. */
export class InvalidOrderError extends Error {
  override name = 'InvalidOrderError';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Order id from the address bar, or undefined when it cannot be one. */
export function parseOrderId(text: string | null): string | undefined {
  return text && UUID.test(text) ? text.toLowerCase() : undefined;
}

/** What people read and say: the first 8 characters. */
export function shortNumber(id: string): string {
  return `#${id.slice(0, 8)}`;
}

export function unitsOf(order: Order): number {
  return order.lines.reduce((sum, { quantity }) => sum + quantity, 0);
}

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
      cancellationReason: text('cancellationReason'),
      rejectionReason: text('rejectionReason'),
      dates,
    };
  } catch (error) {
    throw new InvalidOrderError('Not an order', { cause: error });
  }
}
