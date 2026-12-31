import { sendJson, type ProblemDetail } from './http.js';
import { pollUntil } from './order-query-client.js';

/** The test cards of apps/payment-service/README.md */
export const CARDS = {
  approved: '4242424242424242',
  declined: '4000000000000002',
  insufficientFunds: '4000000000009995',
  /** Charged, but the answer never arrives: the service resolves the payment 8 to 10 s later */
  noAnswer: '4000000000000119',
} as const;
export const cardOf = (number: string) => ({ number, cvc: '123', expiry: '12/40' });

/** The order reaches payment-service, and its payment comes back, with events. */
const EVENTS = { timeoutMs: 30_000, intervalMs: 500 };

export interface PaymentTarget {
  /** Addresses of payment-service and order-query-service: the same one behind Kong */
  payments: string;
  orders: string;
  /** Who the customer is */
  headers: Record<string, string>;
}

/** The customer pays a new order: 404 until its event arrives. It ends when the store can accept it. */
export async function payUntilPaid({ payments, orders, headers }: PaymentTarget, orderId: string): Promise<void> {
  const pay = () => sendJson<ProblemDetail>('POST', `${payments}/api/v1/payments`, headers, { orderId, card: cardOf(CARDS.approved) });
  const payment = await pollUntil(pay, ({ status }) => status !== 404, EVENTS);
  if (payment.status !== 201) throw new Error(`The payment of ${orderId} returned ${payment.status} ${payment.body?.code ?? ''}, expected 201`);
  const order = await pollUntil(
    () => sendJson<{ status?: string }>('GET', `${orders}/api/v1/orders/${orderId}`, headers),
    ({ status, body }) => status !== 404 && !(status === 200 && body?.status === 'CREATED'),
    EVENTS,
  );
  if (order.status !== 200) throw new Error(`The order ${orderId} returned ${order.status} after its payment`);
  if (order.body?.status !== 'PAID') throw new Error(`The order ${orderId} is ${order.body?.status} after its payment, expected PAID`);
}
