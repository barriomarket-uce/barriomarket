import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ApiRequest } from '../api/api-client';
import { HttpError, NetworkError } from '../api/errors';
import { ORDER_ID, orderJson } from '../orders/testing';
import { menuJson, storeJson } from '../shop/testing';
import { CustomerProvider } from './customer';
import { OrderScreen } from './order-screen';
import { PaymentScreen } from './payment-screen';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const request = vi.fn<(path: string, init?: ApiRequest) => Promise<Response>>();
const api = { request, webSocketUrl: (path: string) => path };
vi.mock('../session/app-session', () => ({
  useApi: () => api,
  useSession: () => ({ session: {}, state: { status: 'signed-in', user: { username: 'ana', roles: ['CUSTOMER'] } } }),
}));

const TEST_NUMBER = '4242424242424242';
const REAL_NUMBER = '4111111111111111';
const problem = (status: number, code: string, more: Record<string, unknown> = {}, retryAfterMs?: number) =>
  new HttpError(status, retryAfterMs, undefined, { code, ...more });
const paid = (code: string, paymentId = 'new') => Response.json({ paymentId, code });

/** What the services answer now */
let order: Record<string, unknown>;
let payment: () => Response;
let charge: () => Response | Promise<Response>;
const nothing = () => {
  throw problem(404, 'PAYMENT_NOT_FOUND');
};

const next = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const charges = () => request.mock.calls.filter(([path]) => path === '/api/v1/payments');
const reads = (path: string) => request.mock.calls.filter(([asked]) => asked === path).length;
const number = () => screen.getByLabelText<HTMLInputElement>('Número de tarjeta de prueba');
const month = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Mes' });
const year = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Año' });
const cvc = () => screen.getByLabelText<HTMLInputElement>('CVC');
const payButton = () => screen.getByRole('button', { name: 'Pagar $1,60' });
const fields = () => [number(), month(), year(), cvc()];
const written = () => fields().map(({ value }) => value);
const write = (input: HTMLInputElement, value: string, inputType = 'insertText') => fireEvent.input(input, { target: { value }, inputType });

const choose = (select: HTMLSelectElement, value: string) => fireEvent.change(select, { target: { value } });

async function open(element: React.ReactNode = <PaymentScreen id={ORDER_ID} />) {
  const view = render(<CustomerProvider>{element}</CustomerProvider>);
  await next();
  return view;
}
function fill(digits = TEST_NUMBER) {
  write(number(), digits);
  choose(month(), '11');
  choose(year(), '2039');
  write(cvc(), '739');
}
async function pay() {
  fireEvent.click(payButton());
  await next();
}

beforeEach(() => {
  vi.useFakeTimers();
  router.replace.mockReset();
  order = { paymentTimeLeftSeconds: 840 };
  payment = nothing;
  charge = () => paid('PAYMENT_APPROVED');
  request.mockReset().mockImplementation(async (path) => {
    if (path === '/api/v1/stores') return Response.json({ items: [storeJson()] });
    if (path.endsWith('/menu')) return Response.json(menuJson());
    if (path === '/api/v1/payments') return charge();
    if (path.startsWith('/api/v1/payments/')) return payment();
    return Response.json(orderJson(order));
  });
});
afterEach(() => vi.useRealTimers());

test('it pays and goes to the order when the order says so', async () => {
  await open();
  expect(screen.getByText('Panadería La Espiga')).toBeVisible();
  expect(screen.getByRole('timer')).toHaveTextContent('Te quedan 14:00 para pagar.');
  fill();
  await pay();
  expect(charges()).toHaveLength(1);
  expect(JSON.parse(charges()[0]?.[1]?.body ?? '')).toEqual({ orderId: ORDER_ID, card: { number: TEST_NUMBER, expiry: '11/39', cvc: '739' } });
  expect(screen.getByRole('heading', { name: 'Pago aprobado' })).toHaveFocus();
  expect(screen.queryByLabelText('CVC')).not.toBeInTheDocument();
  expect(router.replace).not.toHaveBeenCalled();
  order = { status: 'PAID', orderVersion: 1 };
  await next(2_000);
  expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/cliente/pedido?id=${ORDER_ID}`);
});

test('an order that takes long to know that it is paid says that it is', async () => {
  payment = () => paid('PAYMENT_APPROVED');
  await open();
  await next(15_000);
  expect(screen.getByText(/^Tu pago está hecho\. El pedido tarda en actualizarse/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Ver pedido' })).toHaveAttribute('href', `/cliente/pedido?id=${ORDER_ID}`);
});

test('an order that is paid already goes to its screen', async () => {
  order = { status: 'PAID', orderVersion: 1 };
  payment = () => paid('PAYMENT_APPROVED');
  await open();
  expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/cliente/pedido?id=${ORDER_ID}`);
  expect(screen.queryByLabelText('CVC')).not.toBeInTheDocument();
});

test.each([
  ['CARD_DECLINED', 402, 'Tu tarjeta fue rechazada. No se cobró nada. Prueba con otra.'],
  ['INSUFFICIENT_FUNDS', 402, 'La tarjeta no tiene fondos suficientes. No se cobró nada. Prueba con otra.'],
  ['PAYMENT_NOT_COMPLETED', 409, 'El pago no se completó y no se cobró nada. Puedes intentar de nuevo.'],
  ['TEST_CARDS_ONLY', 422, 'Esa no es una tarjeta de prueba. No se cobró nada.'],
  ['INVALID_REQUEST', 400, 'Revisa el vencimiento: la tarjeta está vencida. No se cobró nada.'],
])('%s: an empty form for another card', async (code, status, text) => {
  charge = () => {
    throw problem(status, code);
  };
  await open();
  fill();
  await pay();
  expect(screen.getByRole('alert')).toHaveTextContent(text);
  expect(written()).toEqual(['', '', '', '']);
  expect(number()).toHaveFocus();
  charge = () => paid('PAYMENT_APPROVED');
  fill();
  await pay();
  expect(screen.getByRole('heading', { name: 'Pago aprobado' })).toBeVisible();
  expect(charges()).toHaveLength(2);
});

test('without service what was written stays, and the button waits', async () => {
  charge = () => {
    throw problem(503, 'PAYMENT_UNAVAILABLE', {}, 2_000);
  };
  await open();
  fill();
  await pay();
  expect(screen.getByRole('alert')).toHaveTextContent('No pudimos procesar el pago. No se cobró nada.');
  expect(payButton()).toBeDisabled();
  expect(written()).toEqual([TEST_NUMBER, '11', '2039', '739']);
  await next(2_000);
  expect(payButton()).toBeEnabled();
  expect(charges()).toHaveLength(1);
});

test.each([
  ['CANCELLED', 'Este pedido se canceló'],
  ['REJECTED', 'La tienda rechazó este pedido'],
  ['NOTHING_TO_PAY', 'Este pedido no tiene nada que pagar'],
])('an order that cannot be paid: %s', async (reason, title) => {
  charge = () => {
    throw problem(409, 'ORDER_NOT_PAYABLE', { reason });
  };
  await open();
  fill();
  await pay();
  expect(screen.getByRole('heading', { name: title })).toBeVisible();
  expect(screen.queryByText('No se cobró nada.') === null).toBe(reason === 'NOTHING_TO_PAY');
  expect(screen.getByRole('link', { name: 'Ver pedido' })).toBeVisible();
});

test('an order that nobody finds', async () => {
  payment = () => {
    throw problem(404, 'ORDER_NOT_FOUND');
  };
  await open();
  await next(15_100);
  expect(screen.getByRole('heading', { name: 'No encontramos este pedido' })).toBeVisible();
});

test('a double click, and Enter, are one payment', async () => {
  let answer: (response: Response) => void = () => undefined;
  charge = () => new Promise((resolve) => (answer = resolve));
  await open();
  fill();
  fireEvent.click(payButton());
  fireEvent.click(payButton());
  fireEvent.keyDown(cvc(), { key: 'Enter' });
  await next();
  expect(payButton()).toBeDisabled();
  answer(paid('PAYMENT_APPROVED'));
  await next();
  expect(charges()).toHaveLength(1);
});

describe('a number that is not of a test card', () => {
  const nowhere = (digits: string) => {
    expect(document.documentElement.outerHTML.replace(/\D/g, '')).not.toContain(digits);
    expect([...document.querySelectorAll('input')].map(({ value }) => value)).not.toContain(digits);
    expect(charges()).toHaveLength(0);
  };

  test.each([
    ['pasted', REAL_NUMBER, 'insertFromPaste'],
    ['pasted with spaces', '4111 1111 1111 1111', 'insertFromPaste'],
    ['pasted with hyphens', '4111-1111-1111-1111', 'insertFromPaste'],
    ['pasted, of 15 digits', '3782 822463 10005', 'insertFromPaste'],
    ['filled by the browser', REAL_NUMBER, 'insertReplacementText'],
    ['written', REAL_NUMBER, 'insertText'],
  ])('%s: it goes away at once', async (_, text, inputType) => {
    await open();
    write(number(), text, inputType);
    expect(number()).toHaveValue('');
    expect(screen.getByRole('alert')).toHaveTextContent('Esa no es una tarjeta de prueba y la borramos.');
    nowhere(text.replace(/\D/g, ''));
  });

  test('half written, it goes away when the field loses the focus', async () => {
    await open();
    write(number(), '37828224');
    expect(number()).toHaveValue('37828224');
    fireEvent.blur(number());
    expect(number()).toHaveValue('');
  });

  test('a test card that is half written stays until it is sent', async () => {
    await open();
    fill('4242 4242');
    fireEvent.blur(number());
    expect(number()).toHaveValue('4242 4242');
    await pay();
    expect(number()).toHaveValue('');
    expect(charges()).toHaveLength(0);
  });
});

test('each field says what is wrong with it, and nothing is sent', async () => {
  await open();
  await pay();
  expect(screen.getAllByRole('alert').map(({ textContent }) => textContent)).toEqual([
    'Escribe el número de una tarjeta de prueba.',
    'Elige el mes y el año del vencimiento.',
    'El CVC tiene 3 dígitos.',
  ]);
  expect(number()).toHaveFocus();
  expect(number()).toHaveAccessibleDescription('Escribe el número de una tarjeta de prueba.');
  write(number(), TEST_NUMBER);
  write(cvc(), '12');
  await pay();
  expect(month()).toHaveFocus();
  choose(month(), '11');
  await pay();
  expect(year()).toHaveFocus();
  expect(year()).toHaveAccessibleDescription('Elige el mes y el año del vencimiento.');
  expect(charges()).toHaveLength(0);
});

test('the expiry starts without a choice, and one that is over is not sent', async () => {
  vi.setSystemTime(new Date(2026, 11, 31));
  await open();
  expect(screen.getByRole('group', { name: 'Vencimiento' })).toContainElement(month());
  expect(written()).toEqual(['', '', '', '']);
  expect([year().options[1]?.value, year().options[year().options.length - 1]?.value]).toEqual(['2026', '2040']);
  fill();
  choose(year(), '2026');
  await pay();
  expect(screen.getByRole('alert')).toHaveTextContent('Ese vencimiento ya pasó. Elige otro.');
  expect(month()).toHaveFocus();
  expect(charges()).toHaveLength(0);
  choose(month(), '12');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await pay();
  expect(JSON.parse(charges()[0]?.[1]?.body ?? '').card.expiry).toBe('12/26');
});

test('a test card can be chosen from the list', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Usar la que termina en 9995: No tiene fondos' }));
  expect(written()).toEqual(['4000 0000 0000 9995', '12', '2040', '123']);
  await pay();
  expect(JSON.parse(charges()[0]?.[1]?.body ?? '').card).toEqual({ number: '4000000000009995', expiry: '12/40', cvc: '123' });
});

test('what was written goes away when the page does, and is in no storage or address', async () => {
  const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
  const { unmount } = await open();
  const inputs = fields();
  fill();
  expect(inputs.map((input) => input.getAttribute('value'))).toEqual([null, null, null, null]);
  expect(document.querySelector('option[selected]')).toBeNull();
  expect(inputs.map((input) => [input.name, input.getAttribute('autocomplete')])).toEqual(inputs.map(() => ['', 'off']));
  fireEvent(window, new Event('pagehide'));
  expect(written()).toEqual(['', '', '', '']);
  fill();
  await pay();
  unmount();
  expect(inputs.map(({ value }) => value)).toEqual(['', '', '', '']);
  const kept = JSON.stringify([{ ...sessionStorage }, { ...localStorage }, location.href, document.cookie, logs.flatMap(({ mock }) => mock.calls)]);
  for (const secret of [TEST_NUMBER, '11/39', '2039', '739']) expect(kept).not.toContain(secret);
});

describe('the time to pay', () => {
  test('it does not depend on the clock of the device', async () => {
    vi.setSystemTime(new Date('2031-01-01T00:00:00Z'));
    order = { paymentTimeLeftSeconds: 75, paymentDueAt: '2026-12-26T17:16:00Z' };
    await open();
    expect(screen.getByRole('timer')).toHaveTextContent('Te quedan 1:15 para pagar.');
    vi.setSystemTime(new Date('2020-01-01T00:00:00Z'));
    order = { paymentTimeLeftSeconds: 70 };
    await next(5_000);
    expect(screen.getByRole('timer')).toHaveTextContent('Te quedan 1:10 para pagar.');
  });

  test('an order without limit has no countdown, and can be paid', async () => {
    order = {};
    await open();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(payButton()).toBeEnabled();
  });

  test('at zero it asks, and does not invent that the order is cancelled', async () => {
    order = { paymentTimeLeftSeconds: 3 };
    await open();
    order = { paymentTimeLeftSeconds: 0 };
    await next(3_000);
    expect(screen.getByRole('heading', { name: 'Se acabó el tiempo' })).toBeVisible();
    expect(screen.queryByLabelText('CVC')).not.toBeInTheDocument();
    const before = reads(`/api/v1/orders/${ORDER_ID}`);
    await next(10_000);
    expect(reads(`/api/v1/orders/${ORDER_ID}`) - before).toBeGreaterThanOrEqual(5);
    expect(screen.queryByText(/canceló/)).not.toBeInTheDocument();
    order = { status: 'CANCELLED', cancellationReason: 'PAYMENT_EXPIRED', orderVersion: 1 };
    await next(2_000);
    expect(screen.getByRole('heading', { name: 'Se acabó el tiempo para pagar' })).toBeVisible();
    expect(screen.getByText('No se cobró nada.')).toBeVisible();
  });

  test('if nobody cancels it in 30 s, the service decides whether it can be paid', async () => {
    order = { paymentTimeLeftSeconds: 1 };
    await open();
    order = { paymentTimeLeftSeconds: 0 };
    await next(32_000);
    expect(payButton()).toBeEnabled();
  });

  test.each([
    ['in process', () => paid('PAYMENT_IN_PROGRESS'), 'Estamos confirmando tu pago'],
    [
      'without an answer',
      () => {
        throw new NetworkError();
      },
      'No sabemos si se cobró',
    ],
  ])('a charge %s goes before the end of the time, and before the order being cancelled', async (_, answer, title) => {
    order = { paymentTimeLeftSeconds: 3 };
    charge = answer;
    await open();
    fill();
    await pay();
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
    order = { paymentTimeLeftSeconds: 0 };
    await next(4_000);
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
    order = { status: 'CANCELLED', cancellationReason: 'PAYMENT_EXPIRED', orderVersion: 1 };
    await next(4_000);
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
    expect(screen.queryByText(/Se acabó el tiempo/)).not.toBeInTheDocument();
    // It was charged after all
    payment = () => paid('REFUND_IN_PROGRESS');
    await next(2_000);
    expect(screen.getByRole('heading', { name: 'Se acabó el tiempo para pagar' })).toBeVisible();
    expect(screen.getByText('Estamos devolviendo $1,60 a tu tarjeta. Se devuelve completo.')).toBeVisible();
    payment = () => paid('PAYMENT_REFUNDED');
    await next(2_000);
    expect(screen.getByText('Devolvimos $1,60 a tu tarjeta.')).toBeVisible();
    expect(charges()).toHaveLength(1);
  });

  test('a charge that arrives when its units are not reserved any more', async () => {
    payment = () => paid('PAYMENT_REFUNDED');
    order = { status: 'CANCELLED', cancellationReason: 'RESERVATION_LOST', orderVersion: 1 };
    await open();
    expect(screen.getByRole('heading', { name: 'Este pedido se canceló' })).toBeVisible();
    expect(screen.getByText('Las unidades ya no estaban reservadas. El pago se devuelve completo.')).toBeVisible();
    expect(screen.getByText('Devolvimos $1,60 a tu tarjeta.')).toBeVisible();
  });

  test('a charge that was approved just when the order expired', async () => {
    payment = () => paid('PAYMENT_APPROVED');
    order = { status: 'CANCELLED', cancellationReason: 'PAYMENT_EXPIRED', orderVersion: 1 };
    await open();
    expect(screen.getByRole('heading', { name: 'Se acabó el tiempo para pagar' })).toBeVisible();
    expect(screen.getByText('Estamos devolviendo $1,60 a tu tarjeta. Se devuelve completo.')).toBeVisible();
  });
});

describe('the order', () => {
  const openOrder = () => open(<OrderScreen id={ORDER_ID} />);

  test('until it is paid it offers to, with the time that is left', async () => {
    await openOrder();
    expect(screen.getByRole('heading', { level: 1, name: 'Falta pagar tu pedido' })).toBeVisible();
    expect(screen.getByRole('timer')).toHaveTextContent('Te quedan 14:00 para pagar.');
    expect(screen.getByRole('link', { name: 'Pagar $1,60' })).toHaveAttribute('href', `/cliente/pago?id=${ORDER_ID}`);
  });

  test.each([
    ['CREATED', 'Si un pago está en camino, se devuelve completo.'],
    ['PAID', 'Te devolvemos el total: $1,60.'],
  ])('the question to cancel a %s order talks about the money', async (status, text) => {
    order = { status };
    await openOrder();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }));
    expect(within(screen.getByRole('dialog')).getByText(new RegExp(text.replace(/[$.]/g, '\\$&')))).toBeVisible();
  });

  test.each([
    ['PAYMENT_APPROVED', 'Estamos devolviendo $1,60 a tu tarjeta. Se devuelve completo.'],
    ['REFUND_IN_PROGRESS', 'Estamos devolviendo $1,60 a tu tarjeta. Se devuelve completo.'],
    ['PAYMENT_REFUNDED', 'Devolvimos $1,60 a tu tarjeta.'],
    ['CARD_DECLINED', 'No se cobró nada.'],
    ['PAYMENT_IN_PROGRESS', 'Estamos comprobando tu pago. Si se cobró, se devuelve completo.'],
  ])('rejected, with the payment %s', async (code, text) => {
    order = { status: 'REJECTED', paidAt: '2026-12-26T17:02:00Z' };
    payment = () => paid(code);
    await openOrder();
    expect(screen.getByText(text)).toBeVisible();
  });

  test('without a payment, only an order that was never paid says that nothing was charged', async () => {
    order = { status: 'CANCELLED' };
    const { unmount } = await openOrder();
    expect(screen.getByText('No se cobró nada.')).toBeVisible();
    unmount();
    order = { status: 'CANCELLED', paidAt: '2026-12-26T17:02:00Z' };
    await openOrder();
    expect(screen.queryByText(/cobró|devol/i)).not.toBeInTheDocument();
  });

  test('a refund that cannot be read can be tried again', async () => {
    order = { status: 'CANCELLED', paidAt: '2026-12-26T17:02:00Z' };
    payment = () => {
      throw new HttpError(503);
    };
    await openOrder();
    expect(screen.getByText(/No pudimos consultar el reembolso/)).toBeVisible();
    payment = () => paid('PAYMENT_REFUNDED');
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await next();
    expect(screen.getByText('Devolvimos $1,60 a tu tarjeta.')).toBeVisible();
  });
});
