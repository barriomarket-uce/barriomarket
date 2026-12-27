import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SessionEndedError } from '../api/errors';
import type { Order } from '../orders/order';
import type { OrderFilter, OrderPage } from '../orders/orders-api';
import { anOrder } from '../orders/testing';
import { columnsOf, OrderBoard } from './order-board';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 26, 17, minute));
const order = (id: string, status: string, version: number, dates: Order['dates'] = {}) =>
  anOrder({ id, status, version, dates: { createdAt: at(0), ...dates } });

/** What the read side has, by status; it can change between two requests */
let stored: Order[];
const list = vi.fn<(filter: OrderFilter) => Promise<OrderPage>>();
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let hidden = false;
let board: OrderBoard;
const shown = () => board.getState().orders.map(({ id, status }) => `${id} ${status}`);

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  stored = [];
  list.mockReset().mockImplementation(async ({ status }) => ({ orders: stored.filter((one) => one.status === status) }));
  board = new OrderBoard(list, { isHidden: () => hidden, subscribe: () => () => undefined });
});
afterEach(() => {
  board.stop();
  vi.useRealTimers();
});

test('reads one status after another, in the order of the flow, and never PREPARING', async () => {
  let running = 0;
  list.mockImplementation(async () => {
    expect(++running).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    running--;
    return { orders: [] };
  });
  board.start();
  await wait(100);
  expect(list.mock.calls.map(([{ status, limit }]) => [status, limit])).toEqual(
    ['CREATED', 'PAID', 'ACCEPTED', 'READY_FOR_PICKUP', 'ASSIGNED'].map((status) => [status, 100]),
  );
});

test('an order that moves during the read appears once, in its newest status', async () => {
  stored = [order('a', 'PAID', 1), order('b', 'READY_FOR_PICKUP', 3)];
  list.mockImplementation(async ({ status }) => {
    const orders = stored.filter((one) => one.status === status);
    if (status === 'PAID') stored = [order('a', 'ACCEPTED', 2), order('b', 'READY_FOR_PICKUP', 3)];
    // ASSIGNED keeps the version of READY_FOR_PICKUP
    if (status === 'READY_FOR_PICKUP') stored = [order('a', 'ACCEPTED', 2), order('b', 'ASSIGNED', 3)];
    return { orders };
  });
  board.start();
  await wait(0);
  expect(shown()).toEqual(['a ACCEPTED', 'b ASSIGNED']);
});

test('reads every page, up to a limit, and says what does not fit', async () => {
  list.mockImplementation(async ({ status, cursor }) => {
    const page = Number(cursor ?? 0);
    if (status === 'ACCEPTED') return { orders: [order(`p${page}`, status, 2)], nextCursor: page < 2 ? String(page + 1) : undefined };
    if (status === 'PAID') return { orders: [order(`q${page}`, status, 1)], nextCursor: String(page + 1) };
    return { orders: [] };
  });
  board.start();
  await wait(0);
  expect(list.mock.calls.filter(([{ status }]) => status === 'ACCEPTED')).toHaveLength(3);
  expect(list.mock.calls.filter(([{ status }]) => status === 'PAID')).toHaveLength(5);
  expect(board.getState()).toMatchObject({ status: 'ready', incomplete: ['new'] });
});

test('a failure in one status keeps the whole board as it was, and says so', async () => {
  stored = [order('a', 'PAID', 1)];
  board.start();
  await wait(0);
  list.mockImplementation(async ({ status }) => {
    if (status === 'ACCEPTED') throw new Error('x');
    return { orders: [] };
  });
  await wait(5_000);
  expect(shown()).toEqual(['a PAID']);
  expect(board.getState()).toMatchObject({ status: 'ready', stale: true });
  const calls = list.mock.calls.length;
  await wait(9_999);
  expect(list).toHaveBeenCalledTimes(calls);
  list.mockImplementation(async () => ({ orders: [] }));
  await wait(1);
  expect(board.getState()).toMatchObject({ orders: [], stale: false });
});

test('without a first read there is no board', async () => {
  list.mockRejectedValue(new Error('x'));
  board.start();
  await wait(0);
  expect(board.getState().status).toBe('failed');
  list.mockResolvedValue({ orders: [] });
  await board.refresh();
  expect(board.getState().status).toBe('ready');
});

test('when the session ends it stops', async () => {
  list.mockRejectedValue(new SessionEndedError('x'));
  board.start();
  await wait(60_000);
  expect(list).toHaveBeenCalledTimes(1);
  expect(board.getState().status).toBe('loading');
});

test('in a hidden tab it keeps reading, every 15 s', async () => {
  board.start();
  await wait(0);
  hidden = true;
  await wait(5_000);
  const calls = list.mock.calls.length;
  await wait(14_999);
  expect(list).toHaveBeenCalledTimes(calls);
  await wait(1);
  expect(list.mock.calls.length).toBeGreaterThan(calls);
});

test('an order that was read after an action does not go back because of a read that started before', async () => {
  stored = [order('a', 'PAID', 1), order('b', 'PAID', 1)];
  board.start();
  await wait(0);
  let answer: (page: OrderPage) => void = () => undefined;
  list.mockImplementation(({ status }) => {
    if (status === 'PAID') return new Promise((resolve) => (answer = resolve));
    return Promise.resolve({ orders: [] });
  });
  await wait(5_000);
  board.apply(order('a', 'ACCEPTED', 2));
  board.apply(order('b', 'REJECTED', 2));
  expect(shown()).toEqual(['a ACCEPTED']);
  answer({ orders: [order('a', 'PAID', 1), order('b', 'PAID', 1)] });
  await wait(0);
  expect(shown()).toEqual(['a ACCEPTED']);
});

test.each(['IN_TRANSIT', 'DELIVERED', 'CANCELLED', 'REJECTED', 'SOMETHING_NEW'])('%s leaves the board', async (status) => {
  stored = [order('a', 'ASSIGNED', 3)];
  board.start();
  await wait(0);
  board.apply(order('a', status, 4));
  expect(shown()).toEqual([]);
});

test('the oldest in its status is first, whenever it was created', () => {
  const columns = columnsOf([
    order('a', 'PAID', 1, { paidAt: at(9) }),
    order('b', 'PAID', 1, { createdAt: at(5), paidAt: at(6) }),
    order('c', 'CREATED', 0, { createdAt: at(8) }),
    order('d', 'CREATED', 0, { createdAt: at(1) }),
    order('e', 'PREPARING', 3, { acceptedAt: at(7) }),
    order('f', 'ACCEPTED', 2, { acceptedAt: at(3) }),
    order('g', 'ASSIGNED', 3, { readyAt: at(1), assignedAt: at(8) }),
    order('h', 'READY_FOR_PICKUP', 3, { readyAt: at(4) }),
  ]);
  const ids = Object.fromEntries(Object.entries(columns).map(([name, orders]) => [name, (orders as Order[]).map(({ id }) => id).join('')]));
  expect(ids).toEqual({ toAccept: 'ba', unpaid: 'dc', preparing: 'fe', ready: 'hg' });
});
