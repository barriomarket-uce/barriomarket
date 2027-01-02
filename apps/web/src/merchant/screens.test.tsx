import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ForbiddenError, HttpError } from '../api/errors';
import { levelJson } from '../inventory/testing';
import { ORDER_ID, orderJson } from '../orders/testing';
import type { Role } from '../session/access';
import { EL_VECINO, storeJson } from '../shop/testing';
import { BoardScreen } from './board-screen';
import { HistoryScreen } from './history-screen';
import { MerchantProvider } from './merchant';
import { MerchantShell } from './shell';
import { FakeAudioContext } from './testing';

// As Next does: the query follows the history of the browser
const changed = new Set<() => void>();
const notify = () => changed.forEach((listener) => listener());
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => {
    const query = useSyncExternalStore(
      (listener) => {
        changed.add(listener);
        return () => changed.delete(listener);
      },
      () => window.location.search,
    );
    return new URLSearchParams(query);
  },
}));

const request = vi.fn<(path: string, init?: { method?: string; body?: string }) => Promise<Response>>();
const api = { request };
let roles: Role[];
let tenantId: string | undefined;
/** The answer of the catalog, only for the name of the store */
let stores: () => Response | Promise<Response>;
vi.mock('../session/app-session', () => ({
  useApi: () => api,
  useSession: () => ({ session: { signOut: vi.fn() }, state: { status: 'signed-in', user: { username: 'rosa', roles, tenantId } } }),
}));

type Json = Record<string, unknown>;
/** What the read side has */
let stored: Json[];
/** The answer of the write side to each action; by default, it is done */
let answer: (action: string) => Response | Promise<Response>;
/** The answer of inventory-service to the mark of each product; by default, it is done */
let mark: (sku: string) => Response | Promise<Response>;

const PAID = { status: 'PAID', orderVersion: 1, paidAt: '2026-12-26T17:02:00Z' };
const ACCEPTED = { status: 'ACCEPTED', orderVersion: 2, paidAt: '2026-12-26T17:02:00Z', acceptedAt: '2026-12-26T17:03:00Z' };
const READY = { status: 'READY_FOR_PICKUP', orderVersion: 3, readyAt: '2026-12-26T17:04:00Z' };
const NO_COURIER = { ...READY, dispatchFailure: { reason: 'NO_COURIER_AVAILABLE' } };

const sent = () => request.mock.calls.filter(([, init]) => init?.method === 'POST').map(([path, init]) => [path.split('/').pop(), init?.body]);
const marked = () => request.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([path, init]) => [path, init?.body]);
const reads = (part: string) => request.mock.calls.filter(([path, init]) => !init?.method && path.includes(part)).length;

function open(screenOfTheRoute: React.ReactNode, path = '/comercio') {
  window.history.replaceState(null, '', path);
  return render(
    <MerchantProvider>
      <MerchantShell>{screenOfTheRoute}</MerchantShell>
    </MerchantProvider>,
  );
}
const card = (id = ORDER_ID) => {
  const found = document.querySelector<HTMLElement>(`[data-order="${id}"]`);
  if (!found) throw new Error(`No card of ${id}`);
  return within(found);
};
const panel = () => within(screen.getByRole('dialog', { name: 'Pedido #1a2b3c4d' }));
const press = (key: string, more: KeyboardEventInit = {}) => fireEvent.keyDown(document.body, { key, ...more });

beforeEach(() => {
  roles = ['TENANT_OWNER'];
  tenantId = EL_VECINO.tenantId;
  stores = () => Response.json({ items: [storeJson(), storeJson(EL_VECINO)] });
  stored = [];
  answer = () => new Response(null, { status: 204 });
  mark = (sku) => Response.json(levelJson({ sku, soldOut: true }));
  for (const name of ['pushState', 'replaceState'] as const) {
    const original = window.history[name].bind(window.history);
    vi.spyOn(window.history, name).mockImplementation((...args) => {
      original(...args);
      notify();
    });
  }
  window.addEventListener('popstate', notify);
  request.mockReset().mockImplementation(async (path, init) => {
    if (init?.method === 'POST') {
      const response = await answer(path.split('/').pop() ?? '');
      if (response.status === 403) throw new ForbiddenError();
      const problem = response.body ? ((await response.json()) as Record<string, unknown>) : undefined;
      if (!response.ok) throw new HttpError(response.status, response.headers.has('Retry-After') ? 2_000 : undefined, response.statusText, problem);
      return response;
    }
    if (init?.method === 'PUT') {
      const response = await mark(decodeURIComponent(path.split('/')[4] ?? ''));
      if (!response.ok) throw new HttpError(response.status);
      return response;
    }
    if (path === '/api/v1/inventory') throw new HttpError(503);
    if (path === '/api/v1/stores') return stores();
    const url = new URL(path, 'http://x');
    const id = url.pathname.split('/')[4];
    if (id) {
      const found = stored.find(({ orderId }) => orderId === id);
      if (!found) throw new HttpError(404);
      return Response.json(found);
    }
    const status = url.searchParams.get('status');
    return Response.json({ items: stored.filter((order) => !status || order['status'] === status), nextCursor: null });
  });
});

afterEach(() => {
  window.removeEventListener('popstate', notify);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the board has each order in its column, and nobody has a button to confirm the payment', async () => {
  roles = ['TENANT_STAFF'];
  stored = [
    orderJson({ orderId: '00000000-0000-4000-8000-000000000001' }),
    orderJson({ ...PAID }),
    orderJson({ ...ACCEPTED, orderId: '00000000-0000-4000-8000-000000000002' }),
    orderJson({ ...NO_COURIER, orderId: '00000000-0000-4000-8000-000000000003' }),
    orderJson({ ...READY, orderId: '00000000-0000-4000-8000-000000000004' }),
  ];
  open(<BoardScreen />);
  const column = async (name: string) => within(await screen.findByRole('region', { name }));
  expect((await column('Nuevos')).getByText('1 por aceptar y 1 esperando el pago')).toBeInTheDocument();
  // The lines do not add up to it without the delivery fee
  expect(card().getByText('Total con envío')).toBeInTheDocument();
  expect((await column('Nuevos')).getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['#1a2b3c4d', 'Aceptar', 'Rechazar', '#00000000']);
  expect((await column('Preparando')).getByRole('button', { name: 'Listo' })).toBeEnabled();
  expect((await column('Listos para retiro')).getByText('Sin repartidor disponible')).toBeInTheDocument();
  expect((await column('Listos para retiro')).getByText('Buscando repartidor…')).toBeInTheDocument();
  expect(screen.getByText('personal de comercio')).toBeInTheDocument();
});

test('accept from the card: one request, "in progress", and then the next column', async () => {
  stored = [orderJson(PAID)];
  let finish: () => void = () => undefined;
  answer = () => new Promise((resolve) => (finish = () => resolve(new Response(null, { status: 204 }))));
  open(<BoardScreen />);
  const accept = await screen.findByRole('button', { name: 'Aceptar' });
  fireEvent.click(accept);
  fireEvent.click(accept);
  expect(await card().findByRole('button', { name: 'En proceso…' })).toBeDisabled();
  expect(card().getByRole('button', { name: 'Rechazar' })).toBeDisabled();
  stored = [orderJson(ACCEPTED)];
  await act(async () => finish());
  expect(await within(screen.getByRole('region', { name: 'Preparando' })).findByRole('button', { name: 'Listo' })).toBeEnabled();
  expect(sent()).toEqual([['acceptance', undefined]]);
});

describe('the alert of the orders to accept', () => {
  let sound: FakeAudioContext;
  /** Each sound has two notes */
  const rings = () => sound.notes / 2;
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const click = async (button: HTMLElement) => {
    fireEvent.click(button);
    await pass(0);
  };
  const close = () => click(panel().getByRole('button', { name: 'Cerrar' }));
  const notice = () => screen.queryByText('Pedido por aceptar #1a2b3c4d');
  const start = async (path?: string) => {
    open(<BoardScreen />, path);
    await pass(0);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    document.title = 'Pedidos · BarrioMarket';
    sound = new FakeAudioContext('running');
    vi.stubGlobal('AudioContext', function () {
      return sound;
    });
  });

  test('paid with its panel open: silent until the panel closes', async () => {
    stored = [orderJson()];
    await start(`/comercio?id=${ORDER_ID}`);
    expect(panel().getByText('Esperando el pago del cliente')).toBeVisible();
    expect(panel().getByText(/podrás aceptarlo cuando el cliente pague/)).toBeVisible();
    expect(panel().queryByRole('button', { name: /pago|Aceptar/ })).not.toBeInTheDocument();
    stored = [orderJson(PAID)];
    await pass(20_000);
    expect(panel().getByText('Por aceptar')).toBeVisible();
    expect(rings()).toBe(0);
    expect(notice()).not.toBeInTheDocument();
    await close();
    expect(rings()).toBe(1);
    expect(notice()).toBeVisible();
    await pass(10_000);
    expect(rings()).toBe(2);
  });

  test('already paid when the page opens: it rings, above the board, in the menu and in the title', async () => {
    stored = [orderJson(PAID)];
    await start();
    expect(rings()).toBe(1);
    expect(notice()).toBeVisible();
    expect(screen.getByRole('link', { name: /^Pedidos ?1 ?por aceptar$/ })).toBeVisible();
    expect(document.title).toBe('(1) Pedidos · BarrioMarket');
    // Next writes the title of the route later
    document.title = 'Historial · BarrioMarket';
    await pass(0);
    expect(document.title).toBe('(1) Historial · BarrioMarket');
    await pass(30_000);
    expect(rings()).toBe(4);
  });

  test('opened and closed without an answer: it rings again', async () => {
    stored = [orderJson(PAID)];
    await start();
    await click(screen.getByRole('button', { name: 'Ver pedido' }));
    await pass(30_000);
    expect(rings()).toBe(1);
    expect(notice()).not.toBeInTheDocument();
    expect(document.title).toBe('Pedidos · BarrioMarket');
    await close();
    await pass(100);
    expect(rings()).toBe(2);
    expect(notice()).toBeVisible();
  });

  test('silent while the reason is asked, and again when the dialog is dismissed', async () => {
    stored = [orderJson(PAID)];
    await start();
    await click(card().getByRole('button', { name: 'Rechazar' }));
    await pass(30_000);
    expect(rings()).toBe(1);
    await click(screen.getByRole('button', { name: 'Volver' }));
    expect(rings()).toBe(2);
  });

  test('silent while the action is on its way, and again when it fails', async () => {
    stored = [orderJson(PAID)];
    let finish: (response: Response) => void = () => undefined;
    answer = () => new Promise((resolve) => (finish = resolve));
    await start();
    await click(card().getByRole('button', { name: 'Aceptar' }));
    await pass(30_000);
    expect(rings()).toBe(1);
    finish(new Response(null, { status: 403 }));
    await pass(0);
    expect(rings()).toBe(2);
    expect(notice()).toBeVisible();
    // This time it works: silent before the read side shows it, and after
    await click(card().getByRole('button', { name: 'Aceptar' }));
    finish(new Response(null, { status: 204 }));
    await pass(30_000);
    stored = [orderJson(ACCEPTED)];
    await pass(30_000);
    expect(rings()).toBe(2);
  });

  test('somebody else accepts it: silent from the next read', async () => {
    stored = [orderJson(PAID)];
    await start();
    stored = [orderJson(ACCEPTED)];
    await pass(5_000);
    expect(notice()).not.toBeInTheDocument();
    await pass(30_000);
    expect(rings()).toBe(1);
  });

  test('an open panel silences its order only, and the notice opens the oldest', async () => {
    const other = '00000000-0000-4000-8000-000000000002';
    stored = [orderJson({ ...PAID, orderId: other, paidAt: '2026-12-26T17:05:00Z' }), orderJson(PAID)];
    await start();
    expect(rings()).toBe(1);
    expect(screen.getByText('2 pedidos por aceptar')).toBeVisible();
    await click(screen.getByRole('button', { name: 'Ver el primero' }));
    expect(window.location.search).toBe(`?id=${ORDER_ID}`);
    expect(screen.getByText('Pedido por aceptar #00000000')).toBeInTheDocument();
    await pass(10_000);
    expect(rings()).toBe(2);
  });

  test('blocked by the browser: the notice is there, and after a gesture it rings within 10 s', async () => {
    sound = new FakeAudioContext();
    stored = [orderJson(PAID)];
    await start();
    await pass(14_000);
    expect(rings()).toBe(0);
    expect(notice()).toBeVisible();
    fireEvent.pointerUp(document.body);
    await pass(10_000);
    expect(rings()).toBe(1);
  });
});

test('the panel opens from the address, and closing it takes the order away from it', async () => {
  stored = [orderJson({ ...ACCEPTED })];
  open(<BoardScreen />, `/comercio?id=${ORDER_ID}`);
  expect(await panel().findByText('La tienda aceptó')).toBeVisible();
  expect(panel().getByText('Envío')).toBeVisible();
  await userEvent.click(panel().getByRole('button', { name: 'Cerrar' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(window.location.search).toBe('');
});

test('Back closes the panel, and closing the panel goes back once', async () => {
  stored = [orderJson(PAID)];
  open(<BoardScreen />);
  const back = vi.spyOn(window.history, 'back');
  await userEvent.click(await screen.findByRole('button', { name: 'Ver pedido #1a2b3c4d' }));
  const close = panel().getByRole('button', { name: 'Cerrar' });
  fireEvent.click(close);
  fireEvent.click(close);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(back).toHaveBeenCalledOnce();
  expect(window.location.pathname + window.location.search).toBe('/comercio');
});

test('the shortcuts work only in the panel, without other keys, and not while a dialog is open', async () => {
  stored = [orderJson(PAID)];
  open(<BoardScreen />);
  const card = await screen.findByRole('button', { name: 'Ver pedido #1a2b3c4d' });
  press('a');
  expect(sent()).toEqual([]);
  await userEvent.click(card);
  press('a', { ctrlKey: true });
  press('a', { repeat: true });
  press('l');
  press('r');
  const dialog = within(screen.getByRole('dialog', { name: '¿Rechazar el pedido #1a2b3c4d?' }));
  press('a');
  await userEvent.click(dialog.getByRole('radio', { name: 'Otro' }));
  await userEvent.type(dialog.getByRole('textbox', { name: 'Motivo' }), 'arla');
  expect(sent()).toEqual([]);
  await userEvent.click(dialog.getByRole('button', { name: 'Volver' }));
  expect(panel().getByRole('button', { name: 'Aceptar' })).toHaveAttribute('aria-keyshortcuts', 'A');
  press('A');
  expect(sent()).toEqual([['acceptance', undefined]]);
});

test('reject: the products without stock go in the reason, that the customer will read', async () => {
  const lines = ['Pan de yuca', 'Café pasado', 'Torta'].map((name) => ({ productId: name, name, quantity: 1, unitPrice: '1.00' }));
  stored = [orderJson({ ...PAID, lines })];
  open(<BoardScreen />, `/comercio?id=${ORDER_ID}`);
  await userEvent.click(await panel().findByRole('button', { name: 'Rechazar' }));
  const dialog = within(screen.getByRole('dialog', { name: /^¿Rechazar/ }));
  const confirm = dialog.getByRole('button', { name: 'Rechazar pedido' });
  dialog.getAllByRole('radio').forEach((option) => expect(option).not.toBeChecked());
  expect(confirm).toBeDisabled();
  await userEvent.click(dialog.getByRole('radio', { name: 'Sin stock de un producto' }));
  expect(confirm).toBeDisabled();
  await userEvent.click(dialog.getByRole('checkbox', { name: 'Torta' }));
  await userEvent.click(dialog.getByRole('checkbox', { name: 'Pan de yuca' }));
  expect(dialog.getByText('«Sin stock de Pan de yuca y Torta»')).toBeVisible();
  stored = [orderJson({ status: 'REJECTED', orderVersion: 2, rejectedAt: '2026-12-26T17:03:00Z', rejectionReason: 'Sin stock de Pan de yuca y Torta' })];
  await userEvent.click(confirm);
  expect(await panel().findByText('Pedido rechazado: Sin stock de Pan de yuca y Torta')).toBeVisible();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(sent()).toEqual([['rejection', '{"reason":"Sin stock de Pan de yuca y Torta"}']]);
  expect(panel().queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();
});

describe('MER-04 with the products marked as sold out', () => {
  /** A 503 that does not say what happened: the order is read after Retry-After, for 3 s, before anything is said. */
  const notConfirmed = () => new Response(null, { status: 503, headers: { 'Retry-After': '2' } });
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const NAMES = ['Pan de yuca', 'Café pasado', 'Torta'];
  const REJECTED = { status: 'REJECTED', orderVersion: 2, rejectedAt: '2026-12-26T17:03:00Z', rejectionReason: 'Sin stock' };
  const lines = NAMES.map((name) => ({ productId: `SKU ${name}`, name, quantity: 1, unitPrice: '1.00' }));
  const option = () => dialog().getByRole('checkbox', { name: 'Marcarlos como agotados' });
  const dialog = () => within(screen.getByRole('dialog', { name: /^¿Rechazar/ }));
  const reject = (names: string[], { marking = true } = {}) => {
    fireEvent.click(dialog().getByRole('radio', { name: 'Sin stock de un producto' }));
    names.forEach((name) => fireEvent.click(dialog().getByRole('checkbox', { name })));
    expect(option()).not.toBeChecked();
    if (marking) fireEvent.click(option());
    fireEvent.click(dialog().getByRole('button', { name: 'Rechazar pedido' }));
  };
  const done = () => {
    stored = [orderJson({ ...REJECTED, lines })];
    return new Response(null, { status: 204 });
  };

  beforeEach(async () => {
    stored = [orderJson({ ...PAID, lines })];
    answer = done;
    open(<BoardScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Rechazar' }));
  });

  test('nothing is marked unless the store asks for it', async () => {
    reject(['Torta'], { marking: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent()).toHaveLength(1);
    expect(marked()).toEqual([]);
  });

  test('both are done: the dialog closes and there is nothing else to say', async () => {
    reject(['Torta', 'Pan de yuca']);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(marked()).toEqual([
      ['/api/v1/inventory/SKU%20Pan%20de%20yuca/sold-out', '{"soldOut":true}'],
      ['/api/v1/inventory/SKU%20Torta/sold-out', '{"soldOut":true}'],
    ]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('the order is rejected although inventory-service does not answer', async () => {
    mark = () => new Promise(() => undefined);
    reject(['Torta']);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent()).toHaveLength(1);
  });

  test('of several products one is not marked: only that one is said, until it is read', async () => {
    mark = (sku) => (sku === 'SKU Café pasado' ? new Response(null, { status: 429 }) : Response.json(levelJson({ sku, soldOut: true })));
    reject(NAMES);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(/^#1a2b3c4d No pudimos marcar agotado Café pasado. Hazlo en Productos.Entendido$/);
    fireEvent.click(within(notice).getByRole('button', { name: 'Entendido' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('the order is not rejected and the products are marked: it says both, and trying again marks nothing twice', async () => {
    vi.useFakeTimers();
    answer = notConfirmed;
    reject(['Pan de yuca', 'Torta']);
    const both = 'El pedido no se rechazó, pero Pan de yuca y Torta quedaron agotados.';
    await pass(1_900);
    expect(dialog().queryByText(both)).not.toBeInTheDocument();
    await pass(3_200);
    expect(dialog().getByText(both)).toBeVisible();
    expect(dialog().getByText(/^No pudimos rechazar el pedido. No tuvimos confirmación y el pedido sigue igual./)).toBeVisible();
    fireEvent.click(dialog().getByRole('button', { name: 'Volver' }));
    // It stays above the board
    expect(screen.getByText(both)).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }));
    answer = done;
    fireEvent.click(dialog().getByRole('radio', { name: 'Sin stock de un producto' }));
    ['Pan de yuca', 'Torta', 'Marcarlos como agotados'].forEach((name) => fireEvent.click(dialog().getByRole('checkbox', { name })));
    fireEvent.click(dialog().getByRole('button', { name: 'Rechazar pedido' }));
    await pass(1_000);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(marked()).toHaveLength(2);
  });

  test('the order is not rejected and one of the marks fails too: everything is said', async () => {
    vi.useFakeTimers();
    answer = notConfirmed;
    mark = (sku) => (sku === 'SKU Torta' ? new Response(null, { status: 429 }) : Response.json(levelJson({ sku, soldOut: true })));
    reject(['Pan de yuca', 'Torta']);
    await pass(5_100);
    expect(
      dialog().getByText('El pedido no se rechazó, pero Pan de yuca quedó agotado. No pudimos marcar agotado Torta. Hazlo en Productos.'),
    ).toBeVisible();
  });

  test('nobody knows if a product was marked: it does not say that it was not', async () => {
    mark = () => new Response(null, { status: 503 });
    reject(['Torta']);
    expect(await screen.findByText(/No sabemos si Torta quedó agotado. Revísalo en Productos./, undefined, { timeout: 3_000 })).toBeVisible();
    expect(marked()).toHaveLength(1);
  });
});

test('the customer cancels while the order is open: 409 with what happened', async () => {
  stored = [orderJson(PAID)];
  open(<BoardScreen />, `/comercio?id=${ORDER_ID}`);
  await panel().findByRole('button', { name: 'Aceptar' });
  answer = () => {
    stored = [orderJson({ status: 'CANCELLED', orderVersion: 2, cancelledAt: '2026-12-26T17:03:00Z', cancellationReason: 'Tarda mucho' })];
    return new Response(null, { status: 409, statusText: 'Invalid order transition' });
  };
  press('a');
  expect(await panel().findByRole('alert')).toHaveTextContent('El pedido se canceló mientras lo atendías: Tarda mucho');
  expect(panel().queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();
});

test.each([
  ['PAYMENT_EXPIRED', 'Pedido cancelado: No se pagó a tiempo'],
  ['RESERVATION_LOST', 'Pedido cancelado: Las unidades ya no estaban reservadas. El pago se devuelve completo'],
])('an order that the platform cancelled with %s', async (cancellationReason, text) => {
  stored = [orderJson({ status: 'CANCELLED', orderVersion: 1, cancelledAt: '2026-12-26T17:16:00Z', cancellationReason })];
  open(<BoardScreen />, `/comercio?id=${ORDER_ID}`);
  expect(await panel().findByText(text)).toBeVisible();
});

test('from a card, the failure stays above the board although the order has left it', async () => {
  stored = [orderJson(PAID)];
  open(<BoardScreen />);
  answer = () => {
    stored = [orderJson({ status: 'CANCELLED', orderVersion: 2, cancelledAt: '2026-12-26T17:03:00Z' })];
    return new Response(null, { status: 409 });
  };
  await userEvent.click(await screen.findByRole('button', { name: 'Aceptar' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('#1a2b3c4d El pedido se canceló mientras lo atendías.');
  expect(document.querySelector('[data-order]')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Entendido' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('403 although the button was there', async () => {
  stored = [orderJson(PAID)];
  answer = () => new Response(null, { status: 403 });
  open(<BoardScreen />);
  await userEvent.click(await screen.findByRole('button', { name: 'Aceptar' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Tu cuenta no puede hacer esto.');
});

test('without a courier: the owner cancels, also after a 503', async () => {
  stored = [orderJson(NO_COURIER)];
  open(<BoardScreen />, `/comercio?id=${ORDER_ID}`);
  expect(await panel().findByText(/La búsqueda terminó y no se repite. Puedes cancelar el pedido./)).toBeVisible();
  await userEvent.click(panel().getByRole('button', { name: 'Cancelar pedido' }));
  const dialog = within(screen.getByRole('dialog', { name: /^¿Cancelar/ }));
  await userEvent.click(dialog.getByRole('radio', { name: 'Sin repartidor disponible' }));
  answer = () => Response.json({ code: 'DISPATCH_UNAVAILABLE' }, { status: 503, headers: { 'Retry-After': '2' } });
  await userEvent.click(dialog.getByRole('button', { name: 'Cancelar pedido' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('El pedido no cambió.');
  expect(dialog.getByRole('button', { name: 'Cancelar pedido' })).toBeDisabled();
  await waitFor(() => expect(dialog.getByRole('button', { name: 'Cancelar pedido' })).toBeEnabled(), { timeout: 3_000 });
  answer = () => {
    stored = [orderJson({ status: 'CANCELLED', orderVersion: 4, cancelledAt: '2026-12-26T17:09:00Z', cancellationReason: 'Sin repartidor disponible' })];
    return new Response(null, { status: 204 });
  };
  await userEvent.click(dialog.getByRole('button', { name: 'Cancelar pedido' }));
  expect(await panel().findByText('Pedido cancelado: Sin repartidor disponible')).toBeVisible();
  expect(sent()).toHaveLength(2);
});

test('without a courier, staff reads that the owner can cancel it', async () => {
  roles = ['TENANT_STAFF'];
  stored = [orderJson(NO_COURIER)];
  open(<BoardScreen />, `/comercio?id=${ORDER_ID}`);
  expect(await panel().findByText(/El dueño del comercio puede cancelar el pedido./)).toBeVisible();
  expect(panel().queryByRole('button', { name: 'Cancelar pedido' })).not.toBeInTheDocument();
});

test('"Trip already started": it says so and no longer offers to cancel', async () => {
  stored = [orderJson({ ...READY, status: 'ASSIGNED', assignedAt: '2026-12-26T17:05:00Z' })];
  open(<BoardScreen />, `/comercio?id=${ORDER_ID}`);
  await userEvent.click(await panel().findByRole('button', { name: 'Cancelar pedido' }));
  const dialog = within(screen.getByRole('dialog', { name: /^¿Cancelar/ }));
  await userEvent.click(dialog.getByRole('radio', { name: 'Mucha demanda' }));
  answer = () => new Response(null, { status: 409, statusText: 'Trip already started' });
  await userEvent.click(dialog.getByRole('button', { name: 'Cancelar pedido' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('El repartidor ya retiró este pedido y no se puede cancelar.');
  await userEvent.click(dialog.getByRole('button', { name: 'Volver' }));
  expect(panel().getByRole('alert')).toHaveTextContent('El repartidor ya retiró este pedido');
  expect(panel().queryByRole('button', { name: 'Cancelar pedido' })).not.toBeInTheDocument();
});

test('the history reads with its filters, keeps them in the address, and opens the same panel', async () => {
  stored = [orderJson(PAID), orderJson({ orderId: '00000000-0000-4000-8000-000000000001', status: 'DELIVERED', orderVersion: 5 })];
  open(<HistoryScreen />, '/comercio/historial?estado=DELIVERED');
  expect(await screen.findByRole('table')).toHaveTextContent('Entregado');
  expect(screen.getAllByRole('row')).toHaveLength(2);
  await userEvent.click(screen.getByRole('button', { name: 'Todos' }));
  await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(3));
  await userEvent.click(screen.getByRole('button', { name: '30 días' }));
  expect(window.location.search).toBe('?rango=30d');
  await userEvent.click(await screen.findByRole('button', { name: 'Ver pedido #1a2b3c4d' }));
  expect(window.location.search).toBe(`?rango=30d&id=${ORDER_ID}`);
  stored = [orderJson(ACCEPTED)];
  press('a');
  expect(await within(screen.getByRole('table')).findByText('Preparando')).toBeInTheDocument();
  expect(reads('from=')).toBe(3);
});

test('the history without orders, and when it cannot be read', async () => {
  open(<HistoryScreen />, '/comercio/historial?estado=REJECTED');
  expect(await screen.findByRole('heading', { name: 'No hay pedidos con estos filtros' })).toBeVisible();
  request.mockRejectedValue(new HttpError(500));
  await userEvent.click(screen.getByRole('button', { name: 'Cancelados' }));
  expect(await screen.findByRole('heading', { name: 'No pudimos cargar el historial' })).toBeVisible();
});

test('each merchant sees the name of their store, and its space while it is read', async () => {
  let respond: (response: Response) => void = () => undefined;
  stores = () => new Promise((resolve) => (respond = resolve));
  open(<BoardScreen />);
  const header = within(screen.getByRole('banner'));
  expect(header.getByText('Cargando la tienda')).toBeInTheDocument();
  expect(header.queryByText('Tu tienda')).not.toBeInTheDocument();
  await act(async () => respond(Response.json({ items: [storeJson(), storeJson(EL_VECINO)] })));
  expect(header.getByText('Minimarket El Vecino')).toBeVisible();
  expect(screen.queryByText(/La Espiga/)).not.toBeInTheDocument();
  expect(reads('/api/v1/stores')).toBe(1);
});

test.each([
  ['the catalog does not answer', () => Promise.reject(new HttpError(503)), EL_VECINO.tenantId],
  ['the store is not in it', () => Response.json({ items: [storeJson()] }), EL_VECINO.tenantId],
  ['the token has no store', () => Response.json({ items: [storeJson()] }), undefined],
])('when %s, the name of the store is a neutral text', async (_, catalog, tenant) => {
  stores = catalog;
  tenantId = tenant;
  open(<BoardScreen />);
  expect(await within(screen.getByRole('banner')).findByText('Tu tienda')).toBeVisible();
  expect(screen.queryByText(/La Espiga|15af634e/)).not.toBeInTheDocument();
});
