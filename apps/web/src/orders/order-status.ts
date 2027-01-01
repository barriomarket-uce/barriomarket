import type { Role } from '../session/access';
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
  CREATED: { label: 'Pendiente', note: 'Falta pagar tu pedido', tone: 'pending', phase: 'waiting' },
  PAID: { label: 'Pendiente', note: 'Esperando que la tienda acepte', tone: 'pending', phase: 'waiting' },
  ACCEPTED: { label: 'Preparando', tone: 'preparing', phase: 'active' },
  // order-query-service has no such status today
  PREPARING: { label: 'Preparando', tone: 'preparing', phase: 'active' },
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

/** It ended without delivery, so it is not charged and what was charged is given back. */
export const isClosed = (status: string): boolean => status === 'CANCELLED' || status === 'REJECTED';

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
  if (!dispatchFailed) return 'Buscando repartidor…';
  // Nobody searches again: the order waits for the store
  return 'No encontramos un repartidor para tu pedido. La tienda decidirá qué hacer con él.';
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

/** What the store does to an order. Nobody here confirms a payment: payment-service charges the customer. */
export type StoreAction = 'accept' | 'reject' | 'ready' | 'cancel';

interface StoreActionRule {
  from: readonly string[];
  roles: readonly Role[];
  /** The API dates it once it is done */
  done: Moment;
}

const OWNER: readonly Role[] = ['TENANT_OWNER'];
const BOTH: readonly Role[] = ['TENANT_OWNER', 'TENANT_STAFF'];

/** The rules of order-command-service, to show only what can work. Hiding a button is not security: the service decides. */
const STORE_ACTIONS: Record<StoreAction, StoreActionRule> = {
  accept: { from: ['PAID'], roles: BOTH, done: 'acceptedAt' },
  reject: { from: ['PAID'], roles: BOTH, done: 'rejectedAt' },
  ready: { from: ['ACCEPTED', 'PREPARING'], roles: BOTH, done: 'readyAt' },
  cancel: { from: ['CREATED', 'PAID', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'ASSIGNED'], roles: OWNER, done: 'cancelledAt' },
};

/** Whether the status of the order allows it, whoever asks. */
export const isStoreActionPossible = (action: StoreAction, { status }: Pick<Order, 'status'>): boolean =>
  STORE_ACTIONS[action].from.includes(status);

export const isStoreActionDone = (action: StoreAction, { dates }: Pick<Order, 'dates'>): boolean =>
  dates[STORE_ACTIONS[action].done] !== undefined;

export const canDo = (action: StoreAction, order: Pick<Order, 'status'>, roles: readonly Role[]): boolean =>
  isStoreActionPossible(action, order) && STORE_ACTIONS[action].roles.some((role) => roles.includes(role));

/** What the store needs to know, next to the label of the status. */
export function storeNote({ status, dispatchFailed }: Pick<Order, 'status' | 'dispatchFailed'>): string | undefined {
  if (status === 'CREATED') return 'Esperando el pago del cliente';
  if (status === 'PAID') return 'Por aceptar';
  if (status === 'ASSIGNED') return 'Repartidor asignado';
  if (status !== 'READY_FOR_PICKUP') return undefined;
  return dispatchFailed ? 'Sin repartidor disponible' : 'Buscando repartidor…';
}

/** The search of a courier ended, and fleet-dispatch-engine never repeats it (FAILED_NO_COURIER is final). */
export const isWithoutCourier = ({ status, dispatchFailed }: Pick<Order, 'status' | 'dispatchFailed'>): boolean =>
  status === 'READY_FOR_PICKUP' && dispatchFailed;

const ENTERED: Record<string, Moment> = {
  PAID: 'paidAt',
  ACCEPTED: 'acceptedAt',
  PREPARING: 'acceptedAt',
  READY_FOR_PICKUP: 'readyAt',
  ASSIGNED: 'assignedAt',
};

/** When the order entered its status, while the store still has it. */
export function enteredAt({ status, dates }: Pick<Order, 'status' | 'dates'>): Date | undefined {
  return dates[ENTERED[status] ?? 'createdAt'] ?? dates.createdAt;
}
