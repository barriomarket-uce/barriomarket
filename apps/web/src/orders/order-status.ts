import type { Moment, Order } from './order';

/** Colours of the design: --status-<tone>-bg and --status-<tone>-fg of tokens.css. */
export type StatusTone = 'pending' | 'preparing' | 'ready' | 'transit' | 'delivered' | 'cancelled';

/** waiting: the store has not accepted yet. final: nothing else will happen. */
export type OrderPhase = 'waiting' | 'active' | 'final';

export interface StatusView {
  label: string;
  /** For the customer, next to the label */
  note?: string;
  tone: StatusTone;
  phase: OrderPhase;
}

/** The only map from the statuses of the API to the screen, for every zone of the app. */
const VIEWS: Record<string, StatusView> = {
  CREATED: { label: 'Pendiente', note: 'Esperando la confirmación del pago', tone: 'pending', phase: 'waiting' },
  PAID: { label: 'Pendiente', note: 'Esperando que la tienda acepte', tone: 'pending', phase: 'waiting' },
  ACCEPTED: { label: 'Preparando', tone: 'preparing', phase: 'active' },
  READY_FOR_PICKUP: { label: 'Listo', tone: 'ready', phase: 'active' },
  ASSIGNED: { label: 'Listo', note: 'Repartidor asignado', tone: 'ready', phase: 'active' },
  IN_TRANSIT: { label: 'En camino', tone: 'transit', phase: 'active' },
  DELIVERED: { label: 'Entregado', tone: 'delivered', phase: 'final' },
  CANCELLED: { label: 'Cancelado', tone: 'cancelled', phase: 'final' },
  REJECTED: { label: 'Rechazado', tone: 'cancelled', phase: 'final' },
};

/** A status of a newer backend: the screen keeps working and keeps asking. */
const UNKNOWN: StatusView = { label: 'En proceso', tone: 'pending', phase: 'active' };

export function statusView(status: string): StatusView {
  return Object.hasOwn(VIEWS, status) ? (VIEWS[status] ?? UNKNOWN) : UNKNOWN;
}

/** A customer cancels only until the store accepts (order-command-service decides). */
export function isCancellableByCustomer(status: string): boolean {
  return statusView(status).phase === 'waiting';
}

/** The steps of the delivery, as the customer sees them. */
export const DELIVERY_STEPS = ['Aceptado', 'Preparado', 'En camino', 'Entregado'] as const;

/** The last step that an order on its way to the customer has reached. */
const REACHED: Record<string, number> = { ACCEPTED: 0, READY_FOR_PICKUP: 1, ASSIGNED: 1, IN_TRANSIT: 2 };

/** Position in DELIVERY_STEPS. Undefined before the store accepts, once it is over, and for a status that is not known. */
export function deliveryStep(status: string): number | undefined {
  return Object.hasOwn(REACHED, status) ? REACHED[status] : undefined;
}

/** What happens until the courier picks the order up. */
export function preparationText({ status, dispatchFailed }: Pick<Order, 'status' | 'dispatchFailed'>): string {
  if (status === 'ACCEPTED') return 'La tienda está preparando tu pedido';
  if (status === 'ASSIGNED') return 'Un repartidor va a la tienda';
  return dispatchFailed ? 'Todavía no hay un repartidor disponible' : 'Buscando repartidor…';
}

export const MOMENT_NAMES: Record<Moment, string> = {
  createdAt: 'Pedido creado',
  paidAt: 'Pago confirmado',
  acceptedAt: 'La tienda aceptó',
  readyAt: 'Listo para retirar',
  assignedAt: 'Repartidor asignado',
  inTransitAt: 'En camino',
  deliveredAt: 'Entregado',
  cancelledAt: 'Cancelado',
  rejectedAt: 'Rechazado',
};
