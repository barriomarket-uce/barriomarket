import { expect, test, vi } from 'vitest';
import { HttpError } from '../api/errors';
import type { ApiRequest } from '../api/api-client';
import { InvalidPaymentError, PaymentApi } from './payment-api';

const card = { number: '4242424242424242', expiry: '12/40', cvc: '123' };
const answering = (answer: () => Response | Promise<Response>) => {
  const request = vi.fn<(path: string, init?: ApiRequest) => Promise<Response>>(async () => answer());
  return { request, payments: new PaymentApi({ request }) };
};

test('the card goes in the body of one request that nothing repeats, and not in its address', async () => {
  const { request, payments } = answering(() => Response.json({ paymentId: 'p1', code: 'PAYMENT_APPROVED', amount: '1.60' }, { status: 201 }));
  await expect(payments.pay('o1', card)).resolves.toEqual({ id: 'p1', code: 'PAYMENT_APPROVED' });
  expect(request).toHaveBeenCalledTimes(1);
  const [path, init] = request.mock.calls[0] ?? [];
  expect(path).toBe('/api/v1/payments');
  expect(init).toMatchObject({ method: 'POST', once: true, body: JSON.stringify({ orderId: 'o1', card }) });
});

test('an answer that cannot be read says nothing about the charge', async () => {
  await expect(answering(() => new Response('<html>')).payments.pay('o1', card)).rejects.toThrow(InvalidPaymentError);
  await expect(answering(() => Response.json({ code: 1 })).payments.read('o1')).rejects.toThrow(InvalidPaymentError);
});

test('an order that nobody has tried to pay has no payment, and any other 404 is an error', async () => {
  const failing = (code?: string) =>
    answering(() => {
      throw new HttpError(404, undefined, undefined, { code });
    }).payments.read('o1');
  await expect(failing('PAYMENT_NOT_FOUND')).resolves.toBeUndefined();
  await expect(failing('ORDER_NOT_FOUND')).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
  await expect(failing()).rejects.toMatchObject({ status: 404 });
});
