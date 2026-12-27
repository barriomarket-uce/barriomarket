import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpError, NetworkError, SessionEndedError } from '../api/errors';
import { customerCancellation, DEFAULT_REASON } from './customer-cancellation';
import type { OrderAction } from './order-action';
import type { Order } from './order';
import { OrderWatcher, type WatchState } from './order-watcher';
import { anOrder } from './testing';

let hidden: boolean;
let visibilityChanged: () => void;
let read: ReturnType<typeof vi.fn<(signal: AbortSignal) => Promise<Order>>>;
let watcher: OrderWatcher;

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const shown = () => watcher.getState() as Extract<WatchState, { status: 'ready' }>;
const setHidden = (value: boolean) => {
  hidden = value;
  visibilityChanged();
};

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  visibilityChanged = () => undefined;
  read = vi.fn(async () => anOrder());
  watcher = new OrderWatcher(read, {
    isHidden: () => hidden,
    subscribe: (listener) => {
      visibilityChanged = listener;
      return () => (visibilityChanged = () => undefined);
    },
  });
});

afterEach(() => {
  watcher.stop();
  vi.useRealTimers();
});

describe('watcher', () => {
  test('reads every 5 s until the order cannot change', async () => {
    watcher.start();
    await wait(0);
    expect(shown().order.status).toBe('CREATED');
    await wait(4_999);
    expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValue(anOrder({ status: 'CANCELLED', version: 1 }));
    await wait(1);
    expect(shown()).toMatchObject({ order: { status: 'CANCELLED' }, changed: true });
    await wait(60_000);
    setHidden(true);
    setHidden(false);
    await wait(60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  test('never has two reads at once', async () => {
    let answer: (order: Order) => void = () => undefined;
    read.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    watcher.start();
    setHidden(true);
    setHidden(false);
    const refreshed = watcher.refresh();
    await wait(30_000);
    expect(read).toHaveBeenCalledTimes(1);
    answer(anOrder());
    await wait(0);
    // refresh wants an answer newer than the one that was on its way
    expect(read).toHaveBeenCalledTimes(2);
    answer(anOrder({ status: 'PAID', version: 1 }));
    expect((await refreshed)?.status).toBe('PAID');
  });

  test('pauses while the tab is hidden and reads as soon as it comes back', async () => {
    watcher.start();
    await wait(0);
    setHidden(true);
    await wait(60_000);
    expect(read).toHaveBeenCalledTimes(1);
    setHidden(false);
    await wait(0);
    expect(read).toHaveBeenCalledTimes(2);
    await wait(5_000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  test('leaving cancels the read and nothing arrives later', async () => {
    let answer: (order: Order) => void = () => undefined;
    read.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    watcher.start();
    watcher.stop();
    expect(read.mock.calls[0]?.[0].aborted).toBe(true);
    answer(anOrder());
    await wait(60_000);
    expect(watcher.getState()).toEqual({ status: 'loading' });
    expect(read).toHaveBeenCalledTimes(1);
    // React starts, stops and starts again in development
    watcher.start();
    expect(read).toHaveBeenCalledTimes(2);
  });

  test('waits for an order that was just created', async () => {
    read.mockRejectedValueOnce(new HttpError(404)).mockRejectedValueOnce(new HttpError(404));
    watcher.start();
    await wait(249);
    expect(watcher.getState()).toEqual({ status: 'loading' });
    await wait(1 + 500);
    expect(shown().order.status).toBe('CREATED');
    expect(read).toHaveBeenCalledTimes(3);
  });

  test('says that the order is not found after about 10 s, and stops', async () => {
    read.mockRejectedValue(new HttpError(404));
    watcher.start();
    await wait(9_000);
    expect(watcher.getState()).toEqual({ status: 'loading' });
    await wait(1_000);
    expect(watcher.getState()).toEqual({ status: 'not-found' });
    const calls = read.mock.calls.length;
    await wait(60_000);
    expect(read).toHaveBeenCalledTimes(calls);
  });

  test('an older version does not take the screen back', async () => {
    read.mockResolvedValueOnce(anOrder({ status: 'ACCEPTED', version: 2 }));
    watcher.start();
    await wait(0);
    read.mockResolvedValue(anOrder({ status: 'PAID', version: 1 }));
    await wait(5_000);
    expect(shown()).toMatchObject({ order: { status: 'ACCEPTED', version: 2 }, changed: false });
  });

  test('ASSIGNED has the version of READY_FOR_PICKUP and is shown, whatever the clock of its replica said', async () => {
    const { parseOrder } = await import('./order');
    const { orderJson } = await import('./testing');
    const at = (status: string, updatedAt: string) => parseOrder(orderJson({ status, orderVersion: 3, updatedAt }));
    read.mockResolvedValueOnce(at('READY_FOR_PICKUP', '2026-12-26T17:05:10Z'));
    watcher.start();
    await wait(0);
    read.mockResolvedValue(at('ASSIGNED', '2026-12-26T17:05:02Z'));
    await wait(5_000);
    expect(shown()).toMatchObject({ order: { status: 'ASSIGNED', version: 3 }, changed: true });
  });

  test('a temporary failure keeps the order, says so and spaces the reads', async () => {
    watcher.start();
    await wait(0);
    read.mockRejectedValueOnce(new NetworkError('x')).mockRejectedValueOnce(new HttpError(404)).mockRejectedValueOnce(new HttpError(503));
    await wait(5_000);
    expect(shown()).toMatchObject({ order: { status: 'CREATED' }, stale: true });
    await wait(9_999);
    expect(read).toHaveBeenCalledTimes(2);
    await wait(1 + 20_000);
    expect(read).toHaveBeenCalledTimes(4);
    await wait(30_000);
    expect(shown().stale).toBe(false);
    await wait(5_000);
    expect(read).toHaveBeenCalledTimes(6);
  });

  test('without a first answer it keeps trying; without a session it stops', async () => {
    read.mockRejectedValueOnce(new HttpError(503)).mockRejectedValueOnce(new SessionEndedError('x'));
    watcher.start();
    await wait(0);
    expect(watcher.getState()).toEqual({ status: 'unavailable' });
    await wait(120_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  test('an unknown status is shown and followed', async () => {
    read.mockResolvedValue(anOrder({ status: 'SOMETHING_NEW' }));
    watcher.start();
    await wait(5_000);
    expect(shown().order.status).toBe('SOMETHING_NEW');
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe('cancellation', () => {
  const paid = anOrder({ status: 'PAID', version: 1 });
  const accepted = anOrder({ status: 'ACCEPTED', version: 2 });
  const cancelled = anOrder({ status: 'CANCELLED', version: 2 });
  let send: ReturnType<typeof vi.fn<(reason: string) => Promise<void>>>;
  let again: ReturnType<typeof vi.fn<() => Promise<Order | undefined>>>;
  let cancellation: OrderAction;

  beforeEach(() => {
    send = vi.fn(async () => undefined);
    again = vi.fn(async () => paid);
    cancellation = customerCancellation(send, again);
  });

  test('204: says that it is cancelling until the read side shows it', async () => {
    again.mockResolvedValueOnce(paid).mockResolvedValueOnce(cancelled);
    void cancellation.confirm();
    void cancellation.confirm();
    await wait(0);
    expect(cancellation.getState()).toEqual({ step: 'confirming' });
    await wait(10_000);
    expect(again).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledExactlyOnceWith(DEFAULT_REASON);
  });

  test('409 because the store accepted, also when the read side is late', async () => {
    send.mockRejectedValue(new HttpError(409));
    again.mockResolvedValueOnce(paid).mockResolvedValueOnce(accepted);
    void cancellation.confirm('Tarda mucho');
    await wait(100);
    expect(cancellation.getState()).toEqual({ step: 'sending' });
    await wait(300);
    expect(cancellation.getState()).toEqual({ step: 'failed', reason: 'changed' });
  });

  test('409 with an order that can still be cancelled lets the user try again', async () => {
    send.mockRejectedValueOnce(new HttpError(409));
    void cancellation.confirm();
    await wait(3_000);
    expect(cancellation.getState()).toEqual({ step: 'failed', reason: 'conflict' });
    void cancellation.confirm();
    await wait(0);
    expect(send).toHaveBeenCalledTimes(2);
  });

  test.each([new NetworkError('x'), new HttpError(503)])('%s: reads before offering another try', async (error) => {
    send.mockRejectedValue(error);
    void cancellation.confirm();
    await wait(2_900);
    expect(cancellation.getState()).toEqual({ step: 'sending' });
    await wait(200);
    expect(cancellation.getState()).toEqual({ step: 'failed', reason: 'unknown' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('without an answer, the order may be cancelled already', async () => {
    send.mockRejectedValue(new NetworkError('x'));
    again.mockResolvedValue(cancelled);
    void cancellation.confirm();
    await wait(0);
    expect(cancellation.getState()).toEqual({ step: 'idle' });
  });

  test('if the order cannot be read either, the next try only reads', async () => {
    send.mockRejectedValue(new NetworkError('x'));
    again.mockResolvedValue(undefined);
    void cancellation.confirm();
    await wait(3_000);
    expect(cancellation.getState()).toEqual({ step: 'failed', reason: 'unchecked' });
    cancellation.open();
    again.mockResolvedValue(paid);
    void cancellation.confirm();
    await wait(3_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(cancellation.getState()).toEqual({ step: 'failed', reason: 'unknown' });
  });

  test('another refusal does not read', async () => {
    send.mockRejectedValue(new HttpError(429));
    await cancellation.confirm();
    expect(cancellation.getState()).toEqual({ step: 'failed', reason: 'refused' });
    expect(again).not.toHaveBeenCalled();
    cancellation.open();
    expect(cancellation.getState()).toEqual({ step: 'idle' });
  });
});
