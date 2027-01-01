import type { ApiClient } from '../api/api-client';
import { HttpError } from '../api/errors';
import type { Card } from './test-cards';

/** The service answers in less than 10 s. */
const PAY_TIMEOUT_MS = 15_000;
const READ_TIMEOUT_MS = 10_000;

/** The last attempt to pay an order. */
export interface Payment {
  /** Tells a new attempt from the one of before */
  id: string;
  /** Any text: a code that this version does not know must not break a screen */
  code: string;
}

/** The answer is not the one of the contract, so nobody knows what happened. */
export class InvalidPaymentError extends Error {
  override name = 'InvalidPaymentError';
}

async function paymentIn(response: Response): Promise<Payment> {
  const body = (await response.json().catch(() => undefined)) as { paymentId?: unknown; code?: unknown } | undefined;
  if (typeof body?.paymentId !== 'string' || typeof body.code !== 'string') throw new InvalidPaymentError('Not a payment');
  return { id: body.paymentId, code: body.code };
}

/** The payments of the customer, in payment-service behind Kong. */
export class PaymentApi {
  constructor(private readonly api: Pick<ApiClient, 'request'>) {}

  /** Sends the card, once: nothing repeats it, not even a session that is renewed. */
  async pay(orderId: string, card: Card): Promise<Payment> {
    const response = await this.api.request('/api/v1/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, card }),
      signal: AbortSignal.timeout(PAY_TIMEOUT_MS),
      once: true,
    });
    return paymentIn(response);
  }

  /** Undefined when nobody has tried to pay the order. */
  async read(orderId: string, signal?: AbortSignal): Promise<Payment | undefined> {
    const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
    try {
      return await paymentIn(await this.api.request(`/api/v1/payments/${orderId}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout }));
    } catch (error) {
      if (error instanceof HttpError && error.code === 'PAYMENT_NOT_FOUND') return undefined;
      throw error;
    }
  }
}
