import { beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpError, NetworkError, SessionEndedError, TimeoutError } from '../api/errors';
import type { NewOrder } from '../orders/orders-api';
import { CognitoError } from '../session/cognito';
import { Cart, forgetCarts, itemsOf, unitsIn } from './cart';
import { Checkout, failureOf, newOrder } from './checkout';
import { DEMO_ADDRESSES } from './demo-addresses';
import { formatMoney, parseAmount, toAmount } from './money';
import { AttemptStore } from './order-attempt';
import { aMenu, aStore, COFFEE, EL_VECINO, storeJson, YUCA } from './testing';

const ESPIGA = { slug: 'la-espiga', tenantId: aStore().tenantId };
const VECINO = { slug: EL_VECINO.slug, tenantId: EL_VECINO.tenantId };

describe('money', () => {
  test('is counted in whole cents', () => {
    expect(35 * 3 + 90).toBe(195);
    expect(parseAmount('10.50')).toBe(1050);
    expect(parseAmount('0.07')).toBe(7);
    expect(() => parseAmount('10.5')).toThrow();
    expect(() => parseAmount('null')).toThrow();
  });

  test('is written as in Ecuador', () => {
    expect([0, 5, 150, 100000, 123456789].map(formatMoney)).toEqual(['$0,00', '$0,05', '$1,50', '$1.000,00', '$1.234.567,89']);
  });

  test('reaches the API with 2 decimals at most', () => {
    for (let cents = 0; cents <= 20_000; cents++) expect(JSON.stringify(toAmount(cents))).toMatch(/^\d+(\.\d{1,2})?$/);
  });
});

describe('cart', () => {
  const stored = () => sessionStorage.getItem('bm.cart.ana');
  const lines = (cart: Cart) => cart.getState().lines;

  test('keeps only the store, the ids and the quantities, and survives a reload', () => {
    const cart = new Cart(sessionStorage, 'ana');
    // A store of the catalog has more: its name and its fee are not kept
    cart.add(aStore(), 'SKU-PAN-YUCA');
    cart.add(ESPIGA, 'SKU-PAN-YUCA', 2);
    cart.add(ESPIGA, 'SKU-CAFE');
    expect(stored()).toBe(
      '{"store":{"slug":"la-espiga","tenantId":"0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90"},"lines":[{"productId":"SKU-PAN-YUCA","quantity":3},{"productId":"SKU-CAFE","quantity":1}]}',
    );
    expect(new Cart(sessionStorage, 'ana').getState()).toEqual(cart.getState());
    expect(unitsIn(lines(cart))).toBe(4);
  });

  test('goes from 1 to 20, and what was removed can come back to its place', () => {
    const cart = new Cart(sessionStorage, 'ana');
    cart.add(ESPIGA, 'SKU-PAN-YUCA', 19);
    cart.add(ESPIGA, 'SKU-PAN-YUCA', 5);
    cart.add(ESPIGA, 'SKU-CAFE');
    expect(cart.quantityOf('SKU-PAN-YUCA')).toBe(20);
    const before = cart.getState();
    const undo = cart.remove('SKU-PAN-YUCA');
    expect(lines(cart)).toEqual([{ productId: 'SKU-CAFE', quantity: 1 }]);
    undo();
    expect(cart.getState()).toEqual(before);
    cart.remove();
    expect(stored()).toBeNull();
    expect(cart.getState()).toEqual({ lines: [] });
  });

  test('undoing keeps what was added in between', () => {
    const cart = new Cart(sessionStorage, 'ana');
    cart.add(ESPIGA, 'SKU-PAN-YUCA', 2);
    const undo = cart.remove();
    expect(lines(cart)).toEqual([]);
    cart.add(ESPIGA, 'SKU-CAFE');
    undo();
    expect(lines(cart)).toEqual([{ productId: 'SKU-CAFE', quantity: 1 }, { productId: 'SKU-PAN-YUCA', quantity: 2 }]);
  });

  test('never has products of two stores: not by adding, by undoing or by taking an order out', () => {
    const cart = new Cart(sessionStorage, 'ana');
    cart.add(ESPIGA, 'SKU-PAN-YUCA', 2);
    const before = stored();
    expect(cart.accepts(ESPIGA)).toBe(true);
    expect(cart.accepts(VECINO)).toBe(false);
    expect(cart.add(VECINO, 'SKU-LECHE-ENTERA')).toBe(false);
    expect(stored()).toBe(before);

    const undo = cart.remove();
    expect(cart.accepts(VECINO)).toBe(true);
    cart.add(VECINO, 'SKU-LECHE-ENTERA');
    const other = cart.getState();
    undo();
    expect(cart.getState()).toEqual(other);
    cart.take({ tenantId: ESPIGA.tenantId, lines: [{ productId: 'SKU-LECHE-ENTERA', quantity: 1 }] });
    expect(cart.getState()).toEqual(other);
    cart.replace(ESPIGA, [{ productId: 'SKU-CAFE', quantity: 1 }]);
    expect(cart.getState()).toEqual({ store: ESPIGA, lines: [{ productId: 'SKU-CAFE', quantity: 1 }] });
  });

  test.each([
    ['broken', '{"productId'],
    ['null', 'null'],
    ['another shape', '{"a":1}'],
    ['the lines without a store of before', '[{"productId":"SKU-CAFE","quantity":1}]'],
    ['a store that is not one', '{"store":{"slug":"../x","tenantId":"1"},"lines":[{"productId":"SKU-CAFE","quantity":1}]}'],
    ['bad lines', `{"store":${JSON.stringify(ESPIGA)},"lines":[null,{"productId":"SKU-CAFE","quantity":0},{"productId":"SKU-CAFE","quantity":1.5},{"productId":"SKU-CAFE","quantity":"2"}]}`],
  ])('ignores stored data: %s', (_, value) => {
    sessionStorage.setItem('bm.cart.ana', value);
    const cart = new Cart(sessionStorage, 'ana');
    expect(cart.getState()).toEqual({ lines: [] });
    expect(cart.add(VECINO, 'SKU-LECHE-ENTERA')).toBe(true);
  });

  test('each user has their own, and signing out leaves none', () => {
    new Cart(sessionStorage, 'ana').add(ESPIGA, 'SKU-CAFE');
    expect(lines(new Cart(sessionStorage, 'luis'))).toEqual([]);
    sessionStorage.setItem('other', 'x');
    forgetCarts(sessionStorage);
    expect(Object.keys(sessionStorage)).toEqual(['other']);
  });

  test('its lines have the names and prices of the menu, and what cannot be bought is marked and costs nothing', () => {
    const menu = aMenu(storeJson(), [YUCA, { ...COFFEE, available: false }]);
    const cart = ['SKU-PAN-YUCA', 'SKU-CAFE', 'SKU-OLD', 'SKU-NEVER'].map((productId) => ({ productId, quantity: 2 }));
    const items = itemsOf(cart, menu, (id) => (id === 'SKU-OLD' ? 'Pan de ayer' : undefined));
    expect(items.map(({ name, problem, amount }) => [name, problem, amount])).toEqual([
      ['Pan de yuca', undefined, 70],
      ['Café pasado', 'sold-out', 0],
      ['Pan de ayer', 'gone', 0],
      [undefined, 'gone', 0],
    ]);
  });
});

describe('checkout', () => {
  let cart: Cart;
  const address = DEMO_ADDRESSES[0];
  if (!address) throw new Error('No address');
  const order = (reference = ' Portón verde ', of: Pick<Cart, 'getState'> = cart) => {
    const created = newOrder(of, address, reference);
    if (!created) throw new Error('The cart is empty');
    return created;
  };
  const problem = (status: number, code: string, more = {}) => new HttpError(status, undefined, undefined, { status, code, ...more });
  const stored = () => new AttemptStore(sessionStorage, 'ana').read();

  type Create = (order: NewOrder, key: string) => Promise<string | undefined>;
  const create = vi.fn<Create>();
  /** Also what a reload does */
  const open = () => new Checkout(create, cart, new AttemptStore(sessionStorage, 'ana'));
  const keys = () => create.mock.calls.map(([, key]) => key);

  beforeEach(() => {
    create.mockReset().mockResolvedValue('id-1');
    cart = new Cart(sessionStorage, 'ana');
    cart.add(ESPIGA, 'SKU-PAN-YUCA', 2);
  });

  test('sends only what the customer decides', async () => {
    await open().submit(order());
    expect(create).toHaveBeenCalledExactlyOnceWith(
      { tenantId: ESPIGA.tenantId, lines: [{ productId: 'SKU-PAN-YUCA', quantity: 2 }], street: address.street, reference: 'Portón verde', dropoff: address.location },
      expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    );
  });

  test('two taps send one order, and only the 201 empties the cart and forgets the key', async () => {
    let answer: (id: string) => void = () => undefined;
    create.mockImplementation(() => new Promise<string>((resolve) => (answer = resolve)));
    const checkout = open();
    const first = checkout.submit(order());
    expect(await checkout.submit(order())).toBeUndefined();
    checkout.open();
    expect(checkout.getState().status).toBe('sending');
    expect(cart.getState().lines).toHaveLength(1);
    answer('id-1');
    expect(await first).toEqual({ orderId: 'id-1' });
    expect(create).toHaveBeenCalledTimes(1);
    expect(sessionStorage).toHaveLength(0);
    checkout.open();
    expect(checkout.getState()).toEqual({ status: 'idle' });
  });

  test('the next order has another key', async () => {
    const checkout = open();
    await checkout.submit(order());
    checkout.open();
    cart.add(ESPIGA, 'SKU-PAN-YUCA', 2);
    await checkout.submit(order());
    expect(new Set(keys()).size).toBe(2);
  });

  test('what was added while the order was on its way stays in the cart', async () => {
    cart.add(ESPIGA, 'SKU-CAFE', 3);
    let answer: (id: string) => void = () => undefined;
    create.mockImplementation(() => new Promise<string>((resolve) => (answer = resolve)));
    const sent = open().submit(order());
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    cart.add(ESPIGA, 'SKU-PAN-YUCA');
    cart.setQuantity('SKU-CAFE', 1);
    cart.add(ESPIGA, 'SKU-QUESADILLA', 2);
    answer('id-1');
    await sent;
    expect(cart.getState().lines).toEqual([{ productId: 'SKU-PAN-YUCA', quantity: 1 }, { productId: 'SKU-QUESADILLA', quantity: 2 }]);
    expect(new Cart(sessionStorage, 'ana').getState()).toEqual(cart.getState());
  });

  test.each(['answers', 'fails'])('an order that %s after signing out leaves nothing in the tab', async (how) => {
    let answer: (id: string) => void = () => undefined;
    let fail: (error: Error) => void = () => undefined;
    create.mockImplementation(() => new Promise<string>((resolve, reject) => ((answer = resolve), (fail = reject))));
    const sent = open().submit(order());
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    cart.add(ESPIGA, 'SKU-CAFE');
    forgetCarts(sessionStorage);
    if (how === 'answers') answer('id-1');
    else fail(new NetworkError('x'));
    await sent;
    expect(sessionStorage).toHaveLength(0);
  });

  test('after an unknown result it repeats exactly the same request, also after a reload', async () => {
    create.mockRejectedValueOnce(new TimeoutError('x')).mockRejectedValueOnce(new NetworkError('x'));
    const checkout = open();
    expect(await checkout.submit(order())).toBeUndefined();
    checkout.open();
    expect(checkout.getState()).toEqual({ status: 'failed', reason: 'unknown' });
    expect(checkout.mayDuplicate(order())).toBe(false);
    await checkout.submit(order());

    const reloaded = open();
    expect(reloaded.getState()).toEqual({ status: 'failed', reason: 'unknown' });
    expect(reloaded.lastOrder).toEqual(order());
    expect(await reloaded.submit(order())).toEqual({ orderId: 'id-1' });
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
    expect(create.mock.calls[2]).toEqual(create.mock.calls[0]);
    expect(stored()).toBeUndefined();
  });

  test('a page that is closed before the answer does not know the result either', async () => {
    create.mockImplementation(() => new Promise(() => undefined));
    void open().submit(order());
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    expect(open().getState()).toEqual({ status: 'failed', reason: 'unknown' });
  });

  test.each([
    ['the session', new SessionEndedError('x')],
    ['Cognito', new CognitoError('InternalErrorException', '', 500)],
    ['the limit of Kong', new HttpError(429)],
    ['the gateway', new HttpError(400)],
    ['a 403', new HttpError(403)],
    ['the network', new NetworkError('x')],
  ])('after an unknown result, a failure of %s leaves it unknown', async (_, error) => {
    create.mockRejectedValueOnce(new NetworkError('x')).mockRejectedValueOnce(error);
    const checkout = open();
    await checkout.submit(order());
    await checkout.submit(order());
    expect(checkout.getState()).toEqual({ status: 'failed', reason: 'unknown' });
    expect(open().getState()).toEqual({ status: 'failed', reason: 'unknown' });
  });

  test('after an unknown result, an answer of the service resolves it', async () => {
    create.mockRejectedValueOnce(new NetworkError('x')).mockRejectedValueOnce(problem(409, 'STORE_CLOSED'));
    const checkout = open();
    await checkout.submit(order());
    await checkout.submit(order());
    expect(checkout.getState()).toEqual({ status: 'failed', reason: 'closed' });
    expect(checkout.mayDuplicate(order('Otra'))).toBe(false);
    checkout.open();
    expect(checkout.getState()).toEqual({ status: 'idle' });
    // The rejection did not use up the key
    await checkout.submit(order());
    expect(new Set(keys()).size).toBe(1);
  });

  test('another content after an unknown result has another key, and the warning stays until the order exists', async () => {
    create.mockRejectedValueOnce(new NetworkError('x')).mockRejectedValueOnce(problem(503, 'CATALOG_UNAVAILABLE'));
    const checkout = open();
    await checkout.submit(order());
    expect(checkout.mayDuplicate(order('Otra'))).toBe(true);
    await checkout.submit(order('Otra'));
    expect(new Set(keys()).size).toBe(2);
    expect(checkout.getState()).toEqual({ status: 'failed', reason: 'catalog' });

    const reloaded = open();
    const first = order();
    expect(reloaded.mayDuplicate(order('Otra'))).toBe(true);
    // Without its id the user goes to the list, where the two orders would be
    expect(await reloaded.submit(order('Otra'))).toEqual({});
    expect(keys()[2]).toBe(keys()[1]);
    expect(reloaded.mayDuplicate(first)).toBe(false);
  });

  test('the same content for another store is another order, with another key and with the warning', async () => {
    create.mockRejectedValueOnce(new NetworkError('x'));
    const checkout = open();
    await checkout.submit(order());
    expect(checkout.isUnresolved(cart)).toBe(true);
    const { lines } = cart.getState();
    const other = { getState: () => ({ store: VECINO, lines }) };
    expect(checkout.isUnresolved(other)).toBe(false);
    expect(checkout.mayDuplicate(order(undefined, other))).toBe(true);
    await checkout.submit(order(undefined, other));
    expect(new Set(keys()).size).toBe(2);
    // The order of the other store does not touch the cart of this one
    expect(cart.getState().lines).toEqual(lines);
  });

  test('an attempt stored before the order had its store only leaves the warning', () => {
    const { tenantId, ...before } = order();
    sessionStorage.setItem('bm.order.ana', JSON.stringify({ key: 'a', tenantId, order: before, uncertain: true, earlierUncertain: false }));
    const checkout = open();
    expect(checkout.getState()).toEqual({ status: 'failed', reason: 'unknown' });
    expect(checkout.mayDuplicate(order())).toBe(true);
    expect(checkout.isUnresolved(cart)).toBe(false);
  });

  test.each(['{', 'null', '{"key":1}', '{"key":"a","order":{}}'])('ignores a stored attempt that is broken: %s', (value) => {
    sessionStorage.setItem('bm.order.ana', value);
    expect(open().getState()).toEqual({ status: 'idle' });
  });

  test.each([
    [new NetworkError('x'), 'unknown'],
    [new TimeoutError('x'), 'unknown'],
    [new HttpError(500), 'unknown'],
    [new HttpError(504), 'unknown'],
    [new HttpError(408), 'unknown'],
    [new HttpError(400), 'invalid'],
    [new HttpError(409), 'not-created'],
    [new HttpError(429), 'not-created'],
    [new HttpError(403), 'not-created'],
    [problem(400, 'INVALID_REQUEST'), 'invalid'],
    [problem(404, 'STORE_NOT_FOUND'), 'suspended'],
    [problem(409, 'STORE_SUSPENDED'), 'suspended'],
    [problem(409, 'STORE_CLOSED', { opensAt: 'soon' }), 'closed'],
    [problem(503, 'CATALOG_UNAVAILABLE'), 'catalog'],
    [problem(503, 'INVENTORY_UNAVAILABLE'), 'inventory'],
    [problem(422, 'IDEMPOTENCY_KEY_REUSED'), 'unknown'],
    [problem(500, 'SOMETHING_NEW'), 'unknown'],
    [new SessionEndedError('x'), 'not-created'],
    [new CognitoError('InternalErrorException', '', 500), 'not-created'],
  ])('%s: %s', (error, reason) => {
    expect(failureOf(error)).toEqual({ reason });
  });

  test('a rejection says how many units there are, and ignores what is not a shortage', () => {
    const shortage = { productId: 'SKU-CAFE', requested: 5, available: 3 };
    const broken = [null, 'x', { ...shortage, available: -1 }, { ...shortage, requested: '5' }, { requested: 5, available: 3 }];
    expect(failureOf(problem(409, 'INSUFFICIENT_STOCK', { shortages: [shortage, ...broken] }))).toEqual({ reason: 'stock', shortages: [shortage] });
    expect(failureOf(problem(409, 'INSUFFICIENT_STOCK'), true)).toEqual({ reason: 'stock', shortages: [] });
  });

  test('a rejection says when the store opens and which products it does not have', () => {
    expect(failureOf(problem(409, 'STORE_CLOSED', { opensAt: '2026-12-31T12:00:00Z' }))).toEqual({
      reason: 'closed',
      opensAt: new Date('2026-12-31T12:00:00Z'),
    });
    expect(failureOf(problem(409, 'PRODUCTS_UNAVAILABLE', { unknownProducts: ['SKU-A', 1], soldOutProducts: ['SKU-CAFE'] }))).toEqual({
      reason: 'products',
      productIds: ['SKU-A', 'SKU-CAFE'],
    });
  });
});
