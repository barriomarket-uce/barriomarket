import type { Order } from '../orders/order';

/** Limit of order-command-service */
export const MAX_REASON = 500;

export type ReasonId = 'stock' | 'closing' | 'demand' | 'courier' | 'other';

export const REASON_LABELS: Record<ReasonId, string> = {
  stock: 'Sin stock de un producto',
  closing: 'Estamos por cerrar',
  demand: 'Mucha demanda',
  courier: 'Sin repartidor disponible',
  other: 'Otro',
};

/** courier: only when there is none, which nobody but the store can solve. */
export const reasonsFor = (isWithoutCourier: boolean): ReasonId[] =>
  isWithoutCourier ? ['courier', 'stock', 'closing', 'demand', 'other'] : ['stock', 'closing', 'demand', 'other'];

export const productNames = (order: Order): string[] => [...new Set(order.lines.map(({ name }) => name))];

const together = new Intl.ListFormat('es', { type: 'conjunction' });

/** "Sin stock de Pan de yuca y Café pasado". The products that do not fit are counted. */
export function stockReason(products: readonly string[]): string {
  for (let named = products.length; named > 0; named--) {
    const rest = products.length - named;
    const names = products.slice(0, named);
    const text = `Sin stock de ${together.format(rest > 0 ? [...names, `${rest} más`] : names)}`;
    if (text.length <= MAX_REASON) return text;
  }
  return `Sin stock de ${products.length} ${products.length === 1 ? 'producto' : 'productos'}`;
}

interface ReasonChoice {
  id: ReasonId | undefined;
  /** The ones without stock */
  products: readonly string[];
  /** What the user wrote for "Otro" */
  text: string;
}

/** What the customer will read. Undefined while something is missing. */
export function reasonText({ id, products, text }: ReasonChoice): string | undefined {
  if (id === undefined) return undefined;
  if (id === 'stock') return products.length > 0 ? stockReason(products) : undefined;
  if (id === 'other') return text.trim().slice(0, MAX_REASON) || undefined;
  return REASON_LABELS[id];
}
