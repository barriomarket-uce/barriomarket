import { describe, expect, test, vi } from 'vitest';
import { InvalidOrderError, type Order, parseOrder, parseOrderId, shortNumber } from './order';
import { mergeOrders, OrderList } from './order-list';
import { deliveryStep, isCancellableByCustomer, preparationText, statusView } from './order-status';
import { OrdersApi } from './orders-api';
import { aMenu, COFFEE, storeJson, YUCA } from '../shop/testing';
import { reorder } from './reorder';
import { anOrder, HOME_POINT, ORDER_ID, orderJson, STORE_POINT, TENANT_ID } from './testing';

describe('order', () => {
  test('is read from the answer of the API', () => {
    const order = parseOrder(orderJson({ status: 'REJECTED', rejectionReason: 'Se acabó el pan' }));
    expect(order).toMatchObject({ id: ORDER_ID, total: 160, deliveryFee: 90, rejectionReason: 'Se acabó el pan' });
    expect(order.cancellationReason).toBeUndefined();
    expect(Object.keys(order.dates)).toEqual(['createdAt']);
    expect(shortNumber(order.id)).toBe('#1a2b3c4d');
  });

  test.each([[null], [{}], [orderJson({ total: null })], [orderJson({ lines: null })]])('is refused when it is not one: %#', (value) => {
    expect(() => parseOrder(value)).toThrow(InvalidOrderError);
  });

  test('has its places, unless they are not on the map, and whether nobody could take it', () => {
    const dispatchFailure = { reason: 'NO_COURIER_AVAILABLE', offersMade: 2, failedAt: '2026-12-26T17:05:10Z' };
    expect(parseOrder(orderJson())).toMatchObject({ pickup: STORE_POINT, dropoff: HOME_POINT, dispatchFailed: false });
    expect(parseOrder(orderJson({ dispatchFailure })).dispatchFailed).toBe(true);
    for (const point of [null, {}, { lat: 91, lon: 0 }, { lat: 0, lon: 'x' }, { lat: NaN, lon: 0 }]) {
      expect(parseOrder(orderJson({ pickup: point, dropoff: point }))).toMatchObject({ id: ORDER_ID, pickup: undefined, dropoff: undefined });
    }
  });

  test('its id is checked before it is used in a path', () => {
    expect(parseOrderId(ORDER_ID.toUpperCase())).toBe(ORDER_ID);
    for (const text of [null, '', '7', `${ORDER_ID}/../x`, ` ${ORDER_ID}`]) expect(parseOrderId(text)).toBeUndefined();
  });
});

describe('status map', () => {
  test.each([
    ['CREATED', 'Pendiente', 'Esperando la confirmación del pago', 'waiting'],
    ['PAID', 'Pendiente', 'Esperando que la tienda acepte', 'waiting'],
    ['ACCEPTED', 'Preparando', undefined, 'active'],
    ['READY_FOR_PICKUP', 'Listo', undefined, 'active'],
    ['ASSIGNED', 'Listo', 'Repartidor asignado', 'active'],
    ['IN_TRANSIT', 'En camino', undefined, 'active'],
    ['DELIVERED', 'Entregado', undefined, 'final'],
    ['CANCELLED', 'Cancelado', undefined, 'final'],
    ['REJECTED', 'Rechazado', undefined, 'final'],
  ])('%s', (status, label, note, phase) => {
    expect(statusView(status)).toMatchObject({ label, phase, ...(note && { note }) });
    expect(statusView(status).note).toBe(note);
    expect(isCancellableByCustomer(status)).toBe(phase === 'waiting');
  });

  test.each([
    ['ACCEPTED', false, 0, 'La tienda está preparando tu pedido'],
    ['READY_FOR_PICKUP', false, 1, 'Buscando repartidor…'],
    ['READY_FOR_PICKUP', true, 1, 'No encontramos un repartidor para tu pedido. La tienda decidirá qué hacer con él.'],
    ['ASSIGNED', true, 1, 'Un repartidor va a la tienda'],
  ])('%s, without courier: %s', (status, dispatchFailed, step, text) => {
    expect(deliveryStep(status)).toBe(step);
    expect(preparationText({ status, dispatchFailed })).toBe(text);
  });

  test('PREPARING, which the read side does not give yet', () => {
    expect(statusView('PREPARING')).toMatchObject({ label: 'Preparando', phase: 'active' });
    expect(deliveryStep('PREPARING')).toBeUndefined();
  });

  test.each(['SOMETHING_NEW', 'constructor'])('%s, which this version does not know', (status) => {
    expect(statusView(status)).toMatchObject({ label: 'En proceso', phase: 'active' });
    expect(deliveryStep(status)).toBeUndefined();
  });
});

describe('API', () => {
  const answering = (response: () => Response) => {
    const request = vi.fn<(path: string, init?: { body?: string }) => Promise<Response>>(async () => response());
    return { request, api: new OrdersApi({ request }) };
  };

  test('creates with the shape of the contract', async () => {
    const { request, api } = answering(() => Response.json({ orderId: ORDER_ID, status: 'CREATED' }, { status: 201 }));
    const point = { lat: -0.18, lon: -78.47 };
    const lines = [{ productId: 'SKU-A', quantity: 3 }];
    expect(await api.create({ tenantId: TENANT_ID, lines, street: 'Calle', reference: '', dropoff: point }, 'key-1')).toBe(ORDER_ID);
    expect(request.mock.calls[0]?.[1]).toMatchObject({ headers: { 'Idempotency-Key': 'key-1', 'Content-Type': 'application/json' } });
    // Neither a price nor a place: the server takes them from the catalog
    expect(JSON.parse(request.mock.calls[0]?.[1]?.body ?? '')).toEqual({
      tenantId: TENANT_ID,
      lines: [{ productId: 'SKU-A', quantity: 3 }],
      deliveryAddress: { street: 'Calle', ...point },
    });
  });

  test('an order whose answer cannot be read exists all the same', async () => {
    const { api } = answering(() => new Response('<html>', { status: 201 }));
    const point = { lat: 0, lon: 0 };
    expect(await api.create({ tenantId: TENANT_ID, lines: [], street: '', reference: '', dropoff: point }, 'key-1')).toBeUndefined();
  });

  test('gives the cursor back as it came', async () => {
    const { request, api } = answering(() => Response.json({ items: [orderJson()], nextCursor: null }));
    expect(await api.list({ cursor: 'a+b/=&c' })).toEqual({ orders: [expect.objectContaining({ id: ORDER_ID })], nextCursor: undefined });
    expect(new URL(request.mock.calls[0]?.[0] ?? '', 'http://x').searchParams.get('cursor')).toBe('a+b/=&c');
  });
});

test('the store: filters, and one address per action', async () => {
  const request = vi.fn<(path: string, init?: { body?: string }) => Promise<Response>>(async () => Response.json({ items: [] }));
  const api = new OrdersApi({ request });
  await api.list({ status: 'PAID', from: new Date('2026-12-26T05:00:00Z'), limit: 100 });
  await api.list();
  request.mockImplementation(async () => new Response(null, { status: 204 }));
  await api.confirmPayment(ORDER_ID);
  await api.accept(ORDER_ID);
  await api.markReady(ORDER_ID);
  await api.reject(ORDER_ID, 'Mucha demanda');
  const order = `/api/v1/orders/${ORDER_ID}`;
  expect(request.mock.calls.map(([path, init]) => [path, init?.body])).toEqual([
    ['/api/v1/orders?status=PAID&from=2026-12-26T05%3A00%3A00.000Z&limit=100', undefined],
    ['/api/v1/orders', undefined],
    [`${order}/payment-confirmation`, undefined],
    [`${order}/acceptance`, undefined],
    [`${order}/ready`, undefined],
    [`${order}/rejection`, '{"reason":"Mucha demanda"}'],
  ]);
});

describe('list', () => {
  const at = (minute: number, changes: Partial<Order> = {}) =>
    anOrder({ id: `order-${minute}`, dates: { createdAt: new Date(2026, 11, 26, 10, minute) }, ...changes });
  const ids = (list: OrderList) => list.getState().orders.map(({ id }) => id);

  test('an order that is in two pages appears once, with its newest version', () => {
    const merged = mergeOrders([at(3), at(2, { version: 2 })], [at(2, { version: 1 }), at(1)]);
    expect(merged.map(({ id, version }) => [id, version])).toEqual([['order-3', 0], ['order-2', 2], ['order-1', 0]]);
  });

  test('adds pages, and a refresh keeps them and puts the new orders first', async () => {
    const pages = vi.fn<(cursor?: string) => Promise<{ orders: Order[]; nextCursor?: string }>>();
    const list = new OrderList(pages);
    pages.mockResolvedValueOnce({ orders: [at(3), at(2)], nextCursor: 'c1' });
    await list.refresh();
    pages.mockResolvedValueOnce({ orders: [at(2), at(1)] });
    await list.more();
    expect(pages).toHaveBeenLastCalledWith('c1');
    expect(ids(list)).toEqual(['order-3', 'order-2', 'order-1']);
    pages.mockResolvedValueOnce({ orders: [at(4), at(3)], nextCursor: 'c2' });
    await list.refresh();
    expect(ids(list)).toEqual(['order-4', 'order-3', 'order-2', 'order-1']);
    expect(list.getState().nextCursor).toBeUndefined();
    pages.mockResolvedValueOnce({ orders: [at(40), at(39)], nextCursor: 'c3' });
    await list.refresh();
    expect(ids(list)).toEqual(['order-40', 'order-39']);
    expect(list.getState().nextCursor).toBe('c3');
  });

  test('starting again drops what no longer matches, and takes the orders read somewhere else', async () => {
    const pages = vi.fn<(cursor?: string) => Promise<{ orders: Order[]; nextCursor?: string }>>();
    const list = new OrderList(pages);
    pages.mockResolvedValueOnce({ orders: [at(3), at(2)], nextCursor: 'c1' }).mockResolvedValueOnce({ orders: [at(1)] });
    await list.refresh();
    await list.more();
    list.apply(at(2, { status: 'PAID', version: 1 }));
    list.apply(at(9));
    expect(list.getState().orders.map(({ status }) => status)).toEqual(['CREATED', 'PAID', 'CREATED']);
    // The read side of this page is behind what was already read
    pages.mockResolvedValueOnce({ orders: [at(4), at(2)], nextCursor: 'c2' });
    await list.reload();
    expect(ids(list)).toEqual(['order-4', 'order-2']);
    expect(list.getState()).toMatchObject({ nextCursor: 'c2', orders: [{ status: 'CREATED' }, { status: 'PAID' }] });
  });

  test('a failure keeps what is shown', async () => {
    const pages = vi.fn().mockRejectedValueOnce(new Error('x'));
    const list = new OrderList(pages);
    await list.refresh();
    expect(list.getState()).toMatchObject({ status: 'failed', stale: true });
    pages.mockResolvedValueOnce({ orders: [at(1)], nextCursor: 'c' }).mockRejectedValueOnce(new Error('x'));
    await list.refresh();
    await list.more();
    expect(list.getState()).toMatchObject({ status: 'ready', stale: true, nextCursor: 'c' });
    expect(ids(list)).toEqual(['order-1']);
  });
});

test('an order without a store that can be read is an order all the same', () => {
  expect(parseOrder(orderJson({ tenantId: TENANT_ID.toUpperCase() })).tenantId).toBe(TENANT_ID);
  for (const tenantId of [null, undefined, 'la-espiga', 7]) expect(parseOrder(orderJson({ tenantId })).tenantId).toBeUndefined();
});

test('repeating an order takes what the store can sell now', () => {
  const line = { productId: 'SKU-CAFE', name: 'Café pasado', quantity: 30, unitPrice: 90 };
  const gone = { productId: 'SKU-OLD', name: 'Pan de ayer', quantity: 1, unitPrice: 10 };
  const soldOut = { productId: 'SKU-PAN-YUCA', name: 'Pan de yuca', quantity: 1, unitPrice: 35 };
  const menu = aMenu(storeJson(), [COFFEE, { ...YUCA, available: false }]);
  expect(reorder(anOrder({ lines: [line, gone, soldOut, gone] }), menu)).toEqual({
    lines: [{ productId: 'SKU-CAFE', quantity: 20 }],
    missing: ['Pan de ayer', 'Pan de yuca'],
  });
});
