import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpError } from '../api/errors';
import type { OrderMapProps } from '../map/order-map';
import { HOME_POINT, ORDER_ID, orderJson, STORE_POINT, TENANT_ID } from '../orders/testing';
import { COFFEE, EL_VECINO, menuJson, MILK, storeJson, YUCA } from '../shop/testing';
import { ended, position, TICKET } from '../tracking/testing';
import { CartScreen } from './cart-screen';
import { CheckoutScreen } from './checkout-screen';
import { CustomerProvider } from './customer';
import { OrderScreen } from './order-screen';
import { OrdersScreen } from './orders-screen';
import { StoreScreen } from './store-screen';
import { StoresScreen } from './stores-screen';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const request = vi.fn<(path: string, init?: { method?: string; body?: string }) => Promise<Response>>();
const api = { request, webSocketUrl: (path: string) => `ws://server.example${path}` };
vi.mock('../session/app-session', () => ({
  useApi: () => api,
  useSession: () => ({ session: {}, state: { status: 'signed-in', user: { username: 'ana', roles: ['CUSTOMER'] } } }),
}));

// jsdom draws nothing. What the map gets is what counts here
const map = vi.fn<(props: OrderMapProps) => void>();
vi.mock('../map/lazy-map', () => ({
  LazyMap: (props: OrderMapProps) => {
    map(props);
    return <div role="img" aria-label={props.label} />;
  },
  MapAttribution: () => null,
}));

const open = (element: React.ReactNode) => render(<CustomerProvider>{element}</CustomerProvider>);
const ESPIGA = { slug: 'la-espiga', tenantId: TENANT_ID };
const VECINO = { slug: EL_VECINO.slug, tenantId: EL_VECINO.tenantId };
const fillCartOf = (store: typeof ESPIGA, ...lines: [string, number][]) =>
  sessionStorage.setItem('bm.cart.ana', JSON.stringify({ store, lines: lines.map(([productId, quantity]) => ({ productId, quantity })) }));
const fillCart = (...lines: [string, number][]) => fillCartOf(ESPIGA, ...lines);
const cartStored = () => sessionStorage.getItem('bm.cart.ana');

/** What the catalog answers now. A test changes it, or makes it fail */
let catalog: { stores: () => unknown; menus: Record<string, () => unknown> };
/** What is left in La Espiga, by SKU. Without it, inventory-service does not answer */
let left: Record<string, number | undefined> | undefined;
const down = () => {
  throw new HttpError(503);
};
function answerCatalog(path: string): Response | undefined {
  if (path.startsWith('/api/v1/inventory/')) {
    if (!left) throw new HttpError(503);
    return Response.json({ items: Object.entries(left).map(([sku, unitsLeft]) => ({ sku, unitsLeft })) });
  }
  if (path === '/api/v1/stores') return Response.json(catalog.stores());
  const slug = /^\/api\/v1\/stores\/([^/]+)\/menu$/.exec(path)?.[1];
  if (!slug) return undefined;
  const menu = catalog.menus[slug];
  if (!menu) throw new HttpError(404);
  return Response.json(menu());
}
/** The catalog, and something else for the other paths */
const answer = (rest: (path: string, init?: { method?: string; body?: string }) => Response | Promise<Response>) =>
  request.mockImplementation(async (path, init) => answerCatalog(path) ?? rest(path, init));

/** The WebSockets that the screens open */
const sockets: FakeWebSocket[] = [];
class FakeWebSocket {
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  close = vi.fn();
  constructor(readonly url: string, readonly protocols: string[]) {
    sockets.push(this);
  }
}
/** Answers the order of the moment, a ticket and the saved route */
const serve = (order: () => Record<string, unknown>, points: unknown[] = []) =>
  answer((path) => {
    if (path.endsWith('/tickets')) return Response.json({ ticket: TICKET }, { status: 201 });
    if (path.includes('/track')) return Response.json({ points, nextAfter: null });
    return Response.json(orderJson(order()));
  });
const answerCheckout = (order: () => Response) => answer(order);
const sentOrders = () =>
  request.mock.calls.filter(([path]) => path === '/api/v1/orders').map(([, init]) => init as { headers: Record<string, string>; body: string });
const pay = () => screen.findByRole('button', { name: /^Hacer pedido · / });
const asked = (part: string) => request.mock.calls.filter(([path]) => path.includes(part)).length;
const live = () => document.querySelector('[aria-live="polite"]')?.textContent;
const next = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  map.mockReset();
  sockets.length = 0;
  left = undefined;
  vi.stubGlobal('WebSocket', FakeWebSocket);
  catalog = {
    stores: () => ({ items: [storeJson(), storeJson(EL_VECINO)] }),
    menus: { 'la-espiga': () => menuJson(), 'el-vecino': () => menuJson(storeJson(EL_VECINO), [MILK]) },
  };
  request.mockReset();
  answer(() => Response.error());
  router.replace.mockReset();
  router.push.mockReset();
});

test('the store adds to the cart from the menu and from the sheet', async () => {
  open(<StoreScreen slug="la-espiga" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Agregar Pan de yuca' }));
  expect(screen.getByRole('heading', { level: 1, name: 'Panadería La Espiga' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: /^Café pasado/ }));
  const sheet = within(screen.getByRole('dialog', { name: 'Café pasado' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Uno más de Café pasado' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Agregar · $2,00' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: '3Ver carrito$2,35' })).toHaveAttribute('href', '/cliente/carrito');
  expect(screen.getByRole('link', { name: 'Ir a pagar · $3,25' })).toBeInTheDocument();
  // The menu and the cart are of the same store: one request
  expect(asked('/menu')).toBe(1);
});

test('the cart edits, removes and undoes', async () => {
  fillCart(['SKU-PAN-YUCA', 1], ['SKU-CAFE', 20]);
  open(<CartScreen />);
  expect(await screen.findByRole('button', { name: 'Uno más de Café pasado' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Quitar Pan de yuca' }));
  expect(screen.queryByText('Pan de yuca')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Deshacer' }));
  expect(screen.getByText('Pan de yuca')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Vaciar' }));
  expect(screen.getByRole('heading', { name: 'Tu carrito está vacío' })).toBeVisible();
});

test('the checkout goes to pay the order that was created', async () => {
  fillCart(['SKU-CAFE', 1]);
  answerCheckout(() => Response.json({ orderId: ORDER_ID }, { status: 201 }));
  open(<CheckoutScreen />);
  await userEvent.click(await screen.findByRole('button', { name: 'Hacer pedido · $1,90' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/cliente/pago?id=${ORDER_ID}`));
  expect(sessionStorage.getItem('bm.cart.ana')).toBeNull();
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/api/v1/stores/la-espiga/menu',
    `/api/v1/inventory/stores/${TENANT_ID}/availability`,
    '/api/v1/orders',
  ]);
  expect(JSON.parse(String(request.mock.calls[2]?.[1]?.body))).toMatchObject({ tenantId: TENANT_ID, lines: [{ productId: 'SKU-CAFE', quantity: 1 }] });
});

test('without the catalog no order is sent, the cart stays and it can be tried again', async () => {
  fillCart(['SKU-CAFE', 1]);
  const before = cartStored();
  answerCheckout(() => Response.json({ orderId: ORDER_ID }, { status: 201 }));
  const works = catalog.menus['la-espiga'] as () => unknown;
  catalog.menus['la-espiga'] = down;
  open(<CheckoutScreen />);
  expect(await screen.findByText(/No pudimos consultar los precios. Tus productos siguen guardados./)).toBeVisible();
  expect(screen.getByText('1 producto')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Hacer pedido' })).toBeDisabled();
  expect(cartStored()).toBe(before);

  catalog.menus['la-espiga'] = works;
  await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(asked('/api/v1/orders')).toBe(0);
  await userEvent.click(await pay());
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/cliente/pago?id=${ORDER_ID}`));
});

test.each([
  [409, 'STORE_SUSPENDED', {}, 'La tienda no está recibiendo pedidos en este momento. Tu carrito sigue aquí.'],
  [409, 'STORE_CLOSED', {}, 'La tienda está cerrada en este momento. Tu carrito sigue aquí.'],
  [409, 'STORE_CLOSED', { opensAt: '2026-12-31T16:00:00Z' }, 'La tienda está cerrada. Abre el 31 dic a las 11:00. Tu carrito sigue aquí.'],
  [409, 'PRODUCTS_UNAVAILABLE', { soldOutProducts: ['SKU-CAFE'] }, 'La tienda ya no tiene: Café pasado. Quítalo del carrito y vuelve a intentar.'],
  [400, 'INVALID_REQUEST', {}, 'No pudimos crear tu pedido. Revisa los datos y vuelve a intentar.'],
  [503, 'CATALOG_UNAVAILABLE', {}, 'No pudimos confirmar los precios. Tu pedido no se creó y tu carrito sigue aquí. Vuelve a intentar en unos segundos.'],
  [409, 'INSUFFICIENT_STOCK', { shortages: [{ productId: 'SKU-CAFE', requested: 5, available: 3 }] }, 'Solo quedan 3 de Café pasado y pediste 5. Cambia tu carrito y vuelve a intentar.'],
  [409, 'INSUFFICIENT_STOCK', { shortages: [{ productId: 'SKU-CAFE', requested: 2, available: 1 }, { productId: 'SKU-PAN-YUCA', requested: 1, available: 0 }] }, 'Solo queda 1 de Café pasado y pediste 2. Se agotó Pan de yuca. Cambia tu carrito y vuelve a intentar.'],
  [409, 'INSUFFICIENT_STOCK', { shortages: [{ productId: 'SKU-NEW', requested: 5, available: 3 }] }, 'La tienda no tiene suficientes unidades de alguno de tus productos. Cambia las cantidades y vuelve a intentar.'],
  [503, 'INVENTORY_UNAVAILABLE', {}, 'No pudimos confirmar si hay unidades. Tu pedido no se creó y tu carrito sigue aquí. Vuelve a intentar en unos segundos.'],
  [503, undefined, {}, 'No sabemos si tu pedido llegó. Puedes volver a intentar: no se creará dos veces.'],
])('a %i %s at the checkout keeps the cart and explains', async (status, code, more, message) => {
  // The day before the store opens again
  vi.useFakeTimers({ now: new Date('2026-12-30T15:00:00Z'), toFake: ['Date'] });
  fillCart(['SKU-CAFE', 1]);
  answerCheckout(() => {
    throw new HttpError(status, undefined, undefined, { code, ...more });
  });
  open(<CheckoutScreen />);
  await userEvent.click(await pay());
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  expect(screen.queryAllByRole('link', { name: 'Ver mis pedidos' })).toHaveLength(code ? 0 : 1);
  expect(screen.queryAllByRole('link', { name: 'Ir al carrito' })).toHaveLength(code === 'INSUFFICIENT_STOCK' ? 1 : 0);
  expect(sessionStorage.getItem('bm.cart.ana')).toContain('SKU-CAFE');
  expect(asked('/api/v1/orders')).toBe(1);
});

test('after an unknown result: a reload keeps the address and the key, and another content warns about two orders', async () => {
  fillCart(['SKU-CAFE', 1]);
  answerCheckout(() => {
    throw new HttpError(504);
  });
  const { unmount } = open(<CheckoutScreen />);
  await userEvent.click(screen.getAllByRole('radio', { name: /Oficina/ })[0] as HTMLElement);
  await userEvent.type(screen.getByRole('textbox', { name: 'Referencia (opcional)' }), 'Portón');
  await userEvent.click(await pay());
  unmount();

  open(<CheckoutScreen />);
  expect(screen.getByRole('radio', { name: /Oficina/ })).toBeChecked();
  expect(screen.getByRole('textbox', { name: 'Referencia (opcional)' })).toHaveValue('Portón');
  expect(screen.getByRole('alert')).toHaveTextContent('Puedes volver a intentar: no se creará dos veces.');
  await userEvent.click(screen.getByRole('button', { name: 'Volver a intentar' }));

  await userEvent.type(screen.getByRole('textbox', { name: 'Referencia (opcional)' }), ' azul');
  expect(screen.getByRole('alert')).toHaveTextContent('No sabemos si tu pedido anterior llegó. Revísalo en Pedidos: si haces este, podrían ser dos.');
  expect(screen.getByRole('link', { name: 'Ver mis pedidos' })).toBeInTheDocument();
  answerCheckout(() => Response.json({ orderId: ORDER_ID }, { status: 201 }));
  await userEvent.click(await pay());
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/cliente/pedidos'));

  const sent = sentOrders();
  const keys = sent.map(({ headers }) => headers['Idempotency-Key']);
  expect(sent[1]?.body).toBe(sent[0]?.body);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});

test('an order follows its delivery on the map, and each change is announced once', async () => {
  vi.useFakeTimers();
  let order: Record<string, unknown> = { status: 'READY_FOR_PICKUP', orderVersion: 3 };
  serve(() => order);
  open(<OrderScreen id={ORDER_ID} />);
  await next(0);
  expect(screen.getByText('Buscando repartidor…')).toBeVisible();
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Preparado');
  expect(screen.queryByRole('button', { name: /Cancelar/ })).not.toBeInTheDocument();
  expect(live()).toBe('');

  order = { ...order, dispatchFailure: { reason: 'NO_COURIER_AVAILABLE' } };
  await next(5_000);
  expect(screen.getByText('No encontramos un repartidor para tu pedido. La tienda decidirá qué hacer con él.')).toBeVisible();
  order = { status: 'ASSIGNED', orderVersion: 3 };
  await next(5_000);
  expect(screen.getByText('Un repartidor va a la tienda')).toBeVisible();
  expect(live()).toBe('Tu pedido cambió: Listo. Repartidor asignado');
  // Nothing of the courier before the order is on its way
  expect(asked('/tracking/')).toBe(0);

  order = { status: 'IN_TRANSIT', orderVersion: 5 };
  await next(5_000);
  expect(live()).toBe('Tu pedido cambió: En camino');
  expect(screen.getByText('Esperando la ubicación del repartidor')).toBeVisible();
  expect(sockets).toHaveLength(1);
  expect(sockets[0]).toMatchObject({ url: 'ws://server.example/ws/v1/tracking', protocols: ['bm.tracking.v1', TICKET] });
  const ts = Date.parse('2026-12-26T17:43:05Z');
  act(() => {
    sockets[0]?.onopen?.();
    sockets[0]?.onmessage?.({ data: position(ts, STORE_POINT) });
  });
  expect(screen.getByText('A 540 m en línea recta')).toBeVisible();
  expect(screen.getByText('12:43:05')).toBeVisible();
  // It is not a live region, and nothing else changed
  expect(live()).toBe('Tu pedido cambió: En camino');
  expect(map).toHaveBeenLastCalledWith(
    expect.objectContaining({ store: STORE_POINT, destination: HOME_POINT, points: [{ ...STORE_POINT, ts }], isStale: false }),
  );

  act(() => sockets[0]?.onclose?.({ code: 1006 }));
  expect(screen.getByText('Actualizando…')).toBeVisible();
  expect(map).toHaveBeenLastCalledWith(expect.objectContaining({ isStale: true }));

  await next(1_000);
  order = { status: 'DELIVERED', orderVersion: 7, deliveredAt: '2026-12-26T17:43:00Z' };
  act(() => sockets.at(-1)?.onmessage?.({ data: ended }));
  expect(screen.getByText('Confirmando la entrega…')).toBeVisible();
  // Without waiting for the next read of every 5 s
  await next(1_000);
  expect(live()).toBe('Tu pedido cambió: Entregado');
  expect(screen.getByRole('heading', { name: 'Qué pasó' })).toBeVisible();
  const calls = request.mock.calls.length;
  await next(60_000);
  expect(request.mock.calls.length).toBeLessThanOrEqual(calls + 1);
  expect(sockets.at(-1)?.close).toHaveBeenCalled();
});

test('a cancellation that nobody confirms: it is read, offered again, and the order says when it was stored', async () => {
  vi.useFakeTimers();
  let order: Record<string, unknown> = { status: 'PAID', orderVersion: 1 };
  serve(() => order);
  const works = request.getMockImplementation();
  const cancellations = () => request.mock.calls.filter(([path]) => path.endsWith('/cancellation')).length;
  request.mockImplementation((path, init) => {
    if (path.endsWith('/cancellation')) throw new HttpError(503, 2_000, 'Not confirmed');
    return works?.(path, init) ?? Promise.reject(new HttpError(404));
  });
  open(<OrderScreen id={ORDER_ID} />);
  await next(0);
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Cancelar pedido' }));
  await next(5_100);
  expect(dialog.getByRole('alert')).toHaveTextContent('No tuvimos confirmación y tu pedido sigue activo. Vuelve a cancelarlo para completar la cancelación.');
  expect(dialog.getByRole('button', { name: 'Cancelar pedido' })).toBeEnabled();

  // It was stored later: the normal read of the screen shows it, and nobody says that the store accepted it
  order = { status: 'CANCELLED', orderVersion: 2, cancelledAt: '2026-12-26T17:09:00Z' };
  await next(5_000);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByText(/La tienda ya aceptó/)).not.toBeInTheDocument();
  expect(live()).toContain('Tu pedido cambió: Cancelado');
  expect(cancellations()).toBe(1);
});

test('a status that this version does not know keeps the detail', async () => {
  serve(() => ({ status: 'SOMETHING_NEW' }));
  open(<OrderScreen id={ORDER_ID} />);
  expect(await screen.findByText('En proceso')).toBeVisible();
  expect(map).not.toHaveBeenCalled();
});

test('the detail of an order in transit goes back to the map, and closes the connection', async () => {
  serve(() => ({ status: 'IN_TRANSIT' }));
  const { rerender } = open(<OrderScreen id={ORDER_ID} />);
  expect(await screen.findByRole('link', { name: 'Ver detalle del pedido' })).toHaveAttribute('href', `/cliente/pedido?id=${ORDER_ID}&vista=detalle`);
  await waitFor(() => expect(sockets).toHaveLength(1));
  rerender(<CustomerProvider><OrderScreen id={ORDER_ID} detail /></CustomerProvider>);
  expect(screen.getByRole('heading', { name: 'Qué pasó' })).toBeVisible();
  expect(sockets[0]?.close).toHaveBeenCalled();
  expect(screen.getByRole('link', { name: 'Volver' })).toHaveAttribute('href', `/cliente/pedido?id=${ORDER_ID}`);
  // 2 × $0,35
  expect(screen.getByText('$0,70')).toBeVisible();
});

test('a delivered order shows its route, or nothing when there is none', async () => {
  const delivered = { status: 'DELIVERED', deliveredAt: '2026-12-26T17:43:00Z' };
  serve(() => delivered, [{ ...STORE_POINT, ts: 1 }, { ...HOME_POINT, ts: 2 }]);
  const { unmount } = open(<OrderScreen id={ORDER_ID} />);
  expect(await screen.findByRole('img', { name: 'Mapa con el recorrido de la entrega' })).toBeInTheDocument();
  expect(map).toHaveBeenLastCalledWith(expect.objectContaining({ isStatic: true, points: [{ ...STORE_POINT, ts: 1 }, { ...HOME_POINT, ts: 2 }] }));
  expect(sockets).toHaveLength(0);
  unmount();

  for (const fails of [false, true]) {
    map.mockReset();
    serve(() => delivered);
    const answer = request.getMockImplementation();
    request.mockImplementation(async (path, init) => {
      if (fails && path.includes('/track')) throw new HttpError(503);
      return (await answer?.(path, init)) ?? Response.error();
    });
    const { unmount: leave } = open(<OrderScreen id={ORDER_ID} />);
    expect(await screen.findByRole('heading', { name: 'Qué pasó' })).toBeVisible();
    expect(map).not.toHaveBeenCalled();
    leave();
  }
});

test('the history separates what is in progress, and repeating tells what is gone', async () => {
  const line = { productId: 'SKU-CAFE', name: 'Café pasado', quantity: 2, unitPrice: '1.00' };
  const gone = { productId: 'SKU-OLD', name: 'Pan de ayer', quantity: 1, unitPrice: '0.10' };
  answer(() =>
    Response.json({
      items: [
        orderJson({ status: 'PAID' }),
        orderJson({ orderId: ORDER_ID.replace('1a2b', 'ffff'), status: 'DELIVERED', lines: [line, gone] }),
      ],
      nextCursor: 'c1',
    }),
  );
  open(<OrdersScreen />);
  expect(within(await screen.findByRole('region', { name: 'En curso' })).getByText('#1a2b3c4d · 2 productos')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Ver más' })).toBeEnabled();
  await userEvent.click(within(screen.getByRole('region', { name: 'Anteriores' })).getByRole('button', { name: 'Repetir' }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith('/cliente/carrito'));
  expect(sessionStorage.getItem('bm.cart.ana')).toBe(JSON.stringify({ store: ESPIGA, lines: [{ productId: 'SKU-CAFE', quantity: 2 }] }));
});

test('a history that cannot be read offers another try, and an empty one, the store', async () => {
  answer(down);
  open(<OrdersScreen />);
  const retry = await screen.findByRole('button', { name: 'Reintentar' });
  answer(() => Response.json({ items: [], nextCursor: null }));
  await userEvent.click(retry);
  expect(await screen.findByRole('heading', { name: 'Aún no tienes pedidos' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Explorar tiendas' })).toHaveAttribute('href', '/cliente');
});

// The menu can say anything when the user repeats an order that may have arrived
test.each([
  ['the catalog does not answer', down, '1 producto'],
  ['the store closed', () => menuJson(storeJson({ open: false })), 'La tienda está cerrada. Tu carrito sigue aquí.'],
  ['a product is sold out', () => menuJson(storeJson(), [YUCA, { ...COFFEE, available: false }]), /La tienda no tiene ahora: Café pasado\./],
  ['a product is gone', () => menuJson(storeJson(), [YUCA]), /La tienda no tiene ahora: Un producto que la tienda ya no vende\./],
  ['the store is gone', undefined, /Esta tienda ya no está disponible/],
])('after an unknown result, "Volver a intentar" sends exactly the same when %s', async (_, menu, said) => {
  fillCart(['SKU-CAFE', 1]);
  answerCheckout(() => {
    throw new HttpError(504);
  });
  const { unmount } = open(<CheckoutScreen />);
  await userEvent.click(await pay());
  unmount();

  if (menu) catalog.menus['la-espiga'] = menu;
  else delete catalog.menus['la-espiga'];
  answerCheckout(() => Response.json({ orderId: ORDER_ID }, { status: 201 }));
  // The way to the checkout is open too
  const cart = open(<CartScreen />);
  expect(await screen.findByRole('link', { name: 'Revisar tu pedido' })).toHaveAttribute('href', '/cliente/confirmar');
  cart.unmount();

  open(<CheckoutScreen />);
  expect(await screen.findByText(said, { exact: false })).toBeVisible();
  const retry = screen.getByRole('button', { name: 'Volver a intentar' });
  expect(retry).toBeEnabled();
  await userEvent.click(retry);
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/cliente/pago?id=${ORDER_ID}`));
  const [first, second] = sentOrders();
  expect(second?.body).toBe(first?.body);
  expect(second?.headers['Idempotency-Key']).toBe(first?.headers['Idempotency-Key']);
});

test('with the menu already read, a new order waits for the store to open and for the product to come back', async () => {
  fillCart(['SKU-CAFE', 1], ['SKU-PAN-YUCA', 1]);
  catalog.menus['la-espiga'] = () => menuJson(storeJson(), [YUCA, { ...COFFEE, available: false }]);
  open(<CheckoutScreen />);
  expect(await screen.findByText('No disponible')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Hacer pedido' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Ir al carrito' })).toHaveAttribute('href', '/cliente/carrito');
  expect(screen.queryByText('Total')).not.toBeInTheDocument();
});

test('when the store answers that it cannot, the menu is read again and the cart says why', async () => {
  fillCart(['SKU-CAFE', 1]);
  answerCheckout(() => {
    catalog.menus['la-espiga'] = () => menuJson(storeJson(), [YUCA, { ...COFFEE, available: false }]);
    throw new HttpError(409, undefined, undefined, { code: 'PRODUCTS_UNAVAILABLE', soldOutProducts: ['SKU-CAFE'] });
  });
  open(<CheckoutScreen />);
  await userEvent.click(await pay());
  expect(await screen.findByText(/La tienda no tiene ahora: Café pasado\./)).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Hacer pedido' })).toBeDisabled();
  expect(cartStored()).toContain('SKU-CAFE');
});

test('the cart marks what cannot be bought, and is paid once it is taken out', async () => {
  fillCart(['SKU-PAN-YUCA', 2], ['SKU-CAFE', 1], ['SKU-OLD', 1]);
  catalog.menus['la-espiga'] = () => menuJson(storeJson(), [YUCA, { ...COFFEE, available: false }]);
  open(<CartScreen />);
  expect(await screen.findByText('Agotado')).toBeVisible();
  expect(screen.getByText('La tienda ya no lo vende')).toBeVisible();
  expect(screen.queryByText(/SKU-/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ir a pagar' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Quitar Café pasado' }));
  await userEvent.click(screen.getByRole('button', { name: 'Quitar Un producto que la tienda ya no vende' }));
  expect(screen.getByRole('link', { name: 'Ir a pagar · $1,60' })).toHaveAttribute('href', '/cliente/confirmar');
});

test('a closed store keeps the cart, and cannot be paid until it opens', async () => {
  fillCart(['SKU-CAFE', 1]);
  const before = cartStored();
  const works = catalog.menus['la-espiga'] as () => unknown;
  catalog.menus['la-espiga'] = () => menuJson(storeJson({ open: false }));
  open(<CartScreen />);
  expect(await screen.findByText(/La tienda está cerrada\. Tu carrito sigue aquí\./)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Ir a pagar' })).toBeDisabled();
  expect(cartStored()).toBe(before);
  catalog.menus['la-espiga'] = works;
  await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
  expect(await screen.findByRole('link', { name: 'Ir a pagar · $1,90' })).toBeVisible();
});

test('without the catalog the cart is not lost', async () => {
  fillCart(['SKU-CAFE', 1]);
  const before = cartStored();
  const works = catalog.menus['la-espiga'] as () => unknown;
  catalog.menus['la-espiga'] = down;
  open(<CartScreen />);
  expect(await screen.findByText('Tus productos siguen guardados.')).toBeVisible();
  expect(cartStored()).toBe(before);
  catalog.menus['la-espiga'] = works;
  await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByText('Café pasado')).toBeVisible();
});

test('the prices of the cart are read again when it opens, and when the user comes back after 30 s', async () => {
  vi.useFakeTimers();
  fillCart(['SKU-CAFE', 1]);
  const { rerender } = open(<StoreScreen slug="la-espiga" />);
  await next(0);
  catalog.menus['la-espiga'] = () => menuJson(storeJson(), [{ ...COFFEE, price: '1.50' }]);
  rerender(<CustomerProvider><CartScreen /></CustomerProvider>);
  await next(0);
  expect(screen.getByRole('link', { name: 'Ir a pagar · $2,40' })).toBeVisible();
  expect(asked('/menu')).toBe(2);
  const comeBack = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await comeBack();
  await next(600_000);
  expect(asked('/menu')).toBe(2);
  await comeBack();
  expect(asked('/menu')).toBe(3);
});

test('the stores go from open to closed, with what is known of each one', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-30T15:00:00Z'), toFake: ['Date', 'setInterval', 'clearInterval'] });
  const cuchara = { slug: 'la-cuchara', tenantId: 'e9fad6d5-9f32-41c7-8c14-1e9bfb309843', name: 'Almuerzos La Cuchara', neighbourhood: null, deliveryFee: '1.50' };
  catalog.stores = () => ({ items: [storeJson({ ...cuchara, open: false, opensAt: '2026-12-30T16:00:00Z' }), storeJson()] });
  open(<StoresScreen />);
  const [first, second] = await screen.findAllByRole('listitem');
  expect(first).toHaveTextContent('Panadería La EspigaBatán Alto · envío $0,90Abierto');
  expect(within(first as HTMLElement).getByRole('link')).toHaveAttribute('href', '/cliente/tienda?tienda=la-espiga');
  expect(second).toHaveTextContent('Almuerzos La Cucharaenvío $1,50Cerrado · abre a las 11:00');
});

test('the list of stores can fail, be empty and be tried again', async () => {
  const works = catalog.stores;
  catalog.stores = down;
  open(<StoresScreen />);
  expect(await screen.findByRole('heading', { name: 'No pudimos cargar las tiendas' })).toBeVisible();
  catalog.stores = () => ({ items: [] });
  await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('heading', { name: 'Aún no hay tiendas en tu zona' })).toBeVisible();
  catalog.stores = works;
});

test('a store that does not exist, or that cannot be read, says it', async () => {
  const { unmount } = open(<StoreScreen slug="no-existe" />);
  expect(await screen.findByRole('heading', { name: 'No encontramos esta tienda' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Explorar tiendas' })).toHaveAttribute('href', '/cliente');
  unmount();
  const works = catalog.menus['la-espiga'] as () => unknown;
  catalog.menus['la-espiga'] = down;
  open(<StoreScreen slug="la-espiga" />);
  expect(await screen.findByRole('heading', { name: 'No pudimos cargar la tienda' })).toBeVisible();
  catalog.menus['la-espiga'] = works;
  await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('heading', { name: 'Panadería La Espiga' })).toBeVisible();
});

test('in a closed store, and with a sold-out product, everything is seen and nothing can be added', async () => {
  catalog.menus['la-espiga'] = () => menuJson(storeJson({ open: false }));
  const { unmount } = open(<StoreScreen slug="la-espiga" />);
  expect(await screen.findByText(/La tienda está cerrada\. Puedes ver el menú, pero no agregar productos\./)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Agregar Pan de yuca' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: /^Pan de yuca/ }));
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tienda cerrada' })).toBeDisabled();
  expect(within(screen.getByRole('dialog')).getByText('La tienda está cerrada.')).toBeVisible();
  unmount();

  catalog.menus['la-espiga'] = () => menuJson(storeJson(), [YUCA, { ...COFFEE, available: false }]);
  open(<StoreScreen slug="la-espiga" />);
  expect(await screen.findByRole('button', { name: 'Agregar Pan de yuca' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Agregar Café pasado' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: /^Café pasado.*Agotado/ }));
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Agotado' })).toBeDisabled();
  expect(within(screen.getByRole('dialog')).getByText('La tienda no tiene este producto ahora.')).toBeVisible();
});

const dialogText = () => screen.getByRole('dialog', { name: '¿Empezar un carrito nuevo?' }).querySelector('p')?.textContent;

test('a product of another store asks first, and nothing changes until it is confirmed', async () => {
  fillCart(['SKU-CAFE', 2]);
  const before = cartStored();
  open(<StoreScreen slug="el-vecino" />);
  await screen.findByRole('link', { name: /^2Ver carrito/ });
  await userEvent.click(await screen.findByRole('button', { name: /^Leche entera/ }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Uno más de Leche entera' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Agregar · $2,10' }));
  expect(dialogText()).toBe('Tu carrito tiene productos de Panadería La Espiga. Si agregas este, lo vaciaremos.');
  expect(cartStored()).toBe(before);
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(cartStored()).toBe(before);

  await userEvent.click(screen.getByRole('button', { name: 'Agregar Leche entera' }));
  await userEvent.click(screen.getByRole('button', { name: 'Vaciar y agregar' }));
  expect(cartStored()).toBe(JSON.stringify({ store: VECINO, lines: [{ productId: 'SKU-LECHE-ENTERA', quantity: 1 }] }));
  expect(screen.getByText('Agregado: Leche entera')).toBeInTheDocument();
});

test('without the name of the store of the cart, the question does not need it', async () => {
  fillCart(['SKU-CAFE', 2]);
  catalog.stores = down;
  catalog.menus['la-espiga'] = down;
  open(<StoreScreen slug="el-vecino" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Agregar Leche entera' }));
  expect(dialogText()).toBe('Tu carrito tiene productos de otra tienda. Si agregas este, lo vaciaremos.');
});

const history = (changes: Record<string, unknown> = {}) => {
  const line = { productId: 'SKU-LECHE-ENTERA', name: 'Leche entera', quantity: 1, unitPrice: '1.05' };
  answer(() => Response.json({ items: [orderJson({ status: 'DELIVERED', tenantId: VECINO.tenantId, lines: [line], ...changes })], nextCursor: null }));
};
const repeat = async () => userEvent.click(await screen.findByRole('button', { name: 'Repetir' }));

test.each([
  ['another store', () => fillCart(['SKU-CAFE', 2]), 'Tu carrito tiene productos de Panadería La Espiga. Si repites este pedido, lo vaciaremos.'],
  ['the same store', () => fillCartOf(VECINO, ['SKU-OTRO', 2]), 'Tu carrito ya tiene productos de esta tienda. Si repites este pedido, lo vaciaremos.'],
  [
    'a store without a name',
    () => fillCartOf({ slug: 'x', tenantId: 'e9fad6d5-9f32-41c7-8c14-1e9bfb309843' }, ['SKU-OTRO', 2]),
    'Tu carrito tiene productos de otra tienda. Si repites este pedido, lo vaciaremos.',
  ],
])('repeating an order with a cart of %s asks first', async (_, fill, text) => {
  fill();
  const before = cartStored();
  history();
  open(<OrdersScreen />);
  await repeat();
  await screen.findByRole('dialog');
  expect(dialogText()).toBe(text);
  expect(cartStored()).toBe(before);
  expect(router.push).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Vaciar y agregar' }));
  expect(cartStored()).toBe(JSON.stringify({ store: VECINO, lines: [{ productId: 'SKU-LECHE-ENTERA', quantity: 1 }] }));
  expect(router.push).toHaveBeenCalledExactlyOnceWith('/cliente/carrito');
});

test.each([
  ['the catalog does not answer', () => void (catalog.stores = down), 'No pudimos consultar la tienda. Vuelve a intentar.'],
  ['the menu does not answer', () => void (catalog.menus['el-vecino'] = down), 'No pudimos consultar la tienda. Vuelve a intentar.'],
  ['the store is not in the catalog', () => void (catalog.stores = () => ({ items: [storeJson()] })), 'La tienda de este pedido ya no está disponible.'],
  ['the store is gone meanwhile', () => void delete catalog.menus['el-vecino'], 'La tienda de este pedido ya no está disponible.'],
  ['the store is closed', () => void (catalog.menus['el-vecino'] = () => menuJson(storeJson({ ...EL_VECINO, open: false }), [MILK])), 'La tienda está cerrada.'],
  ['nothing is left', () => void (catalog.menus['el-vecino'] = () => menuJson(storeJson(EL_VECINO), [])), 'La tienda ya no tiene estos productos.'],
])('repeating an order when %s says it and leaves the cart as it is', async (_, change, text) => {
  fillCart(['SKU-CAFE', 2]);
  const before = cartStored();
  change();
  history();
  open(<OrdersScreen />);
  await repeat();
  expect(await screen.findByText(text)).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(cartStored()).toBe(before);
  expect(router.push).not.toHaveBeenCalled();
});

test('an order has the name of its store; first its space, and a neutral text only when nobody knows it', async () => {
  let respond: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => (respond = resolve));
  history();
  const usual = request.getMockImplementation();
  request.mockImplementation(async (path, init) => {
    if (path === '/api/v1/stores') await waiting;
    return (await usual?.(path, init)) ?? Response.error();
  });
  open(<OrdersScreen />);
  expect(await screen.findByText('Cargando la tienda')).toBeInTheDocument();
  expect(screen.queryByText('Tienda')).not.toBeInTheDocument();
  await act(async () => respond());
  expect(await screen.findByText('Minimarket El Vecino')).toBeVisible();
});

test.each([
  ['the catalog does not answer', down, VECINO.tenantId],
  ['its store is not in the catalog', () => ({ items: [storeJson()] }), VECINO.tenantId],
  ['it has no store', () => ({ items: [storeJson()] }), null],
])('the orders are there when %s, with a neutral name', async (_, stores, tenantId) => {
  catalog.stores = stores;
  history({ tenantId });
  const { unmount } = open(<OrdersScreen />);
  expect(await screen.findByText('Tienda')).toBeVisible();
  expect(screen.queryByText(/La Espiga|15af634e/)).not.toBeInTheDocument();
  unmount();

  for (const status of ['PAID', 'READY_FOR_PICKUP', 'DELIVERED']) {
    serve(() => ({ status, tenantId }));
    const { unmount: leave } = open(<OrderScreen id={ORDER_ID} />);
    expect(await screen.findByText('Tienda')).toBeVisible();
    // Without the store there is nowhere to go
    expect(screen.queryByRole('link', { name: /Tienda/ })).not.toBeInTheDocument();
    leave();
  }
});

test('the detail goes to the store of the order', async () => {
  serve(() => ({ status: 'DELIVERED', tenantId: VECINO.tenantId }));
  open(<OrderScreen id={ORDER_ID} />);
  expect(await screen.findByRole('link', { name: 'Minimarket El Vecino' })).toHaveAttribute('href', '/cliente/tienda?tienda=el-vecino');
});

describe('what is left of each product', () => {
  const add = (name: string) => screen.getByRole('button', { name: `Agregar ${name}` });
  const cartQuantity = () => JSON.parse(cartStored() ?? '{"lines":[]}').lines;

  test('the menu and the sheet say it, and nothing above it can be added', async () => {
    left = { 'SKU-PAN-YUCA': 0, 'SKU-CAFE': 2 };
    open(<StoreScreen slug="la-espiga" />);
    expect(await screen.findByText('Agotado')).toBeVisible();
    expect(screen.getByText('Quedan 2')).toBeVisible();
    expect(add('Pan de yuca')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /^Pan de yuca/ }));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Agotado' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));

    await userEvent.click(screen.getByRole('button', { name: /^Café pasado/ }));
    const sheet = within(screen.getByRole('dialog'));
    await userEvent.click(sheet.getByRole('button', { name: 'Uno más de Café pasado' }));
    expect(sheet.getByRole('button', { name: 'Uno más de Café pasado' })).toBeDisabled();
    await userEvent.click(sheet.getByRole('button', { name: 'Agregar · $2,00' }));
    await userEvent.click(add('Café pasado'));
    expect(screen.getByText('Solo quedan 2 de Café pasado')).toBeVisible();
    expect(cartQuantity()).toEqual([{ productId: 'SKU-CAFE', quantity: 2 }]);
  });

  test('a product without stock registered is sold out, and one with many says nothing', async () => {
    left = { 'SKU-CAFE': undefined };
    open(<StoreScreen slug="la-espiga" />);
    expect(await screen.findByText('Agotado')).toBeVisible();
    expect(screen.queryByText(/Quedan/)).not.toBeInTheDocument();
    expect(add('Café pasado')).toBeEnabled();
  });

  test('inventory-service does not answer: the menu is the one of always', async () => {
    open(<StoreScreen slug="la-espiga" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Agregar Pan de yuca' }));
    expect(asked('/availability')).toBeGreaterThan(0);
    expect(screen.queryByText(/Agotado|Queda/)).not.toBeInTheDocument();
    expect(cartQuantity()).toEqual([{ productId: 'SKU-PAN-YUCA', quantity: 1 }]);
  });

  test('the cart warns, lets take units out, and still goes to pay', async () => {
    left = { 'SKU-PAN-YUCA': 0, 'SKU-CAFE': 3 };
    fillCart(['SKU-PAN-YUCA', 1], ['SKU-CAFE', 5]);
    open(<CartScreen />);
    expect(await screen.findByText('Solo quedan 3')).toBeVisible();
    expect(screen.getByText(/^Se agotó Pan de yuca. Solo quedan 3 de Café pasado y pediste 5. Cambia tu carrito/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Uno más de Café pasado' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Ir a pagar · $6,25' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Uno menos de Café pasado' }));
    await userEvent.click(screen.getByRole('button', { name: 'Uno menos de Café pasado' }));
    await userEvent.click(screen.getByRole('button', { name: 'Quitar Pan de yuca' }));
    expect(screen.queryByText(/Solo quedan|Se agotó/)).not.toBeInTheDocument();
  });

  test('the server decides: an order that seems short can be placed', async () => {
    left = { 'SKU-CAFE': 1 };
    fillCart(['SKU-CAFE', 2]);
    answerCheckout(() => Response.json({ orderId: ORDER_ID }, { status: 201 }));
    open(<CheckoutScreen />);
    expect(await screen.findByText(/^Solo queda 1 de Café pasado y pediste 2./)).toBeVisible();
    await userEvent.click(await pay());
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/cliente/pago?id=${ORDER_ID}`));
  });

  test('a refused order says it once, and what is left is read again', async () => {
    left = { 'SKU-CAFE': undefined };
    fillCart(['SKU-CAFE', 2]);
    answerCheckout(() => {
      left = { 'SKU-CAFE': 1 };
      throw new HttpError(409, undefined, undefined, { code: 'INSUFFICIENT_STOCK', shortages: [{ productId: 'SKU-CAFE', requested: 2, available: 1 }] });
    });
    open(<CheckoutScreen />);
    await userEvent.click(await pay());
    await waitFor(() => expect(asked('/availability')).toBe(2));
    expect(screen.getAllByText(/Solo queda 1 de Café pasado/)).toHaveLength(1);
  });

  test('without an answer to the order, its own units are not a warning', async () => {
    left = { 'SKU-CAFE': 2 };
    fillCart(['SKU-CAFE', 2]);
    answerCheckout(() => {
      // It did arrive, and it has the units
      left = { 'SKU-CAFE': 0 };
      throw new HttpError(503);
    });
    const { unmount } = open(<CheckoutScreen />);
    await userEvent.click(await pay());
    expect(await screen.findByRole('button', { name: 'Volver a intentar' })).toBeEnabled();
    unmount();
    open(<CheckoutScreen />);
    await waitFor(() => expect(asked('/availability')).toBe(2));
    expect(screen.getByRole('button', { name: 'Volver a intentar' })).toBeEnabled();
    expect(screen.queryByText(/Se agotó/)).not.toBeInTheDocument();
  });
});
