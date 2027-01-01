import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ForbiddenError, HttpError, NetworkError, SessionEndedError, TimeoutError } from '../api/errors';
import { keepsCard, OrderPayment } from './order-payment';
import { InvalidPaymentError, type Payment } from './payment-api';
import type { Card } from './test-cards';

const CARD: Card = { number: '4242424242424242', expiry: '12/40', cvc: '123' };
const payment = (code: string, id = 'new'): Payment => ({ id, code });
const problem = (status: number, code?: string, more: Record<string, unknown> = {}, retryAfterMs?: number) =>
  new HttpError(status, retryAfterMs, undefined, { code, ...more });
const APPROVED = payment('PAYMENT_APPROVED');
const IN_PROGRESS = payment('PAYMENT_IN_PROGRESS');
const OLD_DECLINE = payment('CARD_DECLINED', 'old');

const pay = vi.fn<(orderId: string, card: Card) => Promise<Payment>>();
const read = vi.fn<(orderId: string) => Promise<Payment | undefined>>();
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** As the screen opens it, with what the service knows at that moment */
async function opened(known?: Payment) {
  read.mockResolvedValue(known);
  const order = new OrderPayment('o1', { pay, read });
  order.start();
  await wait(0);
  return order;
}

beforeEach(() => {
  vi.useFakeTimers();
  pay.mockReset();
  read.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('when the screen opens', () => {
  test.each([
    ['nobody has paid', undefined, { step: 'form' }],
    ['another tab is paying', IN_PROGRESS, { step: 'processing' }],
    ['it is paid', APPROVED, { step: 'charged' }],
    ['a card was declined', OLD_DECLINE, { step: 'form', notice: 'declined' }],
    ['a refund is on its way', payment('REFUND_IN_PROGRESS'), { step: 'returned' }],
    ['it was given back', payment('PAYMENT_REFUNDED'), { step: 'returned' }],
    ['a code of a newer service', payment('SOMETHING_NEW'), { step: 'processing' }],
  ])('%s', async (_, known, state) => {
    expect((await opened(known)).getState()).toEqual(state);
  });

  test('an order that has just been created is looked for during 15 s', async () => {
    read.mockRejectedValue(problem(404, 'ORDER_NOT_FOUND'));
    const order = new OrderPayment('o1', { pay, read });
    order.start();
    await wait(14_900);
    expect(order.getState().step).toBe('checking');
    await wait(200);
    expect(order.getState()).toEqual({ step: 'not-found' });
    expect(read).toHaveBeenCalledTimes(7);
  });

  test('without an answer there is no form, and it keeps asking', async () => {
    read.mockRejectedValueOnce(new NetworkError()).mockRejectedValueOnce(problem(503)).mockResolvedValue(undefined);
    const order = new OrderPayment('o1', { pay, read });
    order.start();
    await wait(0);
    expect(order.getState()).toEqual({ step: 'checking', failing: true });
    await order.pay(CARD);
    expect(pay).not.toHaveBeenCalled();
    await wait(4_000);
    expect(order.getState()).toEqual({ step: 'form' });
  });

  test('a page that the browser kept asks again before it shows the form', async () => {
    const order = await opened();
    read.mockResolvedValue(APPROVED);
    order.reopen();
    expect(order.getState().step).toBe('checking');
    await wait(0);
    expect(order.getState()).toEqual({ step: 'charged' });
  });
});

describe('each answer', () => {
  test.each([
    ['201 or 200 PAYMENT_APPROVED', APPROVED, { step: 'charged' }],
    ['202 PAYMENT_IN_PROGRESS', IN_PROGRESS, { step: 'processing' }],
  ])('%s', async (_, answer, state) => {
    const order = await opened();
    pay.mockResolvedValue(answer);
    await order.pay(CARD);
    expect(order.getState()).toEqual(state);
  });

  test.each([
    ['402 CARD_DECLINED', problem(402, 'CARD_DECLINED'), { step: 'form', notice: 'declined' }],
    ['402 INSUFFICIENT_FUNDS', problem(402, 'INSUFFICIENT_FUNDS'), { step: 'form', notice: 'no-funds' }],
    ['409 PAYMENT_NOT_COMPLETED', problem(409, 'PAYMENT_NOT_COMPLETED'), { step: 'form', notice: 'not-completed' }],
    ['422 TEST_CARDS_ONLY', problem(422, 'TEST_CARDS_ONLY'), { step: 'form', notice: 'test-only' }],
    ['400 INVALID_REQUEST', problem(400, 'INVALID_REQUEST'), { step: 'form', notice: 'expired-card' }],
    ['409 ALREADY_PAID', problem(409, 'ORDER_NOT_PAYABLE', { reason: 'ALREADY_PAID' }), { step: 'charged' }],
    ['409 CANCELLED', problem(409, 'ORDER_NOT_PAYABLE', { reason: 'CANCELLED' }), { step: 'closed', reason: 'cancelled' }],
    ['409 REJECTED', problem(409, 'ORDER_NOT_PAYABLE', { reason: 'REJECTED' }), { step: 'closed', reason: 'rejected' }],
    ['409 NOTHING_TO_PAY', problem(409, 'ORDER_NOT_PAYABLE', { reason: 'NOTHING_TO_PAY' }), { step: 'closed', reason: 'nothing-to-pay' }],
    ['404 ORDER_NOT_FOUND', problem(404, 'ORDER_NOT_FOUND'), { step: 'not-found' }],
    ['401', new HttpError(401), { step: 'form', notice: 'session' }],
    ['403', new ForbiddenError(), { step: 'form', notice: 'forbidden' }],
    ['the end of the session', new SessionEndedError(), { step: 'form' }],
    ['404 of the gateway', new HttpError(404), { step: 'form', notice: 'refused' }],
  ])('%s: what was written goes away', async (_, error, state) => {
    const order = await opened();
    pay.mockRejectedValue(error);
    await order.pay(CARD);
    expect(order.getState()).toEqual(state);
    expect(keepsCard(order.getState())).toBe(false);
    await wait(30_000);
    expect(pay).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['503 PAYMENT_UNAVAILABLE', problem(503, 'PAYMENT_UNAVAILABLE', {}, 3_000)],
    ['429', new HttpError(429, 3_000)],
  ])('%s: what was written stays, and it can be sent again after that time', async (_, error) => {
    const order = await opened();
    pay.mockRejectedValue(error);
    await order.pay(CARD);
    expect(order.getState()).toEqual({ step: 'form', notice: 'unavailable', waiting: true });
    expect(keepsCard(order.getState())).toBe(true);
    await order.pay(CARD);
    expect(pay).toHaveBeenCalledTimes(1);
    await wait(3_000);
    expect(order.getState()).toEqual({ step: 'form', notice: 'unavailable' });
    expect(pay).toHaveBeenCalledTimes(1);
    await order.pay(CARD);
    expect(pay).toHaveBeenCalledTimes(2);
  });
});

test('a payment in process is followed until it ends', async () => {
  const order = await opened();
  pay.mockResolvedValue(IN_PROGRESS);
  read.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce(IN_PROGRESS).mockRejectedValueOnce(new NetworkError()).mockResolvedValue(APPROVED);
  await order.pay(CARD);
  await wait(5_900);
  expect(order.getState()).toEqual({ step: 'processing' });
  await wait(200);
  expect(order.getState()).toEqual({ step: 'charged' });
  expect(pay).toHaveBeenCalledTimes(1);
});

describe('without an answer', () => {
  const LOST: [string, Error][] = [
    ['no network', new NetworkError()],
    ['no answer in time', new TimeoutError()],
    ['500', new HttpError(500)],
    ['502', new HttpError(502)],
    ['503 of the gateway', new HttpError(503)],
    ['504', new HttpError(504)],
    ['something that cannot be read', new InvalidPaymentError()],
  ];

  test.each(LOST)('%s: it finds the charge', async (_, error) => {
    const order = await opened();
    pay.mockRejectedValue(error);
    await order.pay(CARD);
    expect(order.getState()).toEqual({ step: 'uncertain', offline: false });
    await order.pay(CARD);
    read.mockResolvedValue(APPROVED);
    await wait(2_000);
    expect(order.getState()).toEqual({ step: 'charged' });
    expect(pay).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['there is none', undefined],
    ['there is only the decline of before', OLD_DECLINE],
  ])('%s: the form comes back 10 s after the first read', async (_, known) => {
    const order = await opened(known);
    pay.mockRejectedValue(new NetworkError());
    await order.pay(CARD);
    await wait(9_900);
    expect(order.getState().step).toBe('uncertain');
    await wait(2_100);
    expect(order.getState()).toEqual({ step: 'form', notice: 'no-charge' });
    expect(keepsCard(order.getState())).toBe(false);
    expect(pay).toHaveBeenCalledTimes(1);
  });

  test('a new decline is not the one of before', async () => {
    const order = await opened(OLD_DECLINE);
    pay.mockRejectedValue(new TimeoutError());
    await order.pay(CARD);
    read.mockResolvedValue(payment('INSUFFICIENT_FUNDS'));
    await wait(2_000);
    expect(order.getState()).toEqual({ step: 'form', notice: 'no-funds' });
  });

  test('while nothing answers there is no form, and the 10 s start when it does', async () => {
    const order = await opened();
    pay.mockRejectedValue(new NetworkError());
    read.mockResolvedValueOnce(undefined).mockRejectedValue(new NetworkError());
    await order.pay(CARD);
    await wait(60_000);
    expect(order.getState()).toEqual({ step: 'uncertain', offline: true });
    read.mockResolvedValue(undefined);
    await wait(2_000);
    expect(order.getState()).toEqual({ step: 'uncertain', offline: false });
    await wait(7_000);
    expect(order.getState().step).toBe('uncertain');
    await wait(4_000);
    expect(order.getState()).toEqual({ step: 'form', notice: 'no-charge' });
    // The network came back, and nothing was sent again
    expect(pay).toHaveBeenCalledTimes(1);
  });

  test('it was charged, and the order was already closed', async () => {
    const order = await opened();
    pay.mockRejectedValue(new TimeoutError());
    await order.pay(CARD);
    read.mockResolvedValue(payment('REFUND_IN_PROGRESS'));
    await wait(2_000);
    expect(order.getState()).toEqual({ step: 'returned' });
  });
});

describe('one request for each click', () => {
  test('a double click', async () => {
    const order = await opened();
    pay.mockResolvedValue(APPROVED);
    await Promise.all([order.pay(CARD), order.pay(CARD), order.pay(CARD)]);
    expect(pay).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['has paid', APPROVED, 'charged'],
    ['is paying', IN_PROGRESS, 'processing'],
  ])('another tab %s: it sends nothing', async (_, known, step) => {
    const order = await opened();
    read.mockResolvedValue(known);
    await order.pay(CARD);
    expect(pay).not.toHaveBeenCalled();
    expect(order.getState()).toEqual({ step });
  });

  test('if it cannot ask first, it sends nothing and what was written stays', async () => {
    const order = await opened();
    read.mockRejectedValue(new NetworkError());
    await order.pay(CARD);
    expect(pay).not.toHaveBeenCalled();
    expect(order.getState()).toEqual({ step: 'form', notice: 'not-sent' });
    expect(keepsCard(order.getState())).toBe(true);
  });

  test('the session ended before it was sent', async () => {
    const order = await opened();
    read.mockRejectedValue(new SessionEndedError());
    await order.pay(CARD);
    expect(pay).not.toHaveBeenCalled();
    expect(order.getState()).toEqual({ step: 'form' });
  });
});

test('once it is closed it asks nothing', async () => {
  const order = await opened(IN_PROGRESS);
  order.stop();
  read.mockClear();
  await wait(10_000);
  expect(read).not.toHaveBeenCalled();
});
