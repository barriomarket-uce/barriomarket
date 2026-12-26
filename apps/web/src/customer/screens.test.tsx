import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { HttpError } from '../api/errors';
import { ORDER_ID, orderJson } from '../orders/testing';
import { CartScreen } from './cart-screen';
import { CheckoutScreen } from './checkout-screen';
import { CustomerProvider } from './customer';
import { OrderScreen } from './order-screen';
import { OrdersScreen } from './orders-screen';
import { StoreScreen } from './store-screen';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const request = vi.fn<(path: string, init?: { method?: string; body?: string }) => Promise<Response>>();
const api = { request };
vi.mock('../session/app-session', () => ({
  useApi: () => api,
  useSession: () => ({ session: {}, state: { status: 'signed-in', user: { username: 'ana', roles: ['CUSTOMER'] } } }),
}));

const open = (element: React.ReactNode) => render(<CustomerProvider>{element}</CustomerProvider>);
const fillCart = (...lines: [string, number][]) =>
  sessionStorage.setItem('bm.cart.ana', JSON.stringify(lines.map(([productId, quantity]) => ({ productId, quantity }))));

beforeEach(() => {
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
  request.mockResolvedValue(Response.json({ orderId: ORDER_ID }, { status: 201 }));
  open(<CheckoutScreen />);
  await userEvent.click(screen.getByRole('button', { name: 'Hacer pedido · $1,90' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/cliente/pedido?id=${ORDER_ID}`));
  expect(sessionStorage.getItem('bm.cart.ana')).toBeNull();
});

test.each([
  [409, 'La tienda no está recibiendo pedidos en este momento. Tu carrito sigue aquí.'],
  [400, 'No pudimos crear tu pedido. Revisa los datos y vuelve a intentar.'],
  [503, 'No sabemos si tu pedido llegó. Revísalo en Pedidos antes de volver a intentar.'],
])('a %i at the checkout keeps the cart and explains', async (status, message) => {
  fillCart(['SKU-CAFE', 1]);
  request.mockRejectedValue(new HttpError(status));
  open(<CheckoutScreen />);
  await userEvent.click(screen.getByRole('button', { name: /^Hacer pedido/ }));
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  expect(screen.queryAllByRole('link', { name: 'Ver mis pedidos' })).toHaveLength(status === 503 ? 1 : 0);
  expect(sessionStorage.getItem('bm.cart.ana')).toContain('SKU-CAFE');
  expect(request).toHaveBeenCalledTimes(1);
});

test('an order follows its delivery, and each change is announced once', async () => {
  vi.useFakeTimers();
  const answers = [
    { status: 'READY_FOR_PICKUP', orderVersion: 3 },
    { status: 'ASSIGNED', orderVersion: 3 },
    { status: 'IN_TRANSIT', orderVersion: 5 },
    { status: 'SOMETHING_NEW', orderVersion: 6 },
    { status: 'DELIVERED', orderVersion: 7, deliveredAt: '2026-12-26T17:43:00Z' },
  ];
  request.mockImplementation(async () => Response.json(orderJson(answers.shift())));
  open(<OrderScreen id={ORDER_ID} />);
  const next = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const live = () => document.querySelector('[aria-live="polite"]')?.textContent;
  await next(0);
  expect(screen.getByText('Listo')).toBeVisible();
  expect(live()).toBe('');
  await next(5_000);
  expect(live()).toBe('Tu pedido cambió: Listo. Repartidor asignado');
  await next(5_000);
  expect(live()).toBe('Tu pedido cambió: En camino');
  await next(5_000);
  expect(screen.getByText('En proceso')).toBeVisible();
  await next(5_000);
  expect(screen.getAllByText('Entregado')).toHaveLength(2);
  expect(screen.getByText('12:43')).toBeVisible();
  await next(60_000);
  expect(request).toHaveBeenCalledTimes(5);
  vi.useRealTimers();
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
