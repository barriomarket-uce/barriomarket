import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { HttpError } from '../api/errors';
import type { OrderMapProps } from '../map/order-map';
import { HOME_POINT, ORDER_ID, orderJson, STORE_POINT } from '../orders/testing';
import { ended, position, TICKET } from '../tracking/testing';
import { CartScreen } from './cart-screen';
import { CheckoutScreen } from './checkout-screen';
import { CustomerProvider } from './customer';
import { OrderScreen } from './order-screen';
import { OrdersScreen } from './orders-screen';
import { StoreScreen } from './store-screen';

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
const fillCart = (...lines: [string, number][]) =>
  sessionStorage.setItem('bm.cart.ana', JSON.stringify(lines.map(([productId, quantity]) => ({ productId, quantity }))));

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
  request.mockImplementation(async (path) => {
    if (path.endsWith('/tickets')) return Response.json({ ticket: TICKET }, { status: 201 });
    if (path.includes('/track')) return Response.json({ points, nextAfter: null });
    return Response.json(orderJson(order()));
  });
const TENANT = '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90';
/** The store, and then the answer to the order */
const answerCheckout = (order: () => Response) =>
  request.mockImplementation(async (path) => (path.includes('/stores/') ? Response.json({ tenantId: TENANT }) : order()));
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
  vi.stubGlobal('WebSocket', FakeWebSocket);
  request.mockReset();
  router.replace.mockReset();
  router.push.mockReset();
});

test('the store adds to the cart from the menu and from the sheet', async () => {
  open(<StoreScreen />);
  expect(screen.getByText('Catálogo de demostración')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Agregar Pan de yuca' }));
  await userEvent.click(screen.getByRole('button', { name: /^Café pasado/ }));
  const sheet = within(screen.getByRole('dialog', { name: 'Café pasado' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Uno más de Café pasado' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Agregar · $2,00' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: '3Ver carrito$2,35' })).toHaveAttribute('href', '/cliente/carrito');
  expect(screen.getByRole('link', { name: 'Ir a pagar · $3,25' })).toBeInTheDocument();
});

test('the cart edits, removes and undoes', async () => {
  fillCart(['SKU-PAN-YUCA', 1], ['SKU-CAFE', 20]);
  open(<CartScreen />);
  expect(screen.getByRole('button', { name: 'Uno más de Café pasado' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Quitar Pan de yuca' }));
  expect(screen.queryByText('Pan de yuca')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Deshacer' }));
  expect(screen.getByText('Pan de yuca')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Vaciar' }));
  expect(screen.getByRole('heading', { name: 'Tu carrito está vacío' })).toBeVisible();
});

test('the checkout goes to the order that was created', async () => {
  fillCart(['SKU-CAFE', 1]);
  answerCheckout(() => Response.json({ orderId: ORDER_ID }, { status: 201 }));
  open(<CheckoutScreen />);
  await userEvent.click(screen.getByRole('button', { name: 'Hacer pedido · $1,90' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/cliente/pedido?id=${ORDER_ID}`));
  expect(sessionStorage.getItem('bm.cart.ana')).toBeNull();
  expect(request.mock.calls.map(([path]) => path)).toEqual(['/api/v1/stores/la-espiga', '/api/v1/orders']);
  expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toMatchObject({ tenantId: TENANT, lines: [{ productId: 'SKU-CAFE', quantity: 1 }] });
});

test('without the store no order is sent, the cart stays and it can be tried again', async () => {
  fillCart(['SKU-CAFE', 1]);
  request.mockRejectedValueOnce(new HttpError(503));
  open(<CheckoutScreen />);
  await userEvent.click(screen.getByRole('button', { name: /^Hacer pedido/ }));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'No pudimos consultar la tienda. Tu pedido no se creó y tu carrito sigue aquí. Vuelve a intentar.',
  );
  expect(screen.queryByRole('link', { name: 'Ver mis pedidos' })).not.toBeInTheDocument();
  expect(asked('/api/v1/orders')).toBe(0);
  expect(sessionStorage.getItem('bm.cart.ana')).toContain('SKU-CAFE');

  answerCheckout(() => Response.json({ orderId: ORDER_ID }, { status: 201 }));
  await userEvent.click(screen.getByRole('button', { name: /^(Hacer pedido|Volver a intentar)/ }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/cliente/pedido?id=${ORDER_ID}`));
});

test.each([
  [409, 'STORE_SUSPENDED', {}, 'La tienda no está recibiendo pedidos en este momento. Tu carrito sigue aquí.'],
  [409, 'STORE_CLOSED', {}, 'La tienda está cerrada en este momento. Tu carrito sigue aquí.'],
  [409, 'STORE_CLOSED', { opensAt: '2026-12-31T16:00:00Z' }, 'La tienda está cerrada. Abre el 31 dic a las 11:00. Tu carrito sigue aquí.'],
  [409, 'PRODUCTS_UNAVAILABLE', { soldOutProducts: ['SKU-CAFE'] }, 'La tienda ya no tiene: Café pasado. Quítalo del carrito y vuelve a intentar.'],
  [400, 'INVALID_REQUEST', {}, 'No pudimos crear tu pedido. Revisa los datos y vuelve a intentar.'],
  [503, 'CATALOG_UNAVAILABLE', {}, 'No pudimos confirmar los precios. Tu pedido no se creó y tu carrito sigue aquí. Vuelve a intentar en unos segundos.'],
  [503, undefined, {}, 'No sabemos si tu pedido llegó. Puedes volver a intentar: no se creará dos veces.'],
])('a %i %s at the checkout keeps the cart and explains', async (status, code, more, message) => {
  fillCart(['SKU-CAFE', 1]);
  answerCheckout(() => {
    throw new HttpError(status, undefined, undefined, { code, ...more });
  });
  open(<CheckoutScreen />);
  await userEvent.click(screen.getByRole('button', { name: /^Hacer pedido/ }));
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  expect(screen.queryAllByRole('link', { name: 'Ver mis pedidos' })).toHaveLength(code ? 0 : 1);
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
  await userEvent.click(screen.getByRole('button', { name: /^Hacer pedido/ }));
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
  await userEvent.click(screen.getByRole('button', { name: /^Hacer pedido/ }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/cliente/pedidos'));

  const sent = request.mock.calls.filter(([path]) => path === '/api/v1/orders').map(([, init]) => init as { headers: Record<string, string>; body: string });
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
  request.mockResolvedValue(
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
  expect(router.push).toHaveBeenCalledWith('/cliente/carrito');
  expect(sessionStorage.getItem('bm.cart.ana')).toBe('[{"productId":"SKU-CAFE","quantity":2}]');
});

test('a history that cannot be read offers another try, and an empty one, the store', async () => {
  request.mockRejectedValueOnce(new HttpError(503)).mockResolvedValue(Response.json({ items: [], nextCursor: null }));
  open(<OrdersScreen />);
  await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('heading', { name: 'Aún no tienes pedidos' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Ir a la tienda' })).toHaveAttribute('href', '/cliente');
});
