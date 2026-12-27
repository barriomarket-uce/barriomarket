import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { anOrder } from '../orders/testing';
import { Chime } from './chime';
import { NewOrderAlert, ordersToAttend } from './new-order-alert';
import { FakeAudioContext } from './testing';

test('the orders to attend: paid, the oldest first, without the ones that somebody is on', () => {
  const paid = (id: string, minute: number) =>
    anOrder({ id, status: 'PAID', dates: { paidAt: new Date(Date.UTC(2026, 11, 26, 17, minute)) } });
  const orders = [paid('new', 9), anOrder({ id: 'unpaid' }), paid('old', 2), paid('open', 1), anOrder({ id: 'accepted', status: 'ACCEPTED' })];
  expect(ordersToAttend(orders, ({ id }) => id === 'open').map(({ id }) => id)).toEqual(['old', 'new']);
});

describe('the timer', () => {
  const ring = vi.fn();
  let alert: NewOrderAlert;

  beforeEach(() => {
    vi.useFakeTimers();
    ring.mockReset();
    alert = new NewOrderAlert(ring);
  });
  afterEach(() => {
    alert.stop();
    vi.useRealTimers();
  });

  test('it rings when an order enters and every 10 s, and the reads of the board do not move the next sound', () => {
    alert.update(['a']);
    expect(ring).toHaveBeenCalledTimes(1);
    for (const second of [4, 8]) {
      vi.advanceTimersByTime(4_000);
      alert.update(['a']);
      expect(ring, `at ${second} s`).toHaveBeenCalledTimes(1);
    }
    vi.advanceTimersByTime(1_999);
    expect(ring).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(ring).toHaveBeenCalledTimes(2);
  });

  test('several orders have one timer: one that enters starts the 10 s again, and one that leaves does not', () => {
    alert.update(['a', 'b']);
    expect(ring).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(6_000);
    alert.update(['a', 'b', 'c']);
    expect(ring).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(6_000);
    alert.update(['c']);
    expect(ring).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(4_000);
    expect(ring).toHaveBeenCalledTimes(3);
  });

  test('without orders there is no timer, and one that comes back rings at once', () => {
    alert.update([]);
    expect(vi.getTimerCount()).toBe(0);
    alert.update(['a']);
    alert.update([]);
    expect(vi.getTimerCount()).toBe(0);
    alert.update(['a']);
    expect(ring).toHaveBeenCalledTimes(2);
  });
});

describe('sound', () => {
  const chimeWith = (fake: FakeAudioContext | undefined) => new Chime(localStorage, () => fake as unknown as AudioContext | undefined);

  beforeEach(() => localStorage.clear());

  test('it says that the browser blocks it, until the first gesture', async () => {
    const fake = new FakeAudioContext();
    const chime = chimeWith(fake);
    const stop = chime.start();
    chime.play();
    expect(fake.notes).toBe(0);
    expect(chime.getState()).toEqual({ isOn: true, problem: 'waiting-gesture' });
    document.dispatchEvent(new Event('pointerup'));
    await Promise.resolve();
    expect(chime.getState()).toEqual({ isOn: true, problem: undefined });
    chime.play();
    expect(fake.notes).toBe(2);
    stop();
    expect(fake.close).toHaveBeenCalledOnce();
    document.dispatchEvent(new Event('keydown'));
    expect(fake.resume).toHaveBeenCalledOnce();
  });

  test('the switch is remembered, and turning it on is a sample', async () => {
    const fake = new FakeAudioContext();
    const chime = chimeWith(fake);
    chime.start();
    chime.turn(false);
    await fake.resume();
    chime.play();
    expect(fake.notes).toBe(0);
    expect(chimeWith(undefined).getState().isOn).toBe(false);
    chime.turn(true);
    await vi.waitFor(() => expect(fake.notes).toBe(2));
    expect(chimeWith(undefined).getState().isOn).toBe(true);
  });

  test('a browser without Web Audio says so and nothing breaks', () => {
    const chime = chimeWith(undefined);
    chime.start()();
    chime.play();
    chime.turn(true);
    expect(chime.getState()).toEqual({ isOn: true, problem: 'unsupported' });
  });
});
