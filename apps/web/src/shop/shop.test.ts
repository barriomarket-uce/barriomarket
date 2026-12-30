import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpError, NetworkError, SessionEndedError, TimeoutError } from '../api/errors';
import { CognitoError } from '../session/cognito';
import { Cart, forgetCarts, summaryOf } from './cart';
import { DEMO_ADDRESSES, type GeoPoint, SECTIONS, STORE } from './catalog';
import { Checkout, failureOf, newOrder } from './checkout';
import { formatMoney, parseAmount, toAmount } from './money';
import { StoreUnavailableError } from './stores-api';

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

describe('demonstration catalog', () => {
  const area = JSON.parse(readFileSync(join(process.cwd(), '../e2e-tests/dispatch-area.json'), 'utf8')) as Record<'centerLat' | 'centerLon' | 'radiusKm', number>;
  const km = (a: GeoPoint, b: GeoPoint) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 111.2;

  test('has a product once, with a price', () => {
    const products = SECTIONS.flatMap((section) => section.products);
    expect(products).toHaveLength(12);
    expect(new Set(products.map(({ id }) => id)).size).toBe(12);
    expect(products.every(({ id, price }) => id.startsWith('SKU-') && Number.isInteger(price) && price > 0)).toBe(true);
  });

  test('the store and the addresses are in the dispatch area, less than 3 km from each other', () => {
    const points = [STORE.location, ...DEMO_ADDRESSES.map(({ location }) => location)];
    for (const point of points) {
      expect(km(point, { lat: area.centerLat, lon: area.centerLon })).toBeLessThan(area.radiusKm);
      for (const other of points) expect(km(point, other)).toBeLessThan(3);
    }
  });
});

describe('cart', () => {
  const stored = () => sessionStorage.getItem('bm.cart.ana');

  test('keeps only ids and quantities, and survives a reload', () => {
    const cart = new Cart(sessionStorage, 'ana');
    cart.add('SKU-PAN-YUCA');
    cart.add('SKU-PAN-YUCA', 2);
    cart.add('SKU-CAFE');
    expect(stored()).toBe('[{"productId":"SKU-PAN-YUCA","quantity":3},{"productId":"SKU-CAFE","quantity":1}]');
    expect(summaryOf(new Cart(sessionStorage, 'ana').getState())).toMatchObject({ count: 4, subtotal: 205 });
  });

  test('goes from 1 to 20, and what was removed can come back to its place', () => {
    const cart = new Cart(sessionStorage, 'ana');
    cart.add('SKU-PAN-YUCA', 19);
    cart.add('SKU-PAN-YUCA', 5);
    cart.add('SKU-CAFE');
    expect(cart.quantityOf('SKU-PAN-YUCA')).toBe(20);
    const before = cart.getState();
    const undo = cart.remove('SKU-PAN-YUCA');
    expect(cart.getState()).toEqual([{ productId: 'SKU-CAFE', quantity: 1 }]);
    undo();
    expect(cart.getState()).toEqual(before);
    cart.remove();
    expect(stored()).toBeNull();
  });

  test('undoing keeps what was added in between', () => {
    const cart = new Cart(sessionStorage, 'ana');
    cart.add('SKU-PAN-YUCA', 2);
    const undo = cart.remove();
    expect(cart.getState()).toEqual([]);
    cart.add('SKU-CAFE');
    undo();
    expect(cart.getState()).toEqual([{ productId: 'SKU-CAFE', quantity: 1 }, { productId: 'SKU-PAN-YUCA', quantity: 2 }]);
  });

  test.each([
    ['broken', '{"productId'],
    ['null', 'null'],
    ['another shape', '{"a":1}'],
    ['bad lines', '[null,{"productId":"SKU-CAFE","quantity":0},{"productId":"SKU-CAFE","quantity":1.5},{"productId":"SKU-CAFE","quantity":"2"}]'],
    ['a product that is gone', '[{"productId":"SKU-OLD","quantity":1}]'],
  ])('ignores stored data: %s', (_, value) => {
    sessionStorage.setItem('bm.cart.ana', value);
    expect(new Cart(sessionStorage, 'ana').getState()).toEqual([]);
  });

  test('each user has their own, and signing out leaves none', () => {
    new Cart(sessionStorage, 'ana').add('SKU-CAFE');
    expect(new Cart(sessionStorage, 'luis').getState()).toEqual([]);
    sessionStorage.setItem('other', 'x');
    forgetCarts(sessionStorage);
    expect(Object.keys(sessionStorage)).toEqual(['other']);
  });
});

describe('checkout', () => {
  let cart: Cart;
  const address = DEMO_ADDRESSES[0];
  if (!address) throw new Error('No address');
  const order = () => newOrder(cart, address, ' Portón verde ');

  beforeEach(() => {
    cart = new Cart(sessionStorage, 'ana');
    cart.add('SKU-PAN-YUCA', 2);
  });

  test('sends the catalog prices, never the ones of the storage', () => {
    expect(order()).toMatchObject({
      lines: [{ productId: 'SKU-PAN-YUCA', name: 'Pan de yuca', quantity: 2, unitPrice: 35 }],
      deliveryFee: 90,
      reference: 'Portón verde',
      dropoff: address.location,
    });
  });

  test('two taps send one order, and only the 201 empties the cart', async () => {
    let answer: (id: string) => void = () => undefined;
    const create = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
    const checkout = new Checkout(create, cart);
    const first = checkout.submit(order());
    expect(await checkout.submit(order())).toBeUndefined();
    checkout.open();
    expect(checkout.getState().status).toBe('sending');
    expect(cart.getState()).toHaveLength(1);
    answer('id-1');
    expect(await first).toEqual({ orderId: 'id-1' });
    expect(create).toHaveBeenCalledTimes(1);
    expect(cart.getState()).toEqual([]);
    checkout.open();
    expect(checkout.getState()).toEqual({ status: 'idle' });
  });

  test('what was added while the order was on its way stays in the cart', async () => {
    cart.add('SKU-CAFE', 3);
    let answer: (id: string) => void = () => undefined;
    const checkout = new Checkout(() => new Promise<string>((resolve) => (answer = resolve)), cart);
    const sent = checkout.submit(order());
    cart.add('SKU-PAN-YUCA');
    cart.setQuantity('SKU-CAFE', 1);
    cart.add('SKU-QUESADILLA', 2);
    answer('id-1');
    await sent;
    expect(cart.getState()).toEqual([{ productId: 'SKU-PAN-YUCA', quantity: 1 }, { productId: 'SKU-QUESADILLA', quantity: 2 }]);
    expect(new Cart(sessionStorage, 'ana').getState()).toEqual(cart.getState());
  });

  test('an answer that arrives after signing out leaves no cart', async () => {
    let answer: (id: string) => void = () => undefined;
    const checkout = new Checkout(() => new Promise<string>((resolve) => (answer = resolve)), cart);
    const sent = checkout.submit(order());
    cart.add('SKU-CAFE');
    forgetCarts(sessionStorage);
    answer('id-1');
    await sent;
    expect(sessionStorage).toHaveLength(0);
  });

  test('without an answer it keeps the cart, does not repeat and does not forget the warning', async () => {
    const create = vi.fn().mockRejectedValue(new NetworkError('x'));
    const checkout = new Checkout(create, cart);
    expect(await checkout.submit(order())).toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect(cart.getState()).toHaveLength(1);
    checkout.open();
    expect(checkout.getState()).toEqual({ status: 'failed', reason: 'unknown' });
  });

  test('a definite refusal is forgotten when the screen opens again', async () => {
    const checkout = new Checkout(vi.fn().mockRejectedValue(new HttpError(409)), cart);
    await checkout.submit(order());
    expect(checkout.getState()).toEqual({ status: 'failed', reason: 'suspended' });
    checkout.open();
    expect(checkout.getState()).toEqual({ status: 'idle' });
  });

  test.each([
    [new NetworkError('x'), 'unknown'],
    [new TimeoutError('x'), 'unknown'],
    [new HttpError(500), 'unknown'],
    [new HttpError(504), 'unknown'],
    [new HttpError(408), 'unknown'],
    [new HttpError(400), 'invalid'],
    [new HttpError(409), 'suspended'],
    [new HttpError(429), 'not-created'],
    [new HttpError(403), 'not-created'],
    [new StoreUnavailableError('x', { cause: new NetworkError('x') }), 'store-unavailable'],
    [new SessionEndedError('x'), 'not-created'],
    [new CognitoError('InternalErrorException', '', 500), 'not-created'],
  ])('%s: %s', (error, reason) => {
    expect(failureOf(error)).toBe(reason);
  });
});
