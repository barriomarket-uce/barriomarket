import { HttpError, SessionEndedError } from '../api/errors';
import type { NewOrder } from '../orders/orders-api';
import { CognitoError } from '../session/cognito';
import { Observable } from '../state/observable';
import type { Cart } from './cart';
import type { DemoAddress } from './demo-addresses';
import { type Attempt, AttemptStore, newKey } from './order-attempt';

/** unknown: the order may exist. In every other case it does not. */
export type FailureReason =
  | 'invalid'
  | 'closed'
  | 'products'
  | 'stock'
  | 'suspended'
  | 'catalog'
  | 'inventory'
  | 'not-created'
  | 'unknown';

export interface Shortage {
  productId: string;
  requested: number;
  available: number;
}

export interface CheckoutFailure {
  reason: FailureReason;
  /** Next opening of a closed store, if it has one */
  opensAt?: Date;
  /** The products that the store cannot sell */
  productIds?: string[];
  /** The products with fewer units than the order asks for */
  shortages?: Shortage[];
}

export type CheckoutState =
  | { status: 'idle' }
  | { status: 'sending' }
  | { status: 'created' }
  | ({ status: 'failed' } & CheckoutFailure);

/** The answers of order-command-service to a new order: only they tell what happened with its key. */
const CODES: Readonly<Record<string, FailureReason>> = {
  INVALID_REQUEST: 'invalid',
  STORE_NOT_FOUND: 'suspended',
  STORE_SUSPENDED: 'suspended',
  STORE_CLOSED: 'closed',
  PRODUCTS_UNAVAILABLE: 'products',
  INSUFFICIENT_STOCK: 'stock',
  CATALOG_UNAVAILABLE: 'catalog',
  INVENTORY_UNAVAILABLE: 'inventory',
  // An order with this key exists, and it is not this one. This class never repeats a key with another content
  IDEMPOTENCY_KEY_REUSED: 'unknown',
};

const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);

const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

const shortagesOf = (value: unknown): Shortage[] =>
  (Array.isArray(value) ? value : []).flatMap((item) => {
    const { productId, requested, available } = (item ?? {}) as Partial<Record<keyof Shortage, unknown>>;
    return typeof productId === 'string' && isCount(requested) && isCount(available) ? [{ productId, requested, available }] : [];
  });

/** What the service says about the key, or undefined if the error is not an answer of the service. */
function answerOf(error: unknown): CheckoutFailure | undefined {
  if (!(error instanceof HttpError) || !error.code) return undefined;
  const reason = CODES[error.code];
  if (reason === 'closed') {
    const opensAt = new Date(String(error.problem?.opensAt));
    return Number.isNaN(opensAt.getTime()) ? { reason } : { reason, opensAt };
  }
  if (reason === 'products') {
    return { reason, productIds: [...texts(error.problem?.unknownProducts), ...texts(error.problem?.soldOutProducts)] };
  }
  if (reason === 'stock') return { reason, shortages: shortagesOf(error.problem?.shortages) };
  return reason && { reason };
}

/**
 * @param uncertain the same request was sent before and nobody knows its result. Then only an answer of the service
 *   resolves it: the session, the limit of the gateway or the network say nothing about the first one
 */
export function failureOf(error: unknown, uncertain = false): CheckoutFailure {
  const answer = answerOf(error);
  if (answer) return answer;
  if (uncertain) return { reason: 'unknown' };
  // The request never got past the gateway, or was never sent
  if (error instanceof SessionEndedError || error instanceof CognitoError) return { reason: 'not-created' };
  if (!(error instanceof HttpError) || error.status >= 500 || error.status === 408) return { reason: 'unknown' };
  return { reason: error.status === 400 ? 'invalid' : 'not-created' };
}

/**
 * Only what the customer decides: the server takes the names, the prices and the pickup from the catalog. It needs nothing
 * of the catalog, so the same cart gives the same order when the catalog does not answer. Nothing for an empty cart.
 */
export function newOrder(cart: Pick<Cart, 'getState'>, address: DemoAddress, reference: string): NewOrder | undefined {
  const { store, lines } = cart.getState();
  if (!store) return undefined;
  return {
    tenantId: store.tenantId,
    lines: lines.map(({ productId, quantity }) => ({ productId, quantity })),
    street: address.street,
    reference: reference.trim(),
    dropoff: address.location,
  };
}

/** With its store: the same products of another one are another order. */
const sameOrder = (a: NewOrder, b: NewOrder) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Places orders one at a time. Each order has its Idempotency-Key, which stays in the tab until the order exists: the
 * same content repeats exactly the same request, so trying again never creates a second one, not even after a reload.
 * It lives above the screens: leaving the checkout and coming back does not allow another order meanwhile.
 */
export class Checkout extends Observable<CheckoutState> {
  private attempt: Attempt | undefined;

  constructor(
    private readonly create: (order: NewOrder, key: string) => Promise<string | undefined>,
    private readonly cart: Pick<Cart, 'take'>,
    private readonly attempts: AttemptStore,
  ) {
    const attempt = attempts.read();
    // The page was closed or reloaded before the answer
    super(attempt?.uncertain ? { status: 'failed', reason: 'unknown' } : { status: 'idle' });
    this.attempt = attempt;
  }

  /** The last order that was sent and does not exist yet, as far as this tab knows. */
  get lastOrder(): NewOrder | undefined {
    return this.attempt?.order;
  }

  /** The order would be another one, with its own key, and one that was sent before may exist too. */
  mayDuplicate(order: NewOrder): boolean {
    const { attempt } = this;
    return attempt !== undefined && (attempt.earlierUncertain || (attempt.uncertain && !sameOrder(attempt.order, order)));
  }

  /** The cart is the one of an order that may have arrived: the user must be able to repeat it, whatever the catalog says. */
  isUnresolved(cart: Pick<Cart, 'getState'>): boolean {
    const { store, lines } = cart.getState();
    const { attempt } = this;
    return attempt?.uncertain === true && attempt.order.tenantId === store?.tenantId && JSON.stringify(attempt.order.lines) === JSON.stringify(lines);
  }

  /** The checkout screen opens. What the user must still know, or wait for, stays. */
  open(): void {
    const state = this.getState();
    if (state.status === 'created' || (state.status === 'failed' && state.reason !== 'unknown')) this.change({ status: 'idle' });
  }

  /**
   * Gives the created order. Its id is missing when the answer could not be read, or when there may be two orders and
   * the user must look at the list. Nothing if there is none.
   */
  async submit(order: NewOrder): Promise<{ orderId?: string } | undefined> {
    const { status } = this.getState();
    if (status === 'sending' || status === 'created') return undefined;
    const last = this.attempt;
    const repeated = last && sameOrder(last.order, order) ? last : undefined;
    const attempt: Attempt = repeated ?? { key: newKey(), order, uncertain: false, earlierUncertain: this.mayDuplicate(order) };
    // Until the answer, nobody knows if it arrived: the page can be closed meanwhile
    this.attempt = { ...attempt, uncertain: true };
    this.attempts.start(this.attempt);
    this.change({ status: 'sending' });
    try {
      const orderId = await this.create(order, attempt.key);
      this.attempt = undefined;
      this.attempts.forget();
      this.change({ status: 'created' });
      this.cart.take(order);
      return attempt.earlierUncertain ? {} : { orderId };
    } catch (error) {
      const failure = failureOf(error, attempt.uncertain);
      this.update({ ...attempt, uncertain: failure.reason === 'unknown' });
      this.change({ status: 'failed', ...failure });
      return undefined;
    }
  }

  private update(attempt: Attempt): void {
    this.attempt = attempt;
    this.attempts.update(attempt);
  }
}
