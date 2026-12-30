import { HttpError, SessionEndedError } from '../api/errors';
import type { NewOrder } from '../orders/orders-api';
import { CognitoError } from '../session/cognito';
import { Observable } from '../state/observable';
import { type Cart, summaryOf } from './cart';
import { type DemoAddress, STORE } from './catalog';
import { StoreUnavailableError } from './stores-api';

/** unknown: the order may exist. In every other case it does not. */
export type CheckoutFailure = 'invalid' | 'suspended' | 'store-unavailable' | 'not-created' | 'unknown';

export type CheckoutState =
  | { status: 'idle' }
  | { status: 'sending' }
  | { status: 'created' }
  | { status: 'failed'; reason: CheckoutFailure };

export function failureOf(error: unknown): CheckoutFailure {
  if (error instanceof StoreUnavailableError) return 'store-unavailable';
  // The request never got past the gateway, or was never sent
  if (error instanceof SessionEndedError || error instanceof CognitoError) return 'not-created';
  if (!(error instanceof HttpError) || error.status >= 500 || error.status === 408) return 'unknown';
  if (error.status === 400) return 'invalid';
  if (error.status === 409) return 'suspended';
  return 'not-created';
}

export function newOrder(cart: Pick<Cart, 'getState'>, address: DemoAddress, reference: string): NewOrder {
  return {
    lines: summaryOf(cart.getState()).items.map(({ product, quantity }) => ({
      productId: product.id,
      name: product.name,
      quantity,
      unitPrice: product.price,
    })),
    deliveryFee: STORE.deliveryFee,
    pickup: STORE.location,
    street: address.street,
    reference: reference.trim(),
    dropoff: address.location,
  };
}

/**
 * Places orders one at a time. POST /orders has no Idempotency-Key, so it never repeats a request, and it
 * lives above the screens: leaving the checkout and coming back does not allow a second one meanwhile.
 */
export class Checkout extends Observable<CheckoutState> {
  constructor(
    private readonly create: (order: NewOrder) => Promise<string | undefined>,
    private readonly cart: Pick<Cart, 'take'>,
  ) {
    super({ status: 'idle' });
  }

  /** The checkout screen opens. What the user must still know, or wait for, stays. */
  open(): void {
    const state = this.getState();
    if (state.status === 'created' || (state.status === 'failed' && state.reason !== 'unknown')) this.change({ status: 'idle' });
  }

  /** Gives the created order; its id is missing when the answer could not be read. Nothing if there is none. */
  async submit(order: NewOrder): Promise<{ orderId?: string } | undefined> {
    const { status } = this.getState();
    if (status === 'sending' || status === 'created') return undefined;
    this.change({ status: 'sending' });
    try {
      const orderId = await this.create(order);
      this.change({ status: 'created' });
      this.cart.take(order.lines);
      return { orderId };
    } catch (error) {
      this.change({ status: 'failed', reason: failureOf(error) });
      return undefined;
    }
  }
}
