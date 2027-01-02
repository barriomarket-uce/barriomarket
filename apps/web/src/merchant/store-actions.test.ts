import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ForbiddenError, HttpError, NetworkError } from '../api/errors';
import type { Moment, Order } from '../orders/order';
import { canDo, isWithoutCourier, type StoreAction, storeNote } from '../orders/order-status';
import { anOrder, ORDER_ID } from '../orders/testing';
import type { Role } from '../session/access';
import { failureText, isWorking, StoreActions } from './store-actions';

const ALL: StoreAction[] = ['accept', 'reject', 'ready', 'cancel'];

describe('who can do what', () => {
  test.each<[string, StoreAction[], StoreAction[]]>([
    ['CREATED', ['cancel'], []],
    ['PAID', ['accept', 'reject', 'cancel'], ['accept', 'reject']],
    ['ACCEPTED', ['ready', 'cancel'], ['ready']],
    ['PREPARING', ['ready', 'cancel'], ['ready']],
    ['READY_FOR_PICKUP', ['cancel'], []],
    ['ASSIGNED', ['cancel'], []],
    ['IN_TRANSIT', [], []],
    ['DELIVERED', [], []],
    ['CANCELLED', [], []],
    ['REJECTED', [], []],
    ['SOMETHING_NEW', [], []],
  ])('%s', (status, owner, staff) => {
    const allowed = (roles: Role[]) => ALL.filter((action) => canDo(action, { status }, roles));
    expect(allowed(['TENANT_OWNER'])).toEqual(owner);
    expect(allowed(['TENANT_STAFF'])).toEqual(staff);
    expect(allowed(['CUSTOMER'])).toEqual([]);
  });
});

test('an order without a courier does not look like one that is still searching', () => {
  const ready = { status: 'READY_FOR_PICKUP', dispatchFailed: false };
  expect([storeNote(ready), isWithoutCourier(ready)]).toEqual(['Buscando repartidor…', false]);
  expect([storeNote({ ...ready, dispatchFailed: true }), isWithoutCourier({ ...ready, dispatchFailed: true })]).toEqual(['Sin repartidor disponible', true]);
  expect(storeNote({ status: 'ASSIGNED', dispatchFailed: true })).toBe('Repartidor asignado');
});

describe('actions', () => {
  const as = (status: string, version: number, done?: Moment, more: Partial<Order> = {}) =>
    anOrder({ status, version, dates: { createdAt: new Date(), ...(done && { [done]: new Date() }) }, ...more });
  const paid = as('PAID', 1, 'paidAt');
  const accepted = as('ACCEPTED', 2, 'acceptedAt');
  const ready = as('READY_FOR_PICKUP', 3, 'readyAt');
  const send = vi.fn<(action: StoreAction, id: string, reason: string) => Promise<void>>();
  const read = vi.fn<(id: string) => Promise<Order | undefined>>();
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  let actions: StoreActions;
  const record = () => {
    const found = actions.getState().get(ORDER_ID);
    if (!found) throw new Error('No action');
    return found;
  };
  const text = () => failureText(record());

  beforeEach(() => {
    vi.useFakeTimers();
    send.mockReset().mockResolvedValue();
    read.mockReset().mockResolvedValue(paid);
    actions = new StoreActions(send, read);
  });
  afterEach(() => vi.useRealTimers());

  test('one request for two clicks, and 204 is "in progress" until the read side shows it', async () => {
    read.mockResolvedValueOnce(paid).mockResolvedValue(accepted);
    void actions.run('accept', paid);
    void actions.run('accept', paid);
    void actions.run('reject', paid, 'x');
    await wait(0);
    expect(send).toHaveBeenCalledExactlyOnceWith('accept', ORDER_ID, '');
    expect(isWorking(record(), paid)).toBe(true);
    void actions.run('accept', paid);
    await wait(300);
    expect(send).toHaveBeenCalledTimes(1);
    expect(isWorking(record(), accepted)).toBe(false);
    // The next step does not wait for anything else
    void actions.run('ready', accepted);
    await wait(0);
    expect(send).toHaveBeenLastCalledWith('ready', ORDER_ID, '');
  });

  test('two orders do not wait for each other', async () => {
    void actions.run('accept', paid);
    void actions.run('accept', { ...paid, id: 'other' });
    await wait(0);
    expect(send).toHaveBeenCalledTimes(2);
  });

  test.each<[StoreAction, Order, Order, string]>([
    ['accept', paid, accepted, 'Alguien de la tienda ya aceptó este pedido.'],
    ['accept', paid, as('CANCELLED', 2, 'cancelledAt', { cancellationReason: 'Tarda mucho' }), 'El pedido se canceló mientras lo atendías: Tarda mucho'],
    ['accept', paid, as('REJECTED', 2, 'rejectedAt'), 'Alguien de la tienda ya rechazó este pedido.'],
    ['ready', accepted, ready, 'Alguien de la tienda ya marcó listo este pedido.'],
    ['cancel', ready, as('IN_TRANSIT', 4, 'inTransitAt'), 'El repartidor ya retiró este pedido.'],
  ])('409 to %s: it reads again and explains', async (action, before, after, expected) => {
    send.mockRejectedValue(new HttpError(409, undefined, 'Invalid order transition'));
    read.mockResolvedValue(after);
    await actions.run(action, before, 'x');
    expect(text()).toBe(expected);
    actions.dismiss(ORDER_ID);
    expect(actions.getState().size).toBe(0);
  });

  test('403 is a clear message, and the order was not read', async () => {
    send.mockRejectedValue(new ForbiddenError());
    await actions.run('accept', paid);
    expect(text()).toBe('Tu cuenta no puede hacer esto. Pídeselo al dueño del comercio.');
    expect(read).not.toHaveBeenCalled();
  });

  test('503 to cancel because nobody stopped the trip: it can be repeated after Retry-After', async () => {
    send.mockRejectedValueOnce(new HttpError(503, 2_000, 'Dispatch unavailable', { code: 'DISPATCH_UNAVAILABLE' }));
    await actions.run('cancel', ready, 'x');
    expect(text()).toBe('No pudimos cancelar el pedido. El pedido no cambió. Vuelve a intentar en unos segundos.');
    await actions.run('cancel', ready, 'x');
    expect(send).toHaveBeenCalledTimes(1);
    await wait(2_000);
    void actions.run('cancel', ready, 'x');
    await wait(0);
    expect(send).toHaveBeenCalledTimes(2);
  });

  /** The trip was stopped and the order was not stored: it is still active, and only the cancellation can end it. */
  test('503 that does not say what happened, and the order can still be cancelled: it asks to repeat it', async () => {
    send.mockRejectedValueOnce(new HttpError(503, 2_000, 'Not confirmed'));
    read.mockResolvedValue(ready);
    void actions.run('cancel', ready, 'x');
    await wait(5_100);
    expect(text()).toBe('No pudimos cancelar el pedido. No tuvimos confirmación y sigue activo. Vuelve a cancelarlo para completar la cancelación.');
    read.mockResolvedValue(as('CANCELLED', 4, 'cancelledAt'));
    await actions.run('cancel', ready, 'x');
    expect(send).toHaveBeenCalledTimes(2);
    expect(text()).toBeUndefined();
  });

  test('a change that is stored after its failure was shown: the failure goes away', async () => {
    send.mockRejectedValue(new HttpError(503, 2_000, 'Not confirmed'));
    void actions.run('accept', paid);
    await wait(5_100);
    expect(text()).toBe('No pudimos aceptar el pedido. No tuvimos confirmación y el pedido sigue igual. Puedes volver a intentar.');
    expect(failureText(record(), accepted)).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('"Trip already started"', async () => {
    send.mockRejectedValue(new HttpError(409, undefined, 'Trip already started'));
    read.mockResolvedValue(ready);
    void actions.run('cancel', ready, 'x');
    await wait(5_000);
    expect(text()).toBe('El repartidor ya retiró este pedido y no se puede cancelar.');
  });

  test.each([new NetworkError('x'), new HttpError(500)])('%s: it reads before allowing another try', async (error) => {
    send.mockRejectedValue(error);
    void actions.run('accept', paid);
    await wait(2_900);
    void actions.run('accept', paid);
    expect(record().state).toEqual({ step: 'sending' });
    await wait(200);
    expect(text()).toContain('el pedido sigue igual');
    expect(send).toHaveBeenCalledTimes(1);
    // Later somebody accepts it: the failure no longer matters
    expect(failureText(record(), accepted)).toBeUndefined();
  });

  test('the answer was lost, but the order was accepted', async () => {
    send.mockRejectedValue(new NetworkError('x'));
    read.mockResolvedValue(accepted);
    await actions.run('accept', paid);
    expect(record().state).toEqual({ step: 'idle' });
  });

  test('if the order cannot be read, the only way on is to review it', async () => {
    send.mockRejectedValue(new NetworkError('x'));
    read.mockResolvedValue(undefined);
    void actions.run('accept', paid);
    await wait(3_000);
    expect(text()).toContain('hay que revisarlo');
    await actions.run('reject', paid, 'x');
    actions.dismiss(ORDER_ID);
    expect(send).toHaveBeenCalledTimes(1);
    read.mockResolvedValue(paid);
    void actions.review(ORDER_ID);
    await wait(3_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Puedes volver a intentar');
  });
});
