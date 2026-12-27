import { type ActionRules, OrderAction } from './order-action';
import type { Order } from './order';
import { isCancellableByCustomer, statusView } from './order-status';

export const CANCELLATION_REASONS = ['Me equivoqué', 'Tarda mucho', 'Ya no lo necesito'] as const;
/** The API requires a reason, and choosing one is optional for the user. */
export const DEFAULT_REASON = 'Cancelado por el cliente';

const RULES: ActionRules = {
  isPossible: ({ status }) => isCancellableByCustomer(status),
  // Also when the store rejected it: the screen of the order says it
  isDone: ({ status }) => statusView(status).phase === 'final',
};

/** Cancellation of one order by its customer. */
export const customerCancellation = (send: (reason: string) => Promise<void>, readAgain: () => Promise<Order | undefined>) =>
  new OrderAction((reason) => send(reason || DEFAULT_REASON), readAgain, RULES);
