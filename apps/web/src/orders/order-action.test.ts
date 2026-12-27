import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ForbiddenError, HttpError } from '../api/errors';
import type { Order } from './order';
import { OrderAction } from './order-action';
import { anOrder } from './testing';

const ready = anOrder({ status: 'READY_FOR_PICKUP', version: 3 });
const cancelled = anOrder({ status: 'CANCELLED', version: 4 });
const inTransit = anOrder({ status: 'IN_TRANSIT', version: 4 });
const send = vi.fn<(reason: string) => Promise<void>>();
const read = vi.fn<() => Promise<Order | undefined>>();
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const cancelling = () =>
  new OrderAction(send, read, {
    isPossible: ({ status }) => status === 'READY_FOR_PICKUP',
    isDone: ({ status }) => status === 'CANCELLED',
  });

beforeEach(() => {
  vi.useFakeTimers();
  send.mockReset();
  read.mockReset().mockResolvedValue(ready);
});
afterEach(() => vi.useRealTimers());

test('503 with Retry-After: nothing changed, and it can be repeated only after that time', async () => {
  send.mockRejectedValueOnce(new HttpError(503, 2_000, 'Dispatch unavailable')).mockResolvedValueOnce();
  const action = cancelling();
  await action.confirm('x');
  expect(action.getState()).toEqual({ step: 'failed', reason: 'unavailable', waiting: true });
  await action.confirm('x');
  expect(send).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalled();
  await wait(2_000);
  expect(action.getState()).toEqual({ step: 'failed', reason: 'unavailable' });
  read.mockResolvedValue(cancelled);
  await action.confirm('x');
  expect(send).toHaveBeenCalledTimes(2);
  expect(action.getState()).toEqual({ step: 'confirming' });
});

test('closing the dialog while it waits does not bring the failure back', async () => {
  send.mockRejectedValueOnce(new HttpError(503, 2_000));
  const action = cancelling();
  await action.confirm();
  action.open();
  await wait(2_000);
  expect(action.getState()).toEqual({ step: 'idle' });
});

test('409 because the courier has the order: it says so at once, and reads', async () => {
  send.mockRejectedValue(new HttpError(409, undefined, 'Trip already started'));
  read.mockResolvedValueOnce(ready).mockResolvedValueOnce(inTransit);
  const action = cancelling();
  void action.confirm();
  await wait(0);
  expect(action.getState()).toEqual({ step: 'failed', reason: 'trip-started' });
  await wait(5_000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(action.getState()).toEqual({ step: 'failed', reason: 'trip-started' });
});

test('403 says that the account may not, and reads nothing', async () => {
  send.mockRejectedValue(new ForbiddenError());
  const action = cancelling();
  await action.confirm();
  expect(action.getState()).toEqual({ step: 'failed', reason: 'forbidden' });
  expect(read).not.toHaveBeenCalled();
});

test('409 when another person did the same is not the success of this one', async () => {
  send.mockRejectedValue(new HttpError(409, undefined, 'Invalid order transition'));
  read.mockResolvedValue(cancelled);
  const action = cancelling();
  await action.confirm();
  expect(action.getState()).toEqual({ step: 'failed', reason: 'changed' });
});
