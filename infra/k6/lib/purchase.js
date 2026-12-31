// What an order needs to go on since BM-62: units in the store, and the payment of its customer. payment-service
// charges a test card and publishes the payment; order-command-service takes the order to PAID when it reads it.
//
// These requests have tags of their own, so the times and errors of the orders are still the ones of the orders:
//   phase:payment  POST /api/v1/payments. A new order answers 404 until its event arrives, which is not an error
//   phase:wait     GET /api/v1/orders/{id} until the order is PAID
// Any other answer, also a 429, or an order that is not PAID after PAID_WITHIN_S, is a failed payment, and one is
// enough to fail the run (PAYMENT_THRESHOLDS).
import http from 'k6/http';
import { fail, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { headers, metricValue } from './gateway.js';

/** The highest number of units that the API accepts for a product. */
const MAX_UNITS = 9999;
const PAID_WITHIN_S = 30;
/** Approved. The others are in apps/payment-service/README.md */
export const TEST_CARD = { number: '4242424242424242', cvc: '123', expiry: '12/40' };

/** Every product of La Espiga, the store of the demo tenant. */
export const PRODUCTS = JSON.parse(open('../../../apps/catalog-cms/src/seed/stores.json'))
  .find(({ slug }) => slug === 'la-espiga')
  .categories.flatMap(({ products }) => products.map(({ sku }) => sku));

const approved = new Counter('payments_approved');
const failed = new Counter('payments_failed');
const requestTime = new Trend('payment_request_ms', false);
const paidAfter = new Trend('payment_to_paid_ms', false);

/** For the options of a script that pays. */
export const PAYMENT_THRESHOLDS = {
  payments_failed: ['count==0'],
  payments_approved: ['count>0'],
};

/** The owner leaves MAX_UNITS for sale of each product. An order takes two. */
export function fillStock(baseUrl, ownerToken, skus) {
  for (const sku of skus) {
    const response = http.put(`${baseUrl}/api/v1/inventory/${sku}`, JSON.stringify({ available: MAX_UNITS }), {
      headers: headers(ownerToken, true),
      tags: { name: 'fill-stock', phase: 'setup' },
    });
    if (response.status !== 200) fail(`PUT /api/v1/inventory/${sku} returned ${response.status}: without stock no order can be created. Check inventory-service`);
  }
}

/** Repeats a request, slower each time, while it is pending: a load that falls behind does not ask more often. */
export function poll(request, isPending, seconds) {
  let waited = 0;
  for (let attempt = 0; ; attempt += 1) {
    const pause = Math.min(0.5 * 2 ** Math.floor(attempt / 3), 2);
    sleep(pause);
    waited += pause;
    const response = request();
    if (!isPending(response) || waited >= seconds) return response;
  }
}

/** One attempt to pay. customer: the headers that say who it is. */
export function requestPayment(baseUrl, customer, orderId, name = 'payment') {
  return http.post(`${baseUrl}/api/v1/payments`, JSON.stringify({ orderId, card: TEST_CARD }), {
    headers: { ...customer, 'Content-Type': 'application/json' },
    tags: { name, phase: 'payment' },
    responseCallback: http.expectedStatuses(201, 404),
  });
}

/** Waits until the order is no longer CREATED, and says whether it is PAID. */
export function waitUntilPaid(baseUrl, customer, orderId) {
  const order = poll(
    () =>
      http.get(`${baseUrl}/api/v1/orders/${orderId}`, {
        headers: customer,
        tags: { name: 'wait-paid', phase: 'wait' },
        responseCallback: http.expectedStatuses(200, 404),
      }),
    (r) => r.status === 404 || (r.status === 200 && r.json('status') === 'CREATED'),
    PAID_WITHIN_S,
  );
  const status = order.status === 200 ? order.json('status') : order.status;
  if (status !== 'PAID') console.error(`order ${orderId}: expected PAID after its payment, got ${status}`);
  return status === 'PAID';
}

/**
 * The customer pays a new order. Gives true when the store can accept it. payments and orders are the addresses of
 * each API: the same one behind Kong.
 */
export function payOrder({ payments, orders, customer, orderId }) {
  const response = poll(() => requestPayment(payments, customer, orderId), (r) => r.status === 404, PAID_WITHIN_S);
  if (response.status !== 201) {
    console.error(`order ${orderId}: its payment answered ${response.status}`);
    failed.add(1);
    return false;
  }
  requestTime.add(response.timings.duration);
  approved.add(1);
  const approvedAt = Date.now();
  if (!waitUntilPaid(orders, customer, orderId)) {
    failed.add(1);
    return false;
  }
  paidAfter.add(Date.now() - approvedAt);
  return true;
}

/** Without tokens, for a report and its file. */
export function paymentsOf(data) {
  return {
    approved: metricValue(data, 'payments_approved', 'count'),
    failed: metricValue(data, 'payments_failed', 'count'),
    requestP95Ms: metricValue(data, 'payment_request_ms', 'p(95)'),
    paidP95Ms: metricValue(data, 'payment_to_paid_ms', 'p(95)'),
    paidMaxMs: metricValue(data, 'payment_to_paid_ms', 'max'),
  };
}

export function paymentLine(data) {
  const { approved: count, failed: errors, requestP95Ms, paidP95Ms, paidMaxMs } = paymentsOf(data);
  return `  payments: ${count} approved, ${errors} failed; the request p95 ${requestP95Ms.toFixed(1)} ms; PAID seen after p95 ${(paidP95Ms / 1000).toFixed(1)} s, max ${(paidMaxMs / 1000).toFixed(1)} s`;
}
