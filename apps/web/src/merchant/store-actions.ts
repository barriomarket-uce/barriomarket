import type { Order } from '../orders/order';
import { type ActionState, OrderAction } from '../orders/order-action';
import { isStoreActionDone, isStoreActionPossible, type StoreAction } from '../orders/order-status';
import { Observable } from '../state/observable';

export interface StoreActionRecord {
  action: StoreAction;
  state: ActionState;
  /** As it was when the action started, or as the action read it later */
  order: Order;
}

interface Running extends StoreActionRecord {
  running: OrderAction;
}

/** What the store does to its orders, one thing at a time for each one, whatever the screen it comes from. */
export class StoreActions extends Observable<ReadonlyMap<string, StoreActionRecord>> {
  private readonly records = new Map<string, Running>();

  constructor(
    private readonly send: (action: StoreAction, orderId: string, reason: string) => Promise<void>,
    /** Undefined when it fails */
    private readonly read: (orderId: string) => Promise<Order | undefined>,
  ) {
    super(new Map());
  }

  /** order is as the user sees it. Without effect while something else is on its way for it. */
  async run(action: StoreAction, order: Order, reason = ''): Promise<void> {
    const last = this.records.get(order.id);
    if (last && (isWorking(last, order) || needsReview(last))) return;
    const again = last?.action === action && last.state.step === 'failed' ? last : undefined;
    const record = again ?? this.start(action, order);
    record.order = order;
    await record.running.confirm(reason);
  }

  /** Reads the order after an action whose result nobody knows. It sends nothing. */
  async review(orderId: string): Promise<void> {
    const record = this.records.get(orderId);
    if (record && needsReview(record)) await record.running.confirm();
  }

  /** The user has read the failure. */
  dismiss(orderId: string): void {
    const record = this.records.get(orderId);
    if (record?.state.step !== 'failed' || needsReview(record)) return;
    this.records.delete(orderId);
    this.publish();
  }

  private start(action: StoreAction, order: Order): Running {
    const running = new OrderAction(
      (reason) => this.send(action, order.id, reason),
      async () => {
        const read = await this.read(order.id);
        if (read) record.order = read;
        return read;
      },
      { isPossible: (read) => isStoreActionPossible(action, read), isDone: (read) => isStoreActionDone(action, read) },
    );
    const record: Running = { action, order, running, state: running.getState() };
    this.records.set(order.id, record);
    running.subscribe(() => {
      record.state = running.getState();
      if (this.records.get(order.id) === record) this.publish();
    });
    return record;
  }

  private publish(): void {
    this.change(new Map([...this.records].map(([id, { action, state, order }]) => [id, { action, state, order }])));
  }
}

/** The request is on its way, or the read side does not show its result yet. order is the newest that is known. */
export const isWorking = ({ action, state }: StoreActionRecord, order: Order): boolean =>
  state.step === 'sending' || (state.step === 'confirming' && isStoreActionPossible(action, order));

/** Nothing else may be done until the order can be read. */
export const needsReview = ({ state }: StoreActionRecord): boolean => state.step === 'failed' && state.reason === 'unchecked';

const DONE: Record<string, string> = {
  ACCEPTED: 'Alguien de la tienda ya aceptó este pedido.',
  PREPARING: 'Alguien de la tienda ya aceptó este pedido.',
  READY_FOR_PICKUP: 'Alguien de la tienda ya marcó listo este pedido.',
  ASSIGNED: 'Alguien de la tienda ya marcó listo este pedido.',
  IN_TRANSIT: 'El repartidor ya retiró este pedido.',
  DELIVERED: 'Este pedido ya se entregó.',
};

/** The API does not say who cancelled an order, so neither does this. */
function changedText({ status, cancellationReason, rejectionReason }: Order): string {
  const because = (reason?: string) => (reason ? `: ${reason}` : '.');
  if (status === 'CANCELLED') return `El pedido se canceló mientras lo atendías${because(cancellationReason)}`;
  if (status === 'REJECTED') return `Alguien de la tienda ya rechazó este pedido${because(rejectionReason)}`;
  return DONE[status] ?? 'El pedido cambió mientras lo atendías.';
}

const NOT_DONE: Record<StoreAction, string> = {
  accept: 'No pudimos aceptar el pedido.',
  reject: 'No pudimos rechazar el pedido.',
  ready: 'No pudimos marcar listo el pedido.',
  cancel: 'No pudimos cancelar el pedido.',
};

/** Why an action failed. Undefined when it did not, or when the order has moved on and it no longer matters. */
export function failureText({ action, state, order }: StoreActionRecord, newest: Order = order): string | undefined {
  if (state.step !== 'failed') return undefined;
  switch (state.reason) {
    case 'changed':
      return changedText(order);
    case 'trip-started':
      return 'El repartidor ya retiró este pedido y no se puede cancelar.';
    case 'forbidden':
      return 'Tu cuenta no puede hacer esto. Pídeselo al dueño del comercio.';
    case 'unchecked':
      return `${NOT_DONE[action]} No sabemos si el pedido cambió: hay que revisarlo antes de volver a intentar.`;
  }
  if (!isStoreActionPossible(action, newest)) return undefined;
  switch (state.reason) {
    case 'conflict':
      return `${NOT_DONE[action]} El pedido cambió al mismo tiempo. Vuelve a intentar.`;
    case 'unavailable':
      return `${NOT_DONE[action]} El pedido no cambió. Vuelve a intentar en unos segundos.`;
    case 'unknown':
      // The trip may be stopped already: repeating the cancellation is what ends it
      return action === 'cancel'
        ? `${NOT_DONE[action]} No tuvimos confirmación y sigue activo. Vuelve a cancelarlo para completar la cancelación.`
        : `${NOT_DONE[action]} No tuvimos confirmación y el pedido sigue igual. Puedes volver a intentar.`;
    case 'refused':
      return `${NOT_DONE[action]} Espera un momento y vuelve a intentar.`;
  }
}
